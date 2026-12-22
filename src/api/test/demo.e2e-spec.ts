import { ConfigService } from '@nestjs/config';
import { Test } from '@nestjs/testing';
import type { INestApplication } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { Pool } from 'pg';
import request from 'supertest';
import { AppModule } from '../src/app.module.js';
import { configureApp } from '../src/configure-app.js';
import { PrismaService } from '../src/prisma.service.js';
import { SessionService } from '../src/auth/session.service.js';
import { DemoService } from '../src/demo/demo.service.js';
import { databaseContext } from '../src/demo/database-context.js';
import { requireLocalDatabaseUrl } from '../prisma/local-database.js';
import { ReservationsService } from '../src/reservations/reservations.service.js';
import { TicketQrService } from '../src/tickets/ticket-qr.service.js';

describe('Shared demo runs (real PostgreSQL isolation)', () => {
  let app: INestApplication;
  let db: PrismaService;
  let demo: DemoService;
  let pool: Pool;
  const ids: string[] = [];
  const cookies: string[] = [];
  const schemas: string[] = [];
  const origin = 'http://localhost:3000';
  let initial: string;
  const api = () => request(app.getHttpServer());
  const get = (path: string, cookie = cookies[0]) =>
    api()
      .get('/api/' + path)
      .set('Cookie', cookie);
  const reset = (
    cookie: string,
    expectedRunId: string,
    confirm = 'RESET_DEMO',
  ) =>
    api()
      .post('/api/demo/reset')
      .set('Origin', origin)
      .set('Cookie', cookie)
      .send({ expectedRunId, confirm });
  const remember = (run: string) => {
    schemas.push(`unievent_demo_${run}`);
    return run;
  };

  beforeAll(async () => {
    const config = new ConfigService({
      ...process.env,
      DEMO_ENABLED: 'true',
      WEB_ORIGIN: origin,
      SEPAY_IPN_MODE: 'live',
      SEPAY_SECRET_KEY: 'regular-fixture-secret',
      DEMO_SEPAY_IPN_MODE: 'live',
      DEMO_SEPAY_SECRET_KEY: 'demo-fixture-secret',
    });
    const url = requireLocalDatabaseUrl(config.getOrThrow('DATABASE_URL'));
    pool = new Pool({ connectionString: url });
    const module = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(ConfigService)
      .useValue(config)
      .compile();
    app = module.createNestApplication();
    configureApp(app);
    await app.init();
    db = app.get(PrismaService);
    demo = app.get(DemoService);
    for (let slot = 1; slot <= 6; slot++) {
      const subject = randomUUID();
      const user = await db.primary.user.create({
        data: {
          code: `demo-test-${randomUUID()}`,
          email: `demo-${randomUUID()}@unievent.example`,
          displayName: `Demo ${slot}`,
          demoSlot: slot,
          supabaseId: subject,
          status: 'ACTIVE',
          emailVerifiedAt: new Date(),
          roleAssignments: {
            create: [
              { role: 'ATTENDEE' },
              ...(slot === 1 ? [{ role: 'ADMINISTRATOR' as const }] : []),
            ],
          },
        },
      });
      ids.push(user.id);
    }
    const result = await demo.reset(
      {
        id: ids[0],
        displayName: 'Demo',
        demo: true,
        roles: [{ role: 'ADMINISTRATOR', scopeType: null, scopeId: null }],
      },
      undefined,
      'RESET_DEMO',
      true,
    );
    initial = remember(result.runId);
    for (const id of ids) {
      const user = await db.primary.user.findUniqueOrThrow({ where: { id } });
      cookies.push(
        'unievent_session=' +
          (await app.get(SessionService).createSession(id, undefined, user.supabaseId!)),
      );
    }
  }, 60000);

  afterAll(async () => {
    // This cleanup is test-only and guarded above by requireLocalDatabaseUrl.
    for (const schema of schemas) {
      if (!/^unievent_demo_[a-f0-9]{32}$/.test(schema))
        throw new Error('Invalid test schema');
      await pool.query(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`);
    }
    if (db) {
      await db.primary.$executeRaw`DELETE FROM public.demo_runs`;
      await db.primary.auditLog.deleteMany({ where: { actorId: { in: ids } } });
      await db.primary.session.deleteMany({ where: { userId: { in: ids } } });
      await db.primary.roleAssignment.deleteMany({
        where: { userId: { in: ids } },
      });
      await db.primary.user.deleteMany({ where: { id: { in: ids } } });
    }
    await app?.close();
    await pool?.end();
  });

  it('loads the same run on six sessions with the assigned roles and seeded unscanned tickets', async () => {
    const sessions = await Promise.all(
      cookies.map((cookie) => get('auth/me', cookie).expect(200)),
    );
    expect(sessions.map((r) => r.body.demoRun)).toEqual(Array(6).fill(initial));
    for (const [slot, role] of [
      [1, 'ADMINISTRATOR'],
      [2, 'ORGANISER'],
      [3, 'APPROVER'],
      [6, 'CHECKER'],
    ] as const)
      expect(
        sessions[slot - 1].body.roles.some(
          (r: { role: string }) => r.role === role,
        ),
      ).toBe(true);
    const tickets = await get('my-tickets', cookies[3]).expect(200);
    expect(JSON.stringify(tickets.body)).toContain(`demo_${initial}_door`);
    await get('admin/organisations').expect(200);
  });

  it('isolates public catalogues in concurrent normal/guest and demo requests', async () => {
    const responses = await Promise.all(
      Array.from({ length: 12 }, (_, i) =>
        i % 2
          ? get('events', cookies[3]).expect(200)
          : api().get('/api/events').expect(200),
      ),
    );
    responses.forEach((response, i) => {
      expect(JSON.stringify(response.body).includes(`demo_${initial}_`)).toBe(
        Boolean(i % 2),
      );
    });
  });

  it('blocks guests, attendees, wrong Origin and missing reset confirmation', async () => {
    await api()
      .post('/api/demo/reset')
      .set('Origin', origin)
      .send({ expectedRunId: initial, confirm: 'RESET_DEMO' })
      .expect(401);
    await reset(cookies[3], initial).expect(403);
    await reset(cookies[0], initial, '').expect(400);
    await api()
      .post('/api/demo/reset')
      .set('Cookie', cookies[0])
      .send({ expectedRunId: initial, confirm: 'RESET_DEMO' })
      .expect(403);
    expect((await get('demo/status')).body.runId).toBe(initial);
    const regular =
      'unievent_session=' +
      (await app.get(SessionService).createSession('usr_admin'));
    await reset(regular, initial).expect(403);
    await get('demo/status', regular).expect(403);
    await get(`events/demo_${initial}_sale`, regular).expect(404);
  });

  it('supports organiser, approver and administrator operations only inside the run', async () => {
    await get('proposals', cookies[1]).expect(200);
    const queue = await get('reviews/queue', cookies[2]).expect(200);
    expect(JSON.stringify(queue.body)).toContain(`demo_${initial}_submitted`);
    const accounts = await get('admin/accounts').expect(200);
    expect(JSON.stringify(accounts.body)).not.toContain('usr_admin');
    await get('proposals/usr_admin', cookies[1]).expect(404);
  });

  it('submits the seeded draft with a valid decoded poster', async () => {
    await api()
      .post(`/api/proposals/demo_${initial}_draft/submit`)
      .set('Cookie', cookies[1])
      .set('Origin', origin)
      .expect(200);
    const queue = await get('reviews/queue', cookies[2]).expect(200);
    expect(JSON.stringify(queue.body)).toContain(`demo_${initial}_draft`);
  });

  it('reserves a free ticket, scans it once and exports the matching report without touching regular data', async () => {
    const before = await db.primary.ticket.count();
    const reserve = await api()
      .post('/api/reservations')
      .set('Cookie', cookies[3])
      .set('Origin', origin)
      .send({
        ticketTypeId: `demo_${initial}_sale_free`,
        quantity: 1,
        requestCode: randomUUID(),
      })
      .expect(201);
    const reservation = reserve.body.reservation as {
      status: string;
      ticket: { id: string; qrToken: string };
    };
    expect(reservation.status).toBe('ISSUED');
    expect(reservation.ticket.qrToken).toBeTruthy();
    const scan = () =>
      api()
        .post(`/api/attendance/events/demo_${initial}_sale/scan`)
        .set('Cookie', cookies[5])
        .set('Origin', origin)
        .send({ operation: 'CHECK_IN', qrPayload: reservation.ticket.qrToken });
    expect((await scan().expect(200)).body.outcome).toBe('VALID');
    expect((await scan().expect(200)).body.outcome).toBe('ALREADY_USED');
    const report = await get(`reports/demo_${initial}_sale`, cookies[1]).expect(
      200,
    );
    expect(report.body).toMatchObject({ issued: 1, revenue: 0, rate: 100 });
    const csv = await api()
      .post(`/api/reports/demo_${initial}_sale/csv`)
      .set('Cookie', cookies[1])
      .set('Origin', origin)
      .expect(200);
    expect(csv.text).toContain(reservation.ticket.id);
    expect(csv.text).not.toContain(reservation.ticket.qrToken);
    expect(await db.primary.ticket.count()).toBe(before);
  });

  it('namespaces paid invoices for server-to-server IPN routing', async () => {
    const result = await api()
      .post('/api/reservations')
      .set('Cookie', cookies[4])
      .set('Origin', origin)
      .send({
        ticketTypeId: `demo_${initial}_sale_paid`,
        quantity: 1,
        requestCode: randomUUID(),
      })
      .expect(201);
    expect(result.body.reservation.invoiceCode).toMatch(
      new RegExp(`^DEMO-${initial}-UEINV-`),
    );
  });

  it('keeps authenticated demo notifications without an invoice out of the regular ledger', async () => {
    const before = await db.primary.paymentReceipt.count();
    const body = {
      notification_type: 'ORDER_PAID',
      order: {
        order_status: 'CAPTURED',
        order_currency: 'VND',
        order_amount: 10000,
      },
      transaction: {
        transaction_id: `demo-unmatched-${randomUUID()}`,
        transaction_status: 'APPROVED',
        transaction_type: 'PAYMENT',
        payment_method: 'BANK_TRANSFER',
        transaction_amount: 10000,
        transaction_currency: 'VND',
      },
    };
    await api()
      .post('/api/payments/sepay/ipn')
      .set('X-Secret-Key', 'demo-fixture-secret')
      .send(body)
      .expect(401);
    await api()
      .post('/api/payments/sepay/demo/ipn')
      .set('X-Secret-Key', 'demo-fixture-secret')
      .send(body)
      .expect(200);
    expect(await db.primary.paymentReceipt.count()).toBe(before);
    const local = await pool.query(
      `SELECT count(*) FROM "unievent_demo_${initial}".payment_receipts`,
    );
    expect(Number(local.rows[0].count)).toBe(1);
  });

  it('rolls back schema creation, run switch and audit together if an audit write fails', async () => {
    const before = await pool.query(
      'SELECT count(*) FROM pg_namespace WHERE nspname LIKE $1',
      ['unievent_demo_%'],
    );
    await pool.query(`CREATE FUNCTION demo_test_fail_audit() RETURNS trigger LANGUAGE plpgsql AS $$
      BEGIN IF NEW.action='DEMO_RESET' THEN RAISE EXCEPTION 'demo test audit failure'; END IF; RETURN NEW; END $$`);
    await pool.query(
      'CREATE TRIGGER demo_test_audit BEFORE INSERT ON public.audit_logs FOR EACH ROW EXECUTE FUNCTION demo_test_fail_audit()',
    );
    try {
      await reset(cookies[0], initial).expect(500);
      expect((await get('demo/status')).body.runId).toBe(initial);
      const after = await pool.query(
        'SELECT count(*) FROM pg_namespace WHERE nspname LIKE $1',
        ['unievent_demo_%'],
      );
      expect(after.rows).toEqual(before.rows);
    } finally {
      await pool.query('DROP TRIGGER demo_test_audit ON public.audit_logs');
      await pool.query('DROP FUNCTION demo_test_fail_audit()');
    }
  });

  it('commits only one concurrent reset, preserves identities, old tickets and regular data', async () => {
    const before = await db.primary.event.count();
    const results = await Promise.all([
      reset(cookies[0], initial),
      reset(cookies[0], initial),
    ]);
    expect(results.map((r) => r.status).sort((a, b) => a - b)).toEqual([
      201, 409,
    ]);
    const run = remember(
      results.find((r) => r.status === 201)!.body.runId as string,
    );
    expect(run).not.toBe(initial);
    expect(await db.primary.event.count()).toBe(before);
    expect(await db.primary.user.count({ where: { id: { in: ids } } })).toBe(6);
    const sessions = await Promise.all(
      cookies.map((c) => get('auth/me', c).expect(200)),
    );
    expect(sessions.every((r) => r.body.demoRun === run)).toBe(true);
    const old = await pool.query(
      `SELECT count(*) FROM "unievent_demo_${initial}".tickets`,
    );
    expect(Number(old.rows[0].count)).toBe(4);
    const tickets = await get('my-tickets', cookies[3]).expect(200);
    expect(JSON.stringify(tickets.body)).not.toContain(`demo_${initial}_`);
    await get(`events/demo_${initial}_sale`, cookies[3]).expect(404);
    const oldQr = app
      .get(TicketQrService)
      .sign(`demo_${initial}_door_ticket_0`, `demo_${initial}_door`);
    const scan = await api()
      .post(`/api/attendance/events/demo_${run}_door/scan`)
      .set('Cookie', cookies[5])
      .set('Origin', origin)
      .send({ operation: 'CHECK_IN', qrPayload: oldQr })
      .expect(200);
    expect(scan.body.outcome).toBe('INVALID');
  }, 60000);

  it('routes late invoice work only to the archived run and never to the active/regular DB', async () => {
    const active = (await get('demo/status')).body.runId as string;
    const rootBefore = await db.primary.paymentReceipt.count();
    await databaseContext.run({}, () =>
      demo.withInvoice(`DEMO-${initial}-UEINV-test`, async () => {
        expect(databaseContext.getStore()?.runId).toBe(initial);
        await db.paymentReceipt.create({
          data: {
            providerReference: `late-demo-${randomUUID()}`,
            amountVnd: 10000,
          },
        });
      }),
    );
    expect(await db.primary.paymentReceipt.count()).toBe(rootBefore);
    const archived = await pool.query(
      `SELECT count(*) FROM "unievent_demo_${initial}".payment_receipts`,
    );
    const current = await pool.query(
      `SELECT count(*) FROM "unievent_demo_${active}".payment_receipts`,
    );
    expect(Number(archived.rows[0].count)).toBe(2);
    expect(Number(current.rows[0].count)).toBe(0);
  });

  it('sweeps expired primary and active demo holds after sales end without writing to archived runs', async () => {
    const active = (await get('demo/status')).body.runId as string;
    const reservationId = `worker-${randomUUID()}`;
    const primaryAllocation = await db.primary.allocation.findFirstOrThrow({
      where: { reservationId: null, ticketType: { priceVnd: { gt: 0 } } },
      include: { ticketType: true },
    });
    const createdAt = new Date(Date.now() - 20 * 60_000);
    const expiresAt = new Date(createdAt.getTime() + 15 * 60_000);
    const salesEnd = new Date(expiresAt.getTime() - 60_000);
    try {
      await db.primary.ticketType.update({
        where: { id: primaryAllocation.ticketTypeId },
        data: { salesStart: createdAt, salesEnd },
      });
      await db.primary.reservation.create({
        data: {
          id: reservationId,
          attendeeId: 'usr_attendee',
          ticketTypeId: primaryAllocation.ticketTypeId,
          requestCode: reservationId,
          status: 'HOLDING',
          priceVnd: 10000,
          createdAt,
          expiresAt,
        },
      });
      await db.primary.allocation.update({
        where: { id: primaryAllocation.id },
        data: { reservationId },
      });
      for (const run of [initial, active]) {
        await pool.query(
          `UPDATE "unievent_demo_${run}".ticket_types SET sales_end=$1 WHERE id=$2`,
          [salesEnd, `demo_${run}_sale_paid`],
        );
        await pool.query(
          `INSERT INTO "unievent_demo_${run}".reservations
          (id,attendee_id,ticket_type_id,status,price_vnd,request_code,created_at,expires_at)
          VALUES ($1,$2,$3,'HOLDING',10000,$1,$4,$5)`,
          [
            reservationId,
            ids[4],
            `demo_${run}_sale_paid`,
            createdAt,
            expiresAt,
          ],
        );
        await pool.query(
          `UPDATE "unievent_demo_${run}".allocations SET reservation_id=$1 WHERE id=$2`,
          [reservationId, `demo_${run}_sale_paid_allocation_9`],
        );
      }
      const worker = app.get(ReservationsService);
      // Even a caller in an archived request context must not redirect the primary sweep.
      await databaseContext.run({}, () =>
        demo.withInvoice(`DEMO-${initial}-UEINV-test`, () =>
          worker.runScheduledExpirySweep(),
        ),
      );
      expect(
        (
          await db.primary.reservation.findUniqueOrThrow({
            where: { id: reservationId },
          })
        ).status,
      ).toBe('EXPIRED');
      expect(
        (
          await db.primary.allocation.findUniqueOrThrow({
            where: { id: primaryAllocation.id },
          })
        ).reservationId,
      ).toBeNull();
      const read = (run: string) =>
        pool.query(
          `SELECT r.status,a.reservation_id FROM "unievent_demo_${run}".reservations r
        LEFT JOIN "unievent_demo_${run}".allocations a ON a.id=$2 WHERE r.id=$1`,
          [reservationId, `demo_${run}_sale_paid_allocation_9`],
        );
      expect((await read(active)).rows).toEqual([
        { status: 'EXPIRED', reservation_id: null },
      ]);
      expect((await read(initial)).rows).toEqual([
        { status: 'HOLDING', reservation_id: reservationId },
      ]);
      const again = await worker.runScheduledExpirySweep();
      expect(again.releasedAllocationCount).toBe(0);
    } finally {
      await db.primary.allocation.update({
        where: { id: primaryAllocation.id },
        data: { reservationId: null },
      });
      await db.primary.reservation.deleteMany({ where: { id: reservationId } });
      await db.primary.ticketType.update({
        where: { id: primaryAllocation.ticketTypeId },
        data: {
          salesStart: primaryAllocation.ticketType.salesStart,
          salesEnd: primaryAllocation.ticketType.salesEnd,
        },
      });
    }
  }, 60000);

  it('revokes public demo sessions on lock, rejects issuance while locked, and keeps old cookies invalid after unlock', async () => {
    const sessions = app.get(SessionService);
    const target = await db.primary.user.findUniqueOrThrow({ where: { id: ids[4] } });
    const oldToken = await sessions.createSession(target.id, undefined, target.supabaseId!);
    const oldCookie = `unievent_session=${oldToken}`;
    await get('auth/me', oldCookie).expect(200);
    const accountPath = `/api/admin/accounts/${target.id}`;
    let locked = false;
    try {
      const result = await api().post(`${accountPath}/lock`)
        .set('Origin', origin).set('Cookie', cookies[0]).expect(200);
      locked = true;
      expect(result.body.revokedSessions).toBeGreaterThanOrEqual(1);
      await get('auth/me', oldCookie).expect(401);
      await expect(sessions.createSession(target.id, undefined, target.supabaseId!))
        .rejects.toThrow();
      await api().post(`${accountPath}/unlock`)
        .set('Origin', origin).set('Cookie', cookies[0]).expect(200);
      locked = false;
      await get('auth/me', oldCookie).expect(401);
      const next = await sessions.createSession(target.id, undefined, target.supabaseId!);
      await get('auth/me', `unievent_session=${next}`).expect(200);
      expect((await db.primary.user.findUniqueOrThrow({ where: { id: target.id } })).status)
        .toBe('ACTIVE');
    } finally {
      if (locked) await api().post(`${accountPath}/unlock`)
        .set('Origin', origin).set('Cookie', cookies[0]).expect(200);
    }
  });

});
