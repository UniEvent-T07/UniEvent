import { describe, expect, it, vi } from 'vitest';
import { ConflictException, NotFoundException } from '@nestjs/common';
import {
  PaymentExceptionKind,
  PaymentExceptionStatus,
  ReservationStatus,
  ScopeType,
} from '../../generated/prisma/client.js';
import { AuditService } from '../audit.service.js';
import type { PrismaService } from '../prisma.service.js';
import type { TxHook } from '../events/tx-hook.js';
import type { MailAdapterPort } from './mail-adapter.port.js';
import { TicketIssuanceService } from './ticket-issuance.service.js';
import {
  makeClock,
  makeP2002,
  makeQrService,
} from '../testing/service-test-kit-spec.js';

const NOW = new Date('2026-12-20T12:00:00.000Z');
const VERIFIED_EVIDENCE = {
  rule: 'R11_CONFIRMING',
  br20Evidence: { verdict: 'BEFORE_EXPIRY' },
};

function reservationRow(overrides: Record<string, unknown> = {}) {
  return {
    id: 'res_1',
    status: ReservationStatus.CONFIRMED,
    allocation: { id: 'alloc_1' },
    ticket: null,
    confirmingPaymentReceipt: {
      id: 'rcpt_1',
      evidence: VERIFIED_EVIDENCE,
      externalRefund: null,
    },
    attendee: { id: 'u_1', email: 'attendee@example.test', displayName: 'An' },
    ticketType: {
      id: 'tt_1',
      name: 'Standard',
      event: { id: 'evt_1', title: 'Demo Event' },
    },
    ...overrides,
  };
}

function setup(
  options: {
    reservation?: Record<string, unknown> | null;
    lockRows?: { id: string }[];
    txHook?: TxHook;
    mail?: MailAdapterPort['sendTicketEmail'];
  } = {},
) {
  const reservation =
    options.reservation === undefined ? reservationRow() : options.reservation;
  const tx = {
    $queryRaw: vi.fn().mockResolvedValue(options.lockRows ?? [{ id: 'res_1' }]),
    reservation: {
      findUniqueOrThrow: vi.fn().mockResolvedValue(reservation),
      update: vi.fn().mockResolvedValue({}),
    },
    ticket: {
      create: vi.fn().mockResolvedValue({ id: 'tkt_new', issuedAt: NOW }),
    },
    paymentException: { updateMany: vi.fn().mockResolvedValue({ count: 1 }) },
    auditLog: { create: vi.fn().mockResolvedValue({}) },
  };
  const prisma = {
    $transaction: vi.fn(async (fn: (t: typeof tx) => unknown) => fn(tx)),
    ticket: { findUnique: vi.fn() },
    reservation: {
      findUnique: vi
        .fn()
        .mockResolvedValue({ id: 'res_1', confirmingPaymentReceiptId: 'rcpt_1' }),
    },
    paymentException: {
      findFirst: vi.fn().mockResolvedValue(null),
      create: vi.fn().mockResolvedValue({ id: 'ex_new' }),
      findUnique: vi.fn().mockResolvedValue(null),
    },
    ticketEmailDispatch: { create: vi.fn().mockResolvedValue({}) },
  };
  const mailImpl: MailAdapterPort['sendTicketEmail'] =
    options.mail ?? (async () => ({ accepted: true, messageId: 'm1' }));
  const sendTicketEmail = vi.fn(mailImpl);
  const qr = makeQrService();
  const service = new TicketIssuanceService(
    prisma as unknown as PrismaService,
    makeClock(NOW),
    new AuditService(),
    qr,
    { sendTicketEmail } as MailAdapterPort,
    options.txHook,
  );
  return { service, tx, prisma, sendTicketEmail, qr };
}

describe('TicketIssuanceService.issueFreeTicketInTransaction (FR-F05-03, TC-F06-10)', () => {
  const input = {
    reservationId: 'res_free',
    eventId: 'evt_1',
    ticketTypeId: 'tt_free',
    issuedAt: NOW,
  };

  it('tạo đúng một Ticket trong transaction của caller và ký QR theo eventId', async () => {
    const { service, qr } = setup();
    const txFree = {
      ticket: {
        findUnique: vi.fn().mockResolvedValue(null),
        create: vi.fn().mockResolvedValue({ id: 'tkt_free', issuedAt: NOW }),
      },
      paymentReceipt: { create: vi.fn() },
    };

    const result = await service.issueFreeTicketInTransaction(
      txFree as never,
      input,
    );

    expect(txFree.ticket.create).toHaveBeenCalledTimes(1);
    expect(txFree.ticket.create.mock.calls[0][0].data).toEqual({
      reservationId: 'res_free',
      issuedAt: NOW,
    });
    expect(result.id).toBe('tkt_free');
    expect(qr.verify(result.qrToken)).toEqual({
      v: 1,
      ticketId: 'tkt_free',
      eventId: 'evt_1',
    });
    // Vé miễn phí không tạo PaymentReceipt/IPN.
    expect(txFree.paymentReceipt.create).not.toHaveBeenCalled();
  });

  it('gọi lại với cùng reservation thì dùng lại vé cũ, không tạo vé thứ hai', async () => {
    const { service } = setup();
    const earlier = new Date('2026-12-20T11:00:00.000Z');
    const txFree = {
      ticket: {
        findUnique: vi.fn().mockResolvedValue({ id: 'tkt_old', issuedAt: earlier }),
        create: vi.fn(),
      },
    };

    const result = await service.issueFreeTicketInTransaction(
      txFree as never,
      input,
    );

    expect(txFree.ticket.create).not.toHaveBeenCalled();
    expect(result.id).toBe('tkt_old');
    expect(result.issuedAt).toBe(earlier);
  });

  it('lỗi khi tạo vé được ném lại cho caller để transaction ngoài rollback', async () => {
    const { service } = setup();
    const txFree = {
      ticket: {
        findUnique: vi.fn().mockResolvedValue(null),
        create: vi.fn().mockRejectedValue(new Error('insert failed')),
      },
    };

    await expect(
      service.issueFreeTicketInTransaction(txFree as never, input),
    ).rejects.toThrow('insert failed');
  });
});

describe('TicketIssuanceService.dispatchFreeTicketEmailAfterCommit (FR-F06-03)', () => {
  it('không làm gì khi không tìm thấy vé', async () => {
    const { service, prisma, sendTicketEmail } = setup();
    prisma.ticket.findUnique.mockResolvedValue(null);

    await service.dispatchFreeTicketEmailAfterCommit('missing');

    expect(sendTicketEmail).not.toHaveBeenCalled();
    expect(prisma.ticketEmailDispatch.create).not.toHaveBeenCalled();
  });

  it('gửi email AUTO_ISSUANCE sau commit và ghi dispatch ACCEPTED', async () => {
    const { service, prisma, sendTicketEmail } = setup();
    prisma.ticket.findUnique.mockResolvedValue({
      id: 'tkt_free',
      reservationId: 'res_free',
      issuedAt: NOW,
      reservation: reservationRow(),
    });

    await service.dispatchFreeTicketEmailAfterCommit('tkt_free');

    expect(sendTicketEmail).toHaveBeenCalledTimes(1);
    expect(sendTicketEmail.mock.calls[0][0]).toMatchObject({
      ticketId: 'tkt_free',
      eventId: 'evt_1',
      recipientEmail: 'attendee@example.test',
      triggeredBy: 'AUTO_ISSUANCE',
    });
    expect(prisma.ticketEmailDispatch.create.mock.calls[0][0].data).toMatchObject({
      ticketId: 'tkt_free',
      status: 'ACCEPTED',
      errorCode: null,
      actorId: null,
    });
  });
});

describe('TicketIssuanceService.issuePaidTicket — đường thành công (FR-F06-02, ADR-003)', () => {
  it('phát đúng một vé, chuyển reservation sang ISSUED, đóng ISSUANCE_FAILURE đang mở và gửi mail sau commit', async () => {
    const { service, tx, prisma, sendTicketEmail, qr } = setup();

    const outcome = await service.issuePaidTicket('res_1');

    expect(outcome.status).toBe('ISSUED');
    expect(outcome.ticket).toMatchObject({
      id: 'tkt_new',
      reservationId: 'res_1',
      eventId: 'evt_1',
    });
    expect(qr.verify(outcome.ticket!.qrToken)).toMatchObject({
      ticketId: 'tkt_new',
      eventId: 'evt_1',
    });
    expect(tx.ticket.create).toHaveBeenCalledTimes(1);
    expect(tx.ticket.create.mock.calls[0][0].data).toEqual({
      reservationId: 'res_1',
      issuedAt: NOW,
    });
    expect(tx.reservation.update).toHaveBeenCalledWith({
      where: { id: 'res_1' },
      data: { status: ReservationStatus.ISSUED },
    });
    const resolve = tx.paymentException.updateMany.mock.calls[0][0];
    expect(resolve.where).toEqual({
      reservationId: 'res_1',
      kind: PaymentExceptionKind.ISSUANCE_FAILURE,
      status: PaymentExceptionStatus.OPEN,
    });
    expect(resolve.data.status).toBe(PaymentExceptionStatus.RESOLVED);
    // Đường tự động không ghi audit của admin retry.
    expect(tx.auditLog.create).not.toHaveBeenCalled();
    // Mail chỉ gửi sau khi transaction đã hoàn tất.
    expect(sendTicketEmail).toHaveBeenCalledTimes(1);
    const txOrder = prisma.$transaction.mock.invocationCallOrder[0];
    expect(sendTicketEmail.mock.invocationCallOrder[0]).toBeGreaterThan(txOrder);
    expect(prisma.ticketEmailDispatch.create.mock.calls[0][0].data).toMatchObject({
      ticketId: 'tkt_new',
      status: 'ACCEPTED',
      triggeredBy: 'AUTO_ISSUANCE',
      actorId: null,
    });
    expect(outcome.emailDispatch).toMatchObject({
      accepted: true,
      errorCode: null,
    });
  });

  it('chấp nhận receipt legacy/seed không có evidence BR-20 (LEGACY_PREESTABLISHED)', async () => {
    const { service, tx } = setup({
      reservation: reservationRow({
        confirmingPaymentReceipt: {
          id: 'rcpt_seed',
          evidence: null,
          externalRefund: null,
        },
      }),
    });

    const outcome = await service.issuePaidTicket('res_1');

    expect(outcome.status).toBe('ISSUED');
    expect(tx.ticket.create).toHaveBeenCalledTimes(1);
  });

  it('gọi hook theo thứ tự: sau khóa, rồi trước commit', async () => {
    const onAfterLock = vi.fn().mockResolvedValue(undefined);
    const { service } = setup({ txHook: { onAfterLock } });

    await service.issuePaidTicket('res_1');

    expect(onAfterLock.mock.calls.map((c) => c[0])).toEqual([
      'txBIssueTicket',
      'txBBeforeCommit',
    ]);
    expect(onAfterLock.mock.calls.every((c) => c[1] === 'res_1')).toBe(true);
  });

  it('idempotent: reservation đã có vé thì ALREADY_ISSUED, không tạo vé, không gửi mail', async () => {
    const { service, tx, sendTicketEmail, prisma } = setup({
      reservation: reservationRow({
        status: ReservationStatus.ISSUED,
        ticket: { id: 'tkt_existing', issuedAt: new Date('2026-12-20T11:00:00.000Z') },
      }),
    });

    const outcome = await service.issuePaidTicket('res_1');

    expect(outcome.status).toBe('ALREADY_ISSUED');
    expect(outcome.ticket).toMatchObject({
      id: 'tkt_existing',
      issuedAt: '2026-12-20T11:00:00.000Z',
    });
    expect(tx.ticket.create).not.toHaveBeenCalled();
    expect(tx.reservation.update).not.toHaveBeenCalled();
    expect(sendTicketEmail).not.toHaveBeenCalled();
    expect(prisma.ticketEmailDispatch.create).not.toHaveBeenCalled();
  });
});

describe('TicketIssuanceService.issuePaidTicket — không đủ điều kiện (tự động)', () => {
  it.each([
    [
      'đơn chưa CONFIRMED',
      { status: ReservationStatus.HOLDING },
      'RESERVATION_NOT_CONFIRMED',
    ],
    [
      'chưa có confirming receipt',
      { confirmingPaymentReceipt: null },
      'RESERVATION_NOT_CONFIRMED',
    ],
    [
      'receipt đã bị hoàn tiền ngoài hệ thống (hoàn tiền cạnh tranh với phát vé)',
      {
        confirmingPaymentReceipt: {
          id: 'rcpt_1',
          evidence: VERIFIED_EVIDENCE,
          externalRefund: { id: 'ref_1' },
        },
      },
      'CONFIRMING_RECEIPT_REFUNDED',
    ],
    [
      'bằng chứng BR-20 đang chờ (R11_PENDING_COMMIT_TIME_EVIDENCE)',
      {
        confirmingPaymentReceipt: {
          id: 'rcpt_1',
          evidence: { rule: 'R11_PENDING_COMMIT_TIME_EVIDENCE' },
          externalRefund: null,
        },
      },
      'PENDING_COMMIT_TIME_EVIDENCE',
    ],
    [
      'receipt live chưa lưu verdict BEFORE_EXPIRY (in-flight)',
      {
        confirmingPaymentReceipt: {
          id: 'rcpt_1',
          evidence: { rule: 'R11_CONFIRMING' },
          externalRefund: null,
        },
      },
      'PENDING_COMMIT_TIME_EVIDENCE',
    ],
    ['mất suất vé (allocation đã nhả)', { allocation: null }, 'ALLOCATION_NOT_RETAINED'],
  ])('INELIGIBLE khi %s và không đổi dữ liệu', async (_label, patch, code) => {
    const { service, tx, sendTicketEmail, prisma } = setup({
      reservation: reservationRow(patch),
    });

    const outcome = await service.issuePaidTicket('res_1');

    expect(outcome).toMatchObject({
      status: 'INELIGIBLE',
      ticket: null,
      errorCode: code,
    });
    expect(tx.ticket.create).not.toHaveBeenCalled();
    expect(tx.reservation.update).not.toHaveBeenCalled();
    expect(tx.paymentException.updateMany).not.toHaveBeenCalled();
    expect(sendTicketEmail).not.toHaveBeenCalled();
    expect(prisma.paymentException.create).not.toHaveBeenCalled();
  });
});

describe('TicketIssuanceService.issuePaidTicket — admin retry (UC-19, TC-F06-03)', () => {
  const adminRetry = { actorId: 'admin_1', exceptionId: 'ex_open' };

  it('thành công: đóng đúng exception, ghi audit cùng transaction và gọi hook adminRetryIssuance', async () => {
    const onAfterLock = vi.fn().mockResolvedValue(undefined);
    const { service, tx, prisma } = setup({ txHook: { onAfterLock } });

    const outcome = await service.issuePaidTicket('res_1', { adminRetry });

    expect(outcome.status).toBe('ISSUED');
    const resolve = tx.paymentException.updateMany.mock.calls[0][0];
    expect(resolve.where).toEqual({
      id: 'ex_open',
      reservationId: 'res_1',
      status: PaymentExceptionStatus.OPEN,
    });
    expect(resolve.data).toMatchObject({
      status: PaymentExceptionStatus.RESOLVED,
      resolvedById: 'admin_1',
      resolvedAt: NOW,
    });
    expect(tx.auditLog.create).toHaveBeenCalledTimes(1);
    expect(tx.auditLog.create.mock.calls[0][0].data).toEqual({
      actorId: 'admin_1',
      action: 'PAYMENT_EXCEPTION_ISSUANCE_RETRIED',
      targetType: 'PaymentException',
      targetId: 'ex_open',
      scopeType: ScopeType.EVENT,
      scopeId: 'evt_1',
      result: 'SUCCESS',
    });
    expect(onAfterLock.mock.calls[0][0]).toBe('adminRetryIssuance');
    expect(prisma.ticketEmailDispatch.create.mock.calls[0][0].data.actorId).toBe(
      'admin_1',
    );
  });

  it.each([
    ['RESERVATION_NOT_CONFIRMED', { status: ReservationStatus.EXPIRED }],
    [
      'CONFIRMING_RECEIPT_REFUNDED',
      {
        confirmingPaymentReceipt: {
          id: 'rcpt_1',
          evidence: VERIFIED_EVIDENCE,
          externalRefund: { id: 'ref_1' },
        },
      },
    ],
    [
      'PENDING_COMMIT_TIME_EVIDENCE',
      {
        confirmingPaymentReceipt: {
          id: 'rcpt_1',
          evidence: { rule: 'R11_PENDING_COMMIT_TIME_EVIDENCE' },
          externalRefund: null,
        },
      },
    ],
    ['ALLOCATION_NOT_RETAINED', { allocation: null }],
  ])('ném ConflictException %s và giữ exception OPEN (không audit, không vé)', async (code, patch) => {
    const { service, tx, prisma } = setup({ reservation: reservationRow(patch) });

    const error = await service
      .issuePaidTicket('res_1', { adminRetry })
      .catch((e) => e);

    expect(error).toBeInstanceOf(ConflictException);
    expect(error.getResponse()).toMatchObject({ code });
    expect(tx.ticket.create).not.toHaveBeenCalled();
    expect(tx.paymentException.updateMany).not.toHaveBeenCalled();
    expect(tx.auditLog.create).not.toHaveBeenCalled();
    // Admin retry không tự tạo ISSUANCE_FAILURE mới.
    expect(prisma.paymentException.create).not.toHaveBeenCalled();
  });

  it('ném NotFoundException khi khóa không trả dòng nào', async () => {
    const { service, tx, prisma } = setup({ lockRows: [] });

    const error = await service
      .issuePaidTicket('res_missing', { adminRetry })
      .catch((e) => e);

    expect(error).toBeInstanceOf(NotFoundException);
    expect(error.getResponse()).toMatchObject({ code: 'RESERVATION_NOT_FOUND' });
    expect(tx.reservation.findUniqueOrThrow).not.toHaveBeenCalled();
    expect(prisma.paymentException.create).not.toHaveBeenCalled();
  });

  it('lỗi ghi vé được ném thẳng cho admin, không ghi nhận exception mới và không gửi mail', async () => {
    const { service, tx, prisma, sendTicketEmail } = setup();
    tx.ticket.create.mockRejectedValue(new Error('write failed'));

    await expect(
      service.issuePaidTicket('res_1', { adminRetry }),
    ).rejects.toThrow('write failed');

    expect(prisma.paymentException.create).not.toHaveBeenCalled();
    expect(sendTicketEmail).not.toHaveBeenCalled();
    expect(tx.auditLog.create).not.toHaveBeenCalled();
  });
});

describe('TicketIssuanceService.issuePaidTicket — lỗi TX-B tự động (ADR-003)', () => {
  it('ticket.create lỗi: trả ISSUANCE_FAILED và tạo ISSUANCE_FAILURE OPEN với dedupKey ổn định, không gửi mail', async () => {
    const { service, tx, prisma, sendTicketEmail } = setup();
    tx.ticket.create.mockRejectedValue(new Error('db down'));

    const outcome = await service.issuePaidTicket('res_1');

    expect(outcome).toMatchObject({
      status: 'ISSUANCE_FAILED',
      ticket: null,
      exceptionId: 'ex_new',
      errorCode: 'TICKET_ISSUANCE_FAILED',
      message: 'db down',
    });
    const data = prisma.paymentException.create.mock.calls[0][0].data;
    expect(data).toMatchObject({
      reservationId: 'res_1',
      paymentReceiptId: 'rcpt_1',
      kind: PaymentExceptionKind.ISSUANCE_FAILURE,
      status: PaymentExceptionStatus.OPEN,
      dedupKey: 'issuance-failure:res_1',
    });
    expect(data.reason).toContain('db down');
    expect(data.evidence).toMatchObject({
      stage: 'TX_B',
      recordedAt: NOW.toISOString(),
    });
    expect(sendTicketEmail).not.toHaveBeenCalled();
    expect(prisma.ticketEmailDispatch.create).not.toHaveBeenCalled();
  });

  it('lỗi ném trước commit (hook trước commit) cũng thành ISSUANCE_FAILED, không có mail', async () => {
    const onAfterLock = vi.fn(async (op: string) => {
      if (op === 'txBBeforeCommit') throw new Error('injected before commit');
    });
    const { service, prisma, sendTicketEmail } = setup({
      txHook: { onAfterLock },
    });

    const outcome = await service.issuePaidTicket('res_1');

    expect(outcome.status).toBe('ISSUANCE_FAILED');
    expect(outcome.message).toBe('injected before commit');
    expect(prisma.paymentException.create).toHaveBeenCalledTimes(1);
    expect(sendTicketEmail).not.toHaveBeenCalled();
  });

  it('retry khi đã có ISSUANCE_FAILURE OPEN thì dùng lại exception cũ, không tạo thêm', async () => {
    const { service, tx, prisma } = setup();
    tx.ticket.create.mockRejectedValue(new Error('db down'));
    prisma.paymentException.findFirst.mockResolvedValue({ id: 'ex_existing' });

    const outcome = await service.issuePaidTicket('res_1');

    expect(outcome.exceptionId).toBe('ex_existing');
    expect(prisma.paymentException.findFirst.mock.calls[0][0].where).toEqual({
      reservationId: 'res_1',
      kind: PaymentExceptionKind.ISSUANCE_FAILURE,
      status: PaymentExceptionStatus.OPEN,
    });
    expect(prisma.paymentException.create).not.toHaveBeenCalled();
  });

  it('race P2002 trên dedupKey thì lấy id exception đã có theo dedupKey', async () => {
    const { service, tx, prisma } = setup();
    tx.ticket.create.mockRejectedValue(new Error('db down'));
    prisma.paymentException.create.mockRejectedValue(makeP2002('dedup_key'));
    prisma.paymentException.findUnique.mockResolvedValue({ id: 'ex_raced' });

    const outcome = await service.issuePaidTicket('res_1');

    expect(outcome.exceptionId).toBe('ex_raced');
    expect(prisma.paymentException.findUnique.mock.calls[0][0].where).toEqual({
      dedupKey: 'issuance-failure:res_1',
    });
  });

  it('lỗi không phải P2002 khi ghi exception được ném lại, không nuốt lỗi', async () => {
    const { service, tx, prisma } = setup();
    tx.ticket.create.mockRejectedValue(new Error('db down'));
    prisma.paymentException.create.mockRejectedValue(new Error('exception table down'));

    await expect(service.issuePaidTicket('res_1')).rejects.toThrow(
      'exception table down',
    );
  });

  it('giá trị bị ném không phải Error vẫn cho message mặc định', async () => {
    const { service, tx, prisma } = setup();
    tx.ticket.create.mockRejectedValue('boom');

    const outcome = await service.issuePaidTicket('res_1');

    expect(outcome.message).toBe('Ticket issuance failed before commit.');
    expect(prisma.paymentException.create.mock.calls[0][0].data.reason).toBe(
      'Ticket issuance failed before commit.',
    );
  });

  it('reservation không còn tồn tại khi ghi nhận lỗi thì không tạo exception và exceptionId rỗng', async () => {
    const { service, prisma } = setup({ lockRows: [] });
    prisma.reservation.findUnique.mockResolvedValue(null);

    const outcome = await service.issuePaidTicket('res_gone');

    expect(outcome.status).toBe('ISSUANCE_FAILED');
    expect(outcome.exceptionId).toBeUndefined();
    expect(prisma.paymentException.create).not.toHaveBeenCalled();
  });
});

describe('TicketIssuanceService — email sau commit không thu hồi vé (FR-F06-03, TC-F06-11)', () => {
  it('mail ném lỗi: vé vẫn ISSUED, dispatch FAILED kèm errorCode', async () => {
    const { service, prisma } = setup({
      mail: async () => {
        throw new Error('smtp down');
      },
    });

    const outcome = await service.issuePaidTicket('res_1');

    expect(outcome.status).toBe('ISSUED');
    expect(outcome.ticket?.id).toBe('tkt_new');
    expect(outcome.emailDispatch).toMatchObject({
      accepted: false,
      errorCode: 'smtp down',
    });
    expect(prisma.ticketEmailDispatch.create.mock.calls[0][0].data).toMatchObject({
      status: 'FAILED',
      errorCode: 'smtp down',
    });
  });

  it('mail trả accepted=false: dùng errorCode của adapter, hoặc MAIL_DISPATCH_FAILED nếu thiếu', async () => {
    const withCode = setup({
      mail: async () => ({ accepted: false, errorCode: 'MAIL_QUOTA' }),
    });
    const noCode = setup({ mail: async () => ({ accepted: false }) });

    const a = await withCode.service.issuePaidTicket('res_1');
    const b = await noCode.service.issuePaidTicket('res_1');

    expect(a.emailDispatch?.errorCode).toBe('MAIL_QUOTA');
    expect(b.emailDispatch?.errorCode).toBe('MAIL_DISPATCH_FAILED');
    expect(a.status).toBe('ISSUED');
    expect(b.status).toBe('ISSUED');
  });

  it('mail ném giá trị không phải Error thì errorCode = MAIL_THROW; message dài bị cắt 120 ký tự', async () => {
    const nonError = setup({
      mail: async () => {
        throw 'weird';
      },
    });
    const longError = setup({
      mail: async () => {
        throw new Error('x'.repeat(300));
      },
    });

    const a = await nonError.service.issuePaidTicket('res_1');
    const b = await longError.service.issuePaidTicket('res_1');

    expect(a.emailDispatch?.errorCode).toBe('MAIL_THROW');
    expect(b.emailDispatch?.errorCode).toHaveLength(120);
  });

  it('resendTicketEmail: 404 TICKET_NOT_FOUND khi không có vé và không gửi/ghi gì', async () => {
    const { service, prisma, sendTicketEmail } = setup();
    prisma.ticket.findUnique.mockResolvedValue(null);

    const error = await service.resendTicketEmail('admin_1', 'nope').catch((e) => e);

    expect(error).toBeInstanceOf(NotFoundException);
    expect(error.getResponse()).toMatchObject({ code: 'TICKET_NOT_FOUND' });
    expect(sendTicketEmail).not.toHaveBeenCalled();
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });

  it('resendTicketEmail thành công: dùng lại vé cũ, ADMIN_RESEND, audit SUCCESS, không tạo vé mới', async () => {
    const { service, prisma, tx, sendTicketEmail, qr } = setup();
    prisma.ticket.findUnique.mockResolvedValue({
      id: 'tkt_1',
      reservationId: 'res_1',
      issuedAt: NOW,
      reservation: reservationRow(),
    });

    const outcome = await service.resendTicketEmail('admin_1', 'tkt_1');

    expect(outcome).toEqual({
      ticketId: 'tkt_1',
      reservationId: 'res_1',
      recipientEmail: 'attendee@example.test',
      initiatedAt: NOW.toISOString(),
      accepted: true,
      errorCode: null,
    });
    const payload = sendTicketEmail.mock.calls[0][0];
    expect(payload.triggeredBy).toBe('ADMIN_RESEND');
    expect(qr.verify(payload.qrToken)).toMatchObject({
      ticketId: 'tkt_1',
      eventId: 'evt_1',
    });
    expect(prisma.ticketEmailDispatch.create.mock.calls[0][0].data).toMatchObject({
      triggeredBy: 'ADMIN_RESEND',
      actorId: 'admin_1',
      status: 'ACCEPTED',
    });
    expect(tx.auditLog.create.mock.calls[0][0].data).toMatchObject({
      actorId: 'admin_1',
      action: 'TICKET_EMAIL_RESENT',
      targetType: 'Ticket',
      targetId: 'tkt_1',
      result: 'SUCCESS',
    });
    expect(tx.ticket.create).not.toHaveBeenCalled();
  });

  it('resendTicketEmail khi mail lỗi: audit FAILED, trả accepted=false và errorCode', async () => {
    const { service, prisma, tx } = setup({
      mail: async () => ({ accepted: false, errorCode: 'MAIL_QUOTA' }),
    });
    prisma.ticket.findUnique.mockResolvedValue({
      id: 'tkt_1',
      reservationId: 'res_1',
      issuedAt: NOW,
      reservation: reservationRow(),
    });

    const outcome = await service.resendTicketEmail('admin_1', 'tkt_1');

    expect(outcome.accepted).toBe(false);
    expect(outcome.errorCode).toBe('MAIL_QUOTA');
    expect(tx.auditLog.create.mock.calls[0][0].data.result).toBe('FAILED');
  });

  it('buildSignedQrToken ký token không chứa dữ liệu cá nhân', () => {
    const { service, qr } = setup();

    const token = service.buildSignedQrToken('tkt_1', 'evt_1');

    expect(qr.verify(token)).toEqual({ v: 1, ticketId: 'tkt_1', eventId: 'evt_1' });
    expect(token).not.toContain('@');
  });
});
