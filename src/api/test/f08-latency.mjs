// Run from the built repo root with an isolated seeded unievent_test,
// track_commit_timestamp=on, API_ORIGIN=http://127.0.0.1:45481 at build,
// WEB_ORIGIN=http://127.0.0.1:35481 and playwright-core on NODE_PATH.
import { createRequire } from 'node:module';
import { randomUUID } from 'node:crypto';
import { spawn } from 'node:child_process';
import { setTimeout as wait } from 'node:timers/promises';
import { NestFactory } from '@nestjs/core';
import { AppModule } from '../dist/src/app.module.js';
import { configureApp } from '../dist/src/configure-app.js';
import pg from 'pg';

const { chromium } = createRequire(import.meta.url)('playwright-core');
const origin = 'http://127.0.0.1:35481';
const url = new URL(process.env.DATABASE_URL);
if (
  url.hostname !== '127.0.0.1' ||
  url.pathname !== '/unievent_test' ||
  url.search ||
  process.env.DATABASE_URL !== process.env.DIRECT_URL ||
  process.env.WEB_ORIGIN !== origin ||
  process.env.API_ORIGIN !== 'http://127.0.0.1:45481'
)
  throw Error('Local test config required');
const db = new pg.Client({ connectionString: url.href });
const app = await NestFactory.create(AppModule, { logger: false });
configureApp(app);
const prefix = randomUUID();
let browser, web;
try {
  await db.connect();
  await app.listen(45481, '127.0.0.1');
  web = spawn(
    process.execPath,
    [
      'node_modules/next/dist/bin/next',
      'start',
      'src/web',
      '-H',
      '127.0.0.1',
      '-p',
      '35481',
    ],
    {
      windowsHide: true,
      stdio: 'inherit',
      env: { ...process.env, NODE_ENV: 'production' },
    },
  );
  browser = await chromium.launch({ channel: 'msedge', headless: true });
  console.log('Edge', browser.version());
  const page = await browser.newPage();
  for (let i = 0; i < 30; i++) {
    if (web.exitCode !== null) throw Error('Next exited');
    if (
      await fetch(origin + '/api/health')
        .then((r) => r.ok)
        .catch(() => false)
    )
      break;
    await wait(500);
  }
  const login = await page.request.post(origin + '/api/dev/login', {
    headers: { Origin: origin },
    data: { userCode: 'usr_organiser_club_a' },
  });
  if (login.status() !== 204) throw Error('Login ' + login.status());
  await page.goto(origin + '/workspace/reports/evt_published_free');
  const count = page.locator('.metric strong').first();
  await count.waitFor({ timeout: 12000 });
  const initial = Number(await count.innerText());
  if (initial !== 1) throw Error('Expected free seed');
  await db.query(
    `INSERT INTO ticket_types(id,event_id,name,price_vnd,quantity,per_account_limit,sales_start,sales_end)
    VALUES($1,'evt_published_free','F08 measurement',0,20,1,now()-interval '1 hour',now()+interval '1 hour')`,
    [prefix],
  );
  const results = [];
  for (let i = 1; i <= 20; i++) {
    const id = prefix + '-' + i;
    // Bracket the commit and the second rendered frame with one monotonic
    // clock. Including INSERT and automation latency gives an upper bound.
    const started = performance.now();
    await db.query(
      `WITH u AS (
      INSERT INTO users(id,code,email,display_name,status,email_verified_at)
      VALUES($1,$1,$1||'@unievent.example',$1,'ACTIVE',now()) RETURNING id
    ), r AS (
      INSERT INTO reservations(id,attendee_id,ticket_type_id,status,price_vnd,request_code)
      SELECT id,id,$2,'ISSUED',0,id FROM u RETURNING id
    ), a AS (INSERT INTO allocations(id,ticket_type_id,reservation_id) SELECT id,$2,id FROM r
    ) INSERT INTO tickets(id,reservation_id) SELECT id,id FROM r`,
      [id, prefix],
    );
    const observed = await page
      .waitForFunction(
        (expected) => {
          const el = document.querySelector('.metric strong');
          if (el?.innerText === String(expected) && el.getClientRects().length)
            return new Promise((resolve) =>
              requestAnimationFrame(() =>
                requestAnimationFrame(() => resolve(el.innerText)),
              ),
            );
        },
        initial + i,
        { timeout: 15000 },
      )
      .then((h) => h.jsonValue())
      .catch(() => null);
    const ms = Math.ceil(performance.now() - started);
    // Preserve DB evidence separately. Wall time can step backwards in a VM.
    const {
      rows: [trace],
    } = await db.query(
      `SELECT xmin::text AS tx, pg_xact_commit_timestamp(xmin) AS committed,
      clock_timestamp() AS observed_by,
      ceil(extract(epoch from clock_timestamp()-pg_xact_commit_timestamp(xmin))*1000)::int AS db_elapsed_ms
      FROM tickets WHERE id=$1`,
      [id],
    );
    if (trace.committed === null) throw Error('Enable track_commit_timestamp');
    const pass =
      observed === String(initial + i) && ms >= 0 && ms <= 5000;
    console.log(JSON.stringify({ i, observed, ...trace, ms, pass }));
    results.push(pass);
  }
  if (results.includes(false)) process.exitCode = 1;
} finally {
  await browser?.close();
  web?.kill();
  await app.close();
  for (const table of ['tickets', 'allocations', 'reservations', 'users'])
    await db.query('DELETE FROM ' + table + ' WHERE id LIKE $1', [
      prefix + '-%',
    ]);
  await db.query('DELETE FROM ticket_types WHERE id=$1', [prefix]);
  await db.end();
}
