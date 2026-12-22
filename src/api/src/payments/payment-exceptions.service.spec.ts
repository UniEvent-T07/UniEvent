import { describe, expect, it, vi } from 'vitest';
import {
  BadRequestException,
  ConflictException,
  NotFoundException,
} from '@nestjs/common';
import {
  PaymentExceptionKind,
  PaymentExceptionStatus,
  ReservationStatus,
  ScopeType,
} from '../../generated/prisma/client.js';
import { AuditService } from '../audit.service.js';
import type { SessionRequest } from '../auth/session.service.js';
import type { PrismaService } from '../prisma.service.js';
import type { TxHook } from '../events/tx-hook.js';
import type { TicketIssuanceService } from '../tickets/ticket-issuance.service.js';
import { PaymentExceptionsService } from './payment-exceptions.service.js';
import {
  makeClock,
  makeP2002,
} from '../testing/service-test-kit-spec.js';

/**
 * Unit test cho PaymentExceptionsService (FR-F06-03/05/07, BR-19, BR-20, BR-22, UC-19).
 * Prisma/Clock/TicketIssuance được mock ở biên; mock `$transaction` chỉ chạy callback,
 * không chứng minh khóa FOR UPDATE hay rollback (do PostgreSQL E2E đảm nhiệm).
 */

type SessionUser = NonNullable<SessionRequest['sessionUser']>;
const ADMIN = { id: 'admin_1' } as unknown as SessionUser;
const NOW = new Date('2026-12-20T12:00:00.000Z');
const EXP = new Date('2026-12-20T12:15:00.000Z');
const RECEIVED_AT = new Date('2026-12-20T11:00:00.000Z');
const VERIFIED = {
  rule: 'R11_CONFIRMING',
  br20Evidence: { verdict: 'BEFORE_EXPIRY' },
};

function setup(options: { clock?: Date; txHook?: TxHook } = {}) {
  const tx = {
    $queryRaw: vi.fn().mockResolvedValue([{ id: 'x' }]),
    reservation: { findUnique: vi.fn() },
    paymentReceipt: { update: vi.fn().mockResolvedValue({}) },
    paymentException: {
      findUnique: vi.fn().mockResolvedValue(null),
      findUniqueOrThrow: vi.fn(),
      create: vi.fn().mockResolvedValue({ id: 'ex_new' }),
      update: vi.fn().mockResolvedValue({}),
    },
    policyReviewRecord: { create: vi.fn().mockResolvedValue({ id: 'pr_new' }) },
    externalRefund: {
      findUnique: vi.fn().mockResolvedValue(null),
      create: vi.fn().mockResolvedValue({ id: 'refund_new' }),
    },
    allocation: { updateMany: vi.fn().mockResolvedValue({ count: 1 }) },
    auditLog: { create: vi.fn().mockResolvedValue({ id: 'audit_1' }) },
  };
  const prisma = {
    $transaction: vi.fn(async (fn: (t: typeof tx) => unknown) => fn(tx)),
    reservation: { findMany: vi.fn().mockResolvedValue([]) },
    paymentException: {
      findUnique: vi.fn(),
      findMany: vi.fn().mockResolvedValue([]),
    },
    paymentAnomalyEvidence: { findMany: vi.fn().mockResolvedValue([]) },
    policyReviewRecord: {
      findMany: vi.fn().mockResolvedValue([]),
      create: vi.fn(),
    },
    ticketEmailDispatch: { findMany: vi.fn().mockResolvedValue([]) },
    ticket: { findUnique: vi.fn() },
    auditLog: { findMany: vi.fn().mockResolvedValue([]) },
    event: { findUnique: vi.fn() },
  };
  const ticketIssuance = {
    issuePaidTicket: vi.fn(),
    resendTicketEmail: vi.fn(),
  };
  const service = new PaymentExceptionsService(
    prisma as unknown as PrismaService,
    makeClock(options.clock ?? NOW),
    new AuditService(),
    ticketIssuance as unknown as TicketIssuanceService,
    options.txHook,
  );
  return { service, tx, prisma, ticketIssuance };
}

describe('PaymentExceptionsService.reconcileUnissuedConfirmedReservations (TC-F06-19, BR-20)', () => {
  function recoverable(overrides: Record<string, unknown> = {}) {
    return {
      id: 'res_1',
      status: ReservationStatus.CONFIRMED,
      priceVnd: 50000,
      expiresAt: EXP,
      allocation: { id: 'al_1' },
      ticket: null,
      confirmingPaymentReceipt: {
        id: 'rcpt_1',
        providerReference: 'TXN-1',
        evidence: VERIFIED,
        externalRefund: null,
      },
      paymentExceptions: [],
      ...overrides,
    };
  }
  const receiptWith = (evidence: unknown) => ({
    id: 'rcpt_1',
    providerReference: 'TXN-1',
    evidence,
    externalRefund: null,
  });

  it('không có ứng viên thì không mở transaction', async () => {
    const ctx = setup();

    const result = await ctx.service.reconcileUnissuedConfirmedReservations();

    expect(result).toEqual({
      recoveredIssuanceFailureIds: [],
      pendingCommitEvidenceIds: [],
    });
    expect(ctx.prisma.$transaction).not.toHaveBeenCalled();
    expect(ctx.prisma.reservation.findMany.mock.calls[0][0].where).toMatchObject({
      status: ReservationStatus.CONFIRMED,
      priceVnd: { gt: 0 },
      confirmingPaymentReceiptId: { not: null },
      allocation: { isNot: null },
      ticket: { is: null },
    });
  });

  it('đã có bằng chứng BEFORE_EXPIRY thì tạo ISSUANCE_FAILURE OPEN để admin retry, không đổi receipt', async () => {
    const ctx = setup();
    ctx.prisma.reservation.findMany.mockResolvedValue([{ id: 'res_1' }]);
    ctx.tx.reservation.findUnique.mockResolvedValue(recoverable());

    const result = await ctx.service.reconcileUnissuedConfirmedReservations();

    expect(result).toEqual({
      recoveredIssuanceFailureIds: ['ex_new'],
      pendingCommitEvidenceIds: [],
    });
    const data = ctx.tx.paymentException.create.mock.calls[0][0].data;
    expect(data).toMatchObject({
      reservationId: 'res_1',
      paymentReceiptId: 'rcpt_1',
      kind: PaymentExceptionKind.ISSUANCE_FAILURE,
      status: PaymentExceptionStatus.OPEN,
      dedupKey: 'issuance-failure:res_1',
    });
    expect(data.evidence.br20Proof).toBe('VERIFIED_BEFORE_EXPIRY');
    expect(ctx.tx.paymentReceipt.update).not.toHaveBeenCalled();
  });

  it('receipt legacy/seed (không có evidence) cũng được khôi phục như BEFORE_EXPIRY đã thiết lập', async () => {
    const ctx = setup();
    ctx.prisma.reservation.findMany.mockResolvedValue([{ id: 'res_1' }]);
    ctx.tx.reservation.findUnique.mockResolvedValue(
      recoverable({ confirmingPaymentReceipt: receiptWith(null) }),
    );

    const result = await ctx.service.reconcileUnissuedConfirmedReservations();

    expect(result.recoveredIssuanceFailureIds).toEqual(['ex_new']);
    expect(
      ctx.tx.paymentException.create.mock.calls[0][0].data.evidence.br20Proof,
    ).toBe('LEGACY_PREESTABLISHED');
  });

  it('in-flight quan sát được trước expiresAt thì lưu bằng chứng BEFORE_EXPIRY rồi tạo ISSUANCE_FAILURE', async () => {
    const ctx = setup({ clock: NOW });
    ctx.prisma.reservation.findMany.mockResolvedValue([{ id: 'res_1' }]);
    ctx.tx.reservation.findUnique.mockResolvedValue(
      recoverable({
        confirmingPaymentReceipt: receiptWith({ rule: 'R11_CONFIRMING' }),
      }),
    );

    const result = await ctx.service.reconcileUnissuedConfirmedReservations();

    expect(result.recoveredIssuanceFailureIds).toEqual(['ex_new']);
    const evidence = ctx.tx.paymentReceipt.update.mock.calls[0][0].data.evidence;
    expect(evidence.rule).toBe('R11_CONFIRMING');
    expect(evidence.br20Evidence).toMatchObject({
      verdict: 'BEFORE_EXPIRY',
      observedDuringRecovery: true,
      originalExpiresAt: EXP.toISOString(),
    });
    expect(
      ctx.tx.paymentException.create.mock.calls[0][0].data.evidence.br20Proof,
    ).toBe('OBSERVED_AFTER_LOCK_BEFORE_EXPIRY');
  });

  it.each([
    ['quan sát sau expiresAt', new Date(EXP.getTime() + 1), EXP],
    ['quan sát đúng mốc expiresAt', EXP, EXP],
  ])('in-flight %s thì giữ vé lại: đánh dấu PENDING_COMMIT_TIME_EVIDENCE và tạo LATE_PAYMENT, không tạo ISSUANCE_FAILURE', async (_label, clock, expiresAt) => {
    const ctx = setup({ clock });
    ctx.prisma.reservation.findMany.mockResolvedValue([{ id: 'res_1' }]);
    ctx.tx.reservation.findUnique.mockResolvedValue(
      recoverable({
        expiresAt,
        confirmingPaymentReceipt: receiptWith({ rule: 'R11_CONFIRMING' }),
      }),
    );

    const result = await ctx.service.reconcileUnissuedConfirmedReservations();

    expect(result).toEqual({
      recoveredIssuanceFailureIds: [],
      pendingCommitEvidenceIds: ['ex_new'],
    });
    const evidence = ctx.tx.paymentReceipt.update.mock.calls[0][0].data.evidence;
    expect(evidence.rule).toBe('R11_PENDING_COMMIT_TIME_EVIDENCE');
    expect(evidence.br20Evidence).toMatchObject({
      verdict: 'PENDING_COMMIT_TIME_EVIDENCE',
      rolledBack: false,
    });
    expect(ctx.tx.paymentException.create).toHaveBeenCalledTimes(1);
    expect(ctx.tx.paymentException.create.mock.calls[0][0].data).toMatchObject({
      kind: PaymentExceptionKind.LATE_PAYMENT,
      status: PaymentExceptionStatus.OPEN,
      dedupKey: 'br20-pending:TXN-1',
    });
  });

  it('in-flight nhưng đơn không có expiresAt thì không chứng minh được và vào PENDING', async () => {
    const ctx = setup();
    ctx.prisma.reservation.findMany.mockResolvedValue([{ id: 'res_1' }]);
    ctx.tx.reservation.findUnique.mockResolvedValue(
      recoverable({
        expiresAt: null,
        confirmingPaymentReceipt: receiptWith({ rule: 'R11_CONFIRMING' }),
      }),
    );

    const result = await ctx.service.reconcileUnissuedConfirmedReservations();

    expect(result.pendingCommitEvidenceIds).toEqual(['ex_new']);
    expect(
      ctx.tx.paymentReceipt.update.mock.calls[0][0].data.evidence.br20Evidence
        .originalExpiresAt,
    ).toBeNull();
  });

  it('chạy lại không tạo bản trùng: dùng exception PENDING hoặc ISSUANCE_FAILURE đã có theo dedupKey', async () => {
    const pending = setup();
    pending.prisma.reservation.findMany.mockResolvedValue([{ id: 'res_1' }]);
    pending.tx.reservation.findUnique.mockResolvedValue(
      recoverable({
        confirmingPaymentReceipt: receiptWith({
          rule: 'R11_PENDING_COMMIT_TIME_EVIDENCE',
        }),
      }),
    );
    pending.tx.paymentException.findUnique.mockResolvedValue({ id: 'ex_pending' });

    const pendingResult =
      await pending.service.reconcileUnissuedConfirmedReservations();
    expect(pendingResult.pendingCommitEvidenceIds).toEqual(['ex_pending']);
    expect(pending.tx.paymentException.create).not.toHaveBeenCalled();
    expect(pending.tx.paymentException.findUnique.mock.calls[0][0].where).toEqual({
      dedupKey: 'br20-pending:TXN-1',
    });

    const issuance = setup();
    issuance.prisma.reservation.findMany.mockResolvedValue([{ id: 'res_1' }]);
    issuance.tx.reservation.findUnique.mockResolvedValue(recoverable());
    issuance.tx.paymentException.findUnique.mockResolvedValue({ id: 'ex_old' });

    const issuanceResult =
      await issuance.service.reconcileUnissuedConfirmedReservations();
    expect(issuanceResult.recoveredIssuanceFailureIds).toEqual(['ex_old']);
    expect(issuance.tx.paymentException.create).not.toHaveBeenCalled();
  });

  it.each([
    ['không còn tồn tại', null],
    ['đã phát vé', recoverable({ ticket: { id: 'tkt_1' } })],
    ['đã hoàn tiền ngoài hệ thống', recoverable({
      confirmingPaymentReceipt: {
        id: 'rcpt_1',
        providerReference: 'TXN-1',
        evidence: VERIFIED,
        externalRefund: { id: 'ref_1' },
      },
    })],
    ['đã nhả suất', recoverable({ allocation: null })],
    ['đã chuyển trạng thái khác CONFIRMED', recoverable({ status: ReservationStatus.ISSUED })],
    ['là đơn miễn phí', recoverable({ priceVnd: 0 })],
    ['đã có ISSUANCE_FAILURE mở', recoverable({ paymentExceptions: [{ id: 'ex_open' }] })],
    ['thiếu confirming receipt', recoverable({ confirmingPaymentReceipt: null })],
  ])('bỏ qua đơn %s khi kiểm tra lại dưới khóa (không tạo exception, không đổi receipt)', async (_label, row) => {
    const ctx = setup();
    ctx.prisma.reservation.findMany.mockResolvedValue([{ id: 'res_1' }]);
    ctx.tx.reservation.findUnique.mockResolvedValue(row);

    const result = await ctx.service.reconcileUnissuedConfirmedReservations();

    expect(result).toEqual({
      recoveredIssuanceFailureIds: [],
      pendingCommitEvidenceIds: [],
    });
    expect(ctx.tx.paymentException.create).not.toHaveBeenCalled();
    expect(ctx.tx.paymentReceipt.update).not.toHaveBeenCalled();
  });
});

function exceptionRecord(overrides: Record<string, unknown> = {}) {
  return {
    id: 'ex_1',
    kind: PaymentExceptionKind.ISSUANCE_FAILURE,
    status: PaymentExceptionStatus.OPEN,
    reason: 'reason',
    resolutionNote: null,
    createdAt: new Date('2026-12-20T11:30:00.000Z'),
    resolvedAt: null,
    reservationId: 'res_1',
    paymentReceiptId: 'rcpt_1',
    evidence: { stage: 'TX_B' },
    externalRefund: null,
    policyReviews: [],
    paymentReceipt: {
      id: 'rcpt_1',
      providerReference: 'TXN-1',
      invoiceCode: 'INV-1',
      amountVnd: 50000,
      currency: 'VND',
      reconciliationStatus: 'MATCHED',
      receivedAt: RECEIVED_AT,
      evidence: VERIFIED,
      externalRefund: null,
    },
    reservation: {
      id: 'res_1',
      status: ReservationStatus.CONFIRMED,
      priceVnd: 50000,
      invoiceCode: 'INV-1',
      expiresAt: EXP,
      confirmingPaymentReceiptId: 'rcpt_1',
      allocation: { id: 'al_1' },
      ticket: null,
      attendee: { id: 'u_1', displayName: 'An', email: 'an@example.test' },
      ticketType: {
        id: 'tt_1',
        name: 'Standard',
        priceVnd: 50000,
        event: { id: 'evt_1', title: 'Demo Event' },
      },
    },
    ...overrides,
  };
}

describe('PaymentExceptionsService.listExceptions (FR-F06-05, UC-19)', () => {
  it('chạy recovery trước khi liệt kê và áp dụng bộ lọc hợp lệ', async () => {
    const ctx = setup();
    const reconcile = vi
      .spyOn(ctx.service, 'reconcileUnissuedConfirmedReservations')
      .mockResolvedValue({
        recoveredIssuanceFailureIds: [],
        pendingCommitEvidenceIds: [],
      });

    await ctx.service.listExceptions({
      status: 'OPEN',
      kind: 'LATE_PAYMENT',
      providerReference: ' TXN-1 ',
      invoiceCode: ' INV-1 ',
    });

    expect(reconcile).toHaveBeenCalledTimes(1);
    expect(
      reconcile.mock.invocationCallOrder[0],
    ).toBeLessThan(ctx.prisma.paymentException.findMany.mock.invocationCallOrder[0]);
    const where = ctx.prisma.paymentException.findMany.mock.calls[0][0].where;
    expect(where).toEqual({
      status: 'OPEN',
      kind: 'LATE_PAYMENT',
      paymentReceipt: { providerReference: 'TXN-1' },
      OR: [
        { paymentReceipt: { invoiceCode: 'INV-1' } },
        { reservation: { invoiceCode: 'INV-1' } },
      ],
    });
    expect(ctx.prisma.paymentAnomalyEvidence.findMany.mock.calls[0][0].where).toEqual({
      providerReference: 'TXN-1',
      invoiceCode: 'INV-1',
    });
  });

  it('bỏ qua status/kind không hợp lệ thay vì lọc sai', async () => {
    const ctx = setup();

    await ctx.service.listExceptions({ status: 'WHATEVER', kind: 'NOT_A_KIND' });

    expect(ctx.prisma.paymentException.findMany.mock.calls[0][0].where).toEqual({});
  });

  it('tính cờ thao tác trong summary: retry/refund/resend theo trạng thái đơn', async () => {
    const ctx = setup();
    const retryable = exceptionRecord({ id: 'ex_retry' });
    const refunded = exceptionRecord({
      id: 'ex_refunded',
      paymentReceipt: {
        ...exceptionRecord().paymentReceipt,
        externalRefund: { id: 'ref_1' },
      },
    });
    const withTicket = exceptionRecord({
      id: 'ex_ticket',
      status: PaymentExceptionStatus.RESOLVED,
      reservation: {
        ...exceptionRecord().reservation,
        status: ReservationStatus.ISSUED,
        ticket: { id: 'tkt_1' },
      },
    });
    const unmatched = exceptionRecord({
      id: 'ex_unmatched',
      kind: PaymentExceptionKind.MISMATCH,
      reservationId: null,
      reservation: null,
    });
    ctx.prisma.paymentException.findMany.mockResolvedValue([
      retryable,
      refunded,
      withTicket,
      unmatched,
    ]);

    const { exceptions } = await ctx.service.listExceptions({});
    const byId = Object.fromEntries(exceptions.map((e) => [e.id, e]));

    expect(byId.ex_retry).toMatchObject({
      canRetryIssuance: true,
      canRecordExternalRefund: true,
      canResendEmail: false,
      isSelectedConfirmingReceipt: true,
      allocationRetained: true,
      hasIssuedTicket: false,
      amountVnd: 50000,
      eventTitle: 'Demo Event',
    });
    expect(byId.ex_refunded).toMatchObject({
      canRetryIssuance: false,
      canRecordExternalRefund: false,
      hasExternalRefund: true,
    });
    expect(byId.ex_ticket).toMatchObject({
      canRetryIssuance: true, // vé đã có: retry trả lại đúng vé cũ
      canRecordExternalRefund: false, // đã RESOLVED
      canResendEmail: true,
      hasIssuedTicket: true,
      ticketId: 'tkt_1',
    });
    expect(byId.ex_unmatched).toMatchObject({
      reservationStatus: null,
      allocationRetained: false,
      canRetryIssuance: false,
      canResendEmail: false,
      eventTitle: null,
    });
  });

  it('chỉ báo email lỗi cho vé chưa từng gửi thành công và mỗi vé một lần', async () => {
    const ctx = setup();
    const dispatch = (
      id: string,
      ticketId: string,
      status: string,
      initiatedAt: string,
    ) => ({
      id,
      ticketId,
      status,
      recipientEmail: `${ticketId}@example.test`,
      errorCode: status === 'FAILED' ? 'SMTP' : null,
      initiatedAt: new Date(initiatedAt),
      ticket: {
        reservationId: `res_${ticketId}`,
        reservation: {
          invoiceCode: `INV-${ticketId}`,
          ticketType: { name: 'Standard', event: { id: 'evt_1', title: 'Demo' } },
        },
      },
    });
    // Sắp theo thời gian giảm dần như query thật.
    ctx.prisma.ticketEmailDispatch.findMany.mockResolvedValue([
      dispatch('d4', 't1', 'FAILED', '2026-12-20T11:59:00.000Z'),
      dispatch('d3', 't1', 'ACCEPTED', '2026-12-20T11:58:00.000Z'),
      dispatch('d2', 't2', 'FAILED', '2026-12-20T11:57:00.000Z'),
      dispatch('d1', 't2', 'FAILED', '2026-12-20T11:56:00.000Z'),
    ]);

    const { failedEmailDispatches } = await ctx.service.listExceptions({});

    expect(failedEmailDispatches).toEqual([
      {
        dispatchId: 'd2',
        ticketId: 't2',
        reservationId: 'res_t2',
        invoiceCode: 'INV-t2',
        eventTitle: 'Demo',
        ticketTypeName: 'Standard',
        recipientEmail: 't2@example.test',
        errorCode: 'SMTP',
        initiatedAt: '2026-12-20T11:57:00.000Z',
      },
    ]);
  });

  it('map anomaly evidence và policy review sang DTO ISO', async () => {
    const ctx = setup();
    ctx.prisma.paymentAnomalyEvidence.findMany.mockResolvedValue([
      {
        id: 'an_1',
        kind: 'CONFLICTING_REDELIVERY',
        status: 'OPEN',
        providerReference: 'TXN-1',
        invoiceCode: 'INV-1',
        reservationId: 'res_1',
        existingReceiptId: 'rcpt_1',
        reason: 'r',
        evidence: { rule: 'R3' },
        createdAt: NOW,
      },
    ]);
    ctx.prisma.policyReviewRecord.findMany.mockResolvedValue([
      {
        id: 'pr_1',
        policyStatus: 'PENDING',
        reasonCode: 'PARTIAL_REFUND',
        paymentReceiptId: 'rcpt_1',
        paymentExceptionId: 'ex_1',
        reservationId: 'res_1',
        ticketId: null,
        amountVnd: 1000,
        transferReference: 'REF',
        refundedAt: NOW,
        reason: 'r',
        transferEvidence: 'e',
        payerNotificationEvidence: 'p',
        createdAt: NOW,
      },
    ]);

    const result = await ctx.service.listExceptions({});

    expect(result.anomalyEvidences[0]).toMatchObject({
      id: 'an_1',
      createdAt: NOW.toISOString(),
    });
    expect(result.policyReviews[0]).toMatchObject({
      id: 'pr_1',
      refundedAt: NOW.toISOString(),
      policyStatus: 'PENDING',
    });
  });
});

describe('PaymentExceptionsService.getExceptionDetail', () => {
  it('404 PAYMENT_EXCEPTION_NOT_FOUND', async () => {
    const ctx = setup();
    ctx.prisma.paymentException.findUnique.mockResolvedValue(null);

    const error = await ctx.service.getExceptionDetail('nope').catch((e) => e);

    expect(error).toBeInstanceOf(NotFoundException);
    expect(error.getResponse()).toMatchObject({
      code: 'PAYMENT_EXCEPTION_NOT_FOUND',
    });
    expect(ctx.prisma.auditLog.findMany).not.toHaveBeenCalled();
  });

  it('trả đủ receipt, reservation, vé, hoàn tiền, policy review và audit của đúng exception', async () => {
    const ctx = setup();
    ctx.prisma.paymentException.findUnique.mockResolvedValue(
      exceptionRecord({
        status: PaymentExceptionStatus.RESOLVED,
        externalRefund: null,
        paymentReceipt: {
          ...exceptionRecord().paymentReceipt,
          externalRefund: {
            id: 'ref_1',
            paymentReceiptId: 'rcpt_1',
            recordedById: 'admin_1',
            transferReference: 'REF-1',
            amountVnd: 50000,
            refundedAt: NOW,
            reason: 'dup',
            transferEvidence: 'slip',
            payerNotificationEvidence: 'mail',
          },
        },
        policyReviews: [
          {
            id: 'pr_1',
            policyStatus: 'PENDING',
            reasonCode: 'ISSUED_TICKET_EXTERNAL_REFUND',
            amountVnd: 50000,
            transferReference: 'REF-2',
            refundedAt: NOW,
            reason: 'r',
            transferEvidence: 'e',
            payerNotificationEvidence: 'p',
            createdAt: NOW,
          },
        ],
        reservation: {
          ...exceptionRecord().reservation,
          status: ReservationStatus.ISSUED,
          ticket: {
            id: 'tkt_1',
            issuedAt: NOW,
            attendance: { checkedInAt: NOW, checkedOutAt: null },
            emailDispatches: [
              {
                id: 'd1',
                status: 'FAILED',
                triggeredBy: 'AUTO_ISSUANCE',
                initiatedAt: NOW,
                errorCode: 'SMTP',
              },
            ],
          },
        },
      }),
    );
    ctx.prisma.auditLog.findMany.mockResolvedValue([
      {
        id: 'au_1',
        actorId: 'admin_1',
        action: 'PAYMENT_EXCEPTION_RESOLVED',
        targetType: 'PaymentException',
        targetId: 'ex_1',
        result: 'SUCCESS',
        occurredAt: NOW,
      },
    ]);

    const detail = await ctx.service.getExceptionDetail('ex_1');

    expect(ctx.prisma.auditLog.findMany.mock.calls[0][0].where).toEqual({
      targetType: 'PaymentException',
      targetId: 'ex_1',
    });
    expect(detail.receipt).toMatchObject({
      id: 'rcpt_1',
      receivedAt: RECEIVED_AT.toISOString(),
    });
    expect(detail.externalRefund).toMatchObject({
      id: 'ref_1',
      refundedAt: NOW.toISOString(),
    });
    expect(detail.reservation?.ticket).toMatchObject({
      id: 'tkt_1',
      checkedInAt: NOW.toISOString(),
      checkedOutAt: null,
      emailDispatches: [{ id: 'd1', status: 'FAILED', errorCode: 'SMTP' }],
    });
    expect(detail.reservation?.allocationRetained).toBe(true);
    expect(detail.policyReviews).toHaveLength(1);
    expect(detail.auditEntries).toEqual([
      expect.objectContaining({
        id: 'au_1',
        action: 'PAYMENT_EXCEPTION_RESOLVED',
        occurredAt: NOW.toISOString(),
      }),
    ]);
    expect(detail.hasExternalRefund).toBe(true);
  });

  it('exception không gắn receipt/reservation (anomaly cũ) trả receipt và reservation null', async () => {
    const ctx = setup();
    ctx.prisma.paymentException.findUnique.mockResolvedValue(
      exceptionRecord({
        paymentReceipt: null,
        paymentReceiptId: null,
        reservation: null,
        reservationId: null,
      }),
    );

    const detail = await ctx.service.getExceptionDetail('ex_1');

    expect(detail.receipt).toBeNull();
    expect(detail.reservation).toBeNull();
    expect(detail.externalRefund).toBeNull();
    expect(detail.amountVnd).toBeNull();
    expect(detail.canRecordExternalRefund).toBe(false);
  });
});

describe('PaymentExceptionsService — retry phát vé và gửi lại email (UC-19, TC-F06-03/11)', () => {
  it('retryIssuance: 404 khi không có exception', async () => {
    const ctx = setup();
    ctx.prisma.paymentException.findUnique.mockResolvedValue(null);

    const error = await ctx.service.retryIssuance(ADMIN, 'nope').catch((e) => e);

    expect(error).toBeInstanceOf(NotFoundException);
    expect(ctx.ticketIssuance.issuePaidTicket).not.toHaveBeenCalled();
  });

  it.each([
    ['sai loại exception', { kind: PaymentExceptionKind.MISMATCH, reservationId: 'res_1' }],
    ['không gắn reservation', { kind: PaymentExceptionKind.ISSUANCE_FAILURE, reservationId: null }],
  ])('retryIssuance: 409 EXCEPTION_NOT_RETRYABLE khi %s', async (_label, row) => {
    const ctx = setup();
    ctx.prisma.paymentException.findUnique.mockResolvedValue({
      id: 'ex_1',
      status: PaymentExceptionStatus.OPEN,
      ...row,
    });

    const error = await ctx.service.retryIssuance(ADMIN, 'ex_1').catch((e) => e);

    expect(error).toBeInstanceOf(ConflictException);
    expect(error.getResponse()).toMatchObject({ code: 'EXCEPTION_NOT_RETRYABLE' });
    expect(ctx.ticketIssuance.issuePaidTicket).not.toHaveBeenCalled();
  });

  it('retryIssuance: truyền đúng actor + exceptionId cho TX-B và trả kèm exceptionId', async () => {
    const ctx = setup();
    ctx.prisma.paymentException.findUnique.mockResolvedValue({
      id: 'ex_1',
      kind: PaymentExceptionKind.ISSUANCE_FAILURE,
      status: PaymentExceptionStatus.OPEN,
      reservationId: 'res_1',
    });
    ctx.ticketIssuance.issuePaidTicket.mockResolvedValue({
      status: 'ISSUED',
      ticket: { id: 'tkt_1' },
    });

    const result = await ctx.service.retryIssuance(ADMIN, 'ex_1');

    expect(ctx.ticketIssuance.issuePaidTicket).toHaveBeenCalledWith('res_1', {
      adminRetry: { actorId: 'admin_1', exceptionId: 'ex_1' },
    });
    expect(result).toMatchObject({
      status: 'ISSUED',
      ticket: { id: 'tkt_1' },
      exceptionId: 'ex_1',
    });
  });

  it('resendTicketEmailForException: 404, 409 TICKET_NOT_ISSUED, rồi ủy quyền gửi lại', async () => {
    const missing = setup();
    missing.prisma.paymentException.findUnique.mockResolvedValue(null);
    const notFound = await missing.service
      .resendTicketEmailForException(ADMIN, 'nope')
      .catch((e) => e);
    expect(notFound).toBeInstanceOf(NotFoundException);

    const noTicket = setup();
    noTicket.prisma.paymentException.findUnique.mockResolvedValue({
      id: 'ex_1',
      reservation: { ticket: null },
    });
    const conflict = await noTicket.service
      .resendTicketEmailForException(ADMIN, 'ex_1')
      .catch((e) => e);
    expect(conflict).toBeInstanceOf(ConflictException);
    expect(conflict.getResponse()).toMatchObject({ code: 'TICKET_NOT_ISSUED' });
    expect(noTicket.ticketIssuance.resendTicketEmail).not.toHaveBeenCalled();

    const noReservation = setup();
    noReservation.prisma.paymentException.findUnique.mockResolvedValue({
      id: 'ex_1',
      reservation: null,
    });
    await expect(
      noReservation.service.resendTicketEmailForException(ADMIN, 'ex_1'),
    ).rejects.toBeInstanceOf(ConflictException);

    const ok = setup();
    ok.prisma.paymentException.findUnique.mockResolvedValue({
      id: 'ex_1',
      reservation: { ticket: { id: 'tkt_1' } },
    });
    ok.ticketIssuance.resendTicketEmail.mockResolvedValue({ ticketId: 'tkt_1' });
    const outcome = await ok.service.resendTicketEmailForException(ADMIN, 'ex_1');
    expect(ok.ticketIssuance.resendTicketEmail).toHaveBeenCalledWith(
      'admin_1',
      'tkt_1',
    );
    expect(outcome).toEqual({ ticketId: 'tkt_1' });
  });

  it('resendTicketEmailByTicketId ủy quyền trực tiếp theo ticketId', async () => {
    const ctx = setup();
    ctx.ticketIssuance.resendTicketEmail.mockResolvedValue({ ticketId: 'tkt_9' });

    await ctx.service.resendTicketEmailByTicketId(ADMIN, 'tkt_9');

    expect(ctx.ticketIssuance.resendTicketEmail).toHaveBeenCalledWith(
      'admin_1',
      'tkt_9',
    );
  });
});

describe('PaymentExceptionsService.recordExternalRefund (FR-F06-07, BR-19, TC-F06-04/15/16/21)', () => {
  const validBody = {
    amountVnd: 50000,
    transferReference: 'REF-1',
    refundedAt: '2026-12-20T11:30:00.000Z',
    reason: 'Khách chuyển dư',
    transferEvidence: 'bank slip 001',
    payerNotificationEvidence: 'đã gửi email cho người chuyển',
  };

  function refundRow(overrides: Record<string, unknown> = {}) {
    return {
      id: 'ex_1',
      kind: PaymentExceptionKind.LATE_PAYMENT,
      status: PaymentExceptionStatus.OPEN,
      externalRefund: null,
      paymentReceipt: {
        id: 'rcpt_1',
        amountVnd: 50000,
        reconciliationStatus: 'MATCHED',
        receivedAt: RECEIVED_AT,
        externalRefund: null,
      },
      reservation: {
        id: 'res_1',
        status: ReservationStatus.CONFIRMED,
        confirmingPaymentReceiptId: 'rcpt_1',
        allocation: { id: 'al_1' },
        ticket: null,
        ticketType: { eventId: 'evt_1' },
      },
      ...overrides,
    };
  }

  function ready(row: Record<string, unknown> | null = refundRow(), txHook?: TxHook) {
    const ctx = setup({ txHook });
    ctx.prisma.paymentException.findUnique.mockResolvedValue({
      id: 'ex_1',
      reservationId: row && (row as { reservation: unknown }).reservation ? 'res_1' : null,
      paymentReceiptId: 'rcpt_1',
    });
    ctx.tx.paymentException.findUniqueOrThrow.mockResolvedValue(row);
    return ctx;
  }

  function expectNothingPersisted(ctx: ReturnType<typeof setup>) {
    expect(ctx.tx.externalRefund.create).not.toHaveBeenCalled();
    expect(ctx.tx.allocation.updateMany).not.toHaveBeenCalled();
    expect(ctx.tx.paymentException.update).not.toHaveBeenCalled();
    expect(ctx.tx.auditLog.create).not.toHaveBeenCalled();
  }

  it('đầu vào sai thì 400 INVALID_EXTERNAL_REFUND_INPUT kèm lỗi từng trường và không đọc DB', async () => {
    const ctx = setup();

    const error = await ctx.service
      .recordExternalRefund(ADMIN, 'ex_1', { amountVnd: -1 })
      .catch((e) => e);

    expect(error).toBeInstanceOf(BadRequestException);
    expect(error.getResponse()).toMatchObject({
      code: 'INVALID_EXTERNAL_REFUND_INPUT',
      errors: expect.objectContaining({ amountVnd: expect.any(String) }),
    });
    expect(ctx.prisma.paymentException.findUnique).not.toHaveBeenCalled();
    expect(ctx.prisma.$transaction).not.toHaveBeenCalled();
  });

  it('404 khi exception không tồn tại', async () => {
    const ctx = setup();
    ctx.prisma.paymentException.findUnique.mockResolvedValue(null);

    const error = await ctx.service
      .recordExternalRefund(ADMIN, 'nope', validBody)
      .catch((e) => e);

    expect(error).toBeInstanceOf(NotFoundException);
    expect(ctx.prisma.$transaction).not.toHaveBeenCalled();
  });

  it('hoàn đủ confirming receipt trước khi phát vé: ghi hoàn tiền, nhả đúng 1 suất, đóng exception và audit trong cùng transaction', async () => {
    const onAfterLock = vi.fn().mockResolvedValue(undefined);
    const ctx = ready(refundRow(), { onAfterLock });

    const result = await ctx.service.recordExternalRefund(ADMIN, 'ex_1', validBody);

    expect(result).toEqual({
      exceptionId: 'ex_1',
      status: PaymentExceptionStatus.RESOLVED,
      externalRefundId: 'refund_new',
      paymentReceiptId: 'rcpt_1',
      amountVnd: 50000,
      transferReference: 'REF-1',
      allocationReleased: true,
      reservationStatus: ReservationStatus.CONFIRMED,
      auditId: 'audit_1',
    });
    const refund = ctx.tx.externalRefund.create.mock.calls[0][0].data;
    expect(refund).toMatchObject({
      paymentReceiptId: 'rcpt_1',
      paymentExceptionId: 'ex_1',
      recordedById: 'admin_1',
      transferReference: 'REF-1',
      amountVnd: 50000,
    });
    expect(refund.transferEvidenceHash).toMatch(/^[0-9a-f]{64}$/);
    expect(ctx.tx.allocation.updateMany).toHaveBeenCalledTimes(1);
    expect(ctx.tx.allocation.updateMany).toHaveBeenCalledWith({
      where: { id: 'al_1', reservationId: 'res_1' },
      data: { reservationId: null },
    });
    const resolve = ctx.tx.paymentException.update.mock.calls[0][0];
    expect(resolve.where).toEqual({ id: 'ex_1' });
    expect(resolve.data).toMatchObject({
      status: PaymentExceptionStatus.RESOLVED,
      resolvedById: 'admin_1',
    });
    expect(resolve.data.resolutionNote).toContain('released retained Allocation');
    expect(ctx.tx.auditLog.create.mock.calls[0][0].data).toEqual({
      actorId: 'admin_1',
      action: 'PAYMENT_EXCEPTION_RESOLVED',
      targetType: 'PaymentException',
      targetId: 'ex_1',
      scopeType: ScopeType.EVENT,
      scopeId: 'evt_1',
      result: 'SUCCESS',
    });
    expect(ctx.tx.policyReviewRecord.create).not.toHaveBeenCalled();
    // Khóa reservation trước, rồi mới gọi hook sau khóa.
    expect(ctx.tx.$queryRaw).toHaveBeenCalledTimes(1);
    expect(onAfterLock).toHaveBeenCalledWith('recordExternalRefund', 'res_1', ctx.tx);
  });

  it('allocation.updateMany không khớp dòng nào thì allocationReleased=false và ghi chú nói rõ không nhả', async () => {
    const ctx = ready();
    ctx.tx.allocation.updateMany.mockResolvedValue({ count: 0 });

    const result = await ctx.service.recordExternalRefund(ADMIN, 'ex_1', validBody);

    expect(result.allocationReleased).toBe(false);
    expect(
      ctx.tx.paymentException.update.mock.calls[0][0].data.resolutionNote,
    ).toContain('zero Allocation release');
  });

  it('hoàn tiền receipt KHÔNG phải confirming (extra/unmatched) thì không nhả suất vé', async () => {
    const ctx = ready(
      refundRow({
        kind: PaymentExceptionKind.EXTRA_TRANSFER,
        reservation: {
          id: 'res_1',
          status: ReservationStatus.CONFIRMED,
          confirmingPaymentReceiptId: 'rcpt_other',
          allocation: { id: 'al_1' },
          ticket: null,
          ticketType: { eventId: 'evt_1' },
        },
      }),
    );

    const result = await ctx.service.recordExternalRefund(ADMIN, 'ex_1', validBody);

    expect(result.allocationReleased).toBe(false);
    expect(ctx.tx.allocation.updateMany).not.toHaveBeenCalled();
    expect(ctx.tx.externalRefund.create).toHaveBeenCalledTimes(1);
    expect(ctx.tx.paymentException.update).toHaveBeenCalledTimes(1);
  });

  it('exception unmatched không có reservation: khóa theo exception, audit không có scope, không nhả suất', async () => {
    const onAfterLock = vi.fn().mockResolvedValue(undefined);
    const ctx = ready(refundRow({ kind: PaymentExceptionKind.MISMATCH, reservation: null }), {
      onAfterLock,
    });

    const result = await ctx.service.recordExternalRefund(ADMIN, 'ex_1', validBody);

    expect(result).toMatchObject({
      allocationReleased: false,
      reservationStatus: null,
    });
    expect(ctx.tx.allocation.updateMany).not.toHaveBeenCalled();
    expect(onAfterLock).toHaveBeenCalledWith('recordExternalRefund', 'ex_1', ctx.tx);
    const audit = ctx.tx.auditLog.create.mock.calls[0][0].data;
    expect(audit.scopeType).toBeNull();
    expect(audit.scopeId).toBeNull();
  });

  it.each([
    ['đã phát vé (chưa check-in)', { checkedInAt: null }, 'ISSUED_TICKET_EXTERNAL_REFUND'],
    ['vé đã check-in', { checkedInAt: new Date('2026-12-20T11:45:00.000Z') }, 'USED_TICKET_EXTERNAL_REFUND'],
  ])('%s: chỉ lưu policy review, vé/suất/exception giữ nguyên (AC-F06-07.5)', async (_label, attendance, reasonCode) => {
    const ctx = ready(
      refundRow({
        reservation: {
          id: 'res_1',
          status: ReservationStatus.ISSUED,
          confirmingPaymentReceiptId: 'rcpt_1',
          allocation: { id: 'al_1' },
          ticket: { id: 'tkt_1', attendance },
          ticketType: { eventId: 'evt_1' },
        },
      }),
    );

    const error = await ctx.service
      .recordExternalRefund(ADMIN, 'ex_1', validBody)
      .catch((e) => e);

    expect(error).toBeInstanceOf(ConflictException);
    expect(error.getResponse()).toMatchObject({
      code: 'POLICY_REVIEW_REQUIRED',
      policyStatus: 'PENDING',
      policyReviewId: 'pr_new',
    });
    expect(ctx.tx.policyReviewRecord.create.mock.calls[0][0].data).toMatchObject({
      reasonCode,
      ticketId: 'tkt_1',
      policyStatus: 'PENDING',
      recordedById: 'admin_1',
    });
    expectNothingPersisted(ctx);
  });

  it('exception đã RESOLVED thì 409 EXCEPTION_ALREADY_RESOLVED', async () => {
    const ctx = ready(refundRow({ status: PaymentExceptionStatus.RESOLVED }));

    const error = await ctx.service
      .recordExternalRefund(ADMIN, 'ex_1', validBody)
      .catch((e) => e);

    expect(error).toBeInstanceOf(ConflictException);
    expect(error.getResponse()).toMatchObject({ code: 'EXCEPTION_ALREADY_RESOLVED' });
    expectNothingPersisted(ctx);
  });

  it.each([
    ['không có receipt', null],
    ['receipt không có số tiền dương', {
      id: 'rcpt_1',
      amountVnd: 0,
      reconciliationStatus: 'MATCHED',
      receivedAt: RECEIVED_AT,
      externalRefund: null,
    }],
    ['receipt chưa có trạng thái đối soát', {
      id: 'rcpt_1',
      amountVnd: 50000,
      reconciliationStatus: null,
      receivedAt: RECEIVED_AT,
      externalRefund: null,
    }],
  ])('400 UNAUTHENTICATED_OR_MISSING_RECEIPT khi %s', async (_label, paymentReceipt) => {
    const ctx = ready(refundRow({ paymentReceipt }));

    const error = await ctx.service
      .recordExternalRefund(ADMIN, 'ex_1', validBody)
      .catch((e) => e);

    expect(error).toBeInstanceOf(BadRequestException);
    expect(error.getResponse()).toMatchObject({
      code: 'UNAUTHENTICATED_OR_MISSING_RECEIPT',
    });
    expectNothingPersisted(ctx);
  });

  it('400 REFUND_BEFORE_RECEIPT khi thời điểm hoàn tiền sớm hơn thời điểm nhận receipt', async () => {
    const ctx = ready();

    const error = await ctx.service
      .recordExternalRefund(ADMIN, 'ex_1', {
        ...validBody,
        refundedAt: '2026-12-20T10:00:00.000Z',
      })
      .catch((e) => e);

    expect(error).toBeInstanceOf(BadRequestException);
    expect(error.getResponse()).toMatchObject({ code: 'REFUND_BEFORE_RECEIPT' });
    expectNothingPersisted(ctx);
  });

  it('400 REFUND_AMOUNT_EXCEEDS_RECEIPT khi hoàn nhiều hơn số tiền receipt', async () => {
    const ctx = ready();

    const error = await ctx.service
      .recordExternalRefund(ADMIN, 'ex_1', { ...validBody, amountVnd: 60000 })
      .catch((e) => e);

    expect(error).toBeInstanceOf(BadRequestException);
    expect(error.getResponse()).toMatchObject({
      code: 'REFUND_AMOUNT_EXCEEDS_RECEIPT',
    });
    expectNothingPersisted(ctx);
  });

  it.each([
    ['hoàn một phần', { amountVnd: 20000 }, 'PARTIAL_REFUND'],
    ['tách nhiều lượt chuyển', { isSplitTransfer: true }, 'SPLIT_TRANSFER_REFUND'],
  ])('%s: chuyển sang policy review, không nhả suất, không đóng exception', async (_label, patch, reasonCode) => {
    const ctx = ready();

    const error = await ctx.service
      .recordExternalRefund(ADMIN, 'ex_1', { ...validBody, ...patch })
      .catch((e) => e);

    expect(error).toBeInstanceOf(ConflictException);
    expect(error.getResponse()).toMatchObject({
      code: 'PARTIAL_OR_SPLIT_REFUND_POLICY_REVIEW',
      policyReviewId: 'pr_new',
    });
    expect(ctx.tx.policyReviewRecord.create.mock.calls[0][0].data.reasonCode).toBe(
      reasonCode,
    );
    expectNothingPersisted(ctx);
  });

  it('receipt đã có hoàn tiền trước đó: giữ chứng từ mới ở policy review ALREADY_REFUNDED_RECEIPT', async () => {
    const ctx = ready(
      refundRow({
        paymentReceipt: {
          ...refundRow().paymentReceipt,
          externalRefund: { id: 'ref_old' },
        },
      }),
    );

    const error = await ctx.service
      .recordExternalRefund(ADMIN, 'ex_1', validBody)
      .catch((e) => e);

    expect(error).toBeInstanceOf(ConflictException);
    expect(error.getResponse()).toMatchObject({ code: 'RECEIPT_ALREADY_REFUNDED' });
    expect(ctx.tx.policyReviewRecord.create.mock.calls[0][0].data.reasonCode).toBe(
      'ALREADY_REFUNDED_RECEIPT',
    );
    expectNothingPersisted(ctx);
  });

  it('409 DUPLICATE_TRANSFER_REFERENCE khi mã chuyển khoản hoàn đã dùng', async () => {
    const ctx = ready();
    ctx.tx.externalRefund.findUnique.mockResolvedValueOnce({ id: 'ref_dup' });

    const error = await ctx.service
      .recordExternalRefund(ADMIN, 'ex_1', validBody)
      .catch((e) => e);

    expect(error).toBeInstanceOf(ConflictException);
    expect(error.getResponse()).toMatchObject({
      code: 'DUPLICATE_TRANSFER_REFERENCE',
    });
    expect(ctx.tx.externalRefund.findUnique.mock.calls[0][0].where).toEqual({
      transferReference: 'REF-1',
    });
    expectNothingPersisted(ctx);
  });

  it('409 DUPLICATE_TRANSFER_EVIDENCE khi chứng từ đã dùng cho hồ sơ khác', async () => {
    const ctx = ready();
    ctx.tx.externalRefund.findUnique
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce({ id: 'ref_dup' });

    const error = await ctx.service
      .recordExternalRefund(ADMIN, 'ex_1', validBody)
      .catch((e) => e);

    expect(error).toBeInstanceOf(ConflictException);
    expect(error.getResponse()).toMatchObject({
      code: 'DUPLICATE_TRANSFER_EVIDENCE',
    });
    expect(
      ctx.tx.externalRefund.findUnique.mock.calls[1][0].where.transferEvidenceHash,
    ).toMatch(/^[0-9a-f]{64}$/);
    expectNothingPersisted(ctx);
  });

  it('đụng unique constraint (P2002) khi ghi thì 409 DUPLICATE_REFUND_OR_EVIDENCE; lỗi khác được ném lại', async () => {
    const dup = ready();
    dup.tx.externalRefund.create.mockRejectedValue(makeP2002());
    const dupError = await dup.service
      .recordExternalRefund(ADMIN, 'ex_1', validBody)
      .catch((e) => e);
    expect(dupError).toBeInstanceOf(ConflictException);
    expect(dupError.getResponse()).toMatchObject({
      code: 'DUPLICATE_REFUND_OR_EVIDENCE',
    });

    const broken = ready();
    broken.tx.externalRefund.create.mockRejectedValue(new Error('db down'));
    await expect(
      broken.service.recordExternalRefund(ADMIN, 'ex_1', validBody),
    ).rejects.toThrow('db down');
  });
});

describe('PaymentExceptionsService.recordIssuedTicketPolicyReview (TC-F06-16)', () => {
  const body = {
    amountVnd: 50000,
    transferReference: 'REF-9',
    refundedAt: '2026-12-20T11:30:00.000Z',
    reason: 'Khách yêu cầu',
    transferEvidence: 'slip 9',
    payerNotificationEvidence: 'mail 9',
  };

  it('đầu vào sai thì 400 và không tra vé', async () => {
    const ctx = setup();

    await expect(
      ctx.service.recordIssuedTicketPolicyReview(ADMIN, 'tkt_1', {}),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(ctx.prisma.ticket.findUnique).not.toHaveBeenCalled();
  });

  it('404 TICKET_NOT_FOUND', async () => {
    const ctx = setup();
    ctx.prisma.ticket.findUnique.mockResolvedValue(null);

    const error = await ctx.service
      .recordIssuedTicketPolicyReview(ADMIN, 'nope', body)
      .catch((e) => e);

    expect(error).toBeInstanceOf(NotFoundException);
    expect(error.getResponse()).toMatchObject({ code: 'TICKET_NOT_FOUND' });
    expect(ctx.prisma.policyReviewRecord.create).not.toHaveBeenCalled();
  });

  it.each([
    ['vé chưa check-in', null, 'ISSUED_TICKET_EXTERNAL_REFUND'],
    ['vé đã check-in', { checkedInAt: new Date('2026-12-20T11:45:00.000Z') }, 'USED_TICKET_EXTERNAL_REFUND'],
  ])('%s: chỉ tạo policy review PENDING, không đụng vé/suất/giao dịch', async (_label, attendance, reasonCode) => {
    const ctx = setup();
    ctx.prisma.ticket.findUnique.mockResolvedValue({
      id: 'tkt_1',
      attendance,
      reservation: { id: 'res_1', confirmingPaymentReceiptId: 'rcpt_1' },
    });
    ctx.prisma.policyReviewRecord.create.mockResolvedValue({
      id: 'pr_1',
      policyStatus: 'PENDING',
      reasonCode,
      createdAt: NOW,
    });

    const result = await ctx.service.recordIssuedTicketPolicyReview(
      ADMIN,
      'tkt_1',
      body,
    );

    expect(result).toEqual({
      id: 'pr_1',
      policyStatus: 'PENDING',
      reasonCode,
      ticketId: 'tkt_1',
      reservationId: 'res_1',
      paymentReceiptId: 'rcpt_1',
      createdAt: NOW.toISOString(),
    });
    expect(ctx.prisma.policyReviewRecord.create.mock.calls[0][0].data).toMatchObject({
      paymentExceptionId: null,
      ticketId: 'tkt_1',
      recordedById: 'admin_1',
      policyStatus: 'PENDING',
      reasonCode,
    });
    expect(ctx.prisma.$transaction).not.toHaveBeenCalled();
  });
});

describe('PaymentExceptionsService.getEventRevenueSnapshot (BR-20, BR-22, TC-F06-17)', () => {
  const issued = (
    id: string,
    priceVnd: number,
    receipt: { amountVnd: number | null; evidence: unknown } | null,
    checkedIn: boolean,
  ) => ({
    id,
    priceVnd,
    status: ReservationStatus.ISSUED,
    confirmingPaymentReceipt: receipt && { id: `rcpt_${id}`, ...receipt },
    ticket: {
      id: `tkt_${id}`,
      attendance: checkedIn ? { checkedInAt: NOW } : null,
    },
  });

  it('404 EVENT_NOT_FOUND', async () => {
    const ctx = setup();
    ctx.prisma.event.findUnique.mockResolvedValue(null);

    const error = await ctx.service.getEventRevenueSnapshot('nope').catch((e) => e);

    expect(error).toBeInstanceOf(NotFoundException);
    expect(error.getResponse()).toMatchObject({ code: 'EVENT_NOT_FOUND' });
  });

  it('gross chỉ tính receipt xác nhận có bằng chứng BR-20, loại vé miễn phí và bằng chứng đang chờ; check-in rate làm tròn 1 chữ số', async () => {
    const ctx = setup();
    ctx.prisma.event.findUnique.mockResolvedValue({ id: 'evt_1', title: 'Demo' });
    ctx.prisma.reservation.findMany.mockResolvedValue([
      issued('a', 50000, { amountVnd: 50000, evidence: VERIFIED }, true),
      issued('b', 70000, { amountVnd: 70000, evidence: null }, false), // legacy/seed
      issued(
        'c',
        90000,
        {
          amountVnd: 90000,
          evidence: { rule: 'R11_PENDING_COMMIT_TIME_EVIDENCE' },
        },
        false,
      ),
      issued('d', 0, null, false), // vé miễn phí
      {
        id: 'e',
        priceVnd: 30000,
        status: ReservationStatus.CONFIRMED,
        confirmingPaymentReceipt: {
          id: 'rcpt_e',
          amountVnd: 30000,
          evidence: { rule: 'R11_CONFIRMING' }, // in-flight chưa chứng minh
        },
        ticket: null,
      },
    ]);

    const snapshot = await ctx.service.getEventRevenueSnapshot('evt_1');

    expect(ctx.prisma.reservation.findMany.mock.calls[0][0].where).toEqual({
      ticketType: { eventId: 'evt_1' },
      status: { in: [ReservationStatus.CONFIRMED, ReservationStatus.ISSUED] },
    });
    expect(snapshot).toEqual({
      eventId: 'evt_1',
      eventTitle: 'Demo',
      grossConfirmedRevenueVnd: 120000,
      confirmingReceiptCount: 2,
      issuedTicketCount: 4,
      everCheckedInCount: 1,
      checkInRatePercent: 25,
    });
  });

  it('không có vé phát thì tỉ lệ check-in = 0; 1/3 làm tròn 33.3', async () => {
    const empty = setup();
    empty.prisma.event.findUnique.mockResolvedValue({ id: 'evt_1', title: 'Demo' });
    empty.prisma.reservation.findMany.mockResolvedValue([]);
    const none = await empty.service.getEventRevenueSnapshot('evt_1');
    expect(none).toMatchObject({
      grossConfirmedRevenueVnd: 0,
      issuedTicketCount: 0,
      checkInRatePercent: 0,
    });

    const third = setup();
    third.prisma.event.findUnique.mockResolvedValue({ id: 'evt_1', title: 'Demo' });
    third.prisma.reservation.findMany.mockResolvedValue([
      issued('a', 0, null, true),
      issued('b', 0, null, false),
      issued('c', 0, null, false),
    ]);
    const snap = await third.service.getEventRevenueSnapshot('evt_1');
    expect(snap.checkInRatePercent).toBe(33.3);
  });
});
