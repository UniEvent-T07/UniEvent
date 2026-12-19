import { randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import {
  EventStatus,
  OrganisationStatus,
  PaymentExceptionKind,
  PaymentExceptionStatus,
  PaymentReconciliationStatus,
  ReservationStatus,
  Role,
  UserStatus,
  type Prisma,
} from '../generated/prisma/client.js';
import { AppModule } from '../src/app.module.js';
import { configureApp } from '../src/configure-app.js';
import { ClockService } from '../src/events/clock.service.js';
import { TX_HOOK, type TxHook } from '../src/events/tx-hook.js';
import { PrismaService } from '../src/prisma.service.js';
import { computeConfirmedGrossRevenue } from '../src/payments/br20-commit-evidence.policy.js';
import { MockPaymentAdapter } from '../src/reservations/payment-provider.port.js';
import { ReservationsService } from '../src/reservations/reservations.service.js';
import { LocalMailAdapter } from '../src/tickets/mail-adapter.port.js';
import { TicketQrService } from '../src/tickets/ticket-qr.service.js';

const WEB_ORIGIN = 'http://localhost:3000';
const IPN_SECRET =
  process.env.SEPAY_IPN_SECRET_KEY?.trim() || 'local-mock-sepay-ipn-secret-key';
const MERCHANT_CHANNEL =
  process.env.SEPAY_MERCHANT_ID?.trim() || 'UNIEVENT_MOCK_MERCHANT';

function startRequest(req: request.Test): Promise<request.Response> {
  return new Promise((resolve, reject) => {
    req.end((err, res) => {
      if (err) {
        reject(err);
      } else {
        resolve(res);
      }
    });
  });
}

function createDeferred<T = void>() {
  let resolve!: (value: T | PromiseLike<T>) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

class ControllableClockService extends ClockService {
  private fixedNow: Date | null = null;
  setNow(date: Date | null) {
    this.fixedNow = date;
  }
  override now(): Date {
    return this.fixedNow ? new Date(this.fixedNow.getTime()) : new Date();
  }
}

class ControllableTxHook implements TxHook {
  private handler:
    | ((
        operation: string,
        targetId: string,
        tx?: Prisma.TransactionClient,
      ) => Promise<void>)
    | null = null;

  setHandler(
    fn:
      | ((
          operation: string,
          targetId: string,
          tx?: Prisma.TransactionClient,
        ) => Promise<void>)
      | null,
  ) {
    this.handler = fn;
  }

  async onAfterLock(
    operation: string,
    targetId: string,
    tx?: Prisma.TransactionClient,
  ): Promise<void> {
    if (this.handler) {
      await this.handler(operation, targetId, tx);
    }
  }
}

function makeIpnPayload(params: {
  invoiceCode?: string;
  providerRef?: string | null;
  amount?: number | string;
  orderAmount?: number | string | null;
  transactionAmount?: number | string | null;
  orderCurrency?: string | null;
  transactionCurrency?: string | null;
  channel?: string;
  notificationType?: string | null;
  orderStatus?: string | null;
  transactionStatus?: string | null;
  transactionType?: string | null;
  paymentMethod?: string | null;
  transactionDate?: string;
  extra?: Record<string, unknown>;
}) {
  const amt = params.amount ?? 50_000;
  const order: Record<string, unknown> = {
    order_status:
      params.orderStatus === undefined ? 'CAPTURED' : params.orderStatus,
    order_currency:
      params.orderCurrency === undefined ? 'VND' : params.orderCurrency,
    order_amount:
      params.orderAmount === undefined ? String(amt) : params.orderAmount,
  };
  if (params.invoiceCode !== undefined) {
    order.order_invoice_number = params.invoiceCode;
  }

  const transaction: Record<string, unknown> = {
    transaction_status:
      params.transactionStatus === undefined
        ? 'APPROVED'
        : params.transactionStatus,
    transaction_type:
      params.transactionType === undefined ? 'PAYMENT' : params.transactionType,
    payment_method:
      params.paymentMethod === undefined
        ? 'BANK_TRANSFER'
        : params.paymentMethod,
    transaction_currency:
      params.transactionCurrency === undefined
        ? 'VND'
        : params.transactionCurrency,
    transaction_amount:
      params.transactionAmount === undefined
        ? String(amt)
        : params.transactionAmount,
    transaction_date: params.transactionDate ?? '2026-12-17 10:00:00',
  };
  if (params.providerRef !== null) {
    transaction.transaction_id = params.providerRef ?? `sepay-${randomUUID()}`;
  }

  return {
    notification_type:
      params.notificationType === undefined
        ? 'ORDER_PAID'
        : params.notificationType,
    channel: params.channel ?? MERCHANT_CHANNEL,
    order,
    transaction,
    ...params.extra,
  };
}

describe('F06 Payment Confirmation, Ticket Issuance & Exceptions (e2e — TC-F06-01 to TC-F06-21)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let clock: ControllableClockService;
  let txHook: ControllableTxHook;
  let mail: LocalMailAdapter;
  let mockPayment: MockPaymentAdapter;
  let reservationsService: ReservationsService;
  let qrService: TicketQrService;
  const createdEventIds: string[] = [];

  beforeAll(async () => {
    process.env.DEV_LOGIN_ENABLED = 'true';
    process.env.SEPAY_IPN_MODE = 'mock';
    process.env.SEPAY_IPN_SECRET_KEY = IPN_SECRET;
    process.env.SEPAY_MERCHANT_ID = MERCHANT_CHANNEL;

    clock = new ControllableClockService();
    txHook = new ControllableTxHook();

    const moduleRef = await Test.createTestingModule({
      imports: [AppModule],
    })
      .overrideProvider(ClockService)
      .useValue(clock)
      .overrideProvider(TX_HOOK)
      .useValue(txHook)
      .compile();

    app = moduleRef.createNestApplication();
    configureApp(app);
    await app.init();

    prisma = app.get(PrismaService);
    mail = app.get(LocalMailAdapter);
    mockPayment = app.get(MockPaymentAdapter);
    reservationsService = app.get(ReservationsService);
    qrService = app.get(TicketQrService);
  });

  beforeEach(() => {
    clock.setNow(null);
    txHook.setHandler(null);
    mail.reset();
  });

  afterAll(async () => {
    clock.setNow(null);
    txHook.setHandler(null);
    await app.close();
  });

  async function signInAs(userCode: string): Promise<string> {
    const res = await request(app.getHttpServer())
      .post('/api/dev/login')
      .set('Origin', WEB_ORIGIN)
      .send({ userCode })
      .expect(204);
    const setCookie = res.headers['set-cookie'];
    const cookies = Array.isArray(setCookie)
      ? setCookie
      : typeof setCookie === 'string'
        ? [setCookie]
        : [];
    expect(cookies.length).toBeGreaterThan(0);
    return cookies[0].split(';')[0];
  }

  async function createIsolatedScenario(opts: {
    priceVnd?: number;
    quantity?: number;
    clubId?: string;
    holdStatus?: ReservationStatus;
    withAllocation?: boolean;
    expiresAt?: Date | null;
    attendeeId?: string;
  } = {}) {
    const priceVnd = opts.priceVnd ?? 50_000;
    const quantity = opts.quantity ?? 5;
    const now = clock.now();
    const suffix = randomUUID().slice(0, 8);
    const event = await prisma.event.create({
      data: {
        clubId: opts.clubId ?? 'org_club_a',
        approvalUnitId: 'org_unit_a',
        title: `F06 Isolated Event ${suffix}`,
        description: 'Isolated PA5 F06 test event',
        eventStart: new Date(now.getTime() + 48 * 3_600_000),
        eventEnd: new Date(now.getTime() + 50 * 3_600_000),
        location: 'F06 Hall',
        capacity: 100,
        poster: '/fixtures/event-poster.png',
        status: EventStatus.PUBLISHED,
      },
    });
    createdEventIds.push(event.id);

    const ticketType = await prisma.ticketType.create({
      data: {
        eventId: event.id,
        name: priceVnd === 0 ? 'Free' : 'Standard',
        priceVnd,
        quantity,
        perAccountLimit: 10,
        salesStart: new Date(now.getTime() - 3_600_000),
        salesEnd: new Date(now.getTime() + 24 * 3_600_000),
      },
    });

    const invoiceCode = priceVnd > 0 ? `inv-f06-${suffix}` : null;
    const expiresAt =
      opts.expiresAt !== undefined
        ? opts.expiresAt
        : priceVnd > 0
          ? new Date(now.getTime() + 10 * 60_000)
          : null;

    const reservation = await prisma.reservation.create({
      data: {
        attendeeId: opts.attendeeId ?? 'usr_attendee',
        ticketTypeId: ticketType.id,
        status: opts.holdStatus ?? ReservationStatus.HOLDING,
        priceVnd,
        requestCode: `req-f06-${suffix}`,
        invoiceCode,
        createdAt: expiresAt
          ? new Date(expiresAt.getTime() - 15 * 60_000)
          : new Date(now.getTime() - 5 * 60_000),
        expiresAt,
      },
    });

    const withAllocation = opts.withAllocation ?? true;
    const allocations = [];
    for (let i = 0; i < quantity; i++) {
      const alloc = await prisma.allocation.create({
        data: {
          ticketTypeId: ticketType.id,
          reservationId: i === 0 && withAllocation ? reservation.id : null,
        },
      });
      allocations.push(alloc);
    }

    return {
      event,
      ticketType,
      reservation,
      invoiceCode: invoiceCode ?? '',
      allocations,
    };
  }

  async function computeEventGross(eventId: string): Promise<number> {
    const rows = await prisma.reservation.findMany({
      where: {
        ticketType: { eventId },
        priceVnd: { gt: 0 },
        status: { in: [ReservationStatus.CONFIRMED, ReservationStatus.ISSUED] },
      },
      include: { confirmingPaymentReceipt: { select: { amountVnd: true } } },
    });
    return rows.reduce(
      (sum, row) => sum + (row.confirmingPaymentReceipt?.amountVnd ?? 0),
      0,
    );
  }

  async function withConditionalAuditFailureTrigger<T>(
    targetAction: string,
    targetId: string,
    fn: () => Promise<T>,
  ): Promise<T> {
    const triggerName = `trg_f06_fail_audit_${randomUUID().slice(0, 8)}`;
    const fnName = `fn_f06_fail_audit_${randomUUID().slice(0, 8)}`;
    await prisma.$executeRawUnsafe(`
      CREATE OR REPLACE FUNCTION ${fnName}() RETURNS trigger AS $$
      BEGIN
        IF NEW.action = '${targetAction}' AND NEW.target_id = '${targetId}' THEN
          RAISE EXCEPTION 'INJECTED_AUDIT_INSERT_FAILURE for %/%', NEW.action, NEW.target_id;
        END IF;
        RETURN NEW;
      END;
      $$ LANGUAGE plpgsql;
    `);
    await prisma.$executeRawUnsafe(`
      CREATE TRIGGER ${triggerName}
      BEFORE INSERT ON audit_logs
      FOR EACH ROW
      EXECUTE FUNCTION ${fnName}();
    `);
    try {
      return await fn();
    } finally {
      await prisma.$executeRawUnsafe(
        `DROP TRIGGER IF EXISTS ${triggerName} ON audit_logs;`,
      );
      await prisma.$executeRawUnsafe(
        `DROP FUNCTION IF EXISTS ${fnName}();`,
      );
    }
  }

  it('TC-F06-01 & TC-F06-05: handles timely TX-A/TX-B, signed QR with zero PII, sequential replay around expiry, and 20 concurrent identical IPNs', async () => {
    const baseTime = new Date('2026-12-17T03:00:00.000Z');
    const expiry = new Date(baseTime.getTime() + 10_000);
    clock.setNow(new Date(expiry.getTime() - 1)); // t - 1ms (TC-F06-05)

    const { event, reservation, invoiceCode } = await createIsolatedScenario({
      priceVnd: 50_000,
      expiresAt: expiry,
    });
    const providerRef = `f06-e2e-tc01-${randomUUID().slice(0, 8)}`;
    const payload = makeIpnPayload({
      invoiceCode,
      providerRef,
      amount: 50_000,
    });

    // 1. First timely delivery at t - 1ms
    const first = await request(app.getHttpServer())
      .post('/api/payments/sepay/ipn')
      .set('X-Secret-Key', IPN_SECRET)
      .send(payload)
      .expect(200);
    expect(first.body.rule).toBe('R11');
    expect(first.body.outcome).toBe('CONFIRMED_AND_ISSUED');
    expect(first.body.br20Evidence.verdict).toBe('BEFORE_EXPIRY');
    expect(first.body.ticketId).toBeTruthy();

    const firstTicketId = first.body.ticketId as string;

    // Verify signed QR in My Tickets has zero PII and passes TicketQrService verification
    const attendeeCookie = await signInAs('usr_attendee');
    const detail = await request(app.getHttpServer())
      .get(`/api/my-tickets/${firstTicketId}`)
      .set('Cookie', attendeeCookie)
      .expect(200);
    const verifiedClaims = qrService.verify(detail.body.qrToken as string);
    expect(verifiedClaims).toEqual({
      v: 1,
      ticketId: firstTicketId,
      eventId: event.id,
    });
    expect(detail.body.qrToken).not.toContain('usr_attendee');
    expect(detail.body.qrToken).not.toContain('@');
    expect(await computeEventGross(event.id)).toBe(50_000);

    // 2. Sequential replay before, at, and after original expiry
    for (const replayAt of [
      new Date(expiry.getTime() - 1),
      expiry,
      new Date(expiry.getTime() + 60_000),
    ]) {
      clock.setNow(replayAt);
      const replay = await request(app.getHttpServer())
        .post('/api/payments/sepay/ipn')
        .set('X-Secret-Key', IPN_SECRET)
        .send(payload)
        .expect(200);
      expect(replay.body.rule).toBe('R2');
      expect(replay.body.outcome).toBe('IDEMPOTENT_REPLAY');
      expect(replay.body.ticketId).toBe(firstTicketId);
    }

    // 3. 20 concurrent identical IPNs on a fresh scenario
    clock.setNow(baseTime);
    const concurrent = await createIsolatedScenario({
      priceVnd: 50_000,
      expiresAt: new Date(baseTime.getTime() + 60_000),
    });
    const concurrentRef = `f06-e2e-tc01-20x-${randomUUID().slice(0, 8)}`;
    const concurrentPayload = makeIpnPayload({
      invoiceCode: concurrent.invoiceCode,
      providerRef: concurrentRef,
      amount: 50_000,
    });

    const responses = await Promise.all(
      Array.from({ length: 20 }, () =>
        request(app.getHttpServer())
          .post('/api/payments/sepay/ipn')
          .set('X-Secret-Key', IPN_SECRET)
          .send(concurrentPayload),
      ),
    );
    expect(responses.every((r) => r.status === 200)).toBe(true);
    const confirmedCount = responses.filter(
      (r) => r.body.outcome === 'CONFIRMED_AND_ISSUED',
    ).length;
    expect(confirmedCount).toBe(1);

    const [receiptCount, ticketCount, exceptionCount, gross] = await Promise.all([
      prisma.paymentReceipt.count({
        where: { providerReference: concurrentRef },
      }),
      prisma.ticket.count({
        where: { reservationId: concurrent.reservation.id },
      }),
      prisma.paymentException.count({
        where: { reservationId: concurrent.reservation.id },
      }),
      computeEventGross(concurrent.event.id),
    ]);
    expect(receiptCount).toBe(1);
    expect(ticketCount).toBe(1);
    expect(exceptionCount).toBe(0);
    expect(gross).toBe(50_000);
    expect(
      await prisma.paymentReceipt.count({
        where: { reservationId: reservation.id },
      }),
    ).toBe(1);
  });

  it('TC-F06-02: enforces DT-F06-01 R1, R3, R4, R5, R6, R7, R8, R9 and late-after-expiry with idempotent replay', async () => {
    const baseTime = new Date('2026-12-17T03:00:00.000Z');
    clock.setNow(baseTime);

    const fresh = await createIsolatedScenario({ priceVnd: 50_000 });

    // R1: absent/wrong X-Secret-Key and checkout signature alone rejected (401)
    await request(app.getHttpServer())
      .post('/api/payments/sepay/ipn')
      .send(
        makeIpnPayload({
          invoiceCode: fresh.invoiceCode,
          providerRef: `f06-e2e-r1-${randomUUID().slice(0, 8)}`,
          extra: { signature: 'fake-checkout-sig' },
        }),
      )
      .expect(401);
    await request(app.getHttpServer())
      .post('/api/payments/sepay/ipn')
      .set('X-Secret-Key', 'wrong-secret')
      .send(
        makeIpnPayload({
          invoiceCode: fresh.invoiceCode,
          providerRef: `f06-e2e-r1b-${randomUUID().slice(0, 8)}`,
        }),
      )
      .expect(401);

    // R4: missing provider reference WITH credible received-money evidence -> anomaly retained, replay idempotent, 0 receipts
    const r4Payload = makeIpnPayload({
      invoiceCode: fresh.invoiceCode,
      providerRef: null,
      amount: 50_000,
    });
    const r4First = await request(app.getHttpServer())
      .post('/api/payments/sepay/ipn')
      .set('X-Secret-Key', IPN_SECRET)
      .send(r4Payload)
      .expect(200);
    expect(r4First.body.rule).toBe('R4');
    expect(r4First.body.anomalyEvidenceId).toBeTruthy();

    const r4Replay = await request(app.getHttpServer())
      .post('/api/payments/sepay/ipn')
      .set('X-Secret-Key', IPN_SECRET)
      .send(r4Payload)
      .expect(200);
    expect(r4Replay.body.anomalyEvidenceId).toBe(r4First.body.anomalyEvidenceId);

    // R5: missing provider reference WITHOUT credible evidence -> rejected, 0 DB writes
    const r5 = await request(app.getHttpServer())
      .post('/api/payments/sepay/ipn')
      .set('X-Secret-Key', IPN_SECRET)
      .send(
        makeIpnPayload({
          invoiceCode: fresh.invoiceCode,
          providerRef: null,
          transactionStatus: 'FAILED',
        }),
      )
      .expect(200);
    expect(r5.body.rule).toBe('R5');
    expect(r5.body.anomalyEvidenceId).toBeNull();

    // R6 & R7: unknown invoice with/without credible evidence
    const r6Ref = `f06-e2e-r6-${randomUUID().slice(0, 8)}`;
    const r6Payload = makeIpnPayload({
      invoiceCode: `inv-f06-unknown-${randomUUID().slice(0, 6)}`,
      providerRef: r6Ref,
      amount: 50_000,
    });
    const r6First = await request(app.getHttpServer())
      .post('/api/payments/sepay/ipn')
      .set('X-Secret-Key', IPN_SECRET)
      .send(r6Payload)
      .expect(200);
    expect(r6First.body.rule).toBe('R6');
    expect(r6First.body.reservationId).toBeNull();
    expect(r6First.body.exceptionId).toBeTruthy();

    // Replay R6 -> idempotent R2, no second receipt or exception
    const r6Replay = await request(app.getHttpServer())
      .post('/api/payments/sepay/ipn')
      .set('X-Secret-Key', IPN_SECRET)
      .send(r6Payload)
      .expect(200);
    expect(r6Replay.body.rule).toBe('R2');
    expect(
      await prisma.paymentException.count({
        where: { paymentReceiptId: r6First.body.receiptId as string },
      }),
    ).toBe(1);

    const r7 = await request(app.getHttpServer())
      .post('/api/payments/sepay/ipn')
      .set('X-Secret-Key', IPN_SECRET)
      .send(
        makeIpnPayload({
          invoiceCode: 'inv-f06-unknown-noncredible',
          providerRef: `f06-e2e-r7-${randomUUID().slice(0, 8)}`,
          orderStatus: 'PENDING',
        }),
      )
      .expect(200);
    expect(r7.body.rule).toBe('R7');
    expect(r7.body.receiptId).toBeNull();

    // R8: known invoice, wrong amount (49,999, 50,001, malformed 50000.50), wrong currency (USD), wrong method (CARD), wrong channel
    for (const variant of [
      { orderAmount: '49999', transactionAmount: '50000' },
      { orderAmount: '50001', transactionAmount: '50000' },
      { orderAmount: '50000.50', transactionAmount: '50000' },
      { orderCurrency: 'USD' },
      { paymentMethod: 'CARD' },
      { channel: 'OTHER_CHANNEL' },
    ]) {
      const ref = `f06-e2e-r8-${randomUUID().slice(0, 8)}`;
      const r8Payload = makeIpnPayload({
        invoiceCode: fresh.invoiceCode,
        providerRef: ref,
        ...variant,
      });
      const r8 = await request(app.getHttpServer())
        .post('/api/payments/sepay/ipn')
        .set('X-Secret-Key', IPN_SECRET)
        .send(r8Payload)
        .expect(200);
      expect(r8.body.rule).toBe('R8');
      expect(r8.body.exceptionId).toBeTruthy();

      // Replay R8 -> R2 idempotent
      const r8Replay = await request(app.getHttpServer())
        .post('/api/payments/sepay/ipn')
        .set('X-Secret-Key', IPN_SECRET)
        .send(r8Payload)
        .expect(200);
      expect(r8Replay.body.rule).toBe('R2');
    }

    // R9: known invoice, non-credible status (FAILED) -> rejected, 0 receipts
    const r9 = await request(app.getHttpServer())
      .post('/api/payments/sepay/ipn')
      .set('X-Secret-Key', IPN_SECRET)
      .send(
        makeIpnPayload({
          invoiceCode: fresh.invoiceCode,
          providerRef: `f06-e2e-r9-${randomUUID().slice(0, 8)}`,
          transactionStatus: 'FAILED',
        }),
      )
      .expect(200);
    expect(r9.body.rule).toBe('R9');
    expect(r9.body.receiptId).toBeNull();

    // Fresh hold must remain HOLDING with 0 gross and 0 tickets
    const freshAfter = await prisma.reservation.findUniqueOrThrow({
      where: { id: fresh.reservation.id },
      include: { ticket: true, allocation: true },
    });
    expect(freshAfter.status).toBe(ReservationStatus.HOLDING);
    expect(freshAfter.confirmingPaymentReceiptId).toBeNull();
    expect(freshAfter.ticket).toBeNull();
    expect(freshAfter.allocation).not.toBeNull();
    expect(await computeEventGross(fresh.event.id)).toBe(0);

    // R3: confirm fresh hold, then redeliver SAME providerReference with conflicting immutable amount -> R3 conflict evidence retained, original preserved
    const validRef = `f06-e2e-r3-${randomUUID().slice(0, 8)}`;
    await request(app.getHttpServer())
      .post('/api/payments/sepay/ipn')
      .set('X-Secret-Key', IPN_SECRET)
      .send(
        makeIpnPayload({
          invoiceCode: fresh.invoiceCode,
          providerRef: validRef,
          amount: 50_000,
        }),
      )
      .expect(200);

    const r3Payload = makeIpnPayload({
      invoiceCode: fresh.invoiceCode,
      providerRef: validRef,
      orderAmount: '50001',
      transactionAmount: '50000',
    });
    const r3 = await request(app.getHttpServer())
      .post('/api/payments/sepay/ipn')
      .set('X-Secret-Key', IPN_SECRET)
      .send(r3Payload)
      .expect(200);
    expect(r3.body.rule).toBe('R3');
    expect(r3.body.anomalyEvidenceId).toBeTruthy();

    // Replay R3 -> same anomaly ID, idempotent
    const r3Replay = await request(app.getHttpServer())
      .post('/api/payments/sepay/ipn')
      .set('X-Secret-Key', IPN_SECRET)
      .send(r3Payload)
      .expect(200);
    expect(r3Replay.body.anomalyEvidenceId).toBe(r3.body.anomalyEvidenceId);
    expect(await computeEventGross(fresh.event.id)).toBe(50_000);

    // Step 6: Late payment on EXPIRED reservation with released Allocation + replay
    const expired = await createIsolatedScenario({
      priceVnd: 50_000,
      holdStatus: ReservationStatus.EXPIRED,
      withAllocation: false,
      expiresAt: new Date(baseTime.getTime() - 60_000),
    });
    const lateRef = `f06-e2e-late-${randomUUID().slice(0, 8)}`;
    const latePayload = makeIpnPayload({
      invoiceCode: expired.invoiceCode,
      providerRef: lateRef,
      amount: 50_000,
    });
    const lateFirst = await request(app.getHttpServer())
      .post('/api/payments/sepay/ipn')
      .set('X-Secret-Key', IPN_SECRET)
      .send(latePayload)
      .expect(200);
    expect(lateFirst.body.outcome).toBe('LATE_PAYMENT_RECORDED');

    const lateReplay = await request(app.getHttpServer())
      .post('/api/payments/sepay/ipn')
      .set('X-Secret-Key', IPN_SECRET)
      .send(latePayload)
      .expect(200);
    expect(lateReplay.body.rule).toBe('R2');
    expect(await computeEventGross(expired.event.id)).toBe(0);
    expect(
      await prisma.paymentException.count({
        where: { reservationId: expired.reservation.id },
      }),
    ).toBe(1);
  });

  it('TC-F06-03: survives TX-B pre-commit fault, enforces Admin-only retry, serializes concurrent retries, reuses Ticket ID post-commit, and rolls back on audit-write failure (BR-11)', async () => {
    const baseTime = new Date('2026-12-17T03:00:00.000Z');
    clock.setNow(baseTime);

    const scenario = await createIsolatedScenario({ priceVnd: 50_000 });
    const adminCookie = await signInAs('usr_admin');
    const attendeeCookie = await signInAs('usr_attendee');

    // Step 1-2: TX-A commits, TX-B faults before commit
    txHook.setHandler(async (op) => {
      if (op === 'txBBeforeCommit') {
        throw new Error('INJECTED_TX_B_PRE_COMMIT_FAILURE');
      }
    });

    const ipnRes = await request(app.getHttpServer())
      .post('/api/payments/sepay/ipn')
      .set('X-Secret-Key', IPN_SECRET)
      .send(
        makeIpnPayload({
          invoiceCode: scenario.invoiceCode,
          providerRef: `f06-e2e-tc03-${randomUUID().slice(0, 8)}`,
          amount: 50_000,
        }),
      )
      .expect(200);
    expect(ipnRes.body.outcome).toBe('CONFIRMED_ISSUANCE_FAILED');
    const exceptionId = ipnRes.body.exceptionId as string;
    expect(exceptionId).toBeTruthy();
    expect(await computeEventGross(scenario.event.id)).toBe(50_000);
    expect(
      await prisma.ticket.count({
        where: { reservationId: scenario.reservation.id },
      }),
    ).toBe(0);
    expect(mail.getDispatches()).toHaveLength(0);

    // Step 3: Attendee retry denied (403)
    await request(app.getHttpServer())
      .post(`/api/payment-exceptions/${exceptionId}/retry-issuance`)
      .set('Cookie', attendeeCookie)
      .set('Origin', WEB_ORIGIN)
      .expect(403);

    // Step 4: Admin retry while TX-B fault remains -> fails cleanly, exception stays OPEN
    await request(app.getHttpServer())
      .post(`/api/payment-exceptions/${exceptionId}/retry-issuance`)
      .set('Cookie', adminCookie)
      .set('Origin', WEB_ORIGIN)
      .expect(500);
    expect(
      (await prisma.paymentException.findUniqueOrThrow({ where: { id: exceptionId } }))
        .status,
    ).toBe(PaymentExceptionStatus.OPEN);

    // Step 8 (on isolated copy before resolving): audit-write failure rolls back Ticket + Exception atomically
    txHook.setHandler(null);
    const availableBeforeStep8 = await prisma.allocation.count({
      where: { ticketTypeId: scenario.ticketType.id, reservationId: null },
    });
    await withConditionalAuditFailureTrigger(
      'PAYMENT_EXCEPTION_ISSUANCE_RETRIED',
      exceptionId,
      async () => {
        await request(app.getHttpServer())
          .post(`/api/payment-exceptions/${exceptionId}/retry-issuance`)
          .set('Cookie', adminCookie)
          .set('Origin', WEB_ORIGIN)
          .expect(500);
      },
    );
    expect(
      await prisma.ticket.count({
        where: { reservationId: scenario.reservation.id },
      }),
    ).toBe(0);
    expect(
      (await prisma.paymentException.findUniqueOrThrow({ where: { id: exceptionId } }))
        .status,
    ).toBe(PaymentExceptionStatus.OPEN);
    expect(
      await prisma.allocation.count({
        where: { ticketTypeId: scenario.ticketType.id, reservationId: null },
      }),
    ).toBe(availableBeforeStep8);
    expect(mail.getDispatches()).toHaveLength(0);

    // Step 5: Two concurrent Admin retries serialized via barrier on Reservation lock
    const firstEntered = createDeferred();
    const releaseFirst = createDeferred();
    let lockEntryCount = 0;
    txHook.setHandler(async (op, targetId) => {
      if (op === 'adminRetryIssuance' && targetId === scenario.reservation.id) {
        lockEntryCount += 1;
        if (lockEntryCount === 1) {
          firstEntered.resolve();
          await releaseFirst.promise;
        }
      }
    });

    const retry1Promise = startRequest(
      request(app.getHttpServer())
        .post(`/api/payment-exceptions/${exceptionId}/retry-issuance`)
        .set('Cookie', adminCookie)
        .set('Origin', WEB_ORIGIN),
    );

    await firstEntered.promise;
    const retry2Promise = startRequest(
      request(app.getHttpServer())
        .post(`/api/payment-exceptions/${exceptionId}/retry-issuance`)
        .set('Cookie', adminCookie)
        .set('Origin', WEB_ORIGIN),
    );

    // Give second request time to reach and block on PostgreSQL FOR UPDATE lock
    await new Promise((r) => setTimeout(r, 80));
    expect(lockEntryCount).toBe(1);
    releaseFirst.resolve();

    const [retry1, retry2] = await Promise.all([retry1Promise, retry2Promise]);
    expect(retry1.status).toBe(200);
    expect(retry2.status).toBe(200);
    expect(lockEntryCount).toBe(2);
    expect(retry1.body.ticket.id).toBe(retry2.body.ticket.id);
    expect(
      [retry1.body.status as string, retry2.body.status as string].sort((a, b) =>
        a.localeCompare(b),
      ),
    ).toEqual(['ALREADY_ISSUED', 'ISSUED']);
    txHook.setHandler(null);

    const issuedTicketId = retry1.body.ticket.id as string;
    const auditCountAfterStep5 = await prisma.auditLog.count({
      where: {
        action: 'PAYMENT_EXCEPTION_ISSUANCE_RETRIED',
        targetId: exceptionId,
        result: 'SUCCESS',
      },
    });
    expect(auditCountAfterStep5).toBe(1);

    // Step 6: Post-commit retry returns exact same Ticket ID without mutating counts
    const postCommitRetry = await request(app.getHttpServer())
      .post(`/api/payment-exceptions/${exceptionId}/retry-issuance`)
      .set('Cookie', adminCookie)
      .set('Origin', WEB_ORIGIN)
      .expect(200);
    expect(postCommitRetry.body.status).toBe('ALREADY_ISSUED');
    expect(postCommitRetry.body.ticket.id).toBe(issuedTicketId);
    expect(
      await prisma.allocation.count({
        where: { ticketTypeId: scenario.ticketType.id, reservationId: null },
      }),
    ).toBe(availableBeforeStep8);
    expect(await computeEventGross(scenario.event.id)).toBe(50_000);
  });

  it('TC-F06-04: records full 100,000 VND External Refund once with missing-evidence checks, duplicate reference/proof guards, Allocation release, invariant gross, and atomic audit-failure rollback', async () => {
    const baseTime = new Date('2026-12-17T03:00:00.000Z');
    clock.setNow(baseTime);
    const adminCookie = await signInAs('usr_admin');

    async function setupConfirmedUnissued100k() {
      const sc = await createIsolatedScenario({ priceVnd: 100_000 });
      const rcpt = await prisma.paymentReceipt.create({
        data: {
          reservationId: sc.reservation.id,
          providerReference: `f06-e2e-tc04-${randomUUID().slice(0, 8)}`,
          invoiceCode: sc.invoiceCode,
          amountVnd: 100_000,
          currency: 'VND',
          reconciliationStatus: PaymentReconciliationStatus.MATCHED,
          receivedAt: new Date(baseTime.getTime() - 20 * 60_000),
        },
      });
      await prisma.reservation.update({
        where: { id: sc.reservation.id },
        data: {
          status: ReservationStatus.CONFIRMED,
          confirmingPaymentReceiptId: rcpt.id,
        },
      });
      const pex = await prisma.paymentException.create({
        data: {
          reservationId: sc.reservation.id,
          paymentReceiptId: rcpt.id,
          kind: PaymentExceptionKind.ISSUANCE_FAILURE,
          status: PaymentExceptionStatus.OPEN,
        },
      });
      return { ...sc, rcpt, pex };
    }

    const first = await setupConfirmedUnissued100k();
    const availBefore = await prisma.allocation.count({
      where: { ticketTypeId: first.ticketType.id, reservationId: null },
    });

    const refCode = `REFUND-F06-${randomUUID().slice(0, 8)}`;
    const proofText = `bank-slip://tc04/${randomUUID().slice(0, 8)}`;
    const validRefundBody = {
      amountVnd: 100_000,
      transferReference: refCode,
      refundedAt: new Date(baseTime.getTime() - 10 * 60_000).toISOString(),
      reason: 'Ticket issuance failure for the confirmed Reservation',
      transferEvidence: proofText,
      payerNotificationEvidence: `payer-notice://tc04/${refCode}`,
    };

    // Step 2: Two independent requests omitting ONLY transferEvidence and ONLY payerNotificationEvidence
    const missingTransfer = await request(app.getHttpServer())
      .post(`/api/payment-exceptions/${first.pex.id}/refund`)
      .set('Cookie', adminCookie)
      .set('Origin', WEB_ORIGIN)
      .send({ ...validRefundBody, transferEvidence: '' })
      .expect(400);
    expect(missingTransfer.body.errors.transferEvidence).toBeTruthy();

    const missingNotice = await request(app.getHttpServer())
      .post(`/api/payment-exceptions/${first.pex.id}/refund`)
      .set('Cookie', adminCookie)
      .set('Origin', WEB_ORIGIN)
      .send({ ...validRefundBody, payerNotificationEvidence: '' })
      .expect(400);
    expect(missingNotice.body.errors.payerNotificationEvidence).toBeTruthy();

    // Step 3-4: Valid full refund commits once, releases 1 Allocation, writes AuditLog, keeps CONFIRMED + gross 100,000
    const resolved = await request(app.getHttpServer())
      .post(`/api/payment-exceptions/${first.pex.id}/refund`)
      .set('Cookie', adminCookie)
      .set('Origin', WEB_ORIGIN)
      .send(validRefundBody)
      .expect(200);
    expect(resolved.body.status).toBe('RESOLVED');
    expect(resolved.body.allocationReleased).toBe(true);
    expect(resolved.body.reservationStatus).toBe('CONFIRMED');

    const availAfter = await prisma.allocation.count({
      where: { ticketTypeId: first.ticketType.id, reservationId: null },
    });
    expect(availAfter).toBe(availBefore + 1);
    expect(await computeEventGross(first.event.id)).toBe(100_000);
    expect(
      await prisma.auditLog.count({
        where: {
          actorId: 'usr_admin',
          action: 'PAYMENT_EXCEPTION_RESOLVED',
          targetId: first.pex.id,
          result: 'SUCCESS',
        },
      }),
    ).toBe(1);

    // Step 5: Replay on already resolved exception denied (409)
    await request(app.getHttpServer())
      .post(`/api/payment-exceptions/${first.pex.id}/refund`)
      .set('Cookie', adminCookie)
      .set('Origin', WEB_ORIGIN)
      .send(validRefundBody)
      .expect(409);

    // Step 6: Second Open exception -> reused transferReference AND reused transferEvidence with NEW reference
    const second = await setupConfirmedUnissued100k();
    const reusedRef = await request(app.getHttpServer())
      .post(`/api/payment-exceptions/${second.pex.id}/refund`)
      .set('Cookie', adminCookie)
      .set('Origin', WEB_ORIGIN)
      .send({
        ...validRefundBody,
        transferEvidence: `bank-slip://tc04-distinct/${randomUUID().slice(0, 8)}`,
      })
      .expect(409);
    expect(reusedRef.body.code).toBe('DUPLICATE_TRANSFER_REFERENCE');

    const reusedProof = await request(app.getHttpServer())
      .post(`/api/payment-exceptions/${second.pex.id}/refund`)
      .set('Cookie', adminCookie)
      .set('Origin', WEB_ORIGIN)
      .send({
        ...validRefundBody,
        transferReference: `REFUND-F06-NEW-${randomUUID().slice(0, 8)}`,
        transferEvidence: proofText,
      })
      .expect(409);
    expect(reusedProof.body.code).toBe('DUPLICATE_TRANSFER_EVIDENCE');
    expect(reusedProof.body.guard).toBe('DUPLICATE_TRANSFER_EVIDENCE');
    expect(
      (await prisma.paymentException.findUniqueOrThrow({ where: { id: second.pex.id } }))
        .status,
    ).toBe(PaymentExceptionStatus.OPEN);

    // Step 7: Audit-write failure rolls back refund, exception closure, and Allocation release atomically
    const third = await setupConfirmedUnissued100k();
    const thirdAvailBefore = await prisma.allocation.count({
      where: { ticketTypeId: third.ticketType.id, reservationId: null },
    });
    await withConditionalAuditFailureTrigger(
      'PAYMENT_EXCEPTION_RESOLVED',
      third.pex.id,
      async () => {
        await request(app.getHttpServer())
          .post(`/api/payment-exceptions/${third.pex.id}/refund`)
          .set('Cookie', adminCookie)
          .set('Origin', WEB_ORIGIN)
          .send({
            ...validRefundBody,
            transferReference: `REFUND-F06-AUD-${randomUUID().slice(0, 8)}`,
            transferEvidence: `bank-slip://tc04-aud/${randomUUID().slice(0, 8)}`,
          })
          .expect(500);
      },
    );
    expect(
      (await prisma.paymentException.findUniqueOrThrow({ where: { id: third.pex.id } }))
        .status,
    ).toBe(PaymentExceptionStatus.OPEN);
    expect(
      await prisma.externalRefund.count({
        where: { paymentReceiptId: third.rcpt.id },
      }),
    ).toBe(0);
    expect(
      await prisma.allocation.count({
        where: { ticketTypeId: third.ticketType.id, reservationId: null },
      }),
    ).toBe(thirdAvailBefore);
  });

  it('TC-F06-06 & TC-F06-07: enforces BR-20 at exact expiry t, t + 1ms (pre-commit rollback -> late), and straddling commit interval (Pending commit-time evidence, no auto Ticket)', async () => {
    const expiry = new Date('2026-12-17T03:15:00.000Z');

    // TC-F06-06: starts before t, delay pushes pre-commit check to exact t -> rolls back TX-A & records durable LATE_PAYMENT
    clock.setNow(new Date(expiry.getTime() - 10));
    const atExpiry = await createIsolatedScenario({
      priceVnd: 50_000,
      expiresAt: expiry,
    });
    txHook.setHandler(async (op) => {
      if (op === 'txABeforeCommit') {
        clock.setNow(expiry); // exact boundary t
      }
    });
    const resAt = await request(app.getHttpServer())
      .post('/api/payments/sepay/ipn')
      .set('X-Secret-Key', IPN_SECRET)
      .send(
        makeIpnPayload({
          invoiceCode: atExpiry.invoiceCode,
          providerRef: `f06-e2e-tc06-${randomUUID().slice(0, 8)}`,
        }),
      )
      .expect(200);
    expect(resAt.body.outcome).toBe('LATE_PAYMENT_RECORDED');
    expect(resAt.body.br20Evidence.rolledBack).toBe(true);
    expect(resAt.body.br20Evidence.verdict).toBe('LATE');
    expect(await computeEventGross(atExpiry.event.id)).toBe(0);
    expect(
      await prisma.ticket.count({
        where: { reservationId: atExpiry.reservation.id },
      }),
    ).toBe(0);

    // TC-F06-07: delay pushes pre-commit check to t + 1ms -> rolls back TX-A & records durable LATE_PAYMENT
    clock.setNow(new Date(expiry.getTime() - 10));
    const afterExpiry = await createIsolatedScenario({
      priceVnd: 50_000,
      expiresAt: expiry,
    });
    txHook.setHandler(async (op) => {
      if (op === 'txABeforeCommit') {
        clock.setNow(new Date(expiry.getTime() + 1)); // t + 1ms
      }
    });
    const resAfter = await request(app.getHttpServer())
      .post('/api/payments/sepay/ipn')
      .set('X-Secret-Key', IPN_SECRET)
      .send(
        makeIpnPayload({
          invoiceCode: afterExpiry.invoiceCode,
          providerRef: `f06-e2e-tc07-${randomUUID().slice(0, 8)}`,
        }),
      )
      .expect(200);
    expect(resAfter.body.outcome).toBe('LATE_PAYMENT_RECORDED');
    expect(resAfter.body.br20Evidence.rolledBack).toBe(true);
    expect(await computeEventGross(afterExpiry.event.id)).toBe(0);

    // Straddling commit window [t - 1ms, t + 1ms] during pre-commit check -> TX-A rolls back BEFORE
    // committing write-once confirmingPaymentReceiptId! Receipt & exception retained for reconciliation,
    // stored status stays HOLDING, confirmingPaymentReceiptId stays null, ticketId is null, and gross is 0!
    const adminCookie = await signInAs('usr_admin');
    clock.setNow(new Date(expiry.getTime() - 1));
    const straddle = await createIsolatedScenario({
      priceVnd: 50_000,
      expiresAt: expiry,
    });
    const straddleRef = `f06-e2e-straddle-${randomUUID().slice(0, 8)}`;
    const straddlePayload = makeIpnPayload({
      invoiceCode: straddle.invoiceCode,
      providerRef: straddleRef,
    });
    txHook.setHandler(async (op) => {
      if (op === 'txADuringPreCommitCheck') {
        clock.setNow(new Date(expiry.getTime() + 1));
      }
    });
    const resStraddle = await request(app.getHttpServer())
      .post('/api/payments/sepay/ipn')
      .set('X-Secret-Key', IPN_SECRET)
      .send(straddlePayload)
      .expect(200);
    expect(resStraddle.body.outcome).toBe('PENDING_COMMIT_TIME_EVIDENCE');
    expect(resStraddle.body.br20Evidence.verdict).toBe(
      'PENDING_COMMIT_TIME_EVIDENCE',
    );
    expect(resStraddle.body.br20Evidence.rolledBack).toBe(true);
    expect(resStraddle.body.ticketId).toBeNull();
    expect(resStraddle.body.receiptId).toBeTruthy();
    expect(resStraddle.body.exceptionId).toBeTruthy();

    const straddleResRow = await prisma.reservation.findUniqueOrThrow({
      where: { id: straddle.reservation.id },
      include: { ticket: true, receipts: true, paymentExceptions: true },
    });
    expect(straddleResRow.status).toBe(ReservationStatus.HOLDING);
    expect(straddleResRow.confirmingPaymentReceiptId).toBeNull();
    expect(straddleResRow.ticket).toBeNull();
    expect(straddleResRow.receipts).toHaveLength(1);
    expect(straddleResRow.receipts[0].providerReference).toBe(straddleRef);
    expect(straddleResRow.paymentExceptions).toHaveLength(1);
    expect(straddleResRow.paymentExceptions[0].kind).toBe(
      PaymentExceptionKind.LATE_PAYMENT,
    );

    const straddleRevenue = await request(app.getHttpServer())
      .get(`/api/payment-exceptions/revenue/${straddle.event.id}`)
      .set('Cookie', adminCookie)
      .expect(200);
    expect(straddleRevenue.body.grossConfirmedRevenueVnd).toBe(0);
    expect(straddleRevenue.body.confirmingReceiptCount).toBe(0);
    expect(straddleRevenue.body.issuedTicketCount).toBe(0);
    expect(await computeEventGross(straddle.event.id)).toBe(0);

    // Replay straddled IPN -> R2 idempotent, still 0 tickets, 0 gross, 1 receipt, 1 exception
    txHook.setHandler(null);
    const straddleReplay = await request(app.getHttpServer())
      .post('/api/payments/sepay/ipn')
      .set('X-Secret-Key', IPN_SECRET)
      .send(straddlePayload)
      .expect(200);
    expect(straddleReplay.body.rule).toBe('R2');
    expect(straddleReplay.body.outcome).toBe('IDEMPOTENT_REPLAY');
    expect(straddleReplay.body.ticketId).toBeNull();
    expect(await computeEventGross(straddle.event.id)).toBe(0);

    // Admin list shows only the LATE_PAYMENT pending-evidence exception (canRetryIssuance: false, no ISSUANCE_FAILURE)
    const straddleAdminList = await request(app.getHttpServer())
      .get(
        `/api/payment-exceptions?invoiceCode=${encodeURIComponent(straddle.invoiceCode)}`,
      )
      .set('Cookie', adminCookie)
      .expect(200);
    expect(straddleAdminList.body.exceptions).toHaveLength(1);
    expect(straddleAdminList.body.exceptions[0].kind).toBe(
      PaymentExceptionKind.LATE_PAYMENT,
    );
    expect(straddleAdminList.body.exceptions[0].canRetryIssuance).toBe(false);
    expect(
      await prisma.ticket.count({
        where: { reservationId: straddle.reservation.id },
      }),
    ).toBe(0);

    // Pre-commit rollback while `now < expires_at` (e.g. probe starts at t - 5ms, finishes at t - 2ms,
    // measuredProbeMs = 3ms -> t - 2 + 3 = t + 1 >= t triggers rollback BEFORE expiry!):
    // Must keep HOLDING + confirmingPaymentReceiptId=null, surface PENDING_COMMIT_EVIDENCE on F05 & My Tickets,
    // block prepareCheckout() (409 without invoking payment provider), and block a 2nd IPN from confirming!
    const attendeeCookie = await signInAs('usr_attendee');
    clock.setNow(new Date(expiry.getTime() - 5));
    const preRollBeforeExpiry = await createIsolatedScenario({
      priceVnd: 50_000,
      expiresAt: expiry,
    });
    txHook.setHandler(async (op) => {
      if (op === 'txADuringPreCommitCheck') {
        clock.setNow(new Date(expiry.getTime() - 2)); // still strictly before expires_at!
      }
    });
    const resPreBefore = await request(app.getHttpServer())
      .post('/api/payments/sepay/ipn')
      .set('X-Secret-Key', IPN_SECRET)
      .send(
        makeIpnPayload({
          invoiceCode: preRollBeforeExpiry.invoiceCode,
          providerRef: `f06-e2e-preroll-before-${randomUUID().slice(0, 8)}`,
        }),
      )
      .expect(200);
    txHook.setHandler(null);
    expect(resPreBefore.body.outcome).toBe('PENDING_COMMIT_TIME_EVIDENCE');
    expect(resPreBefore.body.br20Evidence.rolledBack).toBe(true);
    expect(resPreBefore.body.ticketId).toBeNull();

    // Still strictly before expires_at (t - 2ms): F05 Order API reports PENDING_COMMIT_EVIDENCE & canCheckout=false
    const preBeforeOrder = await request(app.getHttpServer())
      .get(`/api/reservations/${preRollBeforeExpiry.reservation.id}`)
      .set('Cookie', attendeeCookie)
      .expect(200);
    expect(preBeforeOrder.body.status).toBe('PENDING_COMMIT_EVIDENCE');
    expect(preBeforeOrder.body.persistedStatus).toBe(ReservationStatus.HOLDING);
    expect(preBeforeOrder.body.isPendingCommitEvidence).toBe(true);
    expect(preBeforeOrder.body.canCheckout).toBe(false);

    // prepareCheckout MUST be rejected (409) and MUST NOT invoke payment provider!
    const providerInvocationsBefore = mockPayment.invocationCount;
    const blockedCheckout = await request(app.getHttpServer())
      .post(`/api/reservations/${preRollBeforeExpiry.reservation.id}/checkout`)
      .set('Cookie', attendeeCookie)
      .set('Origin', WEB_ORIGIN)
      .expect(409);
    expect(blockedCheckout.body.code).toBe(
      'RESERVATION_PENDING_COMMIT_EVIDENCE',
    );
    expect(mockPayment.invocationCount).toBe(providerInvocationsBefore);

    // My Tickets API also reports PENDING_COMMIT_EVIDENCE while now < expires_at
    const myTicketsPreBefore = await request(app.getHttpServer())
      .get('/api/my-tickets')
      .set('Cookie', attendeeCookie)
      .expect(200);
    const preBeforeEntry = (
      myTicketsPreBefore.body.pendingReservations as Array<{
        id: string;
        effectiveStatus: string;
        isPendingCommitEvidence: boolean;
      }>
    ).find((item) => item.id === preRollBeforeExpiry.reservation.id);
    expect(preBeforeEntry?.effectiveStatus).toBe('PENDING_COMMIT_EVIDENCE');
    expect(preBeforeEntry?.isPendingCommitEvidence).toBe(true);

    // A 2nd authenticated IPN arriving while still before expires_at (t - 1ms) MUST NOT overwrite or confirm!
    clock.setNow(new Date(expiry.getTime() - 1));
    const secondIpnWhilePending = await request(app.getHttpServer())
      .post('/api/payments/sepay/ipn')
      .set('X-Secret-Key', IPN_SECRET)
      .send(
        makeIpnPayload({
          invoiceCode: preRollBeforeExpiry.invoiceCode,
          providerRef: `f06-e2e-preroll-2nd-${randomUUID().slice(0, 8)}`,
        }),
      )
      .expect(200);
    expect(secondIpnWhilePending.body.outcome).toBe('EXTRA_TRANSFER_RECORDED');
    expect(secondIpnWhilePending.body.ticketId).toBeNull();
    const preBeforeAfterSecond = await prisma.reservation.findUniqueOrThrow({
      where: { id: preRollBeforeExpiry.reservation.id },
      include: { ticket: true },
    });
    expect(preBeforeAfterSecond.status).toBe(ReservationStatus.HOLDING);
    expect(preBeforeAfterSecond.confirmingPaymentReceiptId).toBeNull();
    expect(preBeforeAfterSecond.ticket).toBeNull();
    expect(await computeEventGross(preRollBeforeExpiry.event.id)).toBe(0);

    // Post-commit acknowledgement stall straddling expires_at -> respects Setup v0 write-once trigger,
    // withholds Ticket issuance (ticketId: null), surfaces PENDING_COMMIT_EVIDENCE on F05 order API &
    // My Tickets API (never claiming confirmed payment), excludes unproven receipt from both revenue API
    // and F08 shared source-data gross, retains Allocation while awaiting reconciliation, and releases it
    // cleanly when Admin resolves the OPEN exception with a full External Refund.
    clock.setNow(new Date(expiry.getTime() - 1));
    const postStall = await createIsolatedScenario({
      priceVnd: 50_000,
      expiresAt: expiry,
    });
    txHook.setHandler(async (op) => {
      if (op === 'txAAfterCommitBeforeUpperBound') {
        clock.setNow(new Date(expiry.getTime() + 1));
      }
    });
    const resPostStall = await request(app.getHttpServer())
      .post('/api/payments/sepay/ipn')
      .set('X-Secret-Key', IPN_SECRET)
      .send(
        makeIpnPayload({
          invoiceCode: postStall.invoiceCode,
          providerRef: `f06-e2e-poststall-${randomUUID().slice(0, 8)}`,
        }),
      )
      .expect(200);
    txHook.setHandler(null);
    expect(resPostStall.body.outcome).toBe('PENDING_COMMIT_TIME_EVIDENCE');
    expect(resPostStall.body.ticketId).toBeNull();
    expect(resPostStall.body.exceptionId).toBeTruthy();

    // F05 Order API must report PENDING_COMMIT_EVIDENCE (never CONFIRMED) with 0 tickets and retained Allocation
    const postStallOrderApi = await request(app.getHttpServer())
      .get(`/api/reservations/${postStall.reservation.id}`)
      .set('Cookie', attendeeCookie)
      .expect(200);
    expect(postStallOrderApi.body.status).toBe('PENDING_COMMIT_EVIDENCE');
    expect(postStallOrderApi.body.persistedStatus).toBe(
      ReservationStatus.CONFIRMED,
    );
    expect(postStallOrderApi.body.isPendingCommitEvidence).toBe(true);
    expect(postStallOrderApi.body.canCheckout).toBe(false);
    expect(postStallOrderApi.body.hasOpenPaymentException).toBe(true);
    expect(postStallOrderApi.body.hasAllocation).toBe(true);
    expect(postStallOrderApi.body.ticket).toBeNull();

    // My Tickets API also surfaces PENDING_COMMIT_EVIDENCE with 0 issued Tickets
    const myTicketsPostStall = await request(app.getHttpServer())
      .get('/api/my-tickets')
      .set('Cookie', attendeeCookie)
      .expect(200);
    const pendingEntry = (
      myTicketsPostStall.body.pendingReservations as Array<{
        id: string;
        effectiveStatus: string;
        isPendingCommitEvidence: boolean;
      }>
    ).find((item) => item.id === postStall.reservation.id);
    expect(pendingEntry?.effectiveStatus).toBe('PENDING_COMMIT_EVIDENCE');
    expect(pendingEntry?.isPendingCommitEvidence).toBe(true);

    // Revenue API and F08 shared source-data gross criterion both report 0 VND & 0 confirming receipts
    const postStallRev = await request(app.getHttpServer())
      .get(`/api/payment-exceptions/revenue/${postStall.event.id}`)
      .set('Cookie', adminCookie)
      .expect(200);
    expect(postStallRev.body.grossConfirmedRevenueVnd).toBe(0);
    expect(postStallRev.body.confirmingReceiptCount).toBe(0);
    expect(postStallRev.body.issuedTicketCount).toBe(0);

    const f08SourceRows = await prisma.reservation.findMany({
      where: {
        ticketType: { eventId: postStall.event.id },
        status: { in: [ReservationStatus.CONFIRMED, ReservationStatus.ISSUED] },
      },
      include: {
        confirmingPaymentReceipt: {
          select: { id: true, amountVnd: true, evidence: true },
        },
      },
    });
    expect(computeConfirmedGrossRevenue(f08SourceRows)).toEqual({
      grossConfirmedRevenueVnd: 0,
      confirmingReceiptCount: 0,
    });
    expect(
      await prisma.ticket.count({
        where: { reservationId: postStall.reservation.id },
      }),
    ).toBe(0);

    // Allocation lifecycle: F05 expiry worker preserves the held seat while reconciliation is pending
    // (no premature double-sell); Admin full External Refund resolves the exception and releases it cleanly.
    const expiryDuringPending = await reservationsService.expireSingleReservation(
      postStall.reservation.id,
    );
    expect(expiryDuringPending).toEqual({
      reservationId: postStall.reservation.id,
      expired: false,
      releasedAllocationCount: 0,
    });

    clock.setNow(new Date(expiry.getTime() + 120_000));
    const postStallRefund = await request(app.getHttpServer())
      .post(
        `/api/payment-exceptions/${resPostStall.body.exceptionId as string}/refund`,
      )
      .set('Cookie', adminCookie)
      .set('Origin', WEB_ORIGIN)
      .send({
        amountVnd: 50_000,
        transferReference: `REF-BR20-STALL-${randomUUID().slice(0, 8)}`,
        refundedAt: new Date(expiry.getTime() + 60_000).toISOString(),
        reason: 'BR-20 unproven commit-time reconciliation refund',
        transferEvidence: `bank-slip-br20-${randomUUID().slice(0, 8)}`,
        payerNotificationEvidence: 'notified-payer-br20-reconciliation',
      })
      .expect(200);
    expect(postStallRefund.body.allocationReleased).toBe(true);

    const postStallOrderAfterRefund = await request(app.getHttpServer())
      .get(`/api/reservations/${postStall.reservation.id}`)
      .set('Cookie', attendeeCookie)
      .expect(200);
    expect(postStallOrderAfterRefund.body.status).toBe(
      ReservationStatus.CONFIRMED,
    );
    expect(postStallOrderAfterRefund.body.isPendingCommitEvidence).toBe(false);
    expect(postStallOrderAfterRefund.body.isRefundReleased).toBe(true);
    expect(postStallOrderAfterRefund.body.hasAllocation).toBe(false);
    expect(postStallOrderAfterRefund.body.ticket).toBeNull();

    // My Tickets API also prioritizes committed refund state over pending reconciliation
    const myTicketsAfterRefund = await request(app.getHttpServer())
      .get('/api/my-tickets')
      .set('Cookie', attendeeCookie)
      .expect(200);
    const refundedEntry = (
      myTicketsAfterRefund.body.pendingReservations as Array<{
        id: string;
        effectiveStatus: string;
        isPendingCommitEvidence: boolean;
        isRefundReleased: boolean;
      }>
    ).find((item) => item.id === postStall.reservation.id);
    expect(refundedEntry?.effectiveStatus).toBe(ReservationStatus.CONFIRMED);
    expect(refundedEntry?.isPendingCommitEvidence).toBe(false);
    expect(refundedEntry?.isRefundReleased).toBe(true);

    const postStallRevAfterRefund = await request(app.getHttpServer())
      .get(`/api/payment-exceptions/revenue/${postStall.event.id}`)
      .set('Cookie', adminCookie)
      .expect(200);
    expect(postStallRevAfterRefund.body.grossConfirmedRevenueVnd).toBe(0);
    expect(postStallRevAfterRefund.body.confirmingReceiptCount).toBe(0);
    const f08SourceRowsAfterRefund = await prisma.reservation.findMany({
      where: {
        ticketType: { eventId: postStall.event.id },
        status: { in: [ReservationStatus.CONFIRMED, ReservationStatus.ISSUED] },
      },
      include: {
        confirmingPaymentReceipt: {
          select: { id: true, amountVnd: true, evidence: true },
        },
      },
    });
    expect(computeConfirmedGrossRevenue(f08SourceRowsAfterRefund)).toEqual({
      grossConfirmedRevenueVnd: 0,
      confirmingReceiptCount: 0,
    });
  });

  it('TC-F06-08: serializes TX-A and real F05 expiry worker on Reservation FOR UPDATE in both commit orders', async () => {
    const expiry = new Date('2026-12-17T03:15:00.000Z');

    // Order 1: TX-A acquires Reservation lock first and commits before t; waiting real F05 expiry leaves CONFIRMED/ISSUED intact
    clock.setNow(new Date(expiry.getTime() - 100));
    const txAWins = await createIsolatedScenario({
      priceVnd: 50_000,
      expiresAt: expiry,
    });
    const txALocked = createDeferred();
    const releaseTxA = createDeferred();
    txHook.setHandler(async (op, targetId) => {
      if (op === 'txAAfterReservationLock' && targetId === txAWins.reservation.id) {
        txALocked.resolve();
        await releaseTxA.promise;
      }
    });
    const ipnPromise1 = startRequest(
      request(app.getHttpServer())
        .post('/api/payments/sepay/ipn')
        .set('X-Secret-Key', IPN_SECRET)
        .send(
          makeIpnPayload({
            invoiceCode: txAWins.invoiceCode,
            providerRef: `f06-e2e-tc08-a-${randomUUID().slice(0, 8)}`,
          }),
        ),
    );
    await txALocked.promise;
    const expiryPromise1 = reservationsService.expireSingleReservation(
      txAWins.reservation.id,
    );
    await new Promise((r) => setTimeout(r, 60));
    releaseTxA.resolve();

    const [ipnRes1, expRes1] = await Promise.all([ipnPromise1, expiryPromise1]);
    expect(ipnRes1.body.outcome).toBe('CONFIRMED_AND_ISSUED');
    expect(expRes1).toEqual({
      reservationId: txAWins.reservation.id,
      expired: false,
      releasedAllocationCount: 0,
    });
    expect(await computeEventGross(txAWins.event.id)).toBe(50_000);

    // Order 2: Real F05 expiry worker acquires Reservation lock first at expiry and commits release; waiting TX-A records LATE_PAYMENT
    clock.setNow(expiry);
    const expiryWins = await createIsolatedScenario({
      priceVnd: 50_000,
      expiresAt: expiry,
    });
    const expLocked = createDeferred();
    const releaseExp = createDeferred();
    txHook.setHandler(async (op, targetId) => {
      if (op === 'expireReservation' && targetId === expiryWins.reservation.id) {
        expLocked.resolve();
        await releaseExp.promise;
      }
    });
    const expiryPromise2 = reservationsService.expireSingleReservation(
      expiryWins.reservation.id,
    );
    await expLocked.promise;
    const ipnPromise2 = startRequest(
      request(app.getHttpServer())
        .post('/api/payments/sepay/ipn')
        .set('X-Secret-Key', IPN_SECRET)
        .send(
          makeIpnPayload({
            invoiceCode: expiryWins.invoiceCode,
            providerRef: `f06-e2e-tc08-b-${randomUUID().slice(0, 8)}`,
          }),
        ),
    );
    await new Promise((r) => setTimeout(r, 60));
    releaseExp.resolve();

    const [expRes2, ipnRes2] = await Promise.all([expiryPromise2, ipnPromise2]);
    expect(expRes2).toEqual({
      reservationId: expiryWins.reservation.id,
      expired: true,
      releasedAllocationCount: 1,
    });
    expect(ipnRes2.body.outcome).toBe('LATE_PAYMENT_RECORDED');
    expect(await computeEventGross(expiryWins.event.id)).toBe(0);
    expect(
      await prisma.allocation.count({
        where: { reservationId: expiryWins.reservation.id },
      }),
    ).toBe(0);
  });

  it('TC-F06-09, TC-F06-10, TC-F06-11, TC-F06-12, TC-F06-13, TC-F06-14: covers extra transfer, free atomic issuance + rollback, mail failure + resend, disabled club visibility, payer report without IPN, and Admin access control', async () => {
    const baseTime = new Date('2026-12-17T03:00:00.000Z');
    clock.setNow(baseTime);
    const adminCookie = await signInAs('usr_admin');
    const attendeeCookie = await signInAs('usr_attendee');
    const otherAttendeeCookie = await signInAs('usr_attendee_check_in');

    // TC-F06-11: Mail fails after durable TX-B commit -> Ticket remains in My Tickets; Admin resends same Ticket; Attendee denied
    mail.failNext(1, 'SMTP_DOWN');
    const mailScenario = await createIsolatedScenario({ priceVnd: 50_000 });
    const paidRes = await request(app.getHttpServer())
      .post('/api/payments/sepay/ipn')
      .set('X-Secret-Key', IPN_SECRET)
      .send(
        makeIpnPayload({
          invoiceCode: mailScenario.invoiceCode,
          providerRef: `f06-e2e-tc11-${randomUUID().slice(0, 8)}`,
        }),
      )
      .expect(200);
    expect(paidRes.body.outcome).toBe('CONFIRMED_AND_ISSUED');
    expect(paidRes.body.issuance.emailDispatch.accepted).toBe(false);
    const ticketId = paidRes.body.ticketId as string;

    // Owner still opens Ticket QR in My Tickets (TC-F06-11 & TC-F06-12)
    const myTicket = await request(app.getHttpServer())
      .get(`/api/my-tickets/${ticketId}`)
      .set('Cookie', attendeeCookie)
      .expect(200);
    expect(myTicket.body.id).toBe(ticketId);
    expect(myTicket.body.latestEmailDispatch.status).toBe('FAILED');

    // Clean TC-F06-11: with ZERO PaymentExceptions for this Ticket, Admin sees it in failedEmailDispatches and resends directly by ticketId
    expect(
      await prisma.paymentException.count({
        where: { reservationId: mailScenario.reservation.id },
      }),
    ).toBe(0);
    const listWithFailedEmail = await request(app.getHttpServer())
      .get('/api/payment-exceptions')
      .set('Cookie', adminCookie)
      .expect(200);
    expect(
      (listWithFailedEmail.body.failedEmailDispatches as { ticketId: string }[]).some(
        (d) => d.ticketId === ticketId,
      ),
    ).toBe(true);

    // Attendee denied direct ticket resend (403)
    await request(app.getHttpServer())
      .post(`/api/payment-exceptions/tickets/${ticketId}/resend-email`)
      .set('Cookie', attendeeCookie)
      .set('Origin', WEB_ORIGIN)
      .expect(403);

    // Active Admin resends directly by ticketId without needing any PaymentException
    const directResent = await request(app.getHttpServer())
      .post(`/api/payment-exceptions/tickets/${ticketId}/resend-email`)
      .set('Cookie', adminCookie)
      .set('Origin', WEB_ORIGIN)
      .expect(200);
    expect(directResent.body.accepted).toBe(true);
    expect(directResent.body.ticketId).toBe(ticketId);

    const listAfterDirectResend = await request(app.getHttpServer())
      .get('/api/payment-exceptions')
      .set('Cookie', adminCookie)
      .expect(200);
    expect(
      (listAfterDirectResend.body.failedEmailDispatches as { ticketId: string }[]).some(
        (d) => d.ticketId === ticketId,
      ),
    ).toBe(false);

    // Non-owner Attendee denied (403) (TC-F06-12)
    await request(app.getHttpServer())
      .get(`/api/my-tickets/${ticketId}`)
      .set('Cookie', otherAttendeeCookie)
      .expect(403);

    // Disabled Club still preserves owner Ticket visibility (TC-F06-12)
    const disabledClubScenario = await createIsolatedScenario({
      priceVnd: 50_000,
      clubId: 'org_club_disabled',
    });
    const disabledPaid = await request(app.getHttpServer())
      .post('/api/payments/sepay/ipn')
      .set('X-Secret-Key', IPN_SECRET)
      .send(
        makeIpnPayload({
          invoiceCode: disabledClubScenario.invoiceCode,
          providerRef: `f06-e2e-tc12-${randomUUID().slice(0, 8)}`,
        }),
      )
      .expect(200);
    const disabledTicket = await request(app.getHttpServer())
      .get(`/api/my-tickets/${disabledPaid.body.ticketId as string}`)
      .set('Cookie', attendeeCookie)
      .expect(200);
    expect(disabledTicket.body.event.clubStatus).toBe(OrganisationStatus.DISABLED);
    expect(qrService.verify(disabledTicket.body.qrToken as string)?.ticketId).toBe(
      disabledPaid.body.ticketId,
    );

    // TC-F06-09: Extra transfer (different providerRef) for already-issued paid reservation + replay
    const extraRef = `f06-e2e-tc09-${randomUUID().slice(0, 8)}`;
    const extraPayload = makeIpnPayload({
      invoiceCode: mailScenario.invoiceCode,
      providerRef: extraRef,
      amount: 50_000,
    });
    const extraFirst = await request(app.getHttpServer())
      .post('/api/payments/sepay/ipn')
      .set('X-Secret-Key', IPN_SECRET)
      .send(extraPayload)
      .expect(200);
    expect(extraFirst.body.rule).toBe('R10');
    expect(extraFirst.body.outcome).toBe('EXTRA_TRANSFER_RECORDED');
    const extraExceptionId = extraFirst.body.exceptionId as string;

    await request(app.getHttpServer())
      .post('/api/payments/sepay/ipn')
      .set('X-Secret-Key', IPN_SECRET)
      .send(extraPayload)
      .expect(200);
    expect(await computeEventGross(mailScenario.event.id)).toBe(50_000);
    expect(
      await prisma.ticket.count({
        where: { reservationId: mailScenario.reservation.id },
      }),
    ).toBe(1);

    // Admin resends email via exception for same Ticket; Attendee denied (TC-F06-11)
    await request(app.getHttpServer())
      .post(`/api/payment-exceptions/${extraExceptionId}/resend-email`)
      .set('Cookie', attendeeCookie)
      .set('Origin', WEB_ORIGIN)
      .expect(403);
    const resent = await request(app.getHttpServer())
      .post(`/api/payment-exceptions/${extraExceptionId}/resend-email`)
      .set('Cookie', adminCookie)
      .set('Origin', WEB_ORIGIN)
      .expect(200);
    expect(resent.body.accepted).toBe(true);
    expect(resent.body.ticketId).toBe(ticketId);

    // TC-F06-10 (end-to-end HTTP via POST /api/reservations wired to F06 TicketIssuanceService + post-commit 0 VND email):
    const freeEventSuffix = randomUUID().slice(0, 8);
    const freeHttpEvent = await prisma.event.create({
      data: {
        clubId: 'org_club_a',
        approvalUnitId: 'org_unit_a',
        title: `F06 Free HTTP Event ${freeEventSuffix}`,
        description: '0 VND HTTP issuance & email E2E',
        eventStart: new Date(baseTime.getTime() + 48 * 3_600_000),
        eventEnd: new Date(baseTime.getTime() + 50 * 3_600_000),
        location: 'Free Hall',
        capacity: 50,
        poster: '/fixtures/event-poster.png',
        status: EventStatus.PUBLISHED,
      },
    });
    const freeHttpTt = await prisma.ticketType.create({
      data: {
        eventId: freeHttpEvent.id,
        name: 'Free Pass',
        priceVnd: 0,
        quantity: 3,
        perAccountLimit: 5,
        salesStart: new Date(baseTime.getTime() - 3_600_000),
        salesEnd: new Date(baseTime.getTime() + 24 * 3_600_000),
      },
    });
    await prisma.allocation.createMany({
      data: Array.from({ length: 3 }, () => ({
        ticketTypeId: freeHttpTt.id,
        reservationId: null,
      })),
    });

    const dispatchesBeforeFree = mail.getDispatches().length;
    const freeReqCode = `req-f06-free-http-${freeEventSuffix}`;
    const freeHttpRes = await request(app.getHttpServer())
      .post('/api/reservations')
      .set('Cookie', attendeeCookie)
      .set('Origin', WEB_ORIGIN)
      .send({
        ticketTypeId: freeHttpTt.id,
        quantity: 1,
        requestCode: freeReqCode,
      })
      .expect(201);
    expect(freeHttpRes.body.created).toBe(true);
    expect(freeHttpRes.body.reservation.status).toBe(ReservationStatus.ISSUED);
    const freeHttpTicketId = freeHttpRes.body.reservation.ticket.id as string;
    expect(
      qrService.verify(freeHttpRes.body.reservation.ticket.qrToken as string)
        ?.ticketId,
    ).toBe(freeHttpTicketId);
    expect(mail.getDispatches().length).toBe(dispatchesBeforeFree + 1);
    expect(
      await prisma.ticketEmailDispatch.count({
        where: {
          ticketId: freeHttpTicketId,
          status: 'ACCEPTED',
          triggeredBy: 'AUTO_ISSUANCE',
        },
      }),
    ).toBe(1);
    expect(
      await prisma.paymentReceipt.count({
        where: { reservationId: freeHttpRes.body.reservation.id as string },
      }),
    ).toBe(0);
    expect(await computeEventGross(freeHttpEvent.id)).toBe(0);

    // Idempotent retry via POST /api/reservations returns same Reservation & Ticket with NO duplicate email
    const freeHttpRetry = await request(app.getHttpServer())
      .post('/api/reservations')
      .set('Cookie', attendeeCookie)
      .set('Origin', WEB_ORIGIN)
      .send({
        ticketTypeId: freeHttpTt.id,
        quantity: 1,
        requestCode: freeReqCode,
      })
      .expect(200);
    expect(freeHttpRetry.body.created).toBe(false);
    expect(freeHttpRetry.body.reservation.id).toBe(
      freeHttpRes.body.reservation.id,
    );
    expect(freeHttpRetry.body.reservation.ticket.id).toBe(freeHttpTicketId);
    expect(mail.getDispatches().length).toBe(dispatchesBeforeFree + 1);

    // Pre-commit rollback via POST /api/reservations rolls back Reservation/Allocation/Ticket and sends 0 email
    txHook.setHandler(async (op) => {
      if (op === 'beforeFreeCommit') {
        throw new Error('INJECTED_FREE_HTTP_PRE_COMMIT_ROLLBACK');
      }
    });
    const freeRollbackCode = `req-f06-free-rb-${freeEventSuffix}`;
    await request(app.getHttpServer())
      .post('/api/reservations')
      .set('Cookie', attendeeCookie)
      .set('Origin', WEB_ORIGIN)
      .send({
        ticketTypeId: freeHttpTt.id,
        quantity: 1,
        requestCode: freeRollbackCode,
      })
      .expect(500);
    txHook.setHandler(null);
    expect(
      await prisma.reservation.count({
        where: { requestCode: freeRollbackCode },
      }),
    ).toBe(0);
    expect(
      await prisma.allocation.count({
        where: { ticketTypeId: freeHttpTt.id, reservationId: null },
      }),
    ).toBe(2);
    expect(mail.getDispatches().length).toBe(dispatchesBeforeFree + 1);

    // Mail failure after 0 VND commit preserves Ticket and logs FAILED dispatch for Admin resend
    mail.failNext(1, 'FREE_SMTP_DOWN');
    const freeMailFailRes = await request(app.getHttpServer())
      .post('/api/reservations')
      .set('Cookie', attendeeCookie)
      .set('Origin', WEB_ORIGIN)
      .send({
        ticketTypeId: freeHttpTt.id,
        quantity: 1,
        requestCode: `req-f06-free-mf-${freeEventSuffix}`,
      })
      .expect(201);
    const freeMailFailTicketId = freeMailFailRes.body.reservation.ticket
      .id as string;
    const freeTicketView = await request(app.getHttpServer())
      .get(`/api/my-tickets/${freeMailFailTicketId}`)
      .set('Cookie', attendeeCookie)
      .expect(200);
    expect(freeTicketView.body.latestEmailDispatch.status).toBe('FAILED');
    const freeResent = await request(app.getHttpServer())
      .post(`/api/payment-exceptions/tickets/${freeMailFailTicketId}/resend-email`)
      .set('Cookie', adminCookie)
      .set('Origin', WEB_ORIGIN)
      .expect(200);
    expect(freeResent.body.accepted).toBe(true);

    // TC-F06-13: Payer reports paid without IPN -> OPEN REPORTED_NO_IPN, 0 Receipt/Ticket/Gross; then valid IPN confirms
    const reportScenario = await createIsolatedScenario({ priceVnd: 50_000 });
    const reportRes = await request(app.getHttpServer())
      .post(`/api/my-tickets/reservations/${reportScenario.reservation.id}/report-payment`)
      .set('Cookie', attendeeCookie)
      .set('Origin', WEB_ORIGIN)
      .send({
        evidenceReference: 'screenshot://payer-transfer-01',
        returnStatus: 'success',
        note: 'Transferred via banking app',
      })
      .expect(201);
    expect(reportRes.body.kind).toBe('REPORTED_NO_IPN');
    expect(
      await prisma.paymentReceipt.count({
        where: { reservationId: reportScenario.reservation.id },
      }),
    ).toBe(0);
    expect(await computeEventGross(reportScenario.event.id)).toBe(0);

    // Subsequent authenticated IPN still goes through normal BR-17/BR-20 confirmation
    const afterReportIpn = await request(app.getHttpServer())
      .post('/api/payments/sepay/ipn')
      .set('X-Secret-Key', IPN_SECRET)
      .send(
        makeIpnPayload({
          invoiceCode: reportScenario.invoiceCode,
          providerRef: `f06-e2e-tc13-${randomUUID().slice(0, 8)}`,
        }),
      )
      .expect(200);
    expect(afterReportIpn.body.outcome).toBe('CONFIRMED_AND_ISSUED');

    // TC-F06-14: Admin list/detail access vs Guest (401) and Attendee (403); unmatched has no fabricated reservation
    await request(app.getHttpServer()).get('/api/payment-exceptions').expect(401);
    await request(app.getHttpServer())
      .get('/api/payment-exceptions')
      .set('Cookie', attendeeCookie)
      .expect(403);

    const unmatchedDetail = await request(app.getHttpServer())
      .get('/api/payment-exceptions/pex_unmatched')
      .set('Cookie', adminCookie)
      .expect(200);
    expect(unmatchedDetail.body.reservation).toBeNull();
    expect(unmatchedDetail.body.receipt.providerReference).toBe(
      'sepay_fixture_rcpt_unmatched',
    );
    expect(JSON.stringify(unmatchedDetail.body)).not.toContain(IPN_SECRET);
  });

  it('TC-F06-15 & TC-F06-16: enforces BR-19 refund guards (partial/split/excess/unmatched/expired/already-refunded/audit-fail/stale-session lock & revocation) and issued/used Ticket policy review', async () => {
    const baseTime = new Date('2026-12-17T03:00:00.000Z');
    clock.setNow(baseTime);
    const adminCookie = await signInAs('usr_admin');
    const attendeeCookie = await signInAs('usr_attendee');

    // 1. Unmatched 100,000 VND receipt -> audit failure rollback (DT-F06-03 R9), then valid full refund with 0 allocation release
    const unmatchedRcpt = await prisma.paymentReceipt.create({
      data: {
        reservationId: null,
        providerReference: `f06-e2e-tc15-unm-${randomUUID().slice(0, 8)}`,
        invoiceCode: 'inv-f06-unmatched-100k',
        amountVnd: 100_000,
        currency: 'VND',
        reconciliationStatus: PaymentReconciliationStatus.UNMATCHED,
        receivedAt: new Date(baseTime.getTime() - 20 * 60_000),
      },
    });
    const unmatchedPex = await prisma.paymentException.create({
      data: {
        reservationId: null,
        paymentReceiptId: unmatchedRcpt.id,
        kind: PaymentExceptionKind.MISMATCH,
        status: PaymentExceptionStatus.OPEN,
      },
    });

    const baseRefund = (suffix: string, amountVnd = 100_000) => ({
      amountVnd,
      transferReference: `REF-TC15-${suffix}-${randomUUID().slice(0, 6)}`,
      refundedAt: new Date(baseTime.getTime() - 5 * 60_000).toISOString(),
      reason: 'BR-19 test refund',
      transferEvidence: `proof://tc15/${suffix}/${randomUUID().slice(0, 6)}`,
      payerNotificationEvidence: `notice://tc15/${suffix}`,
    });

    // Attendee denied (403)
    await request(app.getHttpServer())
      .post(`/api/payment-exceptions/${unmatchedPex.id}/refund`)
      .set('Cookie', attendeeCookie)
      .set('Origin', WEB_ORIGIN)
      .send(baseRefund('att'))
      .expect(403);

    // Partial (99,999) and Split -> 409 policy review retained, exception stays OPEN
    const partial = await request(app.getHttpServer())
      .post(`/api/payment-exceptions/${unmatchedPex.id}/refund`)
      .set('Cookie', adminCookie)
      .set('Origin', WEB_ORIGIN)
      .send(baseRefund('partial', 99_999))
      .expect(409);
    expect(partial.body.policyStatus).toBe('PENDING');

    const split = await request(app.getHttpServer())
      .post(`/api/payment-exceptions/${unmatchedPex.id}/refund`)
      .set('Cookie', adminCookie)
      .set('Origin', WEB_ORIGIN)
      .send({ ...baseRefund('split', 100_000), isSplitTransfer: true })
      .expect(409);
    expect(split.body.policyStatus).toBe('PENDING');

    // Excess (100,001) -> 400 rejected
    await request(app.getHttpServer())
      .post(`/api/payment-exceptions/${unmatchedPex.id}/refund`)
      .set('Cookie', adminCookie)
      .set('Origin', WEB_ORIGIN)
      .send(baseRefund('excess', 100_001))
      .expect(400);

    // Audit failure on unmatched (DT-F06-03 R9) -> rolls back completely
    await withConditionalAuditFailureTrigger(
      'PAYMENT_EXCEPTION_RESOLVED',
      unmatchedPex.id,
      async () => {
        await request(app.getHttpServer())
          .post(`/api/payment-exceptions/${unmatchedPex.id}/refund`)
          .set('Cookie', adminCookie)
          .set('Origin', WEB_ORIGIN)
          .send(baseRefund('unm-aud'))
          .expect(500);
      },
    );
    expect(
      (await prisma.paymentException.findUniqueOrThrow({ where: { id: unmatchedPex.id } }))
        .status,
    ).toBe(PaymentExceptionStatus.OPEN);

    // Valid unmatched full refund -> RESOLVED, 0 allocations released
    const unmatchedResolved = await request(app.getHttpServer())
      .post(`/api/payment-exceptions/${unmatchedPex.id}/refund`)
      .set('Cookie', adminCookie)
      .set('Origin', WEB_ORIGIN)
      .send(baseRefund('unm-ok'))
      .expect(200);
    expect(unmatchedResolved.body.allocationReleased).toBe(false);

    // Already-refunded receipt on another open exception -> 409 RECEIPT_ALREADY_REFUNDED + policy review
    const secondPexOnRefundedRcpt = await prisma.paymentException.create({
      data: {
        reservationId: null,
        paymentReceiptId: unmatchedRcpt.id,
        kind: PaymentExceptionKind.MISMATCH,
        status: PaymentExceptionStatus.OPEN,
      },
    });
    const alreadyRef = await request(app.getHttpServer())
      .post(`/api/payment-exceptions/${secondPexOnRefundedRcpt.id}/refund`)
      .set('Cookie', adminCookie)
      .set('Origin', WEB_ORIGIN)
      .send(baseRefund('already'))
      .expect(409);
    expect(alreadyRef.body.code).toBe('RECEIPT_ALREADY_REFUNDED');
    expect(alreadyRef.body.policyStatus).toBe('PENDING');

    // 2. Expired reservation 100,000 VND late receipt -> valid full refund, stays EXPIRED, 0 allocation release
    const expSc = await createIsolatedScenario({
      priceVnd: 100_000,
      holdStatus: ReservationStatus.EXPIRED,
      withAllocation: false,
      expiresAt: new Date(baseTime.getTime() - 60_000),
    });
    const lateRcpt = await prisma.paymentReceipt.create({
      data: {
        reservationId: expSc.reservation.id,
        providerReference: `f06-e2e-tc15-exp-${randomUUID().slice(0, 8)}`,
        invoiceCode: expSc.invoiceCode,
        amountVnd: 100_000,
        currency: 'VND',
        reconciliationStatus: PaymentReconciliationStatus.MATCHED,
        receivedAt: new Date(baseTime.getTime() - 10 * 60_000),
      },
    });
    const latePex = await prisma.paymentException.create({
      data: {
        reservationId: expSc.reservation.id,
        paymentReceiptId: lateRcpt.id,
        kind: PaymentExceptionKind.LATE_PAYMENT,
        status: PaymentExceptionStatus.OPEN,
      },
    });
    const expResolved = await request(app.getHttpServer())
      .post(`/api/payment-exceptions/${latePex.id}/refund`)
      .set('Cookie', adminCookie)
      .set('Origin', WEB_ORIGIN)
      .send(baseRefund('exp-ok'))
      .expect(200);
    expect(expResolved.body.allocationReleased).toBe(false);
    expect(expResolved.body.reservationStatus).toBe('EXPIRED');

    // 3. Stale Admin session variants (A: account LOCKED, B: ADMINISTRATOR role revoked)
    const staleSc = await createIsolatedScenario({ priceVnd: 100_000 });
    const staleRcpt = await prisma.paymentReceipt.create({
      data: {
        reservationId: staleSc.reservation.id,
        providerReference: `f06-e2e-tc15-stale-${randomUUID().slice(0, 8)}`,
        invoiceCode: staleSc.invoiceCode,
        amountVnd: 100_000,
        currency: 'VND',
        reconciliationStatus: PaymentReconciliationStatus.MATCHED,
        receivedAt: new Date(baseTime.getTime() - 10 * 60_000),
      },
    });
    await prisma.reservation.update({
      where: { id: staleSc.reservation.id },
      data: {
        status: ReservationStatus.CONFIRMED,
        confirmingPaymentReceiptId: staleRcpt.id,
      },
    });
    const stalePex = await prisma.paymentException.create({
      data: {
        reservationId: staleSc.reservation.id,
        paymentReceiptId: staleRcpt.id,
        kind: PaymentExceptionKind.ISSUANCE_FAILURE,
        status: PaymentExceptionStatus.OPEN,
      },
    });

    // Create an isolated temporary Admin user for stale-session lock & revocation tests
    const tempAdminId = `usr_admin_tmp_${randomUUID().slice(0, 6)}`;
    await prisma.user.create({
      data: {
        id: tempAdminId,
        code: tempAdminId,
        displayName: 'Temp Admin',
        email: `${tempAdminId}@unievent.example`,
        status: UserStatus.ACTIVE,
        emailVerifiedAt: new Date(baseTime.getTime() - 86_400_000),
      },
    });
    const tempRa = await prisma.roleAssignment.create({
      data: { userId: tempAdminId, role: Role.ADMINISTRATOR },
    });
    try {
      // Variant A: Lock account after login
      const lockedSession = await signInAs(tempAdminId);
      await prisma.user.update({
        where: { id: tempAdminId },
        data: { status: UserStatus.LOCKED },
      });
      await request(app.getHttpServer())
        .post(`/api/payment-exceptions/${stalePex.id}/refund`)
        .set('Cookie', lockedSession)
        .set('Origin', WEB_ORIGIN)
        .send(baseRefund('locked-admin'))
        .expect(401);

      // Variant B: Re-activate account, sign in, then revoke ADMINISTRATOR role
      await prisma.user.update({
        where: { id: tempAdminId },
        data: { status: UserStatus.ACTIVE },
      });
      const revokedSession = await signInAs(tempAdminId);
      await prisma.roleAssignment.update({
        where: { id: tempRa.id },
        data: { revokedAt: baseTime },
      });
      await request(app.getHttpServer())
        .post(`/api/payment-exceptions/${stalePex.id}/refund`)
        .set('Cookie', revokedSession)
        .set('Origin', WEB_ORIGIN)
        .send(baseRefund('revoked-admin'))
        .expect(403);

      // Exception still OPEN after both denied stale sessions
      expect(
        (await prisma.paymentException.findUniqueOrThrow({ where: { id: stalePex.id } }))
          .status,
      ).toBe(PaymentExceptionStatus.OPEN);
    } finally {
      await prisma.session.deleteMany({ where: { userId: tempAdminId } });
      await prisma.roleAssignment.deleteMany({ where: { userId: tempAdminId } });
      await prisma.user.deleteMany({ where: { id: tempAdminId } });
    }

    // 4. Selected-receipt refund followed by retry issuance (denied) & IPN replay (DT-F06-02 R8)
    await request(app.getHttpServer())
      .post(`/api/payment-exceptions/${stalePex.id}/refund`)
      .set('Cookie', adminCookie)
      .set('Origin', WEB_ORIGIN)
      .send(baseRefund('stale-ok'))
      .expect(200);
    await request(app.getHttpServer())
      .post(`/api/payment-exceptions/${stalePex.id}/retry-issuance`)
      .set('Cookie', adminCookie)
      .set('Origin', WEB_ORIGIN)
      .expect(409);
    const r8Replay = await request(app.getHttpServer())
      .post('/api/payments/sepay/ipn')
      .set('X-Secret-Key', IPN_SECRET)
      .send(
        makeIpnPayload({
          invoiceCode: staleSc.invoiceCode,
          providerRef: staleRcpt.providerReference,
          amount: 100_000,
        }),
      )
      .expect(200);
    expect(r8Replay.body.rule).toBe('R2');
    expect(
      await prisma.ticket.count({
        where: { reservationId: staleSc.reservation.id },
      }),
    ).toBe(0);

    // 5. TC-F06-16: Issued and Checked-In Ticket external refund -> PolicyReviewRecord PENDING, Ticket/Attendance/Gross unchanged
    const issuedSc = await createIsolatedScenario({ priceVnd: 100_000 });
    const issuedIpn = await request(app.getHttpServer())
      .post('/api/payments/sepay/ipn')
      .set('X-Secret-Key', IPN_SECRET)
      .send(
        makeIpnPayload({
          invoiceCode: issuedSc.invoiceCode,
          providerRef: `f06-e2e-tc16-${randomUUID().slice(0, 8)}`,
          amount: 100_000,
        }),
      )
      .expect(200);
    const issuedTicketId = issuedIpn.body.ticketId as string;

    // Mark checked-in for used-ticket variant
    const checkedInAt = new Date(baseTime.getTime() - 60_000);
    await prisma.attendanceRecord.create({
      data: { ticketId: issuedTicketId, checkedInAt },
    });

    const policyRes = await request(app.getHttpServer())
      .post(`/api/payment-exceptions/tickets/${issuedTicketId}/policy-review`)
      .set('Cookie', adminCookie)
      .set('Origin', WEB_ORIGIN)
      .send(baseRefund('tc16-used'))
      .expect(201);
    expect(policyRes.body.policyStatus).toBe('PENDING');
    expect(policyRes.body.reasonCode).toBe('USED_TICKET_EXTERNAL_REFUND');

    const ticketAfter = await prisma.ticket.findUniqueOrThrow({
      where: { id: issuedTicketId },
      include: { attendance: true, reservation: { include: { allocation: true } } },
    });
    expect(ticketAfter.attendance?.checkedInAt?.toISOString()).toBe(
      checkedInAt.toISOString(),
    );
    expect(ticketAfter.reservation.allocation).not.toBeNull();
    expect(await computeEventGross(issuedSc.event.id)).toBe(100_000);
  });

  it('TC-F06-17: computes exact 150,000 VND BR-22 Gross Confirmed Revenue across issued, confirmed-unissued, confirmed-refunded, free, late, mismatch, unmatched and extra receipts', async () => {
    const baseTime = new Date('2026-12-17T03:00:00.000Z');
    clock.setNow(baseTime);
    const adminCookie = await signInAs('usr_admin');

    const mainSc = await createIsolatedScenario({
      priceVnd: 50_000,
      quantity: 10,
    });
    const freeTt = await prisma.ticketType.create({
      data: {
        eventId: mainSc.event.id,
        name: 'Free Pass',
        priceVnd: 0,
        quantity: 5,
        perAccountLimit: 5,
        salesStart: new Date(baseTime.getTime() - 3_600_000),
        salesEnd: new Date(baseTime.getTime() + 24 * 3_600_000),
      },
    });

    // 1. Issued paid (50,000) via IPN
    await request(app.getHttpServer())
      .post('/api/payments/sepay/ipn')
      .set('X-Secret-Key', IPN_SECRET)
      .send(
        makeIpnPayload({
          invoiceCode: mainSc.invoiceCode,
          providerRef: `f06-e2e-tc17-issued-${randomUUID().slice(0, 8)}`,
          amount: 50_000,
        }),
      )
      .expect(200);

    // Extra receipt on same issued reservation (excluded from gross)
    await request(app.getHttpServer())
      .post('/api/payments/sepay/ipn')
      .set('X-Secret-Key', IPN_SECRET)
      .send(
        makeIpnPayload({
          invoiceCode: mainSc.invoiceCode,
          providerRef: `f06-e2e-tc17-extra-${randomUUID().slice(0, 8)}`,
          amount: 50_000,
        }),
      )
      .expect(200);

    // 2. Confirmed-unissued (50,000)
    const resUnissued = await prisma.reservation.create({
      data: {
        attendeeId: 'usr_attendee',
        ticketTypeId: mainSc.ticketType.id,
        status: ReservationStatus.HOLDING,
        priceVnd: 50_000,
        requestCode: `req-tc17-2-${randomUUID().slice(0, 6)}`,
        invoiceCode: `inv-f06-tc17-2-${randomUUID().slice(0, 6)}`,
        createdAt: new Date(baseTime.getTime() - 300_000),
        expiresAt: new Date(baseTime.getTime() + 600_000),
      },
    });
    const rcptUnissued = await prisma.paymentReceipt.create({
      data: {
        reservationId: resUnissued.id,
        providerReference: `f06-e2e-tc17-unissued-${randomUUID().slice(0, 8)}`,
        invoiceCode: resUnissued.invoiceCode,
        amountVnd: 50_000,
        currency: 'VND',
        reconciliationStatus: PaymentReconciliationStatus.MATCHED,
      },
    });
    await prisma.reservation.update({
      where: { id: resUnissued.id },
      data: {
        status: ReservationStatus.CONFIRMED,
        confirmingPaymentReceiptId: rcptUnissued.id,
      },
    });

    // 3. Confirmed-refunded (50,000) -> still counts in BR-22 gross!
    const resRefunded = await prisma.reservation.create({
      data: {
        attendeeId: 'usr_attendee',
        ticketTypeId: mainSc.ticketType.id,
        status: ReservationStatus.HOLDING,
        priceVnd: 50_000,
        requestCode: `req-tc17-3-${randomUUID().slice(0, 6)}`,
        invoiceCode: `inv-f06-tc17-3-${randomUUID().slice(0, 6)}`,
        createdAt: new Date(baseTime.getTime() - 300_000),
        expiresAt: new Date(baseTime.getTime() + 600_000),
      },
    });
    const rcptRefunded = await prisma.paymentReceipt.create({
      data: {
        reservationId: resRefunded.id,
        providerReference: `f06-e2e-tc17-refunded-${randomUUID().slice(0, 8)}`,
        invoiceCode: resRefunded.invoiceCode,
        amountVnd: 50_000,
        currency: 'VND',
        reconciliationStatus: PaymentReconciliationStatus.MATCHED,
      },
    });
    await prisma.reservation.update({
      where: { id: resRefunded.id },
      data: {
        status: ReservationStatus.CONFIRMED,
        confirmingPaymentReceiptId: rcptRefunded.id,
      },
    });
    await prisma.externalRefund.create({
      data: {
        paymentReceiptId: rcptRefunded.id,
        recordedById: 'usr_admin',
        transferReference: `REF-TC17-${randomUUID().slice(0, 8)}`,
        amountVnd: 50_000,
        refundedAt: baseTime,
        reason: 'Refunded unissued order',
        transferEvidence: 'proof://tc17',
        payerNotificationEvidence: 'notice://tc17',
      },
    });

    // 4. Free issued ticket (0 VND)
    const resFree = await prisma.reservation.create({
      data: {
        attendeeId: 'usr_attendee',
        ticketTypeId: freeTt.id,
        status: ReservationStatus.ISSUED,
        priceVnd: 0,
        requestCode: `req-tc17-free-${randomUUID().slice(0, 6)}`,
      },
    });
    await prisma.ticket.create({
      data: { reservationId: resFree.id, issuedAt: baseTime },
    });

    // 5. Late & Mismatch receipts (excluded from gross)
    const resExp = await prisma.reservation.create({
      data: {
        attendeeId: 'usr_attendee',
        ticketTypeId: mainSc.ticketType.id,
        status: ReservationStatus.EXPIRED,
        priceVnd: 50_000,
        requestCode: `req-tc17-exp-${randomUUID().slice(0, 6)}`,
        invoiceCode: `inv-f06-tc17-exp-${randomUUID().slice(0, 6)}`,
        createdAt: new Date(baseTime.getTime() - 960_000),
        expiresAt: new Date(baseTime.getTime() - 60_000),
      },
    });
    await prisma.paymentReceipt.create({
      data: {
        reservationId: resExp.id,
        providerReference: `f06-e2e-tc17-late-${randomUUID().slice(0, 8)}`,
        invoiceCode: resExp.invoiceCode,
        amountVnd: 50_000,
        currency: 'VND',
        reconciliationStatus: PaymentReconciliationStatus.MATCHED,
      },
    });

    // 6. Separate Event's confirmed receipt (must not leak into mainSc.event)
    const otherEvent = await createIsolatedScenario({ priceVnd: 50_000 });
    await request(app.getHttpServer())
      .post('/api/payments/sepay/ipn')
      .set('X-Secret-Key', IPN_SECRET)
      .send(
        makeIpnPayload({
          invoiceCode: otherEvent.invoiceCode,
          providerRef: `f06-e2e-tc17-other-${randomUUID().slice(0, 8)}`,
          amount: 50_000,
        }),
      )
      .expect(200);

    const snapshot = await request(app.getHttpServer())
      .get(`/api/payment-exceptions/revenue/${mainSc.event.id}`)
      .set('Cookie', adminCookie)
      .expect(200);
    expect(snapshot.body.grossConfirmedRevenueVnd).toBe(150_000);
    expect(snapshot.body.confirmingReceiptCount).toBe(3);
    expect(snapshot.body.issuedTicketCount).toBe(2); // 1 paid + 1 free
    expect(await computeEventGross(mainSc.event.id)).toBe(150_000);
  });

  it('TC-F06-18 (Local Mock Latency Probe — NOT E1 Acceptance): issues durable Tickets and initiates email within 60s for 20 independent paid cases', async () => {
    const startMs = Date.now();
    const latenciesMs: number[] = [];

    for (let i = 0; i < 20; i++) {
      const sc = await createIsolatedScenario({ priceVnd: 50_000, quantity: 2 });
      const t0 = Date.now();
      const res = await request(app.getHttpServer())
        .post('/api/payments/sepay/ipn')
        .set('X-Secret-Key', IPN_SECRET)
        .send(
          makeIpnPayload({
            invoiceCode: sc.invoiceCode,
            providerRef: `f06-e2e-tc18-${i}-${randomUUID().slice(0, 6)}`,
            amount: 50_000,
          }),
        )
        .expect(200);
      const elapsed = Date.now() - t0;
      latenciesMs.push(elapsed);
      expect(res.body.outcome).toBe('CONFIRMED_AND_ISSUED');
      expect(res.body.ticketId).toBeTruthy();
      expect(res.body.issuance.emailDispatch.accepted).toBe(true);
      expect(elapsed).toBeLessThanOrEqual(60_000);
    }

    expect(latenciesMs).toHaveLength(20);
    expect(Date.now() - startMs).toBeLessThan(60_000);
  });

  it('TC-F06-19: handles pre-commit TX-A rollback (fresh retry succeeds) and lost response after durable TX-A commit (D1: IPN replay never starts TX-B)', async () => {
    const baseTime = new Date('2026-12-17T03:00:00.000Z');
    clock.setNow(baseTime);
    const adminCookie = await signInAs('usr_admin');

    // Variant 1: Forced TX-A rollback before commit -> 0 receipt/link/Ticket/gross; later redelivery before expiry succeeds
    const sc1 = await createIsolatedScenario({
      priceVnd: 50_000,
      expiresAt: new Date(baseTime.getTime() + 60_000),
    });
    const ref1 = `f06-e2e-tc19-rb-${randomUUID().slice(0, 8)}`;
    txHook.setHandler(async (op) => {
      if (op === 'txABeforeCommit') {
        throw new Error('INJECTED_TX_A_PRE_COMMIT_ROLLBACK');
      }
    });
    await request(app.getHttpServer())
      .post('/api/payments/sepay/ipn')
      .set('X-Secret-Key', IPN_SECRET)
      .send(makeIpnPayload({ invoiceCode: sc1.invoiceCode, providerRef: ref1 }))
      .expect(500);
    expect(
      await prisma.paymentReceipt.count({ where: { providerReference: ref1 } }),
    ).toBe(0);
    expect(await computeEventGross(sc1.event.id)).toBe(0);

    // Retry before expiry -> evaluated as new under R11 & BR-20 -> confirms & issues!
    txHook.setHandler(null);
    const retry1 = await request(app.getHttpServer())
      .post('/api/payments/sepay/ipn')
      .set('X-Secret-Key', IPN_SECRET)
      .send(makeIpnPayload({ invoiceCode: sc1.invoiceCode, providerRef: ref1 }))
      .expect(200);
    expect(retry1.body.outcome).toBe('CONFIRMED_AND_ISSUED');

    // Variant 2 (D1 + App-level recovery, zero manual Prisma exception insert):
    // TX-A commits durably before expiry, then process stops before TX-B runs ->
    // IPN redelivery MUST NOT start TX-B (D1), and Admin discovers the recovered ISSUANCE_FAILURE
    // via application recovery and retries to issue exactly 1 Ticket (with idempotent post-commit retry & replay).
    const sc2 = await createIsolatedScenario({
      priceVnd: 50_000,
      expiresAt: new Date(baseTime.getTime() + 60_000),
    });
    const ref2 = `f06-e2e-tc19-d1-${randomUUID().slice(0, 8)}`;
    const payload2 = makeIpnPayload({
      invoiceCode: sc2.invoiceCode,
      providerRef: ref2,
    });
    txHook.setHandler(async (op) => {
      if (op === 'txAAfterCommit') {
        throw new Error('SIMULATED_LOST_RESPONSE_AFTER_TX_A_COMMIT');
      }
    });
    await request(app.getHttpServer())
      .post('/api/payments/sepay/ipn')
      .set('X-Secret-Key', IPN_SECRET)
      .send(payload2)
      .expect(500);

    // Authoritative DB shows CONFIRMED + retained Allocation + 0 Ticket + 0 PaymentException
    const afterCommit = await prisma.reservation.findUniqueOrThrow({
      where: { id: sc2.reservation.id },
      include: { allocation: true, ticket: true, paymentExceptions: true },
    });
    expect(afterCommit.status).toBe(ReservationStatus.CONFIRMED);
    expect(afterCommit.confirmingPaymentReceiptId).toBeTruthy();
    expect(afterCommit.allocation).not.toBeNull();
    expect(afterCommit.ticket).toBeNull();
    expect(afterCommit.paymentExceptions).toHaveLength(0);
    expect(await computeEventGross(sc2.event.id)).toBe(50_000);

    // Replay IPN before Admin recovery -> D1 forbids starting TX-B and mutating counts
    txHook.setHandler(null);
    const d1Replay = await request(app.getHttpServer())
      .post('/api/payments/sepay/ipn')
      .set('X-Secret-Key', IPN_SECRET)
      .send(payload2)
      .expect(200);
    expect(d1Replay.body.rule).toBe('R2');
    expect(d1Replay.body.outcome).toBe('IDEMPOTENT_REPLAY');
    expect(d1Replay.body.ticketId).toBeNull();
    expect(
      await prisma.ticket.count({ where: { reservationId: sc2.reservation.id } }),
    ).toBe(0);
    expect(
      await prisma.paymentReceipt.count({
        where: { reservationId: sc2.reservation.id },
      }),
    ).toBe(1);
    expect(await computeEventGross(sc2.event.id)).toBe(50_000);

    // Admin queries Payment Exceptions via application API -> app recovery automatically surfaces OPEN ISSUANCE_FAILURE!
    const adminList = await request(app.getHttpServer())
      .get(
        `/api/payment-exceptions?invoiceCode=${encodeURIComponent(sc2.invoiceCode)}`,
      )
      .set('Cookie', adminCookie)
      .expect(200);
    expect(adminList.body.exceptions).toHaveLength(1);
    const recoveredEx = adminList.body.exceptions[0] as {
      id: string;
      kind: string;
      status: string;
      reservationId: string;
      canRetryIssuance: boolean;
    };
    expect(recoveredEx.kind).toBe(PaymentExceptionKind.ISSUANCE_FAILURE);
    expect(recoveredEx.status).toBe(PaymentExceptionStatus.OPEN);
    expect(recoveredEx.reservationId).toBe(sc2.reservation.id);
    expect(recoveredEx.canRetryIssuance).toBe(true);

    // IPN replay while recovered ISSUANCE_FAILURE is OPEN -> still D1 no-op (0 tickets, OPEN exception unchanged)
    const d1ReplayAfterRecovery = await request(app.getHttpServer())
      .post('/api/payments/sepay/ipn')
      .set('X-Secret-Key', IPN_SECRET)
      .send(payload2)
      .expect(200);
    expect(d1ReplayAfterRecovery.body.rule).toBe('R2');
    expect(d1ReplayAfterRecovery.body.outcome).toBe('IDEMPOTENT_REPLAY');
    expect(d1ReplayAfterRecovery.body.ticketId).toBeNull();
    expect(
      await prisma.ticket.count({ where: { reservationId: sc2.reservation.id } }),
    ).toBe(0);
    expect(
      (
        await prisma.paymentException.findUniqueOrThrow({
          where: { id: recoveredEx.id },
        })
      ).status,
    ).toBe(PaymentExceptionStatus.OPEN);

    // Only Administrator retry under UC-19 issues exactly 1 Ticket!
    const adminIssued = await request(app.getHttpServer())
      .post(`/api/payment-exceptions/${recoveredEx.id}/retry-issuance`)
      .set('Cookie', adminCookie)
      .set('Origin', WEB_ORIGIN)
      .expect(200);
    expect(adminIssued.body.status).toBe('ISSUED');
    const issuedTicketId = adminIssued.body.ticket.id as string;
    expect(issuedTicketId).toBeTruthy();

    // Second Administrator retry returns the exact same Ticket ID without duplicate issuance
    const adminSecondRetry = await request(app.getHttpServer())
      .post(`/api/payment-exceptions/${recoveredEx.id}/retry-issuance`)
      .set('Cookie', adminCookie)
      .set('Origin', WEB_ORIGIN)
      .expect(200);
    expect(adminSecondRetry.body.status).toBe('ALREADY_ISSUED');
    expect(adminSecondRetry.body.ticket.id).toBe(issuedTicketId);

    // Subsequent IPN replay preserves the exact single receipt, single Ticket, and unchanged gross (D1)
    const d1PostIssueReplay = await request(app.getHttpServer())
      .post('/api/payments/sepay/ipn')
      .set('X-Secret-Key', IPN_SECRET)
      .send(payload2)
      .expect(200);
    expect(d1PostIssueReplay.body.rule).toBe('R2');
    expect(d1PostIssueReplay.body.outcome).toBe('IDEMPOTENT_REPLAY');
    expect(d1PostIssueReplay.body.ticketId).toBe(issuedTicketId);
    expect(
      await prisma.paymentReceipt.count({
        where: { reservationId: sc2.reservation.id },
      }),
    ).toBe(1);
    expect(
      await prisma.ticket.count({ where: { reservationId: sc2.reservation.id } }),
    ).toBe(1);
    expect(await computeEventGross(sc2.event.id)).toBe(50_000);

    // Variant 3 (BR-20 safeguard on post-commit crash without timely commit proof):
    // TX-A commits, process crashes BEFORE recording commitUpperBoundAt, and clock passes expires_at.
    // Recovery MUST NOT create ISSUANCE_FAILURE; instead preserves BR-20 Pending commit-time evidence,
    // clears confirming link / CONFIRMED status, retains receipt, issues 0 tickets, and reports 0 gross!
    const expiry3 = new Date(baseTime.getTime() + 1_000);
    clock.setNow(new Date(expiry3.getTime() - 50));
    const sc3 = await createIsolatedScenario({
      priceVnd: 50_000,
      expiresAt: expiry3,
    });
    const ref3 = `f06-e2e-tc19-br20-${randomUUID().slice(0, 8)}`;
    txHook.setHandler(async (op) => {
      if (op === 'txAAfterCommitBeforeUpperBound') {
        clock.setNow(new Date(expiry3.getTime() + 50));
        throw new Error('SIMULATED_CRASH_BEFORE_UPPER_BOUND_CHECK');
      }
    });
    await request(app.getHttpServer())
      .post('/api/payments/sepay/ipn')
      .set('X-Secret-Key', IPN_SECRET)
      .send(makeIpnPayload({ invoiceCode: sc3.invoiceCode, providerRef: ref3 }))
      .expect(500);
    txHook.setHandler(null);

    // Even before Admin recovery runs, revenue API must NOT count unproven commit in gross
    const revBeforeRecovery = await request(app.getHttpServer())
      .get(`/api/payment-exceptions/revenue/${sc3.event.id}`)
      .set('Cookie', adminCookie)
      .expect(200);
    expect(revBeforeRecovery.body.grossConfirmedRevenueVnd).toBe(0);
    expect(revBeforeRecovery.body.confirmingReceiptCount).toBe(0);

    // Admin list triggers recovery -> downgrades unproven confirmation under BR-20 (no ISSUANCE_FAILURE)
    const adminListSc3 = await request(app.getHttpServer())
      .get(
        `/api/payment-exceptions?invoiceCode=${encodeURIComponent(sc3.invoiceCode)}`,
      )
      .set('Cookie', adminCookie)
      .expect(200);
    expect(adminListSc3.body.exceptions).toHaveLength(1);
    expect(adminListSc3.body.exceptions[0].kind).toBe(
      PaymentExceptionKind.LATE_PAYMENT,
    );
    expect(adminListSc3.body.exceptions[0].canRetryIssuance).toBe(false);

    const sc3Row = await prisma.reservation.findUniqueOrThrow({
      where: { id: sc3.reservation.id },
      include: { ticket: true, receipts: true },
    });
    expect(sc3Row.ticket).toBeNull();
    expect(sc3Row.receipts).toHaveLength(1);
    const revAfterRecovery = await request(app.getHttpServer())
      .get(`/api/payment-exceptions/revenue/${sc3.event.id}`)
      .set('Cookie', adminCookie)
      .expect(200);
    expect(revAfterRecovery.body.grossConfirmedRevenueVnd).toBe(0);
    expect(revAfterRecovery.body.confirmingReceiptCount).toBe(0);
    expect(revAfterRecovery.body.issuedTicketCount).toBe(0);
  });

  it('TC-F06-20: full External Refund of an extra receipt on the same confirmed-unissued Reservation releases 0 Allocations, preserves main entitlement, rolls back on audit failure (R10), and allows subsequent TX-B issuance', async () => {
    const baseTime = new Date('2026-12-17T03:00:00.000Z');
    clock.setNow(baseTime);
    const adminCookie = await signInAs('usr_admin');

    const sc = await createIsolatedScenario({ priceVnd: 100_000 });
    const mainRef = `f06-e2e-tc20-main-${randomUUID().slice(0, 8)}`;
    const extraRef = `f06-e2e-tc20-extra-${randomUUID().slice(0, 8)}`;

    // Confirm main payment with TX-B fault so order stays CONFIRMED & unissued with retained Allocation
    txHook.setHandler(async (op) => {
      if (op === 'txBBeforeCommit') {
        throw new Error('HOLD_UNISSUED_FOR_TC20');
      }
    });
    const mainRes = await request(app.getHttpServer())
      .post('/api/payments/sepay/ipn')
      .set('X-Secret-Key', IPN_SECRET)
      .send(
        makeIpnPayload({
          invoiceCode: sc.invoiceCode,
          providerRef: mainRef,
          amount: 100_000,
        }),
      )
      .expect(200);
    expect(mainRes.body.outcome).toBe('CONFIRMED_ISSUANCE_FAILED');
    const mainPexId = mainRes.body.exceptionId as string;
    txHook.setHandler(null);

    // Send distinct authenticated extra transfer for the SAME Reservation
    const extraRes = await request(app.getHttpServer())
      .post('/api/payments/sepay/ipn')
      .set('X-Secret-Key', IPN_SECRET)
      .send(
        makeIpnPayload({
          invoiceCode: sc.invoiceCode,
          providerRef: extraRef,
          amount: 100_000,
        }),
      )
      .expect(200);
    expect(extraRes.body.rule).toBe('R10');
    const extraPexId = extraRes.body.exceptionId as string;

    const availBefore = await prisma.allocation.count({
      where: { ticketTypeId: sc.ticketType.id, reservationId: null },
    });
    const extraRefundPayload = {
      amountVnd: 100_000,
      transferReference: `REF-TC20-${randomUUID().slice(0, 8)}`,
      refundedAt: new Date(baseTime.getTime() + 1_000).toISOString(),
      reason: 'Refund duplicate extra transfer',
      transferEvidence: `proof://tc20/${randomUUID().slice(0, 8)}`,
      payerNotificationEvidence: 'notice://tc20',
    };
    clock.setNow(new Date(baseTime.getTime() + 5_000));

    // DT-F06-03 R10: audit-write failure rolls back extra-receipt refund cleanly
    await withConditionalAuditFailureTrigger(
      'PAYMENT_EXCEPTION_RESOLVED',
      extraPexId,
      async () => {
        await request(app.getHttpServer())
          .post(`/api/payment-exceptions/${extraPexId}/refund`)
          .set('Cookie', adminCookie)
          .set('Origin', WEB_ORIGIN)
          .send(extraRefundPayload)
          .expect(500);
      },
    );
    expect(
      (await prisma.paymentException.findUniqueOrThrow({ where: { id: extraPexId } }))
        .status,
    ).toBe(PaymentExceptionStatus.OPEN);

    // Valid full refund of extra receipt -> RESOLVED, 0 Allocation released, main entitlement intact!
    const extraRefunded = await request(app.getHttpServer())
      .post(`/api/payment-exceptions/${extraPexId}/refund`)
      .set('Cookie', adminCookie)
      .set('Origin', WEB_ORIGIN)
      .send(extraRefundPayload)
      .expect(200);
    expect(extraRefunded.body.allocationReleased).toBe(false);
    expect(
      await prisma.allocation.count({
        where: { ticketTypeId: sc.ticketType.id, reservationId: null },
      }),
    ).toBe(availBefore);

    // DT-F06-02 R9: Replay both IPNs -> neither starts TX-B
    await request(app.getHttpServer())
      .post('/api/payments/sepay/ipn')
      .set('X-Secret-Key', IPN_SECRET)
      .send(
        makeIpnPayload({
          invoiceCode: sc.invoiceCode,
          providerRef: mainRef,
          amount: 100_000,
        }),
      )
      .expect(200);
    expect(
      await prisma.ticket.count({ where: { reservationId: sc.reservation.id } }),
    ).toBe(0);

    // Actual TX-B retry for the still-eligible main payment succeeds and converts the retained Allocation!
    const issued = await request(app.getHttpServer())
      .post(`/api/payment-exceptions/${mainPexId}/retry-issuance`)
      .set('Cookie', adminCookie)
      .set('Origin', WEB_ORIGIN)
      .expect(200);
    expect(issued.body.status).toBe('ISSUED');
    expect(issued.body.ticket.id).toBeTruthy();
    expect(
      await prisma.allocation.count({
        where: { ticketTypeId: sc.ticketType.id, reservationId: null },
      }),
    ).toBe(availBefore);
    expect(await computeEventGross(sc.event.id)).toBe(100_000);
  });

  it('TC-F06-21: serializes selected-receipt External Refund and TX-B on Reservation FOR UPDATE in both commit orders (never both issue and release)', async () => {
    const baseTime = new Date('2026-12-17T03:00:00.000Z');
    clock.setNow(baseTime);
    const adminCookie = await signInAs('usr_admin');

    async function setupRaceTarget() {
      const sc = await createIsolatedScenario({ priceVnd: 100_000 });
      const rcpt = await prisma.paymentReceipt.create({
        data: {
          reservationId: sc.reservation.id,
          providerReference: `f06-e2e-tc21-${randomUUID().slice(0, 8)}`,
          invoiceCode: sc.invoiceCode,
          amountVnd: 100_000,
          currency: 'VND',
          reconciliationStatus: PaymentReconciliationStatus.MATCHED,
          receivedAt: new Date(baseTime.getTime() - 20 * 60_000),
        },
      });
      await prisma.reservation.update({
        where: { id: sc.reservation.id },
        data: {
          status: ReservationStatus.CONFIRMED,
          confirmingPaymentReceiptId: rcpt.id,
        },
      });
      const pex = await prisma.paymentException.create({
        data: {
          reservationId: sc.reservation.id,
          paymentReceiptId: rcpt.id,
          kind: PaymentExceptionKind.ISSUANCE_FAILURE,
          status: PaymentExceptionStatus.OPEN,
        },
      });
      return { ...sc, rcpt, pex };
    }

    // Run 1: Refund-first -> refund + audit + Allocation release commit; waiting TX-B rechecks and creates 0 Ticket (409)
    const run1 = await setupRaceTarget();
    const avail1Before = await prisma.allocation.count({
      where: { ticketTypeId: run1.ticketType.id, reservationId: null },
    });
    const refundLocked = createDeferred();
    const releaseRefund = createDeferred();
    txHook.setHandler(async (op, targetId) => {
      if (op === 'recordExternalRefund' && targetId === run1.reservation.id) {
        refundLocked.resolve();
        await releaseRefund.promise;
      }
    });

    const refundReq1 = startRequest(
      request(app.getHttpServer())
        .post(`/api/payment-exceptions/${run1.pex.id}/refund`)
        .set('Cookie', adminCookie)
        .set('Origin', WEB_ORIGIN)
        .send({
          amountVnd: 100_000,
          transferReference: `REF-TC21-A-${randomUUID().slice(0, 8)}`,
          refundedAt: new Date(baseTime.getTime() - 5 * 60_000).toISOString(),
          reason: 'Race refund-first',
          transferEvidence: `proof://tc21-a/${randomUUID().slice(0, 8)}`,
          payerNotificationEvidence: 'notice://tc21-a',
        }),
    );

    await refundLocked.promise;
    const retryReq1 = startRequest(
      request(app.getHttpServer())
        .post(`/api/payment-exceptions/${run1.pex.id}/retry-issuance`)
        .set('Cookie', adminCookie)
        .set('Origin', WEB_ORIGIN),
    );

    await new Promise((r) => setTimeout(r, 80));
    releaseRefund.resolve();

    const [refundRes1, retryRes1] = await Promise.all([refundReq1, retryReq1]);
    expect(refundRes1.status).toBe(200);
    expect(refundRes1.body.allocationReleased).toBe(true);
    expect(retryRes1.status).toBe(409);
    expect(retryRes1.body.code).toBe('CONFIRMING_RECEIPT_REFUNDED');
    expect(
      await prisma.ticket.count({ where: { reservationId: run1.reservation.id } }),
    ).toBe(0);
    expect(
      await prisma.allocation.count({
        where: { ticketTypeId: run1.ticketType.id, reservationId: null },
      }),
    ).toBe(avail1Before + 1);
    expect(await computeEventGross(run1.event.id)).toBe(100_000);

    // Run 2: Issuance-first -> Ticket + Allocation conversion commit; waiting refund observes issued Ticket -> 409 POLICY_REVIEW_REQUIRED (PENDING), 0 ExternalRefund, 0 Allocation release!
    const run2 = await setupRaceTarget();
    const avail2Before = await prisma.allocation.count({
      where: { ticketTypeId: run2.ticketType.id, reservationId: null },
    });
    const issueLocked = createDeferred();
    const releaseIssue = createDeferred();
    txHook.setHandler(async (op, targetId) => {
      if (op === 'adminRetryIssuance' && targetId === run2.reservation.id) {
        issueLocked.resolve();
        await releaseIssue.promise;
      }
    });

    const retryReq2 = startRequest(
      request(app.getHttpServer())
        .post(`/api/payment-exceptions/${run2.pex.id}/retry-issuance`)
        .set('Cookie', adminCookie)
        .set('Origin', WEB_ORIGIN),
    );

    await issueLocked.promise;
    const refundReq2 = startRequest(
      request(app.getHttpServer())
        .post(`/api/payment-exceptions/${run2.pex.id}/refund`)
        .set('Cookie', adminCookie)
        .set('Origin', WEB_ORIGIN)
        .send({
          amountVnd: 100_000,
          transferReference: `REF-TC21-B-${randomUUID().slice(0, 8)}`,
          refundedAt: new Date(baseTime.getTime() - 5 * 60_000).toISOString(),
          reason: 'Race issuance-first',
          transferEvidence: `proof://tc21-b/${randomUUID().slice(0, 8)}`,
          payerNotificationEvidence: 'notice://tc21-b',
        }),
    );

    await new Promise((r) => setTimeout(r, 80));
    releaseIssue.resolve();

    const [retryRes2, refundRes2] = await Promise.all([retryReq2, refundReq2]);
    expect(retryRes2.status).toBe(200);
    expect(retryRes2.body.status).toBe('ISSUED');
    expect(refundRes2.status).toBe(409);
    expect(refundRes2.body.code).toBe('POLICY_REVIEW_REQUIRED');
    expect(refundRes2.body.policyStatus).toBe('PENDING');

    expect(
      await prisma.ticket.count({ where: { reservationId: run2.reservation.id } }),
    ).toBe(1);
    expect(
      await prisma.externalRefund.count({
        where: { paymentReceiptId: run2.rcpt.id },
      }),
    ).toBe(0);
    expect(
      await prisma.policyReviewRecord.count({
        where: { paymentExceptionId: run2.pex.id, policyStatus: 'PENDING' },
      }),
    ).toBe(1);
    expect(
      await prisma.allocation.count({
        where: { ticketTypeId: run2.ticketType.id, reservationId: null },
      }),
    ).toBe(avail2Before);
    expect(await computeEventGross(run2.event.id)).toBe(100_000);
  });

  it('TC-F06-15 concurrency, CSRF Origin enforcement (NFR-02/ADR-004), and seeded-receipt R3 conflict detection', async () => {
    const baseTime = new Date('2026-12-17T03:00:00.000Z');
    clock.setNow(baseTime);
    const adminCookie = await signInAs('usr_admin');
    const attendeeCookie = await signInAs('usr_attendee');

    // 1. TC-F06-15: 2 concurrent full-refund requests racing on the same eligible Open exception
    const raceSc = await createIsolatedScenario({ priceVnd: 100_000 });
    const raceRcpt = await prisma.paymentReceipt.create({
      data: {
        reservationId: raceSc.reservation.id,
        providerReference: `f06-e2e-tc15-race-${randomUUID().slice(0, 8)}`,
        invoiceCode: raceSc.invoiceCode,
        amountVnd: 100_000,
        currency: 'VND',
        reconciliationStatus: PaymentReconciliationStatus.MATCHED,
        receivedAt: new Date(baseTime.getTime() - 20 * 60_000),
      },
    });
    await prisma.reservation.update({
      where: { id: raceSc.reservation.id },
      data: {
        status: ReservationStatus.CONFIRMED,
        confirmingPaymentReceiptId: raceRcpt.id,
      },
    });
    const racePex = await prisma.paymentException.create({
      data: {
        reservationId: raceSc.reservation.id,
        paymentReceiptId: raceRcpt.id,
        kind: PaymentExceptionKind.ISSUANCE_FAILURE,
        status: PaymentExceptionStatus.OPEN,
      },
    });
    const availBefore = await prisma.allocation.count({
      where: { ticketTypeId: raceSc.ticketType.id, reservationId: null },
    });

    const firstLocked = createDeferred();
    const releaseFirst = createDeferred();
    let entries = 0;
    txHook.setHandler(async (op, targetId) => {
      if (op === 'recordExternalRefund' && targetId === raceSc.reservation.id) {
        entries += 1;
        if (entries === 1) {
          firstLocked.resolve();
          await releaseFirst.promise;
        }
      }
    });

    const reqA = startRequest(
      request(app.getHttpServer())
        .post(`/api/payment-exceptions/${racePex.id}/refund`)
        .set('Cookie', adminCookie)
        .set('Origin', WEB_ORIGIN)
        .send({
          amountVnd: 100_000,
          transferReference: `REF-RACE-A-${randomUUID().slice(0, 8)}`,
          refundedAt: new Date(baseTime.getTime() - 5 * 60_000).toISOString(),
          reason: 'Concurrent refund race A',
          transferEvidence: `proof://race-a/${randomUUID().slice(0, 8)}`,
          payerNotificationEvidence: 'notice://race-a',
        }),
    );
    await firstLocked.promise;
    const reqB = startRequest(
      request(app.getHttpServer())
        .post(`/api/payment-exceptions/${racePex.id}/refund`)
        .set('Cookie', adminCookie)
        .set('Origin', WEB_ORIGIN)
        .send({
          amountVnd: 100_000,
          transferReference: `REF-RACE-B-${randomUUID().slice(0, 8)}`,
          refundedAt: new Date(baseTime.getTime() - 5 * 60_000).toISOString(),
          reason: 'Concurrent refund race B',
          transferEvidence: `proof://race-b/${randomUUID().slice(0, 8)}`,
          payerNotificationEvidence: 'notice://race-b',
        }),
    );
    await new Promise((r) => setTimeout(r, 80));
    expect(entries).toBe(1);
    releaseFirst.resolve();

    const [resA, resB] = await Promise.all([reqA, reqB]);
    txHook.setHandler(null);
    expect([resA.status, resB.status].sort((a, b) => a - b)).toEqual([200, 409]);
    expect(
      await prisma.externalRefund.count({
        where: { paymentReceiptId: raceRcpt.id },
      }),
    ).toBe(1);
    expect(
      await prisma.auditLog.count({
        where: {
          action: 'PAYMENT_EXCEPTION_RESOLVED',
          targetId: racePex.id,
          result: 'SUCCESS',
        },
      }),
    ).toBe(1);
    expect(
      await prisma.allocation.count({
        where: { ticketTypeId: raceSc.ticketType.id, reservationId: null },
      }),
    ).toBe(availBefore + 1);

    // 2. CSRF Origin enforcement (missing & wrong Origin -> 403) across all cookie-authenticated F06 POST routes
    const csrfRoutes: { path: string; cookie: string; body?: Record<string, unknown> }[] = [
      {
        path: '/api/my-tickets/reservations/res_holding_fresh/report-payment',
        cookie: attendeeCookie,
        body: { evidenceReference: 'csrf-test' },
      },
      {
        path: '/api/payment-exceptions/pex_issuance_failure/retry-issuance',
        cookie: adminCookie,
      },
      {
        path: '/api/payment-exceptions/pex_resolved_retry/resend-email',
        cookie: adminCookie,
      },
      {
        path: '/api/payment-exceptions/tickets/tkt_issued_unchecked/resend-email',
        cookie: adminCookie,
      },
      {
        path: '/api/payment-exceptions/pex_issuance_failure/refund',
        cookie: adminCookie,
        body: { amountVnd: 50_000 },
      },
      {
        path: '/api/payment-exceptions/tickets/tkt_issued_unchecked/policy-review',
        cookie: adminCookie,
        body: { amountVnd: 50_000 },
      },
    ];
    for (const route of csrfRoutes) {
      await request(app.getHttpServer())
        .post(route.path)
        .set('Cookie', route.cookie)
        .send(route.body ?? {})
        .expect(403);
      await request(app.getHttpServer())
        .post(route.path)
        .set('Cookie', route.cookie)
        .set('Origin', 'https://evil.example')
        .send(route.body ?? {})
        .expect(403);
    }

    // 3. Server-to-server SePay IPN without Cookie or Origin header under PR #141 SessionGuard (ADR-004):
    // missing/wrong X-Secret-Key returns 401 with zero mutations; valid X-Secret-Key confirms & issues Ticket.
    const webhookSc = await createIsolatedScenario({ priceVnd: 50_000 });
    const webhookRef = `f06-e2e-webhook-${randomUUID().slice(0, 8)}`;
    const webhookPayload = makeIpnPayload({
      invoiceCode: webhookSc.invoiceCode,
      providerRef: webhookRef,
      amount: 50_000,
    });
    await request(app.getHttpServer())
      .post('/api/payments/sepay/ipn')
      .send(webhookPayload)
      .expect(401);
    await request(app.getHttpServer())
      .post('/api/payments/sepay/ipn')
      .set('X-Secret-Key', 'wrong-webhook-secret')
      .send(webhookPayload)
      .expect(401);
    const untouchedAfterBadSecret = await prisma.reservation.findUniqueOrThrow({
      where: { id: webhookSc.reservation.id },
      include: { ticket: true, receipts: true },
    });
    expect(untouchedAfterBadSecret.status).toBe(ReservationStatus.HOLDING);
    expect(untouchedAfterBadSecret.ticket).toBeNull();
    expect(untouchedAfterBadSecret.receipts).toHaveLength(0);

    const validWebhook = await request(app.getHttpServer())
      .post('/api/payments/sepay/ipn')
      .set('X-Secret-Key', IPN_SECRET)
      .send(webhookPayload)
      .expect(200);
    expect(validWebhook.body.outcome).toBe('CONFIRMED_AND_ISSUED');
    expect(validWebhook.body.ticketId).toBeTruthy();

    // 4. Legacy seeded receipt R3 conflict detection (no `immutableFields` in seed JSON, falls back to DB columns)
    const seededConflict = await request(app.getHttpServer())
      .post('/api/payments/sepay/ipn')
      .set('X-Secret-Key', IPN_SECRET)
      .send(
        makeIpnPayload({
          invoiceCode: 'invoice_res_issued_paid',
          providerRef: 'sepay_fixture_rcpt_confirming_paid',
          orderAmount: '99999',
          transactionAmount: '99999',
        }),
      )
      .expect(200);
    expect(seededConflict.body.rule).toBe('R3');
    expect(seededConflict.body.outcome).toBe('CONFLICT_EVIDENCE_RETAINED');
  });
});
