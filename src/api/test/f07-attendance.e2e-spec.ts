import { randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import {
  EventStatus,
  ReservationStatus,
  Role,
  ScopeType,
  UserStatus,
} from '../generated/prisma/client.js';
import { AppModule } from '../src/app.module.js';
import { AttendanceService } from '../src/attendance/attendance.service.js';
import { configureApp } from '../src/configure-app.js';
import { ClockService } from '../src/events/clock.service.js';
import { TX_HOOK, type TxHook } from '../src/events/tx-hook.js';
import { PrismaService } from '../src/prisma.service.js';

const WEB_ORIGIN = 'http://localhost:3000';

class ControllableClock extends ClockService {
  fixedNow: Date | null = null;

  override now(): Date {
    return this.fixedNow ? new Date(this.fixedNow.getTime()) : new Date();
  }
}

describe('F07 QR Check-in and Check-out Scanner (e2e — TC-F07-01 to TC-F07-13)', () => {
  let app: INestApplication<App>;
  let prisma: PrismaService;
  let attendanceService: AttendanceService;
  const clock = new ControllableClock();
  let txHookImpl: TxHook['onAfterLock'];

  const txHook: TxHook = {
    async onAfterLock(operation, targetId, tx) {
      if (txHookImpl) {
        await txHookImpl(operation, targetId, tx);
      }
    },
  };

  const client = () => request(app.getHttpServer());

  async function signIn(userCode: string): Promise<string> {
    const res = await client()
      .post('/api/dev/login')
      .set('Origin', WEB_ORIGIN)
      .send({ userCode })
      .expect(204);
    const cookies = res.headers['set-cookie'];
    if (!Array.isArray(cookies) || typeof cookies[0] !== 'string') {
      throw new Error('Expected session cookie');
    }
    return cookies[0].split(';')[0];
  }

  async function createIsolatedTicketFixture(options?: {
    withEmptyAttendanceRow?: boolean;
    checkedInAt?: Date | null;
    checkedOutAt?: Date | null;
    eventStart?: Date;
    eventEnd?: Date;
  }) {
    const suffix = randomUUID().slice(0, 8);
    const eventId = `evt_f07_${suffix}`;
    const ticketTypeId = `tt_f07_${suffix}`;
    const reservationId = `res_f07_${suffix}`;
    const ticketId = `tkt_f07_${suffix}`;
    const checkerA = `usr_chk_a_${suffix}`;
    const checkerB = `usr_chk_b_${suffix}`;
    const eventStart =
      options?.eventStart ?? new Date('2026-12-20T09:00:00.000Z');
    const eventEnd = options?.eventEnd ?? new Date('2026-12-20T12:00:00.000Z');

    await prisma.event.create({
      data: {
        id: eventId,
        clubId: 'org_club_a',
        approvalUnitId: 'org_unit_a',
        title: `F07 Scanner Event ${suffix}`,
        description: 'Isolated F07 test fixture',
        eventStart,
        eventEnd,
        location: 'Gate A',
        capacity: 50,
        poster: '/fixtures/event-poster.png',
        status: EventStatus.PUBLISHED,
      },
    });

    await prisma.ticketType.create({
      data: {
        id: ticketTypeId,
        eventId,
        name: 'Free Pass',
        priceVnd: 0,
        quantity: 10,
        perAccountLimit: 5,
        salesStart: new Date(eventStart.getTime() - 48 * 3_600_000),
        salesEnd: eventStart,
      },
    });

    await prisma.reservation.create({
      data: {
        id: reservationId,
        attendeeId: 'usr_attendee',
        ticketTypeId,
        status: ReservationStatus.ISSUED,
        priceVnd: 0,
        requestCode: `req_f07_${suffix}`,
      },
    });

    await prisma.allocation.create({
      data: {
        id: `alloc_f07_${suffix}`,
        ticketTypeId,
        reservationId,
      },
    });

    await prisma.ticket.create({
      data: {
        id: ticketId,
        reservationId,
        issuedAt: new Date(eventStart.getTime() - 24 * 3_600_000),
      },
    });

    if (
      options?.withEmptyAttendanceRow ||
      options?.checkedInAt ||
      options?.checkedOutAt
    ) {
      await prisma.attendanceRecord.create({
        data: {
          ticketId,
          checkedInAt: options.checkedInAt ?? null,
          checkedOutAt: options.checkedOutAt ?? null,
        },
      });
    }

    for (const code of [checkerA, checkerB]) {
      await prisma.user.create({
        data: {
          id: code,
          code,
          displayName: `Checker ${code}`,
          email: `${code}@unievent.example`,
          status: UserStatus.ACTIVE,
          emailVerifiedAt: new Date(),
          roleAssignments: {
            create: [
              {
                role: Role.CHECKER,
                scopeType: ScopeType.EVENT,
                scopeId: eventId,
              },
            ],
          },
        },
      });
    }

    return {
      eventId,
      ticketTypeId,
      reservationId,
      ticketId,
      checkerA,
      checkerB,
      eventStart,
      eventEnd,
      qrToken: attendanceService.signTicketQr(ticketId, eventId),
    };
  }

  async function cleanupFixture(f: {
    eventId: string;
    ticketTypeId: string;
    reservationId: string;
    ticketId: string;
    checkerA: string;
    checkerB: string;
  }) {
    await prisma.attendanceRecord.deleteMany({
      where: { ticketId: f.ticketId },
    });
    await prisma.ticket.deleteMany({ where: { id: f.ticketId } });
    await prisma.allocation.deleteMany({
      where: { ticketTypeId: f.ticketTypeId },
    });
    await prisma.reservation.deleteMany({ where: { id: f.reservationId } });
    await prisma.ticketType.deleteMany({ where: { id: f.ticketTypeId } });
    await prisma.roleAssignment.deleteMany({
      where: { userId: { in: [f.checkerA, f.checkerB] } },
    });
    await prisma.session.deleteMany({
      where: { userId: { in: [f.checkerA, f.checkerB] } },
    });
    await prisma.user.deleteMany({
      where: { id: { in: [f.checkerA, f.checkerB] } },
    });
    await prisma.event.deleteMany({ where: { id: f.eventId } });
  }

  beforeAll(async () => {
    const module = await Test.createTestingModule({
      imports: [AppModule],
    })
      .overrideProvider(ClockService)
      .useValue(clock)
      .overrideProvider(TX_HOOK)
      .useValue(txHook)
      .compile();

    app = module.createNestApplication();
    configureApp(app);
    await app.init();
    prisma = app.get(PrismaService);
    attendanceService = app.get(AttendanceService);
  });

  beforeEach(() => {
    vi.stubEnv('DEV_LOGIN_ENABLED', 'true');
    clock.fixedNow = null;
    txHookImpl = undefined;
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    clock.fixedNow = null;
    txHookImpl = undefined;
  });

  afterAll(async () => {
    await app?.close();
  });

  it('TC-F07-01 & TC-F07-06: completes NOT_CHECKED_IN -> CHECKED_IN -> CHECKED_OUT for both absent-row and empty-row fixtures and rejects check-out before check-in', async () => {
    const tCheckIn = new Date('2026-12-20T09:15:00.000Z');
    const tCheckOut = new Date('2026-12-20T11:30:00.000Z');

    // Variant 1: standard ticket starting with NO AttendanceRecord row
    const noRow = await createIsolatedTicketFixture({
      withEmptyAttendanceRow: false,
    });
    // Variant 2: compatibility ticket starting with an empty AttendanceRecord row (like tkt_issued_free)
    const emptyRow = await createIsolatedTicketFixture({
      withEmptyAttendanceRow: true,
    });

    try {
      const cookieA = await signIn(noRow.checkerA);

      // Verify GET /api/attendance/events and GET /api/attendance/events/:eventId return 200 with accurate initial counts
      const listBefore = await client()
        .get('/api/attendance/events')
        .set('Cookie', cookieA)
        .expect(200);
      expect(listBefore.body.events).toEqual([
        expect.objectContaining({
          id: noRow.eventId,
          clubName: expect.any(String),
          location: 'Gate A',
          status: EventStatus.PUBLISHED,
          counts: {
            issuedTickets: 1,
            checkedInTickets: 0,
            checkedOutTickets: 0,
          },
        }),
      ]);

      const detailBefore = await client()
        .get(`/api/attendance/events/${noRow.eventId}`)
        .set('Cookie', cookieA)
        .expect(200);
      expect(detailBefore.body.event.counts).toEqual({
        issuedTickets: 1,
        checkedInTickets: 0,
        checkedOutTickets: 0,
      });

      // TC-F07-06: check-out before check-in -> INVALID with zero DB write
      clock.fixedNow = tCheckIn;
      const earlyOut = await client()
        .post(`/api/attendance/events/${noRow.eventId}/scan`)
        .set('Cookie', cookieA)
        .set('Origin', WEB_ORIGIN)
        .send({
          operation: 'CHECK_OUT',
          qrPayload: noRow.qrToken,
          scanId: 'scan-early-out',
        })
        .expect(200);
      expect(earlyOut.body.outcome).toBe('INVALID');
      expect(earlyOut.body.reason).toBe('NOT_CHECKED_IN_YET');
      expect(earlyOut.body.recordedAt).toBeNull();
      expect(
        await prisma.attendanceRecord.findUnique({
          where: { ticketId: noRow.ticketId },
        }),
      ).toBeNull();

      // Check-in creates AttendanceRecord
      const checkInRes = await client()
        .post(`/api/attendance/events/${noRow.eventId}/scan`)
        .set('Cookie', cookieA)
        .set('Origin', WEB_ORIGIN)
        .send({
          operation: 'CHECK_IN',
          qrPayload: noRow.qrToken,
          scanId: 'scan-in-1',
        })
        .expect(200);
      expect(checkInRes.body.outcome).toBe('VALID');
      expect(checkInRes.body.state).toBe('CHECKED_IN');
      expect(checkInRes.body.recordedAt).toBe(tCheckIn.toISOString());
      expect(checkInRes.body.scanId).toBe('scan-in-1');

      const detailAfterIn = await client()
        .get(`/api/attendance/events/${noRow.eventId}`)
        .set('Cookie', cookieA)
        .expect(200);
      expect(detailAfterIn.body.event.counts).toEqual({
        issuedTickets: 1,
        checkedInTickets: 1,
        checkedOutTickets: 0,
      });

      // Check-out preserves original checkInAt and writes checkOutAt
      clock.fixedNow = tCheckOut;
      const checkOutRes = await client()
        .post(`/api/attendance/events/${noRow.eventId}/scan`)
        .set('Cookie', cookieA)
        .set('Origin', WEB_ORIGIN)
        .send({
          operation: 'CHECK_OUT',
          qrPayload: noRow.qrToken,
          scanId: 'scan-out-1',
        })
        .expect(200);
      expect(checkOutRes.body.outcome).toBe('VALID');
      expect(checkOutRes.body.state).toBe('CHECKED_OUT');
      expect(checkOutRes.body.checkedInAt).toBe(tCheckIn.toISOString());
      expect(checkOutRes.body.checkedOutAt).toBe(tCheckOut.toISOString());

      const listAfterOut = await client()
        .get('/api/attendance/events')
        .set('Cookie', cookieA)
        .expect(200);
      expect(listAfterOut.body.events[0].counts).toEqual({
        issuedTickets: 1,
        checkedInTickets: 1,
        checkedOutTickets: 1,
      });

      // Compatibility empty-row fixture
      const cookieEmpty = await signIn(emptyRow.checkerA);
      clock.fixedNow = tCheckIn;
      const compatIn = await client()
        .post(`/api/attendance/events/${emptyRow.eventId}/scan`)
        .set('Cookie', cookieEmpty)
        .set('Origin', WEB_ORIGIN)
        .send({ operation: 'CHECK_IN', qrPayload: emptyRow.qrToken })
        .expect(200);
      expect(compatIn.body.outcome).toBe('VALID');
      expect(compatIn.body.state).toBe('CHECKED_IN');
      expect(compatIn.body.checkedInAt).toBe(tCheckIn.toISOString());
    } finally {
      await cleanupFixture(noRow);
      await cleanupFixture(emptyRow);
    }
  });

  it('TC-F07-02, TC-F07-07 & TC-F07-08: handles repeated scans, re-entry denial, wrong Event, tampered/unsigned QR, and unknown Ticket ID without mutating attendance', async () => {
    const cookie = await signIn('usr_checker_evt');

    // 1. Repeat check-in on tkt_checked_in -> ALREADY_USED with original checkInAt
    const checkedInToken = attendanceService.signTicketQr(
      'tkt_checked_in',
      'evt_published_paid',
    );
    const repeatIn = await client()
      .post('/api/attendance/events/evt_published_paid/scan')
      .set('Cookie', cookie)
      .set('Origin', WEB_ORIGIN)
      .send({ operation: 'CHECK_IN', qrPayload: checkedInToken })
      .expect(200);
    expect(repeatIn.body.outcome).toBe('ALREADY_USED');
    expect(repeatIn.body.recordedAt).toBeTruthy();

    // 2. Repeat check-out & re-entry check-in on tkt_checked_out -> ALREADY_USED
    const checkedOutToken = attendanceService.signTicketQr(
      'tkt_checked_out',
      'evt_published_paid',
    );
    const repeatOut = await client()
      .post('/api/attendance/events/evt_published_paid/scan')
      .set('Cookie', cookie)
      .set('Origin', WEB_ORIGIN)
      .send({ operation: 'CHECK_OUT', qrPayload: checkedOutToken })
      .expect(200);
    expect(repeatOut.body.outcome).toBe('ALREADY_USED');
    expect(repeatOut.body.recordedAt).toBe(repeatOut.body.checkedOutAt);

    const reentryIn = await client()
      .post('/api/attendance/events/evt_published_paid/scan')
      .set('Cookie', cookie)
      .set('Origin', WEB_ORIGIN)
      .send({ operation: 'CHECK_IN', qrPayload: checkedOutToken })
      .expect(200);
    expect(reentryIn.body.outcome).toBe('ALREADY_USED');
    expect(reentryIn.body.reason).toBe('REENTRY_NOT_ALLOWED');
    expect(reentryIn.body.recordedAt).toBe(reentryIn.body.checkedInAt);

    // 3. Wrong Event: tkt_issued_free scanned under evt_published_paid -> INVALID
    const freeToken = attendanceService.signTicketQr(
      'tkt_issued_free',
      'evt_published_free',
    );
    const wrongEvent = await client()
      .post('/api/attendance/events/evt_published_paid/scan')
      .set('Cookie', cookie)
      .set('Origin', WEB_ORIGIN)
      .send({ operation: 'CHECK_IN', qrPayload: freeToken })
      .expect(200);
    expect(wrongEvent.body.outcome).toBe('INVALID');
    expect(wrongEvent.body.reason).toBe('WRONG_EVENT');

    // 4. TC-F07-07: Tampered signature and unsigned payload on both operations -> INVALID
    const tampered = `${checkedInToken.slice(0, -4)}XXXX`;
    const unsigned = 'UE1.tkt_issued_unchecked.evt_published_paid';
    for (const op of ['CHECK_IN', 'CHECK_OUT'] as const) {
      for (const badPayload of [tampered, unsigned]) {
        const res = await client()
          .post('/api/attendance/events/evt_published_paid/scan')
          .set('Cookie', cookie)
          .set('Origin', WEB_ORIGIN)
          .send({ operation: op, qrPayload: badPayload })
          .expect(200);
        expect(res.body.outcome).toBe('INVALID');
        expect(res.body.reason).toBe('INVALID_QR_SIGNATURE');
      }
    }

    // 5. TC-F07-08: Well-signed unknown Ticket ID -> INVALID
    const unknownToken = attendanceService.signTicketQr(
      'tkt_absent_from_db_999',
      'evt_published_paid',
    );
    const unknownRes = await client()
      .post('/api/attendance/events/evt_published_paid/scan')
      .set('Cookie', cookie)
      .set('Origin', WEB_ORIGIN)
      .send({ operation: 'CHECK_IN', qrPayload: unknownToken })
      .expect(200);
    expect(unknownRes.body.outcome).toBe('INVALID');
    expect(unknownRes.body.reason).toBe('TICKET_NOT_FOUND');
  });

  it('TC-F07-04 & TC-F07-05: enforces current Event-scoped Checker authority (incl. live revocation) and allows check-in before, during and after Event time', async () => {
    const f1 = await createIsolatedTicketFixture();
    const f2 = await createIsolatedTicketFixture();
    try {
      // Grant checkerA an independent assignment to f2 as well
      await prisma.roleAssignment.create({
        data: {
          userId: f1.checkerA,
          role: Role.CHECKER,
          scopeType: ScopeType.EVENT,
          scopeId: f2.eventId,
        },
      });

      // Guest -> 401
      await client()
        .post(`/api/attendance/events/${f1.eventId}/scan`)
        .set('Origin', WEB_ORIGIN)
        .send({ operation: 'CHECK_IN', qrPayload: f1.qrToken })
        .expect(401);

      // Attendee -> 403
      const attendeeCookie = await signIn('usr_attendee');
      await client()
        .post(`/api/attendance/events/${f1.eventId}/scan`)
        .set('Cookie', attendeeCookie)
        .set('Origin', WEB_ORIGIN)
        .send({ operation: 'CHECK_IN', qrPayload: f1.qrToken })
        .expect(403);

      // Checker assigned to another Event -> 403 on both scanner view and direct scan
      const otherCheckerCookie = await signIn('usr_checker_other_evt');
      await client()
        .get(`/api/attendance/events/${f1.eventId}`)
        .set('Cookie', otherCheckerCookie)
        .expect(403);
      await client()
        .post(`/api/attendance/events/${f1.eventId}/scan`)
        .set('Cookie', otherCheckerCookie)
        .set('Origin', WEB_ORIGIN)
        .send({ operation: 'CHECK_IN', qrPayload: f1.qrToken })
        .expect(403);

      const checkerCookie = await signIn(f1.checkerA);

      // Missing Origin -> 403
      await client()
        .post(`/api/attendance/events/${f1.eventId}/scan`)
        .set('Cookie', checkerCookie)
        .send({ operation: 'CHECK_IN', qrPayload: f1.qrToken })
        .expect(403);

      // TC-F07-05: check-in BEFORE Event start succeeds (BR-21 has no time-only rejection)
      clock.fixedNow = new Date(f1.eventStart.getTime() - 60_000);
      const beforeStart = await client()
        .post(`/api/attendance/events/${f1.eventId}/scan`)
        .set('Cookie', checkerCookie)
        .set('Origin', WEB_ORIGIN)
        .send({ operation: 'CHECK_IN', qrPayload: f1.qrToken })
        .expect(200);
      expect(beforeStart.body.outcome).toBe('VALID');

      // Revoke checkerA's assignment to f1 ONLY -> next request on f1 returns 403, while f2 still works AFTER Event end!
      await prisma.roleAssignment.updateMany({
        where: {
          userId: f1.checkerA,
          role: Role.CHECKER,
          scopeId: f1.eventId,
        },
        data: { revokedAt: new Date() },
      });

      await client()
        .post(`/api/attendance/events/${f1.eventId}/scan`)
        .set('Cookie', checkerCookie)
        .set('Origin', WEB_ORIGIN)
        .send({ operation: 'CHECK_OUT', qrPayload: f1.qrToken })
        .expect(403);

      // Independent assignment to f2 remains usable even AFTER f2.eventEnd (TC-F07-04 + TC-F07-05)
      clock.fixedNow = new Date(f2.eventEnd.getTime() + 60_000);
      const afterEnd = await client()
        .post(`/api/attendance/events/${f2.eventId}/scan`)
        .set('Cookie', checkerCookie)
        .set('Origin', WEB_ORIGIN)
        .send({ operation: 'CHECK_IN', qrPayload: f2.qrToken })
        .expect(200);
      expect(afterEnd.body.outcome).toBe('VALID');
    } finally {
      await cleanupFixture(f1);
      await cleanupFixture(f2);
    }
  });

  it('TC-F07-05: accepts check-in across all 7 Event clock boundary points (F07.md)', async () => {
    const startMs = new Date('2026-12-20T09:00:00.000Z').getTime();
    const endMs = new Date('2026-12-20T12:00:00.000Z').getTime();
    const midMs = Math.floor((startMs + endMs) / 2);
    const boundaryPoints = [
      startMs - 1,
      startMs,
      startMs + 1,
      midMs,
      endMs - 1,
      endMs,
      endMs + 1,
    ];

    for (const pointMs of boundaryPoints) {
      const f = await createIsolatedTicketFixture({
        eventStart: new Date(startMs),
        eventEnd: new Date(endMs),
      });
      try {
        const cookie = await signIn(f.checkerA);
        clock.fixedNow = new Date(pointMs);
        const res = await client()
          .post(`/api/attendance/events/${f.eventId}/scan`)
          .set('Cookie', cookie)
          .set('Origin', WEB_ORIGIN)
          .send({ operation: 'CHECK_IN', qrPayload: f.qrToken })
          .expect(200);
        expect(res.body.outcome).toBe('VALID');
        expect(res.body.recordedAt).toBe(new Date(pointMs).toISOString());
      } finally {
        await cleanupFixture(f);
      }
    }
  }, 20_000);

  it('TC-F07-09 & TC-F07-10: serializes concurrent check-in and concurrent check-out across two Checker sessions in both lock orders with zero 500s', async () => {
    async function runConcurrentPair(
      ticketId: string,
      reqFirst: () => Promise<request.Response>,
      reqSecond: () => Promise<request.Response>,
    ) {
      let firstEntered!: () => void;
      let releaseFirst!: () => void;
      const enteredPromise = new Promise<void>((resolve) => {
        firstEntered = resolve;
      });
      const releasePromise = new Promise<void>((resolve) => {
        releaseFirst = resolve;
      });
      let lockCalls = 0;

      txHookImpl = async (op, targetId) => {
        if (op !== 'scanTicket' || targetId !== ticketId) return;
        lockCalls += 1;
        if (lockCalls === 1) {
          firstEntered();
          await releasePromise;
        }
      };

      const p1 = Promise.resolve(reqFirst());
      await enteredPromise;
      const p2 = Promise.resolve(reqSecond());
      await new Promise((resolve) => setTimeout(resolve, 120));
      releaseFirst();

      const [r1, r2] = await Promise.all([p1, p2]);
      expect(lockCalls).toBe(2);
      return [r1, r2] as const;
    }

    // TC-F07-09: two concurrent check-ins on fresh no-row ticket (both lock orders)
    for (const reverseOrder of [false, true]) {
      const f = await createIsolatedTicketFixture({
        withEmptyAttendanceRow: false,
      });
      try {
        const cookieA = await signIn(f.checkerA);
        const cookieB = await signIn(f.checkerB);
        const firstCookie = reverseOrder ? cookieB : cookieA;
        const secondCookie = reverseOrder ? cookieA : cookieB;

        const [res1, res2] = await runConcurrentPair(
          f.ticketId,
          () =>
            client()
              .post(`/api/attendance/events/${f.eventId}/scan`)
              .set('Cookie', firstCookie)
              .set('Origin', WEB_ORIGIN)
              .send({
                operation: 'CHECK_IN',
                qrPayload: f.qrToken,
                scanId: 'race-in-1',
              }),
          () =>
            client()
              .post(`/api/attendance/events/${f.eventId}/scan`)
              .set('Cookie', secondCookie)
              .set('Origin', WEB_ORIGIN)
              .send({
                operation: 'CHECK_IN',
                qrPayload: f.qrToken,
                scanId: 'race-in-2',
              }),
        );

        expect(res1.status).toBe(200);
        expect(res2.status).toBe(200);
        expect(res1.body.outcome).toBe('VALID');
        expect(res2.body.outcome).toBe('ALREADY_USED');
        expect(res2.body.recordedAt).toBe(res1.body.recordedAt);

        const rows = await prisma.attendanceRecord.findMany({
          where: { ticketId: f.ticketId },
        });
        expect(rows).toHaveLength(1);
        expect(rows[0].checkedInAt?.toISOString()).toBe(res1.body.recordedAt);
      } finally {
        await cleanupFixture(f);
      }
    }

    // TC-F07-10: two concurrent check-outs on checked-in ticket in BOTH lock orders preserving original checkedInAt
    const originalIn = new Date('2026-12-20T09:10:00.000Z');
    for (const reverseOrder of [false, true]) {
      const fOut = await createIsolatedTicketFixture({
        checkedInAt: originalIn,
        checkedOutAt: null,
      });
      try {
        const cookieA = await signIn(fOut.checkerA);
        const cookieB = await signIn(fOut.checkerB);
        const firstCookie = reverseOrder ? cookieB : cookieA;
        const secondCookie = reverseOrder ? cookieA : cookieB;
        clock.fixedNow = new Date('2026-12-20T11:20:00.000Z');

        const [res1, res2] = await runConcurrentPair(
          fOut.ticketId,
          () =>
            client()
              .post(`/api/attendance/events/${fOut.eventId}/scan`)
              .set('Cookie', firstCookie)
              .set('Origin', WEB_ORIGIN)
              .send({ operation: 'CHECK_OUT', qrPayload: fOut.qrToken }),
          () =>
            client()
              .post(`/api/attendance/events/${fOut.eventId}/scan`)
              .set('Cookie', secondCookie)
              .set('Origin', WEB_ORIGIN)
              .send({ operation: 'CHECK_OUT', qrPayload: fOut.qrToken }),
        );

        expect(res1.status).toBe(200);
        expect(res2.status).toBe(200);
        expect(res1.body.outcome).toBe('VALID');
        expect(res2.body.outcome).toBe('ALREADY_USED');
        expect(res1.body.checkedInAt).toBe(originalIn.toISOString());
        expect(res2.body.checkedInAt).toBe(originalIn.toISOString());
        expect(res2.body.recordedAt).toBe(res1.body.recordedAt);
      } finally {
        await cleanupFixture(fOut);
      }
    }
  }, 25_000);

  it('TC-F07-12, TC-F07-13 & DB constraint: rolls back cleanly on pre-commit fault, reconciles durable state read-only, and enforces checkout >= checkin in PostgreSQL', async () => {
    const tIn = new Date('2026-12-20T09:30:00.000Z');
    const f = await createIsolatedTicketFixture({
      withEmptyAttendanceRow: false,
    });
    const fOut = await createIsolatedTicketFixture({
      checkedInAt: tIn,
      checkedOutAt: null,
    });
    try {
      const cookie = await signIn(f.checkerA);
      clock.fixedNow = tIn;

      // TC-F07-12: pre-commit fault injection rolls back AttendanceRecord creation
      txHookImpl = (op) => {
        if (op === 'beforeScanCommit') {
          return Promise.reject(new Error('Simulated DB write failure'));
        }
        return Promise.resolve();
      };

      await client()
        .post(`/api/attendance/events/${f.eventId}/scan`)
        .set('Cookie', cookie)
        .set('Origin', WEB_ORIGIN)
        .send({ operation: 'CHECK_IN', qrPayload: f.qrToken })
        .expect(500);

      expect(
        await prisma.attendanceRecord.findUnique({
          where: { ticketId: f.ticketId },
        }),
      ).toBeNull();

      // Clear fault -> retry succeeds cleanly
      txHookImpl = undefined;
      const ok = await client()
        .post(`/api/attendance/events/${f.eventId}/scan`)
        .set('Cookie', cookie)
        .set('Origin', WEB_ORIGIN)
        .send({ operation: 'CHECK_IN', qrPayload: f.qrToken })
        .expect(200);
      expect(ok.body.outcome).toBe('VALID');

      // TC-F07-13 Variant A (CHECK_IN on independent fixture f): read-only reconcile reports committed CHECKED_IN + checkedInAt,
      // and an intentional repeat CHECK_IN scan afterwards returns ALREADY_USED preserving original checkedInAt
      const reconciledIn = await client()
        .post(`/api/attendance/events/${f.eventId}/reconcile`)
        .set('Cookie', cookie)
        .set('Origin', WEB_ORIGIN)
        .send({ qrPayload: f.qrToken })
        .expect(200);
      expect(reconciledIn.body).toMatchObject({
        eventId: f.eventId,
        ticketId: f.ticketId,
        validSignature: true,
        belongsToEvent: true,
        state: 'CHECKED_IN',
        checkedInAt: tIn.toISOString(),
        checkedOutAt: null,
      });

      clock.fixedNow = new Date(tIn.getTime() + 60_000);
      const repeatAfterInReconcile = await client()
        .post(`/api/attendance/events/${f.eventId}/scan`)
        .set('Cookie', cookie)
        .set('Origin', WEB_ORIGIN)
        .send({ operation: 'CHECK_IN', qrPayload: f.qrToken })
        .expect(200);
      expect(repeatAfterInReconcile.body.outcome).toBe('ALREADY_USED');
      expect(repeatAfterInReconcile.body.recordedAt).toBe(tIn.toISOString());

      // TC-F07-13 Variant B (CHECK_OUT on independent fixture fOut): commit check-out, reconcile read-only, then repeat CHECK_OUT -> ALREADY_USED
      const cookieOut = await signIn(fOut.checkerA);
      const tOut = new Date('2026-12-20T11:15:00.000Z');
      clock.fixedNow = tOut;
      const outOk = await client()
        .post(`/api/attendance/events/${fOut.eventId}/scan`)
        .set('Cookie', cookieOut)
        .set('Origin', WEB_ORIGIN)
        .send({ operation: 'CHECK_OUT', qrPayload: fOut.qrToken })
        .expect(200);
      expect(outOk.body.outcome).toBe('VALID');

      const reconciledOut = await client()
        .post(`/api/attendance/events/${fOut.eventId}/reconcile`)
        .set('Cookie', cookieOut)
        .set('Origin', WEB_ORIGIN)
        .send({ qrPayload: fOut.qrToken })
        .expect(200);
      expect(reconciledOut.body).toMatchObject({
        eventId: fOut.eventId,
        ticketId: fOut.ticketId,
        validSignature: true,
        belongsToEvent: true,
        state: 'CHECKED_OUT',
        checkedInAt: tIn.toISOString(),
        checkedOutAt: tOut.toISOString(),
      });

      clock.fixedNow = new Date(tOut.getTime() + 60_000);
      const repeatAfterOutReconcile = await client()
        .post(`/api/attendance/events/${fOut.eventId}/scan`)
        .set('Cookie', cookieOut)
        .set('Origin', WEB_ORIGIN)
        .send({ operation: 'CHECK_OUT', qrPayload: fOut.qrToken })
        .expect(200);
      expect(repeatAfterOutReconcile.body.outcome).toBe('ALREADY_USED');
      expect(repeatAfterOutReconcile.body.recordedAt).toBe(tOut.toISOString());
      expect(repeatAfterOutReconcile.body.checkedInAt).toBe(tIn.toISOString());

      // Defensive DT-F07-01 check: non-ISSUED reservation status is rejected on both /scan and /reconcile
      await prisma.reservation.update({
        where: { id: f.reservationId },
        data: { status: ReservationStatus.CONFIRMED },
      });
      const nonIssuedScan = await client()
        .post(`/api/attendance/events/${f.eventId}/scan`)
        .set('Cookie', cookie)
        .set('Origin', WEB_ORIGIN)
        .send({ operation: 'CHECK_IN', qrPayload: f.qrToken })
        .expect(200);
      expect(nonIssuedScan.body.outcome).toBe('INVALID');
      expect(nonIssuedScan.body.reason).toBe('TICKET_NOT_FOUND');

      const nonIssuedReconcile = await client()
        .post(`/api/attendance/events/${f.eventId}/reconcile`)
        .set('Cookie', cookie)
        .set('Origin', WEB_ORIGIN)
        .send({ qrPayload: f.qrToken })
        .expect(200);
      expect(nonIssuedReconcile.body.belongsToEvent).toBe(false);
      expect(nonIssuedReconcile.body.state).toBeNull();

      await prisma.reservation.update({
        where: { id: f.reservationId },
        data: { status: ReservationStatus.ISSUED },
      });

      // DB CHECK constraint rejects checkedOutAt earlier than checkedInAt
      await expect(
        prisma.attendanceRecord.update({
          where: { ticketId: f.ticketId },
          data: { checkedOutAt: new Date(tIn.getTime() - 1_000) },
        }),
      ).rejects.toThrow('attendance_records_checkout_requires_checkin_check');
    } finally {
      await cleanupFixture(f);
      await cleanupFixture(fOut);
    }
  }, 20_000);
});
