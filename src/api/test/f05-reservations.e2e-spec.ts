import { randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import {
  EventStatus,
  ReservationStatus,
  Role,
  UserStatus,
} from '../generated/prisma/client.js';
import { AppModule } from '../src/app.module.js';
import { configureApp } from '../src/configure-app.js';
import { ClockService } from '../src/events/clock.service.js';
import { TX_HOOK, type TxHook } from '../src/events/tx-hook.js';
import { PrismaService } from '../src/prisma.service.js';
import { MockPaymentAdapter } from '../src/reservations/payment-provider.port.js';
import { verifyTicketQrToken } from '../src/reservations/reservation.rules.js';
import { ReservationsService } from '../src/reservations/reservations.service.js';

const WEB_ORIGIN = 'http://localhost:3000';

class ControllableClock extends ClockService {
  fixedNow: Date | null = null;

  override now(): Date {
    return this.fixedNow ? new Date(this.fixedNow.getTime()) : new Date();
  }
}

describe('F05 Ticket Reservation and SePay Checkout (e2e — TC-F05-01 to TC-F05-11)', () => {
  let app: INestApplication<App>;
  let prisma: PrismaService;
  let reservationsService: ReservationsService;
  let mockPayment: MockPaymentAdapter;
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

  async function createIsolatedTicketType(options?: {
    clubId?: string;
    status?: EventStatus;
    priceVnd?: number;
    quantity?: number;
    perAccountLimit?: number;
    salesStart?: Date;
    salesEnd?: Date;
    eventStart?: Date;
    eventEnd?: Date;
  }) {
    const baseMs = clock.now().getTime();
    const suffix = randomUUID().slice(0, 8);
    const eventId = `evt_f05_${suffix}`;
    const ticketTypeId = `tt_f05_${suffix}`;
    const quantity = options?.quantity ?? 10;
    const salesStart = options?.salesStart ?? new Date(baseMs - 3_600_000);
    const salesEnd = options?.salesEnd ?? new Date(baseMs + 24 * 3_600_000);
    const eventStart = options?.eventStart ?? new Date(baseMs + 48 * 3_600_000);
    const eventEnd =
      options?.eventEnd ?? new Date(eventStart.getTime() + 2 * 3_600_000);

    await prisma.event.create({
      data: {
        id: eventId,
        clubId: options?.clubId ?? 'org_club_a',
        approvalUnitId: 'org_unit_a',
        title: `F05 Test Event ${suffix}`,
        description: 'Isolated F05 test fixture',
        eventStart,
        eventEnd,
        location: 'Hall C',
        capacity: Math.max(quantity, 10),
        poster: '/fixtures/event-poster.png',
        status: options?.status ?? EventStatus.PUBLISHED,
      },
    });

    await prisma.ticketType.create({
      data: {
        id: ticketTypeId,
        eventId,
        name: options?.priceVnd === 0 ? 'Free Pass' : 'Paid Standard',
        priceVnd: options?.priceVnd ?? 50_000,
        quantity,
        perAccountLimit: options?.perAccountLimit ?? 5,
        salesStart,
        salesEnd,
      },
    });

    await prisma.allocation.createMany({
      data: Array.from({ length: quantity }, (_, i) => ({
        id: `alloc_${ticketTypeId}_${i + 1}`,
        ticketTypeId,
        reservationId: null,
      })),
    });

    return { eventId, ticketTypeId, salesStart, salesEnd, eventStart };
  }

  async function cleanupEvent(eventId: string) {
    const types = await prisma.ticketType.findMany({
      where: { eventId },
      select: { id: true },
    });
    const typeIds = types.map((t) => t.id);
    if (typeIds.length > 0) {
      const reservations = await prisma.reservation.findMany({
        where: { ticketTypeId: { in: typeIds } },
        select: { id: true },
      });
      const resIds = reservations.map((r) => r.id);
      if (resIds.length > 0) {
        await prisma.attendanceRecord.deleteMany({
          where: { ticket: { reservationId: { in: resIds } } },
        });
        await prisma.ticketEmailDispatch.deleteMany({
          where: { ticket: { reservationId: { in: resIds } } },
        });
        await prisma.ticket.deleteMany({
          where: { reservationId: { in: resIds } },
        });
        await prisma.allocation.updateMany({
          where: { reservationId: { in: resIds } },
          data: { reservationId: null },
        });
        await prisma.paymentException.deleteMany({
          where: { reservationId: { in: resIds } },
        });
        await prisma.reservation.updateMany({
          where: { id: { in: resIds } },
          data: { confirmingPaymentReceiptId: null, status: ReservationStatus.HOLDING },
        });
        await prisma.paymentReceipt.deleteMany({
          where: { reservationId: { in: resIds } },
        });
        await prisma.reservation.deleteMany({
          where: { id: { in: resIds } },
        });
      }
      await prisma.allocation.deleteMany({
        where: { ticketTypeId: { in: typeIds } },
      });
      await prisma.ticketType.deleteMany({ where: { id: { in: typeIds } } });
    }
    await prisma.event.deleteMany({ where: { id: eventId } });
  }

  async function createTempAttendee(prefix = 'usr_f05'): Promise<string> {
    const code = `${prefix}_${randomUUID().slice(0, 8)}`;
    await prisma.user.create({
      data: {
        id: code,
        code,
        displayName: `Temp Attendee ${code}`,
        email: `${code}@unievent.example`,
        status: UserStatus.ACTIVE,
        emailVerifiedAt: new Date(),
        roleAssignments: {
          create: [{ role: Role.ATTENDEE }],
        },
      },
    });
    return code;
  }

  async function cleanupUsers(userIds: string[]) {
    if (userIds.length === 0) return;
    await prisma.roleAssignment.deleteMany({
      where: { userId: { in: userIds } },
    });
    await prisma.session.deleteMany({ where: { userId: { in: userIds } } });
    await prisma.user.deleteMany({ where: { id: { in: userIds } } });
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
    reservationsService = app.get(ReservationsService);
    mockPayment = app.get(MockPaymentAdapter);
  });

  beforeEach(() => {
    vi.stubEnv('DEV_LOGIN_ENABLED', 'true');
    vi.stubEnv('PAYMENT_PROVIDER_MODE', 'mock');
    clock.fixedNow = null;
    txHookImpl = undefined;
    mockPayment.resetInvocationCount();
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    clock.fixedNow = null;
    txHookImpl = undefined;
  });

  afterAll(async () => {
    await app?.close();
  });

  it('TC-F05-01: serializes 20 concurrent Attendees for the final Allocation (NFR-08) and enforces BR-15 per-account limit', async () => {
    // Part A: 20 concurrent distinct Attendees competing for 1 remaining Allocation
    const fixture = await createIsolatedTicketType({
      priceVnd: 50_000,
      quantity: 1,
      perAccountLimit: 1,
    });
    const racers: string[] = [];
    const cookies: string[] = [];
    try {
      for (let i = 0; i < 20; i += 1) {
        const code = await createTempAttendee(`usr_race_${String(i + 1).padStart(2, '0')}`);
        racers.push(code);
        cookies.push(await signIn(code));
      }

      const responses = await Promise.all(
        cookies.map((cookie, idx) =>
          client()
            .post('/api/reservations')
            .set('Cookie', cookie)
            .set('Origin', WEB_ORIGIN)
            .send({
              ticketTypeId: fixture.ticketTypeId,
              quantity: 1,
              requestCode: `race-req-${idx + 1}`,
            }),
        ),
      );

      const created = responses.filter((r) => r.status === 201);
      const soldOut = responses.filter((r) => r.status === 409);
      expect(created).toHaveLength(1);
      expect(soldOut).toHaveLength(19);
      expect(created[0].body.reservation.status).toBe('HOLDING');
      expect(created[0].body.reservation.priceVnd).toBe(50_000);
      expect(created[0].body.reservation.invoiceCode).toBeTruthy();

      const persistedRes = await prisma.reservation.count({
        where: { ticketTypeId: fixture.ticketTypeId },
      });
      const boundAlloc = await prisma.allocation.count({
        where: {
          ticketTypeId: fixture.ticketTypeId,
          reservationId: { not: null },
        },
      });
      expect(persistedRes).toBe(1);
      expect(boundAlloc).toBe(1);
    } finally {
      await cleanupEvent(fixture.eventId);
      await cleanupUsers(racers);
    }

    // Part B: BR-15 per-account limit on isolated fixture (L = 2, with expired/refunded ignored)
    const limitFixture = await createIsolatedTicketType({
      priceVnd: 50_000,
      quantity: 5,
      perAccountLimit: 2,
    });
    const buyer = await createTempAttendee('usr_limit');
    try {
      const buyerCookie = await signIn(buyer);
      const r1 = await client()
        .post('/api/reservations')
        .set('Cookie', buyerCookie)
        .set('Origin', WEB_ORIGIN)
        .send({
          ticketTypeId: limitFixture.ticketTypeId,
          quantity: 1,
          requestCode: 'limit-1',
        })
        .expect(201);
      expect(r1.body.reservation.status).toBe('HOLDING');

      await client()
        .post('/api/reservations')
        .set('Cookie', buyerCookie)
        .set('Origin', WEB_ORIGIN)
        .send({
          ticketTypeId: limitFixture.ticketTypeId,
          quantity: 1,
          requestCode: 'limit-2',
        })
        .expect(201);

      const r3 = await client()
        .post('/api/reservations')
        .set('Cookie', buyerCookie)
        .set('Origin', WEB_ORIGIN)
        .send({
          ticketTypeId: limitFixture.ticketTypeId,
          quantity: 1,
          requestCode: 'limit-3',
        })
        .expect(409);
      expect(r3.body.code).toBe('PER_ACCOUNT_LIMIT_REACHED');
    } finally {
      await cleanupEvent(limitFixture.eventId);
      await cleanupUsers([buyer]);
    }
  });

  it('TC-F05-02 & TC-F05-08: expires unpaid holds at exact 15m boundary, preserves CONFIRMED, restores per-account limit, and serializes on Reservation lock', async () => {
    const startTime = new Date('2026-12-20T10:00:00.000Z');
    clock.fixedNow = startTime;

    const fixture = await createIsolatedTicketType({
      priceVnd: 50_000,
      quantity: 3,
      perAccountLimit: 1,
      salesStart: new Date(startTime.getTime() - 3_600_000),
      salesEnd: new Date(startTime.getTime() + 24 * 3_600_000),
      eventStart: new Date(startTime.getTime() + 48 * 3_600_000),
    });
    const buyer = await createTempAttendee('usr_exp');
    try {
      const cookie = await signIn(buyer);
      const created = await client()
        .post('/api/reservations')
        .set('Cookie', cookie)
        .set('Origin', WEB_ORIGIN)
        .send({
          ticketTypeId: fixture.ticketTypeId,
          quantity: 1,
          requestCode: 'exp-req-1',
        })
        .expect(201);
      const resId: string = created.body.reservation.id;
      const deadline = new Date(created.body.reservation.expiresAt);
      expect(deadline.getTime() - startTime.getTime()).toBe(15 * 60 * 1_000);

      // Variant A: t - 1s -> stays HOLDING
      clock.fixedNow = new Date(deadline.getTime() - 1_000);
      const beforeRes = await reservationsService.expireSingleReservation(resId);
      expect(beforeRes.expired).toBe(false);
      expect(beforeRes.releasedAllocationCount).toBe(0);

      // Second request still blocked by per_account_limit = 1
      await client()
        .post('/api/reservations')
        .set('Cookie', cookie)
        .set('Origin', WEB_ORIGIN)
        .send({
          ticketTypeId: fixture.ticketTypeId,
          quantity: 1,
          requestCode: 'exp-req-blocked',
        })
        .expect(409);

      // Exact t -> EXPIRED and Allocation released once
      clock.fixedNow = deadline;
      const atRes = await reservationsService.expireSingleReservation(resId);
      expect(atRes.expired).toBe(true);
      expect(atRes.releasedAllocationCount).toBe(1);

      // Repeat at t + 1s -> no-op (single release)
      clock.fixedNow = new Date(deadline.getTime() + 1_000);
      const afterRes = await reservationsService.expireSingleReservation(resId);
      expect(afterRes.expired).toBe(false);
      expect(afterRes.releasedAllocationCount).toBe(0);

      // TC-F05-08: per-account limit restored after unpaid expiry -> new Reservation succeeds
      const rebooked = await client()
        .post('/api/reservations')
        .set('Cookie', cookie)
        .set('Origin', WEB_ORIGIN)
        .send({
          ticketTypeId: fixture.ticketTypeId,
          quantity: 1,
          requestCode: 'exp-req-2',
        })
        .expect(201);
      expect(rebooked.body.reservation.status).toBe('HOLDING');

      // Variant B: pre-deadline CONFIRMED seed reservation is NEVER expired or released
      const confirmedCheck = await reservationsService.expireSingleReservation(
        'res_confirmed_unissued',
      );
      expect(confirmedCheck.expired).toBe(false);
      expect(confirmedCheck.releasedAllocationCount).toBe(0);
      const confirmedAlloc = await prisma.allocation.findFirst({
        where: { reservationId: 'res_confirmed_unissued' },
      });
      expect(confirmedAlloc).not.toBeNull();

      // Variant C: lock serialization between expiry worker and simulated TX-A on same Reservation row
      const raceResId: string = rebooked.body.reservation.id;
      const raceDeadline = new Date(rebooked.body.reservation.expiresAt);
      clock.fixedNow = raceDeadline;

      let expEntered!: () => void;
      let releaseExp!: () => void;
      const expEnteredPromise = new Promise<void>((resolve) => {
        expEntered = resolve;
      });
      const releaseExpPromise = new Promise<void>((resolve) => {
        releaseExp = resolve;
      });

      txHookImpl = async (op, targetId) => {
        if (op === 'expireReservation' && targetId === raceResId) {
          expEntered();
          await releaseExpPromise;
        }
      };

      const expiryPromise = reservationsService.expireSingleReservation(raceResId);
      await expEnteredPromise;

      let observedStatusAfterLock: ReservationStatus | null = null;
      const simulatedTxA = prisma.$transaction(async (tx) => {
        await tx.$queryRaw`SELECT id FROM reservations WHERE id = ${raceResId} FOR UPDATE`;
        const row = await tx.reservation.findUniqueOrThrow({
          where: { id: raceResId },
          select: { status: true },
        });
        observedStatusAfterLock = row.status;
      });

      await new Promise((resolve) => setTimeout(resolve, 100));
      releaseExp();

      const [expOutcome] = await Promise.all([expiryPromise, simulatedTxA]);
      expect(expOutcome.expired).toBe(true);
      expect(observedStatusAfterLock).toBe(ReservationStatus.EXPIRED);
    } finally {
      await cleanupEvent(fixture.eventId);
      await cleanupUsers([buyer]);
    }
  });

  it('TC-F05-03: commits free 0 VND Reservation + Allocation + signed QR Ticket atomically with zero SePay calls, clean rollback on pre-commit fault, and idempotent retry', async () => {
    const fixture = await createIsolatedTicketType({
      priceVnd: 0,
      quantity: 5,
      perAccountLimit: 5,
    });
    const buyer = await createTempAttendee('usr_free');
    try {
      const cookie = await signIn(buyer);

      // 1. Normal free reservation
      const res1 = await client()
        .post('/api/reservations')
        .set('Cookie', cookie)
        .set('Origin', WEB_ORIGIN)
        .send({
          ticketTypeId: fixture.ticketTypeId,
          quantity: 1,
          requestCode: 'req-free-01',
        })
        .expect(201);

      expect(res1.body.created).toBe(true);
      expect(res1.body.reservation.status).toBe('ISSUED');
      expect(res1.body.reservation.priceVnd).toBe(0);
      expect(res1.body.reservation.invoiceCode).toBeNull();
      expect(res1.body.reservation.expiresAt).toBeNull();
      expect(res1.body.reservation.ticket).not.toBeNull();

      const qrToken: string = res1.body.reservation.ticket.qrToken;
      expect(qrToken).not.toContain('@');
      expect(qrToken).not.toContain(buyer);
      const verified = verifyTicketQrToken(
        qrToken,
        process.env.SESSION_SECRET ?? 'local-only-unievent-session-secret-change-in-staging',
      );
      expect(verified).toEqual({
        v: 1,
        ticketId: res1.body.reservation.ticket.id,
        eventId: fixture.eventId,
      });
      expect(mockPayment.invocationCount).toBe(0);

      // 2. Identical retry returns exact same reservationId & ticketId
      const resRetry = await client()
        .post('/api/reservations')
        .set('Cookie', cookie)
        .set('Origin', WEB_ORIGIN)
        .send({
          ticketTypeId: fixture.ticketTypeId,
          quantity: 1,
          requestCode: 'req-free-01',
        })
        .expect(200);
      expect(resRetry.body.created).toBe(false);
      expect(resRetry.body.reservation.id).toBe(res1.body.reservation.id);
      expect(resRetry.body.reservation.ticket.id).toBe(
        res1.body.reservation.ticket.id,
      );

      // 3. Pre-commit failure injection rolls back Reservation, Allocation and Ticket atomically
      txHookImpl = (op) => {
        if (op === 'beforeFreeCommit') {
          return Promise.reject(new Error('Simulated pre-commit persistence fault'));
        }
        return Promise.resolve();
      };

      await client()
        .post('/api/reservations')
        .set('Cookie', cookie)
        .set('Origin', WEB_ORIGIN)
        .send({
          ticketTypeId: fixture.ticketTypeId,
          quantity: 1,
          requestCode: 'req-free-rollback',
        })
        .expect(500);

      const afterRollbackCount = await prisma.reservation.count({
        where: { ticketTypeId: fixture.ticketTypeId },
      });
      const afterRollbackBound = await prisma.allocation.count({
        where: { ticketTypeId: fixture.ticketTypeId, reservationId: { not: null } },
      });
      expect(afterRollbackCount).toBe(1);
      expect(afterRollbackBound).toBe(1);

      // 4. Clear fault and retry with the same requestCode -> succeeds cleanly
      txHookImpl = undefined;
      const resRecovered = await client()
        .post('/api/reservations')
        .set('Cookie', cookie)
        .set('Origin', WEB_ORIGIN)
        .send({
          ticketTypeId: fixture.ticketTypeId,
          quantity: 1,
          requestCode: 'req-free-rollback',
        })
        .expect(201);
      expect(resRecovered.body.reservation.status).toBe('ISSUED');
      expect(mockPayment.invocationCount).toBe(0);
    } finally {
      await cleanupEvent(fixture.eventId);
      await cleanupUsers([buyer]);
    }
  });

  it('TC-F05-04, TC-F05-05, TC-F05-06, TC-F05-09, TC-F05-10 & TC-F05-11: preserves 15m hold past sales_end/event_start, checks positive window edges, idempotency, SePay checkout reuse, non-payable rejections and ownership', async () => {
    const baseTime = new Date('2026-12-20T12:00:00.000Z');
    clock.fixedNow = baseTime;

    const fixture = await createIsolatedTicketType({
      priceVnd: 50_000,
      quantity: 5,
      perAccountLimit: 5,
      salesStart: baseTime,
      salesEnd: new Date(baseTime.getTime() + 5 * 60_000),
      eventStart: new Date(baseTime.getTime() + 10 * 60_000),
    });
    const otherFixture = await createIsolatedTicketType({
      priceVnd: 0,
      quantity: 5,
      perAccountLimit: 5,
    });
    const buyer = await createTempAttendee('usr_paid');
    const stranger = await createTempAttendee('usr_other');

    try {
      const buyerCookie = await signIn(buyer);
      const strangerCookie = await signIn(stranger);

      // TC-F05-05 positive control at exact sales_start
      const created = await client()
        .post('/api/reservations')
        .set('Cookie', buyerCookie)
        .set('Origin', WEB_ORIGIN)
        .send({
          ticketTypeId: fixture.ticketTypeId,
          quantity: 1,
          requestCode: 'req-paid-01',
        })
        .expect(201);
      const resId: string = created.body.reservation.id;
      const invoiceCode: string = created.body.reservation.invoiceCode;
      const expiresAt: string = created.body.reservation.expiresAt;
      expect(new Date(expiresAt).getTime() - baseTime.getTime()).toBe(15 * 60_000);

      // TC-F05-05 positive control at sales_end - 1s
      clock.fixedNow = new Date(fixture.salesEnd.getTime() - 1_000);
      await client()
        .post('/api/reservations')
        .set('Cookie', buyerCookie)
        .set('Origin', WEB_ORIGIN)
        .send({
          ticketTypeId: fixture.ticketTypeId,
          quantity: 1,
          requestCode: 'req-paid-edge-end',
        })
        .expect(201);

      // Hold stays HOLDING with original expiresAt past sales_end (+7m) and event_start (+12m)
      clock.fixedNow = new Date(baseTime.getTime() + 12 * 60_000);
      const afterEventStart = await client()
        .get(`/api/reservations/${resId}?return=success&status=cancel`)
        .set('Cookie', buyerCookie)
        .expect(200);
      expect(afterEventStart.body.status).toBe('HOLDING');
      expect(afterEventStart.body.expiresAt).toBe(expiresAt);
      expect(afterEventStart.body.ticket).toBeNull();

      // TC-F05-06 idempotent retry returns original Reservation; conflicting ticketTypeId returns 409
      const idempotent = await client()
        .post('/api/reservations')
        .set('Cookie', buyerCookie)
        .set('Origin', WEB_ORIGIN)
        .send({
          ticketTypeId: fixture.ticketTypeId,
          quantity: 1,
          requestCode: 'req-paid-01',
        })
        .expect(200);
      expect(idempotent.body.created).toBe(false);
      expect(idempotent.body.reservation.id).toBe(resId);
      expect(idempotent.body.reservation.invoiceCode).toBe(invoiceCode);

      const conflict = await client()
        .post('/api/reservations')
        .set('Cookie', buyerCookie)
        .set('Origin', WEB_ORIGIN)
        .send({
          ticketTypeId: otherFixture.ticketTypeId,
          quantity: 1,
          requestCode: 'req-paid-01',
        })
        .expect(409);
      expect(conflict.body.code).toBe('REQUEST_CODE_CONFLICT');

      // TC-F05-09 & TC-F05-10: prepare checkout twice -> reuses exact invoiceCode and priceVnd, no secret leaked
      const checkout1 = await client()
        .post(`/api/reservations/${resId}/checkout`)
        .set('Cookie', buyerCookie)
        .set('Origin', WEB_ORIGIN)
        .expect(200);
      expect(checkout1.body.checkout.invoiceCode).toBe(invoiceCode);
      expect(checkout1.body.checkout.amountVnd).toBe(50_000);
      expect(checkout1.body.checkout.paymentMethod).toBe('BANK_TRANSFER');
      expect(checkout1.body.checkout.currency).toBe('VND');
      expect(checkout1.body.checkout.signedFields.signature).toBeTruthy();

      const checkout2 = await client()
        .post(`/api/reservations/${resId}/checkout`)
        .set('Cookie', buyerCookie)
        .set('Origin', WEB_ORIGIN)
        .expect(200);
      expect(checkout2.body.checkout.invoiceCode).toBe(invoiceCode);
      expect(checkout2.body.reservation.expiresAt).toBe(expiresAt);

      // TC-F05-11: ownership restriction (Guest -> 401, another Attendee -> 403)
      await client().get(`/api/reservations/${resId}`).expect(401);
      await client()
        .get(`/api/reservations/${resId}`)
        .set('Cookie', strangerCookie)
        .expect(403);
      await client()
        .post(`/api/reservations/${resId}/checkout`)
        .set('Cookie', strangerCookie)
        .set('Origin', WEB_ORIGIN)
        .expect(403);

      // TC-F05-10: non-payable seed Reservations (EXPIRED, CONFIRMED, ISSUED) rejected
      const seedAttendeeCookie = await signIn('usr_attendee');
      for (const nonPayableId of [
        'res_expired',
        'res_confirmed_unissued',
        'res_issued_paid',
        'res_issued_free',
      ]) {
        await client()
          .post(`/api/reservations/${nonPayableId}/checkout`)
          .set('Cookie', seedAttendeeCookie)
          .set('Origin', WEB_ORIGIN)
          .expect(409);
      }

      // TC-F05-04: cancel/error return on already ISSUED reservation keeps ISSUED
      const issuedView = await client()
        .get('/api/reservations/res_issued_paid?return=cancel&status=error')
        .set('Cookie', seedAttendeeCookie)
        .expect(200);
      expect(issuedView.body.status).toBe('ISSUED');
      expect(issuedView.body.ticket.id).toBe('tkt_issued_unchecked');
    } finally {
      await cleanupEvent(fixture.eventId);
      await cleanupEvent(otherFixture.eventId);
      await cleanupUsers([buyer, stranger]);
    }
  });

  it('TC-F05-07: denies Guest, locked stale session, missing Origin, unpublished Event, disabled Club, out-of-window boundaries and invalid quantities', async () => {
    const baseTime = new Date('2026-12-20T14:00:00.000Z');
    clock.fixedNow = baseTime;

    const draftFixture = await createIsolatedTicketType({
      status: EventStatus.DRAFT,
    });
    const disabledClubFixture = await createIsolatedTicketType({
      clubId: 'org_club_disabled',
      status: EventStatus.PUBLISHED,
    });
    const windowFixture = await createIsolatedTicketType({
      salesStart: new Date(baseTime.getTime() + 60_000),
      salesEnd: new Date(baseTime.getTime() + 120_000),
    });
    const tempUser = await createTempAttendee('usr_f05_neg');

    try {
      // (a) Guest -> 401
      await client()
        .post('/api/reservations')
        .set('Origin', WEB_ORIGIN)
        .send({ ticketTypeId: 'tt_locked', quantity: 1, requestCode: 'neg-a' })
        .expect(401);

      // (b) Unverified account cannot sign in -> 401
      await client()
        .post('/api/dev/login')
        .set('Origin', WEB_ORIGIN)
        .send({ userCode: 'usr_attendee_unverified' })
        .expect(401);

      const cookie = await signIn(tempUser);

      // Missing Origin -> 403
      await client()
        .post('/api/reservations')
        .set('Cookie', cookie)
        .send({ ticketTypeId: 'tt_locked', quantity: 1, requestCode: 'neg-csrf' })
        .expect(403);

      // (d) Unpublished Event -> 404
      await client()
        .post('/api/reservations')
        .set('Cookie', cookie)
        .set('Origin', WEB_ORIGIN)
        .send({
          ticketTypeId: draftFixture.ticketTypeId,
          quantity: 1,
          requestCode: 'neg-d',
        })
        .expect(404);

      // (e) Disabled Club (F01 active-Club check) -> 403
      await client()
        .post('/api/reservations')
        .set('Cookie', cookie)
        .set('Origin', WEB_ORIGIN)
        .send({
          ticketTypeId: disabledClubFixture.ticketTypeId,
          quantity: 1,
          requestCode: 'neg-e',
        })
        .expect(403);

      // (f) Out-of-window boundaries: sales_start - 1s and exact sales_end -> 409
      clock.fixedNow = new Date(windowFixture.salesStart.getTime() - 1_000);
      await client()
        .post('/api/reservations')
        .set('Cookie', cookie)
        .set('Origin', WEB_ORIGIN)
        .send({
          ticketTypeId: windowFixture.ticketTypeId,
          quantity: 1,
          requestCode: 'neg-f1',
        })
        .expect(409);

      clock.fixedNow = windowFixture.salesEnd;
      await client()
        .post('/api/reservations')
        .set('Cookie', cookie)
        .set('Origin', WEB_ORIGIN)
        .send({
          ticketTypeId: windowFixture.ticketTypeId,
          quantity: 1,
          requestCode: 'neg-f2',
        })
        .expect(409);

      // (g) Invalid quantities: 0, -1, 2, 1.5 -> 400
      for (const badQty of [0, -1, 2, 1.5]) {
        await client()
          .post('/api/reservations')
          .set('Cookie', cookie)
          .set('Origin', WEB_ORIGIN)
          .send({
            ticketTypeId: 'tt_locked',
            quantity: badQty,
            requestCode: `neg-g-${badQty}`,
          })
          .expect(400);
      }

      // (c) Stale-session account lock -> 401
      await prisma.user.update({
        where: { id: tempUser },
        data: { status: UserStatus.LOCKED },
      });
      await client()
        .post('/api/reservations')
        .set('Cookie', cookie)
        .set('Origin', WEB_ORIGIN)
        .send({
          ticketTypeId: 'tt_locked',
          quantity: 1,
          requestCode: 'neg-c-locked',
        })
        .expect(401);
    } finally {
      await cleanupEvent(draftFixture.eventId);
      await cleanupEvent(disabledClubFixture.eventId);
      await cleanupEvent(windowFixture.eventId);
      await cleanupUsers([tempUser]);
    }
  });

  it('DB constraints: PostgreSQL rejects blank request_code, free reservation with invoice_code, and expires_at <= created_at', async () => {
    const now = new Date('2026-12-20T15:00:00.000Z');
    await expect(
      prisma.reservation.create({
        data: {
          attendeeId: 'usr_attendee',
          ticketTypeId: 'tt_locked',
          status: ReservationStatus.HOLDING,
          priceVnd: 50_000,
          requestCode: '   ',
        },
      }),
    ).rejects.toThrow('reservations_request_code_non_empty_check');

    await expect(
      prisma.reservation.create({
        data: {
          attendeeId: 'usr_attendee',
          ticketTypeId: 'tt_free_open',
          status: ReservationStatus.ISSUED,
          priceVnd: 0,
          requestCode: `db-free-${randomUUID()}`,
          invoiceCode: `inv-illegal-${randomUUID()}`,
        },
      }),
    ).rejects.toThrow('reservations_free_no_invoice_check');

    await expect(
      prisma.reservation.create({
        data: {
          attendeeId: 'usr_attendee',
          ticketTypeId: 'tt_locked',
          status: ReservationStatus.HOLDING,
          priceVnd: 50_000,
          requestCode: `db-exp-${randomUUID()}`,
          createdAt: now,
          expiresAt: now,
        },
      }),
    ).rejects.toThrow('reservations_expires_after_created_check');
  });
});
