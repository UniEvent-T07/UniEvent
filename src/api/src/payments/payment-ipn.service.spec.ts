import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  ServiceUnavailableException,
  UnauthorizedException,
} from '@nestjs/common';
import {
  PaymentExceptionKind,
  PaymentExceptionStatus,
  PaymentReconciliationStatus,
  ReservationStatus,
} from '../../generated/prisma/client.js';
import type { PrismaService } from '../prisma.service.js';
import type { TxHook } from '../events/tx-hook.js';
import type { TicketIssuanceService } from '../tickets/ticket-issuance.service.js';
import { PaymentIpnService } from './payment-ipn.service.js';
import { normalizeSePayIpnPayload } from './sepay-ipn.rules.js';
import {
  makeClock,
  makeConfig,
  makeP2002,
} from '../testing/service-test-kit-spec.js';

/**
 * Unit test cho PaymentIpnService (DT-F06-01 R1–R11, BR-17, BR-20, ADR-003).
 * Prisma/Clock/TicketIssuance được mock ở biên. Mock `$transaction` chỉ chạy callback;
 * nó KHÔNG rollback và KHÔNG chứng minh khóa FOR UPDATE hay đồng thời.
 * Phần đó vẫn do `test/f06-payment-fulfilment.e2e-spec.ts` và `test/payment-invariants.e2e-spec.ts` đảm nhiệm.
 */

const SECRET = 'unit-ipn-secret-not-real';
const CHANNEL = 'UNIT_MERCHANT';
const T0 = new Date('2026-12-20T12:00:00.000Z');
const EXP = new Date(T0.getTime() + 15 * 60_000);
const at = (ms: number) => new Date(ms);
const HEADERS = { 'x-secret-key': SECRET };

interface BodyOptions {
  txnId?: string | null;
  invoice?: string | null;
  amount?: number;
  txAmount?: number;
  notification?: string;
  channel?: string;
}

function ipnBody(o: BodyOptions = {}) {
  const order: Record<string, unknown> = {
    order_status: 'CAPTURED',
    order_currency: 'VND',
    order_amount: o.amount ?? 50000,
  };
  if (o.invoice !== null) order.order_invoice_number = o.invoice ?? 'INV-1';
  const transaction: Record<string, unknown> = {
    transaction_status: 'APPROVED',
    transaction_type: 'PAYMENT',
    payment_method: 'BANK_TRANSFER',
    transaction_currency: 'VND',
    transaction_amount: o.txAmount ?? o.amount ?? 50000,
    transaction_date: '2026-12-20 19:00:00',
  };
  if (o.txnId !== null) transaction.transaction_id = o.txnId ?? 'TXN-1';
  const body: Record<string, unknown> = {
    notification_type: o.notification ?? 'ORDER_PAID',
    order,
    transaction,
  };
  if (o.channel) body.channel = o.channel;
  return body;
}

function holdingReservation(overrides: Record<string, unknown> = {}) {
  return {
    id: 'res_1',
    invoiceCode: 'INV-1',
    priceVnd: 50000,
    status: ReservationStatus.HOLDING,
    expiresAt: EXP,
    confirmingPaymentReceiptId: null,
    allocation: { id: 'alloc_1' },
    ticket: null,
    paymentExceptions: [],
    ...overrides,
  };
}

function existingReceipt(
  body: Record<string, unknown>,
  overrides: Record<string, unknown> = {},
) {
  return {
    id: 'rcpt_old',
    reservationId: 'res_1',
    providerReference: 'TXN-1',
    invoiceCode: 'INV-1',
    amountVnd: 50000,
    currency: 'VND',
    evidence: { immutableFields: normalizeSePayIpnPayload(body, CHANNEL).immutable },
    reservation: {
      id: 'res_1',
      confirmingPaymentReceiptId: 'rcpt_old',
      ticket: { id: 'tkt_1' },
    },
    paymentExceptions: [{ id: 'ex_old' }],
    ...overrides,
  };
}

function setup(
  options: {
    env?: Record<string, string | undefined>;
    clock?: Date | Date[];
    reservation?: Record<string, unknown> | null;
    reservationRow?: Record<string, unknown>;
    txHook?: TxHook;
    issuance?: unknown;
  } = {},
) {
  const tx = {
    $queryRaw: vi
      .fn()
      .mockResolvedValue([{ id: 'res_1', db_now: new Date(T0) }]),
    paymentReceipt: {
      findUnique: vi.fn().mockResolvedValue(null),
      create: vi.fn().mockResolvedValue({ id: 'rcpt_new' }),
      update: vi.fn().mockResolvedValue({}),
    },
    paymentException: {
      create: vi.fn().mockResolvedValue({ id: 'ex_new' }),
    },
    reservation: {
      findUniqueOrThrow: vi
        .fn()
        .mockResolvedValue(options.reservationRow ?? holdingReservation()),
      update: vi.fn().mockResolvedValue({}),
    },
  };
  const prisma = {
    $transaction: vi.fn(async (fn: (t: typeof tx) => unknown) => fn(tx)),
    paymentReceipt: {
      findUnique: vi.fn().mockResolvedValue(null),
      findUniqueOrThrow: vi.fn(),
      update: vi.fn().mockResolvedValue({}),
      create: vi.fn(),
    },
    reservation: {
      findUnique: vi
        .fn()
        .mockResolvedValue(
          options.reservation === undefined ? { id: 'res_1' } : options.reservation,
        ),
    },
    paymentAnomalyEvidence: {
      findUnique: vi.fn().mockResolvedValue(null),
      create: vi.fn().mockResolvedValue({ id: 'anom_new' }),
      findUniqueOrThrow: vi.fn(),
    },
  };
  const ticketIssuance = {
    issuePaidTicket: vi.fn().mockResolvedValue(
      options.issuance ?? {
        status: 'ISSUED',
        ticket: { id: 'tkt_new', reservationId: 'res_1', eventId: 'evt_1' },
      },
    ),
  };
  const config = makeConfig({
    SEPAY_IPN_MODE: 'live',
    SEPAY_IPN_SECRET_KEY: SECRET,
    SEPAY_MERCHANT_ID: CHANNEL,
    ...options.env,
  });
  const service = new PaymentIpnService(
    prisma as unknown as PrismaService,
    config,
    makeClock(options.clock ?? T0),
    ticketIssuance as unknown as TicketIssuanceService,
    options.txHook,
  );
  return { service, tx, prisma, ticketIssuance };
}

/** Không có thao tác ghi nào chạm DB hoặc luồng phát vé. */
function expectNoWrites(ctx: ReturnType<typeof setup>) {
  expect(ctx.prisma.$transaction).not.toHaveBeenCalled();
  expect(ctx.prisma.paymentAnomalyEvidence.create).not.toHaveBeenCalled();
  expect(ctx.prisma.paymentReceipt.update).not.toHaveBeenCalled();
  expect(ctx.ticketIssuance.issuePaidTicket).not.toHaveBeenCalled();
}

afterEach(() => {
  vi.unstubAllEnvs();
});

describe('PaymentIpnService — R1 xác thực IPN (FR-F06-01, BR-17)', () => {
  it('thiếu header x-secret-key thì 401 và không đụng DB', async () => {
    const ctx = setup();

    const error = await ctx.service
      .processSePayIpn({}, ipnBody())
      .catch((e) => e);

    expect(error).toBeInstanceOf(UnauthorizedException);
    expect(error.getResponse()).toMatchObject({
      code: 'MISSING_X_SECRET_KEY_HEADER',
    });
    expect(ctx.prisma.paymentReceipt.findUnique).not.toHaveBeenCalled();
    expectNoWrites(ctx);
  });

  it('sai secret thì 401 INVALID_X_SECRET_KEY_HEADER và không đụng DB', async () => {
    const ctx = setup();

    const error = await ctx.service
      .processSePayIpn({ 'x-secret-key': 'wrong-secret' }, ipnBody())
      .catch((e) => e);

    expect(error).toBeInstanceOf(UnauthorizedException);
    expect(error.getResponse()).toMatchObject({
      code: 'INVALID_X_SECRET_KEY_HEADER',
    });
    expect(ctx.prisma.paymentReceipt.findUnique).not.toHaveBeenCalled();
    expect(ctx.prisma.reservation.findUnique).not.toHaveBeenCalled();
    expectNoWrites(ctx);
  });

  it('production mà để chế độ mock thì 503 MOCK_MODE_FORBIDDEN_IN_PRODUCTION', async () => {
    vi.stubEnv('NODE_ENV', 'production');
    const ctx = setup({ env: { SEPAY_IPN_MODE: 'mock' } });

    const error = await ctx.service
      .processSePayIpn(HEADERS, ipnBody())
      .catch((e) => e);

    expect(error).toBeInstanceOf(ServiceUnavailableException);
    expect(error.getResponse()).toMatchObject({
      code: 'MOCK_MODE_FORBIDDEN_IN_PRODUCTION',
    });
    expectNoWrites(ctx);
  });

  it('production thiếu secret cấu hình thì 503 MISSING_PRODUCTION_IPN_SECRET', async () => {
    vi.stubEnv('NODE_ENV', 'production');
    const ctx = setup({
      env: { SEPAY_IPN_SECRET_KEY: '', SEPAY_SECRET_KEY: '' },
    });

    const error = await ctx.service
      .processSePayIpn(HEADERS, ipnBody())
      .catch((e) => e);

    expect(error).toBeInstanceOf(ServiceUnavailableException);
    expect(error.getResponse()).toMatchObject({
      code: 'MISSING_PRODUCTION_IPN_SECRET',
    });
    expectNoWrites(ctx);
  });

  it('chế độ mock ngoài production chấp nhận secret mock cục bộ khi chưa cấu hình secret', async () => {
    const ctx = setup({
      env: {
        SEPAY_IPN_MODE: 'mock',
        SEPAY_IPN_SECRET_KEY: '',
        SEPAY_SECRET_KEY: '',
      },
    });

    const result = await ctx.service.processSePayIpn(
      { 'x-secret-key': 'local-mock-sepay-ipn-secret-key' },
      {},
    );

    expect(result.rule).toBe('R5');
    expect(result.outcome).toBe('REJECTED_INSUFFICIENT_EVIDENCE');
  });

  it('header dạng mảng dùng phần tử đầu để xác thực', async () => {
    const ctx = setup();

    const result = await ctx.service.processSePayIpn(
      { 'x-secret-key': [SECRET, 'ignored'] },
      {},
    );

    expect(result.rule).toBe('R5');
  });
});

describe('PaymentIpnService — R4/R5 thiếu mã giao dịch của nhà cung cấp', () => {
  it('R5: không có providerReference và không có bằng chứng tiền đáng tin thì từ chối, không ghi gì', async () => {
    const ctx = setup();

    const result = await ctx.service.processSePayIpn(HEADERS, {});

    expect(result).toMatchObject({
      received: true,
      rule: 'R5',
      outcome: 'REJECTED_INSUFFICIENT_EVIDENCE',
      receiptId: null,
      reservationId: null,
      exceptionId: null,
      anomalyEvidenceId: null,
      ticketId: null,
    });
    expect(result.traceId).toEqual(expect.any(String));
    expectNoWrites(ctx);
  });

  it('R4: tiền đáng tin nhưng thiếu providerReference thì chỉ lưu anomaly MISSING_PROVIDER_IDENTITY', async () => {
    const ctx = setup();

    const result = await ctx.service.processSePayIpn(
      HEADERS,
      ipnBody({ txnId: null }),
    );

    expect(result).toMatchObject({
      rule: 'R4',
      outcome: 'MISSING_IDENTITY_EVIDENCE_RETAINED',
      anomalyEvidenceId: 'anom_new',
      receiptId: null,
      ticketId: null,
    });
    const data = ctx.prisma.paymentAnomalyEvidence.create.mock.calls[0][0].data;
    expect(data).toMatchObject({
      kind: 'MISSING_PROVIDER_IDENTITY',
      providerReference: null,
      invoiceCode: 'INV-1',
    });
    expect(data.dedupKey).toMatch(/^r4:[0-9a-f]{64}$/);
    // Không có receipt, exception, vé hay reservation bị đổi.
    expect(ctx.prisma.$transaction).not.toHaveBeenCalled();
    expect(ctx.ticketIssuance.issuePaidTicket).not.toHaveBeenCalled();
    expect(ctx.tx.reservation.update).not.toHaveBeenCalled();
  });

  it('R4 gửi lại cùng nội dung thì dùng lại anomaly cũ, không tạo bản thứ hai', async () => {
    const ctx = setup();
    ctx.prisma.paymentAnomalyEvidence.findUnique.mockResolvedValue({
      id: 'anom_old',
    });

    const result = await ctx.service.processSePayIpn(
      HEADERS,
      ipnBody({ txnId: null }),
    );

    expect(result.anomalyEvidenceId).toBe('anom_old');
    expect(ctx.prisma.paymentAnomalyEvidence.create).not.toHaveBeenCalled();
  });

  it('R4 race P2002 trên dedupKey thì lấy lại anomaly đã có', async () => {
    const ctx = setup();
    ctx.prisma.paymentAnomalyEvidence.create.mockRejectedValue(makeP2002());
    ctx.prisma.paymentAnomalyEvidence.findUniqueOrThrow.mockResolvedValue({
      id: 'anom_raced',
    });

    const result = await ctx.service.processSePayIpn(
      HEADERS,
      ipnBody({ txnId: null }),
    );

    expect(result.anomalyEvidenceId).toBe('anom_raced');
  });

  it('R4 lỗi không phải P2002 khi ghi anomaly được ném lại', async () => {
    const ctx = setup();
    ctx.prisma.paymentAnomalyEvidence.create.mockRejectedValue(
      new Error('anomaly table down'),
    );

    await expect(
      ctx.service.processSePayIpn(HEADERS, ipnBody({ txnId: null })),
    ).rejects.toThrow('anomaly table down');
  });
});

describe('PaymentIpnService — R6/R7 hóa đơn lạ hoặc thiếu', () => {
  it('R7: hóa đơn lạ và tiền không đáng tin thì từ chối, không tạo receipt', async () => {
    const ctx = setup({ reservation: null });

    const result = await ctx.service.processSePayIpn(
      HEADERS,
      ipnBody({ invoice: 'UNKNOWN', notification: 'ORDER_FAILED' }),
    );

    expect(result).toMatchObject({
      rule: 'R7',
      outcome: 'REJECTED_UNKNOWN_INVOICE',
      receiptId: null,
      exceptionId: null,
    });
    expect(ctx.prisma.reservation.findUnique.mock.calls[0][0].where).toEqual({
      invoiceCode: 'UNKNOWN',
    });
    expectNoWrites(ctx);
  });

  it('thiếu mã hóa đơn thì không tra reservation và đi vào nhánh R7', async () => {
    const ctx = setup();

    const result = await ctx.service.processSePayIpn(
      HEADERS,
      ipnBody({ invoice: null, notification: 'ORDER_FAILED' }),
    );

    expect(ctx.prisma.reservation.findUnique).not.toHaveBeenCalled();
    expect(result.rule).toBe('R7');
    expectNoWrites(ctx);
  });

  it('R6: hóa đơn lạ nhưng tiền đáng tin thì lưu receipt UNMATCHED và exception MISMATCH, không phát vé', async () => {
    const ctx = setup({ reservation: null });

    const result = await ctx.service.processSePayIpn(
      HEADERS,
      ipnBody({ invoice: 'UNKNOWN' }),
    );

    expect(result).toMatchObject({
      rule: 'R6',
      outcome: 'UNMATCHED_EVIDENCE_RETAINED',
      receiptId: 'rcpt_new',
      exceptionId: 'ex_new',
      reservationId: null,
      ticketId: null,
    });
    const receipt = ctx.tx.paymentReceipt.create.mock.calls[0][0].data;
    expect(receipt).toMatchObject({
      reservationId: null,
      providerReference: 'TXN-1',
      invoiceCode: 'UNKNOWN',
      amountVnd: 50000,
      currency: 'VND',
      reconciliationStatus: PaymentReconciliationStatus.UNMATCHED,
    });
    expect(receipt.evidence.rule).toBe('R6');
    const exception = ctx.tx.paymentException.create.mock.calls[0][0].data;
    expect(exception).toMatchObject({
      reservationId: null,
      paymentReceiptId: 'rcpt_new',
      kind: PaymentExceptionKind.MISMATCH,
      status: PaymentExceptionStatus.OPEN,
      dedupKey: 'r6:TXN-1',
      reason: 'UNMATCHED_INVOICE',
    });
    expect(ctx.ticketIssuance.issuePaidTicket).not.toHaveBeenCalled();
    expect(ctx.tx.reservation.update).not.toHaveBeenCalled();
  });

  it('R6 dùng transactionAmount khi orderAmount không dương', async () => {
    const ctx = setup({ reservation: null });

    await ctx.service.processSePayIpn(
      HEADERS,
      ipnBody({ invoice: 'UNKNOWN', amount: 0, txAmount: 30000 }),
    );

    expect(ctx.tx.paymentReceipt.create.mock.calls[0][0].data.amountVnd).toBe(
      30000,
    );
  });

  it('R6 với bằng chứng độc lập và không có số tiền thì amount/currency là null', async () => {
    const ctx = setup({ reservation: null });

    const result = await ctx.service.processSePayIpn(HEADERS, {
      order: { order_invoice_number: 'UNKNOWN' },
      transaction: { transaction_id: 'TXN-9' },
      independent_provider_evidence: {
        authenticated: true,
        completed_incoming_transfer: true,
      },
    });

    expect(result.rule).toBe('R6');
    const receipt = ctx.tx.paymentReceipt.create.mock.calls[0][0].data;
    expect(receipt.amountVnd).toBeNull();
    expect(receipt.currency).toBeNull();
  });

  it('R6 race P2002: nạp lại receipt đã có và trả IDEMPOTENT_REPLAY thay vì lỗi', async () => {
    const ctx = setup({ reservation: null });
    ctx.prisma.$transaction.mockRejectedValueOnce(makeP2002('provider_reference'));
    ctx.prisma.paymentReceipt.findUniqueOrThrow.mockResolvedValue(
      existingReceipt(ipnBody({ invoice: 'UNKNOWN' }), {
        invoiceCode: 'UNKNOWN',
        reservationId: null,
        reservation: null,
        evidence: null,
      }),
    );

    const result = await ctx.service.processSePayIpn(
      HEADERS,
      ipnBody({ invoice: 'UNKNOWN' }),
    );

    expect(result).toMatchObject({
      rule: 'R2',
      outcome: 'IDEMPOTENT_REPLAY',
      receiptId: 'rcpt_old',
      reservationId: null,
      ticketId: null,
    });
    expect(ctx.tx.paymentReceipt.create).not.toHaveBeenCalled();
  });

  it('R6 lỗi không phải P2002 được ném lại', async () => {
    const ctx = setup({ reservation: null });
    ctx.prisma.$transaction.mockRejectedValueOnce(new Error('db down'));

    await expect(
      ctx.service.processSePayIpn(HEADERS, ipnBody({ invoice: 'UNKNOWN' })),
    ).rejects.toThrow('db down');
  });
});

describe('PaymentIpnService — R2/R3 gửi lại IPN đã ghi nhận', () => {
  it('R2: gửi lại y hệt thì IDEMPOTENT_REPLAY, không phát vé lần nữa, không ghi gì', async () => {
    const body = ipnBody();
    const ctx = setup();
    ctx.prisma.paymentReceipt.findUnique.mockResolvedValue(existingReceipt(body));

    const result = await ctx.service.processSePayIpn(HEADERS, body);

    expect(result).toMatchObject({
      rule: 'R2',
      outcome: 'IDEMPOTENT_REPLAY',
      receiptId: 'rcpt_old',
      reservationId: 'res_1',
      exceptionId: 'ex_old',
      ticketId: 'tkt_1',
      anomalyEvidenceId: null,
    });
    expect(ctx.prisma.reservation.findUnique).not.toHaveBeenCalled();
    expectNoWrites(ctx);
  });

  it('R2 trên receipt chưa có vé/exception trả ticketId và exceptionId rỗng', async () => {
    const body = ipnBody();
    const ctx = setup();
    ctx.prisma.paymentReceipt.findUnique.mockResolvedValue(
      existingReceipt(body, {
        reservation: { id: 'res_1', confirmingPaymentReceiptId: null, ticket: null },
        paymentExceptions: [],
      }),
    );

    const result = await ctx.service.processSePayIpn(HEADERS, body);

    expect(result.outcome).toBe('IDEMPOTENT_REPLAY');
    expect(result.ticketId).toBeNull();
    expect(result.exceptionId).toBeNull();
    expect(ctx.ticketIssuance.issuePaidTicket).not.toHaveBeenCalled();
  });

  it.each([
    ['số tiền khác', { amount: 60000 }],
    ['hóa đơn khác', { invoice: 'INV-OTHER' }],
  ])('R3: gửi lại cùng mã giao dịch nhưng %s thì giữ bằng chứng, không đổi receipt gốc', async (_label, changed) => {
    const original = ipnBody();
    const ctx = setup();
    ctx.prisma.paymentReceipt.findUnique.mockResolvedValue(
      existingReceipt(original),
    );

    const result = await ctx.service.processSePayIpn(HEADERS, ipnBody(changed));

    expect(result).toMatchObject({
      rule: 'R3',
      outcome: 'CONFLICT_EVIDENCE_RETAINED',
      receiptId: 'rcpt_old',
      ticketId: 'tkt_1',
      anomalyEvidenceId: 'anom_new',
    });
    const data = ctx.prisma.paymentAnomalyEvidence.create.mock.calls[0][0].data;
    expect(data).toMatchObject({
      kind: 'CONFLICTING_REDELIVERY',
      providerReference: 'TXN-1',
      existingReceiptId: 'rcpt_old',
      reservationId: 'res_1',
    });
    expect(data.dedupKey).toMatch(/^r3:TXN-1:[0-9a-f]{64}$/);
    expect(data.evidence.originalImmutableFields).toBeDefined();
    expect(data.evidence.conflictingImmutableFields).toBeDefined();
    expect(ctx.prisma.$transaction).not.toHaveBeenCalled();
    expect(ctx.ticketIssuance.issuePaidTicket).not.toHaveBeenCalled();
  });

  it('R3 gửi lại cùng nội dung xung đột thì dùng anomaly đã có (khử trùng)', async () => {
    const ctx = setup();
    ctx.prisma.paymentReceipt.findUnique.mockResolvedValue(
      existingReceipt(ipnBody()),
    );
    ctx.prisma.paymentAnomalyEvidence.findUnique.mockResolvedValue({
      id: 'anom_old',
    });

    const result = await ctx.service.processSePayIpn(
      HEADERS,
      ipnBody({ amount: 60000 }),
    );

    expect(result.anomalyEvidenceId).toBe('anom_old');
    expect(ctx.prisma.paymentAnomalyEvidence.create).not.toHaveBeenCalled();
  });

  describe('receipt legacy không có evidence.immutableFields', () => {
    const legacy = (overrides: Record<string, unknown> = {}) => ({
      id: 'rcpt_legacy',
      reservationId: 'res_1',
      providerReference: 'TXN-1',
      invoiceCode: 'INV-1',
      amountVnd: 50000,
      currency: 'VND',
      evidence: { orderStatus: 'CAPTURED' },
      reservation: {
        id: 'res_1',
        confirmingPaymentReceiptId: 'rcpt_legacy',
        ticket: null,
      },
      paymentExceptions: [],
      ...overrides,
    });

    it('R2 khi các trường bất biến khớp', async () => {
      const ctx = setup();
      ctx.prisma.paymentReceipt.findUnique.mockResolvedValue(legacy());

      const result = await ctx.service.processSePayIpn(HEADERS, ipnBody());

      expect(result.rule).toBe('R2');
      expect(result.outcome).toBe('IDEMPOTENT_REPLAY');
    });

    it.each([
      ['hóa đơn', { invoice: 'INV-2' }],
      ['số tiền order', { amount: 60000, txAmount: 50000 }],
      ['số tiền transaction', { amount: 50000, txAmount: 60000 }],
    ])('R3 khi %s khác bản đã lưu', async (_label, changed) => {
      const ctx = setup();
      ctx.prisma.paymentReceipt.findUnique.mockResolvedValue(legacy());

      const result = await ctx.service.processSePayIpn(HEADERS, ipnBody(changed));

      expect(result.rule).toBe('R3');
      expect(result.outcome).toBe('CONFLICT_EVIDENCE_RETAINED');
    });

    it('R3 khi currency đã lưu mà IPN mới thiếu currency', async () => {
      const ctx = setup();
      ctx.prisma.paymentReceipt.findUnique.mockResolvedValue(legacy());
      const body = ipnBody();
      delete (body.order as Record<string, unknown>).order_currency;

      const result = await ctx.service.processSePayIpn(HEADERS, body);

      expect(result.rule).toBe('R3');
    });

    it('R3 khi trạng thái order đã lưu khác IPN mới', async () => {
      const ctx = setup();
      ctx.prisma.paymentReceipt.findUnique.mockResolvedValue(
        legacy({ evidence: { orderStatus: 'CANCELLED' } }),
      );

      const result = await ctx.service.processSePayIpn(HEADERS, ipnBody());

      expect(result.rule).toBe('R3');
    });
  });
});

describe('PaymentIpnService — R8/R9 sai thông tin so với đơn (BR-17)', () => {
  it('R9: IPN không đáng tin và sai thông tin thì từ chối, không tạo receipt, đơn giữ nguyên', async () => {
    const ctx = setup();

    const result = await ctx.service.processSePayIpn(
      HEADERS,
      ipnBody({ notification: 'ORDER_FAILED' }),
    );

    expect(result).toMatchObject({
      rule: 'R9',
      outcome: 'REJECTED_MISMATCH',
      reservationId: 'res_1',
      receiptId: null,
      exceptionId: null,
      ticketId: null,
    });
    expect(ctx.tx.paymentReceipt.create).not.toHaveBeenCalled();
    expect(ctx.tx.paymentException.create).not.toHaveBeenCalled();
    expect(ctx.tx.reservation.update).not.toHaveBeenCalled();
    expect(ctx.ticketIssuance.issuePaidTicket).not.toHaveBeenCalled();
  });

  it('R8: sai số tiền nhưng tiền đáng tin thì lưu receipt UNMATCHED + exception MISMATCH, đơn vẫn HOLDING, không phát vé', async () => {
    const ctx = setup();

    const result = await ctx.service.processSePayIpn(
      HEADERS,
      ipnBody({ amount: 40000 }),
    );

    expect(result).toMatchObject({
      rule: 'R8',
      outcome: 'MISMATCH_EVIDENCE_RETAINED',
      receiptId: 'rcpt_new',
      exceptionId: 'ex_new',
      reservationId: 'res_1',
      ticketId: null,
    });
    const receipt = ctx.tx.paymentReceipt.create.mock.calls[0][0].data;
    expect(receipt).toMatchObject({
      reservationId: 'res_1',
      amountVnd: 40000,
      reconciliationStatus: PaymentReconciliationStatus.UNMATCHED,
    });
    expect(receipt.evidence.failedChecks).toEqual(
      expect.arrayContaining([
        'ORDER_AMOUNT_MISMATCH',
        'TRANSACTION_AMOUNT_MISMATCH',
      ]),
    );
    const exception = ctx.tx.paymentException.create.mock.calls[0][0].data;
    expect(exception).toMatchObject({
      kind: PaymentExceptionKind.MISMATCH,
      status: PaymentExceptionStatus.OPEN,
      dedupKey: 'r8:TXN-1',
    });
    expect(exception.reason).toContain('ORDER_AMOUNT_MISMATCH');
    expect(exception.evidence).toMatchObject({
      expectedPriceVnd: 50000,
      expectedInvoiceCode: 'INV-1',
    });
    // Không xác nhận đơn, không link confirming receipt, không phát vé.
    expect(ctx.tx.reservation.update).not.toHaveBeenCalled();
    expect(ctx.ticketIssuance.issuePaidTicket).not.toHaveBeenCalled();
  });

  it('R8: kênh merchant khác kênh được ủy quyền cũng là sai thông tin', async () => {
    const ctx = setup();

    const result = await ctx.service.processSePayIpn(
      HEADERS,
      ipnBody({ channel: 'OTHER_CHANNEL' }),
    );

    expect(result.rule).toBe('R8');
    expect(
      ctx.tx.paymentReceipt.create.mock.calls[0][0].data.evidence.failedChecks,
    ).toContain('CHANNEL_MISMATCH');
    expect(ctx.tx.reservation.update).not.toHaveBeenCalled();
  });
});

describe('PaymentIpnService — R10 chuyển khoản thừa (BR-18)', () => {
  it('đơn đã có confirming receipt: ghi EXTRA_TRANSFER, không đổi confirming link, không phát vé thêm', async () => {
    const ctx = setup({
      reservationRow: holdingReservation({
        status: ReservationStatus.CONFIRMED,
        confirmingPaymentReceiptId: 'rcpt_conf',
      }),
    });

    const result = await ctx.service.processSePayIpn(
      HEADERS,
      ipnBody({ txnId: 'TXN-2' }),
    );

    expect(result).toMatchObject({
      rule: 'R10',
      outcome: 'EXTRA_TRANSFER_RECORDED',
      receiptId: 'rcpt_new',
      exceptionId: 'ex_new',
      ticketId: null,
    });
    const receipt = ctx.tx.paymentReceipt.create.mock.calls[0][0].data;
    expect(receipt).toMatchObject({
      providerReference: 'TXN-2',
      amountVnd: 50000,
      reconciliationStatus: PaymentReconciliationStatus.MATCHED,
    });
    expect(receipt.evidence.rule).toBe('R10');
    const exception = ctx.tx.paymentException.create.mock.calls[0][0].data;
    expect(exception).toMatchObject({
      kind: PaymentExceptionKind.EXTRA_TRANSFER,
      dedupKey: 'r10:TXN-2',
    });
    expect(exception.evidence.existingConfirmingReceiptId).toBe('rcpt_conf');
    expect(ctx.tx.reservation.update).not.toHaveBeenCalled();
    expect(ctx.ticketIssuance.issuePaidTicket).not.toHaveBeenCalled();
  });

  it('đơn HOLDING đang có br20-pending mở: IPN thứ hai chỉ là EXTRA_TRANSFER (R10_AFTER_PENDING_BR20), không xác nhận đơn', async () => {
    const ctx = setup({
      reservationRow: holdingReservation({
        paymentExceptions: [
          { id: 'ex_pending', dedupKey: 'br20-pending:TXN-0', evidence: null },
        ],
      }),
    });

    const result = await ctx.service.processSePayIpn(
      HEADERS,
      ipnBody({ txnId: 'TXN-2' }),
    );

    expect(result).toMatchObject({
      rule: 'R10',
      outcome: 'EXTRA_TRANSFER_RECORDED',
    });
    expect(
      ctx.tx.paymentReceipt.create.mock.calls[0][0].data.evidence.rule,
    ).toBe('R10_AFTER_PENDING_BR20');
    expect(ctx.tx.paymentException.create.mock.calls[0][0].data).toMatchObject({
      kind: PaymentExceptionKind.EXTRA_TRANSFER,
      dedupKey: 'r10:TXN-2',
    });
    expect(ctx.tx.reservation.update).not.toHaveBeenCalled();
    expect(ctx.ticketIssuance.issuePaidTicket).not.toHaveBeenCalled();
  });
});

describe('PaymentIpnService — R11 xác nhận và BR-20 đúng hạn / đúng mốc / quá hạn', () => {
  it('đúng hạn: xác nhận + link confirming receipt + bằng chứng BEFORE_EXPIRY rồi phát vé đúng một lần', async () => {
    const onAfterLock = vi.fn().mockResolvedValue(undefined);
    const ctx = setup({ txHook: { onAfterLock } });

    const result = await ctx.service.processSePayIpn(HEADERS, ipnBody());

    expect(result).toMatchObject({
      rule: 'R11',
      outcome: 'CONFIRMED_AND_ISSUED',
      receiptId: 'rcpt_new',
      reservationId: 'res_1',
      ticketId: 'tkt_new',
      exceptionId: null,
    });
    expect(result.br20Evidence).toMatchObject({
      verdict: 'BEFORE_EXPIRY',
      rolledBack: false,
      originalExpiresAt: EXP.toISOString(),
    });
    const receipt = ctx.tx.paymentReceipt.create.mock.calls[0][0].data;
    expect(receipt).toMatchObject({
      reservationId: 'res_1',
      providerReference: 'TXN-1',
      amountVnd: 50000,
      currency: 'VND',
      reconciliationStatus: PaymentReconciliationStatus.MATCHED,
    });
    expect(receipt.evidence.rule).toBe('R11_CONFIRMING');
    expect(ctx.tx.reservation.update).toHaveBeenCalledWith({
      where: { id: 'res_1' },
      data: {
        status: ReservationStatus.CONFIRMED,
        confirmingPaymentReceiptId: 'rcpt_new',
      },
    });
    // Bằng chứng BR-20 được lưu bền trước khi phát vé.
    const persisted = ctx.prisma.paymentReceipt.update.mock.calls[0][0];
    expect(persisted.where).toEqual({ id: 'rcpt_new' });
    expect(persisted.data.evidence.rule).toBe('R11_CONFIRMING');
    expect(persisted.data.evidence.br20Evidence.verdict).toBe('BEFORE_EXPIRY');
    expect(ctx.ticketIssuance.issuePaidTicket).toHaveBeenCalledTimes(1);
    expect(ctx.ticketIssuance.issuePaidTicket).toHaveBeenCalledWith('res_1');
    expect(
      ctx.prisma.paymentReceipt.update.mock.invocationCallOrder[0],
    ).toBeLessThan(ctx.ticketIssuance.issuePaidTicket.mock.invocationCallOrder[0]);
    expect(onAfterLock.mock.calls.map((c) => c[0])).toEqual([
      'txAAfterReservationLock',
      'txABeforeCommit',
      'txADuringPreCommitCheck',
      'txAAfterCommitBeforeUpperBound',
      'txAAfterCommit',
    ]);
  });

  it('trước mốc hết hạn 1 ms vẫn được xác nhận', async () => {
    const ctx = setup({
      clock: [at(T0.getTime()), at(T0.getTime()), at(EXP.getTime() - 1)],
    });

    const result = await ctx.service.processSePayIpn(HEADERS, ipnBody());

    expect(result.outcome).toBe('CONFIRMED_AND_ISSUED');
    expect(result.br20Evidence?.verdict).toBe('BEFORE_EXPIRY');
    expect(ctx.ticketIssuance.issuePaidTicket).toHaveBeenCalledTimes(1);
  });

  it.each([
    ['đúng mốc expiresAt', 0],
    ['quá hạn', 1000],
  ])('%s thì LATE_PAYMENT_RECORDED: không xác nhận, không link receipt, không phát vé', async (_label, overBy) => {
    const ctx = setup({
      clock: [at(T0.getTime()), at(T0.getTime()), at(EXP.getTime() + overBy)],
    });

    const result = await ctx.service.processSePayIpn(HEADERS, ipnBody());

    expect(result).toMatchObject({
      rule: 'R11',
      outcome: 'LATE_PAYMENT_RECORDED',
      receiptId: 'rcpt_new',
      exceptionId: 'ex_new',
      ticketId: null,
    });
    expect(result.br20Evidence).toMatchObject({
      verdict: 'LATE',
      rolledBack: false,
    });
    expect(
      ctx.tx.paymentReceipt.create.mock.calls[0][0].data.evidence.rule,
    ).toBe('R11_LATE');
    const exception = ctx.tx.paymentException.create.mock.calls[0][0].data;
    expect(exception).toMatchObject({
      kind: PaymentExceptionKind.LATE_PAYMENT,
      status: PaymentExceptionStatus.OPEN,
      dedupKey: 'late:TXN-1',
    });
    expect(exception.reason).toContain('expires_at');
    expect(ctx.tx.reservation.update).not.toHaveBeenCalled();
    expect(ctx.prisma.paymentReceipt.update).not.toHaveBeenCalled();
    expect(ctx.ticketIssuance.issuePaidTicket).not.toHaveBeenCalled();
  });

  it.each([
    [
      'đơn đã EXPIRED',
      { status: ReservationStatus.EXPIRED, allocation: null },
    ],
    [
      'suất vé đã bị nhả dù chưa tới hạn',
      { allocation: null },
    ],
  ])('%s thì ghi LATE với lý do hết hạn/đã nhả suất và không xác nhận', async (_label, patch) => {
    const ctx = setup({ reservationRow: holdingReservation(patch) });

    const result = await ctx.service.processSePayIpn(HEADERS, ipnBody());

    expect(result.outcome).toBe('LATE_PAYMENT_RECORDED');
    const exception = ctx.tx.paymentException.create.mock.calls[0][0].data;
    expect(exception.reason).toContain('expired or Allocation was released');
    expect(ctx.tx.reservation.update).not.toHaveBeenCalled();
    expect(ctx.ticketIssuance.issuePaidTicket).not.toHaveBeenCalled();
  });

  it('đơn không có expiresAt thì không bao giờ được xác nhận (LATE)', async () => {
    const ctx = setup({
      reservationRow: holdingReservation({ expiresAt: null }),
    });

    const result = await ctx.service.processSePayIpn(HEADERS, ipnBody());

    expect(result.outcome).toBe('LATE_PAYMENT_RECORDED');
    expect(
      ctx.tx.paymentReceipt.create.mock.calls[0][0].data.evidence
        .originalExpiresAt,
    ).toBeNull();
    expect(ctx.tx.reservation.update).not.toHaveBeenCalled();
  });

  it('CONFIRMED_ISSUANCE_FAILED: TX-B lỗi thì xác nhận giữ nguyên, trả exceptionId của ISSUANCE_FAILURE, không có ticketId', async () => {
    const ctx = setup({
      issuance: {
        status: 'ISSUANCE_FAILED',
        ticket: null,
        exceptionId: 'ex_fail',
        errorCode: 'TICKET_ISSUANCE_FAILED',
      },
    });

    const result = await ctx.service.processSePayIpn(HEADERS, ipnBody());

    expect(result).toMatchObject({
      rule: 'R11',
      outcome: 'CONFIRMED_ISSUANCE_FAILED',
      receiptId: 'rcpt_new',
      exceptionId: 'ex_fail',
      ticketId: null,
    });
    // TX-A đã xác nhận và bằng chứng BEFORE_EXPIRY đã lưu; TX-B lỗi không hoàn tác chúng.
    expect(ctx.tx.reservation.update).toHaveBeenCalledTimes(1);
    expect(ctx.prisma.paymentReceipt.update).toHaveBeenCalledTimes(1);
    expect(ctx.ticketIssuance.issuePaidTicket).toHaveBeenCalledTimes(1);
  });

  it('TX-A tới sát mốc (lower bound >= expiresAt) thì rollback và ghi LATE_AFTER_ROLLBACK, không phát vé', async () => {
    const ctx = setup({
      clock: [T0, T0, T0, at(EXP.getTime())],
    });

    const result = await ctx.service.processSePayIpn(HEADERS, ipnBody());

    expect(result).toMatchObject({
      rule: 'R11',
      outcome: 'LATE_PAYMENT_RECORDED',
      receiptId: 'rcpt_new',
      exceptionId: 'ex_new',
      ticketId: null,
    });
    expect(result.br20Evidence).toMatchObject({
      verdict: 'LATE',
      rolledBack: true,
      originalExpiresAt: EXP.toISOString(),
    });
    // TX-A (callback ném lỗi) rồi TX ghi nhận riêng.
    expect(ctx.prisma.$transaction).toHaveBeenCalledTimes(2);
    const lastReceipt = ctx.tx.paymentReceipt.create.mock.calls.at(-1)![0].data;
    expect(lastReceipt.evidence.rule).toBe('R11_LATE_AFTER_ROLLBACK');
    expect(lastReceipt.reconciliationStatus).toBe(
      PaymentReconciliationStatus.MATCHED,
    );
    expect(ctx.tx.paymentException.create.mock.calls.at(-1)![0].data).toMatchObject({
      kind: PaymentExceptionKind.LATE_PAYMENT,
      dedupKey: 'late-rb:TXN-1',
    });
    expect(ctx.prisma.paymentReceipt.update).not.toHaveBeenCalled();
    expect(ctx.ticketIssuance.issuePaidTicket).not.toHaveBeenCalled();
  });

  it('rollback LATE gặp P2002 thì dùng lại receipt/exception đã ghi (exceptionId rỗng nếu chưa có)', async () => {
    const ctx = setup({ clock: [T0, T0, T0, at(EXP.getTime())] });
    ctx.prisma.$transaction.mockImplementationOnce(async (fn) => fn(ctx.tx));
    ctx.prisma.$transaction.mockRejectedValueOnce(makeP2002());
    ctx.prisma.paymentReceipt.findUniqueOrThrow.mockResolvedValue({
      id: 'rcpt_raced',
      paymentExceptions: [],
    });

    const result = await ctx.service.processSePayIpn(HEADERS, ipnBody());

    expect(result.outcome).toBe('LATE_PAYMENT_RECORDED');
    expect(result.receiptId).toBe('rcpt_raced');
    expect(result.exceptionId).toBe('');
  });

  it('rollback LATE gặp lỗi khác P2002 thì ném lại', async () => {
    const ctx = setup({ clock: [T0, T0, T0, at(EXP.getTime())] });
    ctx.prisma.$transaction.mockImplementationOnce(async (fn) => fn(ctx.tx));
    ctx.prisma.$transaction.mockRejectedValueOnce(new Error('late store down'));

    await expect(
      ctx.service.processSePayIpn(HEADERS, ipnBody()),
    ).rejects.toThrow('late store down');
  });

  it('probe trước commit vượt biên expiresAt thì rollback và ghi PENDING_COMMIT_TIME_EVIDENCE (không link, không gross, không vé)', async () => {
    const lower = EXP.getTime() - 100;
    const probeEnd = EXP.getTime() - 50; // 50ms probe, headroom 50ms => chạm biên
    const ctx = setup({ clock: [T0, T0, T0, at(lower), at(probeEnd)] });

    const result = await ctx.service.processSePayIpn(HEADERS, ipnBody());

    expect(result).toMatchObject({
      rule: 'R11',
      outcome: 'PENDING_COMMIT_TIME_EVIDENCE',
      receiptId: 'rcpt_new',
      exceptionId: 'ex_new',
      ticketId: null,
    });
    expect(result.br20Evidence).toMatchObject({
      verdict: 'PENDING_COMMIT_TIME_EVIDENCE',
      rolledBack: true,
    });
    const receipt = ctx.tx.paymentReceipt.create.mock.calls.at(-1)![0].data;
    expect(receipt.evidence.rule).toBe('R11_PENDING_COMMIT_TIME_EVIDENCE');
    expect(ctx.tx.paymentException.create.mock.calls.at(-1)![0].data).toMatchObject({
      kind: PaymentExceptionKind.LATE_PAYMENT,
      dedupKey: 'br20-pending:TXN-1',
    });
    expect(ctx.prisma.$transaction).toHaveBeenCalledTimes(2);
    expect(ctx.prisma.paymentReceipt.update).not.toHaveBeenCalled();
    expect(ctx.ticketIssuance.issuePaidTicket).not.toHaveBeenCalled();
  });

  it('rollback pending-evidence gặp P2002 thì dùng lại bản đã có; lỗi khác thì ném lại', async () => {
    const lower = EXP.getTime() - 100;
    const probeEnd = EXP.getTime() - 50;

    const raced = setup({ clock: [T0, T0, T0, at(lower), at(probeEnd)] });
    raced.prisma.$transaction.mockImplementationOnce(async (fn) => fn(raced.tx));
    raced.prisma.$transaction.mockRejectedValueOnce(makeP2002());
    raced.prisma.paymentReceipt.findUniqueOrThrow.mockResolvedValue({
      id: 'rcpt_raced',
      paymentExceptions: [{ id: 'ex_raced' }],
    });
    const result = await raced.service.processSePayIpn(HEADERS, ipnBody());
    expect(result).toMatchObject({
      outcome: 'PENDING_COMMIT_TIME_EVIDENCE',
      receiptId: 'rcpt_raced',
      exceptionId: 'ex_raced',
    });

    const broken = setup({ clock: [T0, T0, T0, at(lower), at(probeEnd)] });
    broken.prisma.$transaction.mockImplementationOnce(async (fn) => fn(broken.tx));
    broken.prisma.$transaction.mockRejectedValueOnce(new Error('pending store down'));
    await expect(
      broken.service.processSePayIpn(HEADERS, ipnBody()),
    ).rejects.toThrow('pending store down');
  });

  it('stall sau commit vượt expiresAt: giữ vé lại, lưu receipt PENDING_COMMIT_TIME_EVIDENCE + exception br20-pending, không gọi TX-B', async () => {
    const lower = EXP.getTime() - 100;
    const ctx = setup({
      clock: [T0, T0, T0, at(lower), at(lower), at(EXP.getTime() + 10)],
    });

    const result = await ctx.service.processSePayIpn(HEADERS, ipnBody());

    expect(result).toMatchObject({
      rule: 'R11',
      outcome: 'PENDING_COMMIT_TIME_EVIDENCE',
      receiptId: 'rcpt_new',
      exceptionId: 'ex_new',
      ticketId: null,
    });
    expect(result.br20Evidence).toMatchObject({
      verdict: 'PENDING_COMMIT_TIME_EVIDENCE',
      rolledBack: false,
    });
    expect(ctx.prisma.$transaction).toHaveBeenCalledTimes(2);
    const update = ctx.tx.paymentReceipt.update.mock.calls[0][0];
    expect(update.where).toEqual({ id: 'rcpt_new' });
    expect(update.data.evidence.rule).toBe('R11_PENDING_COMMIT_TIME_EVIDENCE');
    expect(ctx.tx.paymentException.create.mock.calls.at(-1)![0].data).toMatchObject({
      kind: PaymentExceptionKind.LATE_PAYMENT,
      status: PaymentExceptionStatus.OPEN,
      dedupKey: 'br20-pending:TXN-1',
    });
    // Không lưu bằng chứng BEFORE_EXPIRY và không phát vé.
    expect(ctx.prisma.paymentReceipt.update).not.toHaveBeenCalled();
    expect(ctx.ticketIssuance.issuePaidTicket).not.toHaveBeenCalled();
  });
});

describe('PaymentIpnService — trùng lặp đồng thời và lỗi khác trong TX-A', () => {
  it('receipt xuất hiện trong lúc chờ khóa (kiểm tra lại trong lock) thì IDEMPOTENT_REPLAY, không tạo receipt/vé', async () => {
    const body = ipnBody();
    const ctx = setup();
    ctx.tx.paymentReceipt.findUnique.mockResolvedValue(existingReceipt(body));

    const result = await ctx.service.processSePayIpn(HEADERS, body);

    expect(result).toMatchObject({
      rule: 'R2',
      outcome: 'IDEMPOTENT_REPLAY',
      receiptId: 'rcpt_old',
      ticketId: 'tkt_1',
    });
    expect(ctx.tx.paymentReceipt.create).not.toHaveBeenCalled();
    expect(ctx.tx.reservation.update).not.toHaveBeenCalled();
    expect(ctx.ticketIssuance.issuePaidTicket).not.toHaveBeenCalled();
  });

  it('TX-A đụng unique providerReference (P2002) thì nạp lại bản ghi thắng và trả IDEMPOTENT_REPLAY', async () => {
    const body = ipnBody();
    const ctx = setup();
    ctx.prisma.$transaction.mockRejectedValueOnce(makeP2002('provider_reference'));
    ctx.prisma.paymentReceipt.findUniqueOrThrow.mockResolvedValue(
      existingReceipt(body),
    );

    const result = await ctx.service.processSePayIpn(HEADERS, body);

    expect(result.outcome).toBe('IDEMPOTENT_REPLAY');
    expect(result.receiptId).toBe('rcpt_old');
    expect(ctx.ticketIssuance.issuePaidTicket).not.toHaveBeenCalled();
  });

  it('lỗi bất ngờ trong TX-A được ném lại, không phát vé', async () => {
    const ctx = setup();
    ctx.tx.reservation.findUniqueOrThrow.mockRejectedValue(new Error('boom'));

    await expect(
      ctx.service.processSePayIpn(HEADERS, ipnBody()),
    ).rejects.toThrow('boom');
    expect(ctx.ticketIssuance.issuePaidTicket).not.toHaveBeenCalled();
    expect(ctx.prisma.paymentReceipt.update).not.toHaveBeenCalled();
  });
});
