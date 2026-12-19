import { randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import type { Request, Response, NextFunction } from 'express';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import { Client } from 'pg';
import { AppModule } from '../src/app.module.js';
import { configureApp } from '../src/configure-app.js';
import { PrismaService } from '../src/prisma.service.js';

const owner = 'usr_organiser_club_a';
const paid = 'evt_published_paid';
const free = 'evt_published_free';
const empty = 'evt_published_presale';
const origin = process.env.WEB_ORIGIN ?? 'http://localhost:3000';
const header =
  'ticket_id,event_title,ticket_type,attendee_name,attendee_email,payment_status,issued_at,check_in_at,check_out_at,attendance_state';
let app: INestApplication<App>;
let db: PrismaService;
let observer: Client;
let cookie: string;
let atFirstWrite: Promise<number> | undefined;

function firstWriteCount() {
  if (!atFirstWrite) throw Error('Missing first write');
  return atFirstWrite;
}
const http = () => request(app.getHttpServer());
const dashboard = (event: string, session = cookie) =>
  http()
    .get('/api/reports/' + event)
    .set('Cookie', session);
const csv = (event: string, session = cookie) =>
  http()
    .post('/api/reports/' + event + '/csv')
    .set('Origin', origin)
    .set('Cookie', session);
const auditCount = async () =>
  (
    await observer.query<{ n: number }>(
      "SELECT count(*)::int AS n FROM audit_logs WHERE action='CSV_EXPORTED' AND result='SUCCESS'",
    )
  ).rows[0].n;
async function login(userCode: string) {
  const res = await http()
    .post('/api/dev/login')
    .set('Origin', origin)
    .send({ userCode })
    .expect(204);
  return res.headers['set-cookie'][0].split(';')[0];
}

beforeAll(async () => {
  const url = new URL(process.env.DATABASE_URL!);
  if (
    !['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname) ||
    url.pathname !== '/unievent_test' ||
    url.search ||
    process.env.DIRECT_URL !== process.env.DATABASE_URL
  )
    throw Error('Requires isolated loopback unievent_test');
  vi.stubEnv('DEV_LOGIN_ENABLED', 'true');
  observer = new Client({ connectionString: url.href });
  await observer.connect();
  const module = await Test.createTestingModule({
    imports: [AppModule],
  }).compile();
  app = module.createNestApplication();
  app.use((req: Request, res: Response, next: NextFunction) => {
    if (req.path.endsWith('/csv')) {
      res.writeHead = new Proxy(
        res.writeHead.bind(res) as Response['writeHead'],
        {
          apply(target, self, args) {
            if (args[0] === 200) atFirstWrite = auditCount();
            return Reflect.apply(target, self, args);
          },
        },
      );
    }
    next();
  });
  configureApp(app);
  app.useLogger(false);
  await app.init();
  db = app.get(PrismaService);
  cookie = await login(owner);
});
afterAll(async () => {
  await observer?.end();
  await app?.close();
  vi.unstubAllEnvs();
});

it('counts selected receipts including unissued and refunded, excludes extras, includes check-out', async () => {
  const list = await http()
    .get('/api/reports')
    .set('Cookie', cookie)
    .expect(200);
  expect(list.body).toContainEqual(expect.objectContaining({ id: paid }));
  const baseline = await dashboard(paid).expect(200);
  expect(baseline.body).toMatchObject({
    issued: 3,
    revenue: 250000,
    rate: 66.7,
  });
  expect((await dashboard(free)).body).toMatchObject({
    issued: 1,
    revenue: 0,
    rate: 0,
  });
  expect((await dashboard(empty)).body).toMatchObject({
    issued: 0,
    revenue: 0,
    rate: 0,
  });
  const ticketId = 'tkt_issued_unchecked';
  const checkedInTicketId = 'tkt_checked_in';
  try {
    await db.attendanceRecord.update({
      where: { ticketId: checkedInTicketId },
      data: { checkedOutAt: new Date() },
    });
    expect((await dashboard(paid).expect(200)).body).toMatchObject({
      issued: 3,
      revenue: 250000,
      rate: 66.7,
    });
    await db.attendanceRecord.create({
      data: { ticketId, checkedInAt: new Date() },
    });
    expect((await dashboard(paid).expect(200)).body).toMatchObject({
      issued: 3,
      revenue: 250000,
      rate: 100,
    });
  } finally {
    await db.attendanceRecord.update({
      where: { ticketId: checkedInTicketId },
      data: { checkedOutAt: null },
    });
    await db.attendanceRecord.deleteMany({ where: { ticketId } });
  }
});

it.each([
  [paid, 3],
  [free, 1],
  [empty, 0],
] as const)('audits before releasing %s', async (event, n) => {
  const before = await auditCount();
  atFirstWrite = undefined;
  const response = await csv(event)
    .expect(200)
    .expect('Content-Type', /text\/csv/)
    .expect('Content-Disposition', /attachment/);
  expect(await firstWriteCount()).toBe(before + 1);
  expect(await auditCount()).toBe(before + 1);
  expect(
    await db.auditLog.findFirst({
      where: { action: 'CSV_EXPORTED' },
      orderBy: { occurredAt: 'desc' },
    }),
  ).toMatchObject({
    actorId: owner,
    targetId: event,
    result: 'SUCCESS',
    scopeId: event,
  });
  expect(Buffer.from(response.text).subarray(0, 3)).toEqual(
    Buffer.from([239, 187, 191]),
  );
  const lines = response.text.slice(1, -2).split('\r\n');
  expect(lines.shift()).toBe(header);
  expect(lines).toHaveLength(n);
  if (event === paid) {
    expect(lines.map((line) => line.split(',')[0])).toEqual([
      '"tkt_checked_in"',
      '"tkt_checked_out"',
      '"tkt_issued_unchecked"',
    ]);
    expect(
      lines.every(
        (line) => line.includes(',"PAID",') && line.includes('+07:00"'),
      ),
    ).toBe(true);
    expect(lines.map((line) => line.split(',').at(-1))).toEqual([
      '"Checked In"',
      '"Checked Out"',
      '"Not Checked In"',
    ]);
  }
  if (event === free)
    expect(lines[0]).toMatch(
      /^"tkt_issued_free",.*,"FREE",.*,"","","Not Checked In"$/,
    );
});

async function rejectFile(event: string, session: string, status: number) {
  const before = await auditCount();
  const response = await csv(event, session).expect(status);
  expect(response.headers['content-disposition']).toBeUndefined();
  expect(response.headers['content-type']).toContain('application/json');
  expect(response.text).not.toContain('ticket_id');
  expect(await auditCount()).toBe(before);
}

it.each([
  'usr_organiser_club_b',
  'usr_admin',
  'usr_checker_evt',
  'usr_attendee',
  'usr_approver_unit_a',
  '',
])('denies %s on both endpoints', async (code) => {
  const session = code ? await login(code) : '';
  const status = code ? 403 : 401;
  await dashboard(paid, session).expect(status);
  await rejectFile(paid, session, status);
});

it('rechecks an existing session after revocation', async () => {
  // Other E2E suites use the seeded Organiser concurrently.
  const id = 'usr_f08_' + randomUUID();
  await db.user.create({
    data: {
      id,
      code: id,
      displayName: 'F08 Organiser',
      email: id + '@unievent.example',
      status: 'ACTIVE',
      emailVerifiedAt: new Date(),
      roleAssignments: {
        create: { role: 'ORGANISER', scopeType: 'CLUB', scopeId: 'org_club_a' },
      },
    },
  });
  try {
    const session = await login(id);
    await dashboard(paid, session).expect(200);
    await db.roleAssignment.updateMany({
      where: { userId: id },
      data: { revokedAt: new Date() },
    });
    await dashboard(paid, session).expect(403);
    await rejectFile(paid, session, 403);
  } finally {
    await db.roleAssignment.deleteMany({ where: { userId: id } });
    await db.user.delete({ where: { id } });
  }
});

it('discards partial generation on inconsistent paid data and succeeds on retry', async () => {
  const where = { id: 'rcpt_confirming_paid' };
  const { amountVnd } = await db.paymentReceipt.findUniqueOrThrow({ where });
  await db.paymentReceipt.update({ where, data: { amountVnd: 1 } });
  try {
    await rejectFile(paid, cookie, 500);
  } finally {
    await db.paymentReceipt.update({ where, data: { amountVnd } });
  }
  const before = await auditCount();
  atFirstWrite = undefined;
  await csv(paid).expect(200);
  expect(await firstWriteCount()).toBe(before + 1);
});

it('releases no bytes on mandatory audit commit failure, including header-only', async () => {
  await observer.query(
    "CREATE FUNCTION f08_fail_export() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'F08 test'; END $$",
  );
  try {
    await observer.query(
      "CREATE CONSTRAINT TRIGGER f08_fail_export AFTER INSERT ON audit_logs DEFERRABLE INITIALLY DEFERRED FOR EACH ROW WHEN (NEW.action='CSV_EXPORTED') EXECUTE FUNCTION f08_fail_export()",
    );
    await rejectFile(paid, cookie, 500);
    await rejectFile(empty, cookie, 500);
  } finally {
    await observer.query(
      'DROP TRIGGER IF EXISTS f08_fail_export ON audit_logs',
    );
    await observer.query('DROP FUNCTION f08_fail_export()');
  }
});
it('permits an administrator only with a separate in-scope Organiser assignment', async () => {
  const session = await login('usr_admin');
  const { id } = await db.roleAssignment.create({
    data: {
      userId: 'usr_admin',
      role: 'ORGANISER',
      scopeType: 'CLUB',
      scopeId: 'org_club_a',
    },
  });
  try {
    await dashboard(paid, session).expect(200);
    const before = await auditCount();
    atFirstWrite = undefined;
    await csv(paid, session).expect(200);
    expect(await firstWriteCount()).toBe(before + 1);
  } finally {
    await db.roleAssignment.delete({ where: { id } });
  }
  await dashboard(paid, session).expect(403);
  await rejectFile(paid, session, 403);
});

const unsafe = ['=1+1', '+1+1', '-1+1', '@SUM(A1)', '\t=1+1', '\r=1+1'];
it.each(['title', 'name', 'displayName'] as const)(
  'exports persisted %s as safe text',
  async (field) => {
    const event = await db.event.findUniqueOrThrow({ where: { id: free } });
    const type = await db.ticketType.findUniqueOrThrow({
      where: { id: 'tt_free_open' },
    });
    const attendee = await db.user.findUniqueOrThrow({
      where: { id: 'usr_attendee' },
    });
    const baseline = {
      title: event.title,
      name: type.name,
      displayName: attendee.displayName,
    };
    async function set(value: string) {
      if (field === 'title')
        return (
          await db.event.update({ where: { id: free }, data: { title: value } })
        ).title;
      if (field === 'name')
        return (
          await db.ticketType.update({
            where: { id: type.id },
            data: { name: value },
          })
        ).name;
      return (
        await db.user.update({
          where: { id: attendee.id },
          data: { displayName: value },
        })
      ).displayName;
    }
    for (const value of [...unsafe, 'Nguyễn Văn "A",\nK48']) {
      try {
        expect(await set(value)).toBe(value);
        const before = await auditCount();
        atFirstWrite = undefined;
        const response = await csv(free).expect(200);
        expect(await firstWriteCount()).toBe(before + 1);
        const expected = {
          ...baseline,
          [field]: unsafe.includes(value) ? "'" + value : value,
        };
        const columns = [
          'tkt_issued_free',
          expected.title,
          expected.name,
          expected.displayName,
          attendee.email,
          'FREE',
        ];
        const prefix = columns
          .map((cell) => '"' + cell.replaceAll('"', '""') + '"')
          .join(',');
        expect(
          response.text.startsWith('\uFEFF' + header + '\r\n' + prefix + ','),
        ).toBe(true);
        expect(response.text.endsWith('","","","Not Checked In"\r\n')).toBe(
          true,
        );
      } finally {
        await set(baseline[field]);
      }
    }
  },
  15000,
);

it('TC-F08-19: separates issued tickets from confirmed revenue and an unpaid hold', async () => {
  const event = await db.event.create({
    data: {
      clubId: 'org_club_a',
      approvalUnitId: 'org_unit_a',
      title: 'F08 reference',
      description: 'F08',
      poster: '/test',
      status: 'PUBLISHED',
      capacity: 10,
      location: 'Hall',
      eventStart: new Date(Date.now() + 86400000),
      eventEnd: new Date(Date.now() + 90000000),
    },
  });
  const prefix = event.id + '-';
  const ids = { startsWith: prefix };
  const target = { ticketType: { eventId: event.id } };
  try {
    const types = [100000, 0, 50000];
    for (const [index, priceVnd] of types.entries()) {
      await db.ticketType.create({
        data: {
          id: prefix + index,
          eventId: event.id,
          name: 'Type ' + index,
          priceVnd,
          quantity: index === 0 ? 3 : 1,
          perAccountLimit: 1,
          salesStart: new Date(Date.now() - 3600000),
          salesEnd: new Date(Date.now() + 3600000),
        },
      });
    }
    for (let i = 0; i < 6; i++) {
      if (i === 5) {
        expect((await dashboard(event.id).expect(200)).body).toMatchObject({
          issued: 4,
          revenue: 350000,
          rate: 50,
        });
        await db.ticketType.update({
          where: { id: prefix + 2 },
          data: { quantity: 2 },
        });
      }
      const id = prefix + i;
      const type = i < 3 ? 0 : i === 3 ? 1 : 2;
      const ticketTypeId = prefix + type;
      const priceVnd = types[type];
      await db.user.create({
        data: {
          id,
          code: id,
          email: id + '@unievent.example',
          displayName: id,
          status: 'ACTIVE',
          emailVerifiedAt: new Date(),
        },
      });
      await db.reservation.create({
        data: {
          id,
          attendeeId: id,
          ticketTypeId,
          priceVnd,
          requestCode: id,
          invoiceCode: priceVnd ? id : null,
          expiresAt: priceVnd ? new Date(Date.now() + 900000) : null,
          status: priceVnd ? 'HOLDING' : 'ISSUED',
        },
      });
      await db.allocation.create({ data: { ticketTypeId, reservationId: id } });
      if (priceVnd && i !== 5) {
        await db.paymentReceipt.create({
          data: {
            id,
            reservationId: id,
            providerReference: id,
            invoiceCode: id,
            amountVnd: priceVnd,
            currency: 'VND',
            reconciliationStatus: 'MATCHED',
          },
        });
        await db.reservation.update({
          where: { id },
          data: {
            confirmingPaymentReceiptId: id,
            status: i === 4 ? 'CONFIRMED' : 'ISSUED',
          },
        });
      }
      if (i < 4)
        await db.ticket.create({
          data: {
            id,
            reservationId: id,
            attendance:
              i < 2 ? { create: { checkedInAt: new Date() } } : undefined,
          },
        });
    }
    expect((await dashboard(event.id).expect(200)).body).toMatchObject({
      issued: 4,
      revenue: 350000,
      rate: 50,
    });
  } finally {
    await db.attendanceRecord.deleteMany({ where: { ticketId: ids } });
    await db.ticket.deleteMany({ where: { id: ids } });
    await db.allocation.deleteMany({ where: target });
    // Remove both sides in one statement. Confirming links cannot be edited.
    await db.$executeRaw`WITH removed AS (
        DELETE FROM payment_receipts WHERE id LIKE ${prefix + '%'}
      ) DELETE FROM reservations WHERE id LIKE ${prefix + '%'}`;
    await db.user.deleteMany({ where: { id: ids } });
    await db.ticketType.deleteMany({ where: { eventId: event.id } });
    await db.event.delete({ where: { id: event.id } });
  }
}, 15000);

it('TC-F08-20: counts only BR-20 eligible confirming receipts in revenue', async () => {
  const event = await db.event.create({
    data: {
      clubId: 'org_club_a',
      approvalUnitId: 'org_unit_a',
      title: 'F08 BR-20 gross',
      description: 'F08',
      poster: '/test',
      status: 'PUBLISHED',
      capacity: 10,
      location: 'Hall',
      eventStart: new Date(Date.now() + 86400000),
      eventEnd: new Date(Date.now() + 90000000),
    },
  });
  const prefix = event.id + '-';
  const ids = { startsWith: prefix };
  const target = { ticketType: { eventId: event.id } };
  const priceVnd = 100000;
  const evidences = [
    { rule: 'R11_CONFIRMING', br20Evidence: { verdict: 'BEFORE_EXPIRY' } },
    {
      rule: 'R11_PENDING_COMMIT_TIME_EVIDENCE',
      br20Evidence: { verdict: 'PENDING_COMMIT_TIME_EVIDENCE' },
    },
    { rule: 'R11_CONFIRMING' },
  ];
  try {
    await db.ticketType.create({
      data: {
        id: prefix + 'type',
        eventId: event.id,
        name: 'Paid',
        priceVnd,
        quantity: evidences.length,
        perAccountLimit: 1,
        salesStart: new Date(Date.now() - 3600000),
        salesEnd: new Date(Date.now() + 3600000),
      },
    });
    for (const [i, evidence] of evidences.entries()) {
      const id = prefix + i;
      await db.user.create({
        data: {
          id,
          code: id,
          email: id + '@unievent.example',
          displayName: id,
          status: 'ACTIVE',
          emailVerifiedAt: new Date(),
        },
      });
      await db.reservation.create({
        data: {
          id,
          attendeeId: id,
          ticketTypeId: prefix + 'type',
          priceVnd,
          requestCode: id,
          invoiceCode: id,
          expiresAt: new Date(Date.now() + 900000),
          status: 'HOLDING',
        },
      });
      await db.allocation.create({
        data: { ticketTypeId: prefix + 'type', reservationId: id },
      });
      await db.paymentReceipt.create({
        data: {
          id,
          reservationId: id,
          providerReference: id,
          invoiceCode: id,
          amountVnd: priceVnd,
          currency: 'VND',
          reconciliationStatus: 'MATCHED',
          evidence,
        },
      });
      await db.reservation.update({
        where: { id },
        data: { confirmingPaymentReceiptId: id, status: 'CONFIRMED' },
      });
    }
    // Only the BEFORE_EXPIRY receipt counts; pending and in-flight receipts add 0 VND.
    expect((await dashboard(event.id).expect(200)).body).toMatchObject({
      issued: 0,
      revenue: priceVnd,
    });
  } finally {
    await db.allocation.deleteMany({ where: target });
    await db.$executeRaw`WITH removed AS (
        DELETE FROM payment_receipts WHERE id LIKE ${prefix + '%'}
      ) DELETE FROM reservations WHERE id LIKE ${prefix + '%'}`;
    await db.user.deleteMany({ where: { id: ids } });
    await db.ticketType.deleteMany({ where: { eventId: event.id } });
    await db.event.delete({ where: { id: event.id } });
  }
}, 15000);

async function withFreeTickets(
  title: string,
  count: number,
  run: (eventId: string, prefix: string) => Promise<void>,
) {
  const event = await db.event.create({
    data: {
      clubId: 'org_club_a',
      approvalUnitId: 'org_unit_a',
      title,
      description: 'F08',
      poster: '/test',
      status: 'PUBLISHED',
      capacity: count,
      location: 'Hall',
      eventStart: new Date(Date.now() + 86400000),
      eventEnd: new Date(Date.now() + 90000000),
    },
  });
  const prefix = event.id + '-';
  const ids = { startsWith: prefix };
  const ticketTypeId = prefix + 'free';
  try {
    await db.ticketType.create({
      data: {
        id: ticketTypeId,
        eventId: event.id,
        name: 'Free',
        priceVnd: 0,
        quantity: count,
        perAccountLimit: 1,
        salesStart: new Date(Date.now() - 3600000),
        salesEnd: new Date(Date.now() + 3600000),
      },
    });
    for (let i = 0; i < count; i++) {
      const id = prefix + i;
      await db.user.create({
        data: {
          id,
          code: id,
          email: id + '@unievent.example',
          displayName: id,
          status: 'ACTIVE',
          emailVerifiedAt: new Date(),
        },
      });
      await db.reservation.create({
        data: {
          id,
          attendeeId: id,
          ticketTypeId,
          priceVnd: 0,
          requestCode: id,
          status: 'ISSUED',
        },
      });
      await db.allocation.create({ data: { ticketTypeId, reservationId: id } });
      await db.ticket.create({ data: { id, reservationId: id } });
    }
    await run(event.id, prefix);
  } finally {
    await db.attendanceRecord.deleteMany({ where: { ticketId: ids } });
    await db.ticket.deleteMany({ where: { id: ids } });
    await db.allocation.deleteMany({ where: { ticketTypeId } });
    await db.reservation.deleteMany({ where: { id: ids } });
    await db.user.deleteMany({ where: { id: ids } });
    await db.ticketType.deleteMany({ where: { eventId: event.id } });
    await db.event.delete({ where: { id: event.id } });
  }
}

it('exports persisted email prefix candidates as safe text', async () => {
  await withFreeTickets('F08 email prefixes', 1, async (eventId, prefix) => {
    const id = prefix + '0';
    const baseEmail = `csv-${randomUUID().slice(0, 8)}@student.hcmus.edu.vn`;
    const candidates = [
      '+' + baseEmail,
      '-' + baseEmail,
      '=' + baseEmail,
      baseEmail,
    ];
    for (const email of candidates) {
      await db.user.update({ where: { id }, data: { email } });
      const before = await auditCount();
      atFirstWrite = undefined;
      const response = await csv(eventId).expect(200);
      expect(await firstWriteCount()).toBe(before + 1);
      const expectedEmail = /^[=+-]/.test(email) ? "'" + email : email;
      expect(response.text).toContain(',"' + expectedEmail + '","FREE",');
    }
  });
});

// API-only regression. TC-F08-06 also needs commit-to-render evidence on E1.
it('returns 20 consecutive committed changes through the dashboard API', async () => {
  await withFreeTickets('F08 20 updates', 20, async (eventId, prefix) => {
    const elapsedMs: number[] = [];
    for (let i = 0; i < 20; i++) {
      await db.attendanceRecord.create({
        data: { ticketId: prefix + i, checkedInAt: new Date() },
      });
      const committedAt = performance.now();
      const res = await dashboard(eventId).expect(200);
      elapsedMs.push(performance.now() - committedAt);
      expect(res.body).toMatchObject({
        issued: 20,
        revenue: 0,
        rate: Math.round(((i + 1) * 1000) / 20) / 10,
      });
    }
    expect(elapsedMs).toHaveLength(20);
    expect(elapsedMs.every((ms) => ms <= 5000)).toBe(true);
  });
}, 20000);
