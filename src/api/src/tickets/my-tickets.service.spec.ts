import { describe, expect, it, vi } from 'vitest';
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  NotFoundException,
} from '@nestjs/common';
import {
  PaymentExceptionKind,
  PaymentExceptionStatus,
  ReservationStatus,
} from '../../generated/prisma/client.js';
import type { PrismaService } from '../prisma.service.js';
import type { SessionRequest } from '../auth/session.service.js';
import { MyTicketsService } from './my-tickets.service.js';
import { makeClock, makeQrService } from '../testing/service-test-kit-spec.js';

type SessionUser = NonNullable<SessionRequest['sessionUser']>;

const NOW = new Date('2026-12-20T12:00:00.000Z');
const ME = { id: 'user_me' } as unknown as SessionUser;
const OTHER = { id: 'user_other' } as unknown as SessionUser;

const EVENT = {
  id: 'evt_1',
  title: 'Demo Event',
  eventStart: new Date('2026-12-25T10:00:00.000Z'),
  eventEnd: new Date('2026-12-25T12:00:00.000Z'),
  location: 'Hall A',
  club: { name: 'Club X', status: 'ACTIVE' },
};
const TICKET_TYPE = { id: 'tt_1', name: 'Standard', priceVnd: 50000, event: EVENT };

function reservationRow(overrides: Record<string, unknown> = {}) {
  return {
    id: 'res_1',
    attendeeId: ME.id,
    status: ReservationStatus.HOLDING,
    priceVnd: 50000,
    invoiceCode: 'UE-INV-1',
    createdAt: new Date('2026-12-20T11:50:00.000Z'),
    expiresAt: new Date('2026-12-20T12:10:00.000Z'),
    allocation: { id: 'alloc_1' },
    confirmingPaymentReceipt: null,
    paymentExceptions: [],
    ticket: null,
    ticketType: TICKET_TYPE,
    ...overrides,
  };
}

function issuedRow(
  attendance: { checkedInAt: Date | null; checkedOutAt: Date | null } | null,
  emailDispatches: unknown[] = [],
) {
  return reservationRow({
    id: 'res_issued',
    status: ReservationStatus.ISSUED,
    expiresAt: null,
    ticket: {
      id: 'tkt_1',
      issuedAt: new Date('2026-12-20T11:55:00.000Z'),
      attendance,
      emailDispatches,
    },
  });
}

function makeService(prismaOverrides: Record<string, unknown>) {
  const prisma = prismaOverrides as unknown as PrismaService;
  const qr = makeQrService();
  return { service: new MyTicketsService(prisma, makeClock(NOW), qr), qr };
}

describe('MyTicketsService.listMyTickets (FR-F06-04)', () => {
  it('chỉ truy vấn theo attendeeId của người đang đăng nhập và trả serverNow', async () => {
    const findMany = vi.fn().mockResolvedValue([]);
    const { service } = makeService({ reservation: { findMany } });

    const result = await service.listMyTickets(ME);

    expect(findMany).toHaveBeenCalledTimes(1);
    expect(findMany.mock.calls[0][0].where).toEqual({ attendeeId: ME.id });
    expect(result).toEqual({
      serverNow: NOW.toISOString(),
      tickets: [],
      pendingReservations: [],
    });
  });

  it('không rò rỉ vé của người khác: với user khác thì where đổi theo user, không bao giờ rỗng', async () => {
    const findMany = vi.fn().mockResolvedValue([]);
    const { service } = makeService({ reservation: { findMany } });

    await service.listMyTickets(OTHER);

    expect(findMany.mock.calls[0][0].where).toEqual({ attendeeId: OTHER.id });
    expect(findMany.mock.calls[0][0].where).not.toEqual({});
  });

  it.each([
    [null, 'NOT_CHECKED_IN'],
    [{ checkedInAt: null, checkedOutAt: null }, 'NOT_CHECKED_IN'],
    [
      { checkedInAt: new Date('2026-12-25T10:05:00.000Z'), checkedOutAt: null },
      'CHECKED_IN',
    ],
    [
      {
        checkedInAt: new Date('2026-12-25T10:05:00.000Z'),
        checkedOutAt: new Date('2026-12-25T11:00:00.000Z'),
      },
      'CHECKED_OUT',
    ],
  ])('suy ra attendanceState từ bản ghi attendance %#', async (attendance, expected) => {
    const findMany = vi.fn().mockResolvedValue([issuedRow(attendance)]);
    const { service } = makeService({ reservation: { findMany } });

    const result = await service.listMyTickets(ME);

    expect(result.pendingReservations).toEqual([]);
    expect(result.tickets).toHaveLength(1);
    expect(result.tickets[0].attendanceState).toBe(expected);
    expect(result.tickets[0].status).toBe('ISSUED');
  });

  it('map vé đã phát: thông tin sự kiện/loại vé và email dispatch mới nhất, không lộ QR trong danh sách', async () => {
    const dispatch = {
      status: 'FAILED',
      initiatedAt: new Date('2026-12-20T11:56:00.000Z'),
    };
    const findMany = vi
      .fn()
      .mockResolvedValue([
        issuedRow({ checkedInAt: null, checkedOutAt: null }, [dispatch]),
      ]);
    const { service } = makeService({ reservation: { findMany } });

    const { tickets } = await service.listMyTickets(ME);

    expect(tickets[0]).toMatchObject({
      id: 'tkt_1',
      reservationId: 'res_issued',
      priceVnd: 50000,
      event: { id: 'evt_1', clubName: 'Club X', clubStatus: 'ACTIVE' },
      ticketType: { id: 'tt_1', name: 'Standard', priceVnd: 50000 },
      latestEmailDispatch: {
        status: 'FAILED',
        initiatedAt: dispatch.initiatedAt.toISOString(),
      },
    });
    expect(tickets[0]).not.toHaveProperty('qrToken');
  });

  it('đơn ISSUED nhưng thiếu ticket không được hiện như vé đã phát', async () => {
    const row = issuedRow(null);
    (row as { ticket: unknown }).ticket = null;
    const findMany = vi.fn().mockResolvedValue([row]);
    const { service } = makeService({ reservation: { findMany } });

    const result = await service.listMyTickets(ME);

    expect(result.tickets).toEqual([]);
    expect(result.pendingReservations).toHaveLength(1);
  });

  it('HOLDING còn hạn giữ nguyên HOLDING; đúng mốc expiresAt và quá hạn thì effectiveStatus = EXPIRED (BR-18, BR-20)', async () => {
    const beforeExpiry = reservationRow({
      id: 'r_before',
      expiresAt: new Date(NOW.getTime() + 1),
    });
    const atExpiry = reservationRow({ id: 'r_at', expiresAt: new Date(NOW) });
    const afterExpiry = reservationRow({
      id: 'r_after',
      expiresAt: new Date(NOW.getTime() - 1000),
    });
    const findMany = vi
      .fn()
      .mockResolvedValue([beforeExpiry, atExpiry, afterExpiry]);
    const { service } = makeService({ reservation: { findMany } });

    const { pendingReservations } = await service.listMyTickets(ME);
    const byId = Object.fromEntries(
      pendingReservations.map((r) => [r.id, r.effectiveStatus]),
    );

    expect(byId).toEqual({
      r_before: ReservationStatus.HOLDING,
      r_at: ReservationStatus.EXPIRED,
      r_after: ReservationStatus.EXPIRED,
    });
    // Trạng thái lưu trong DB không bị service tự đổi.
    expect(pendingReservations.every((r) => r.status === 'HOLDING')).toBe(true);
  });

  it('CONFIRMED có receipt chưa có bằng chứng BR-20 thì là PENDING_COMMIT_EVIDENCE', async () => {
    const row = reservationRow({
      status: ReservationStatus.CONFIRMED,
      expiresAt: new Date(NOW.getTime() - 1000),
      confirmingPaymentReceipt: {
        evidence: { rule: 'R11_PENDING_COMMIT_TIME_EVIDENCE' },
        externalRefund: null,
      },
    });
    const findMany = vi.fn().mockResolvedValue([row]);
    const { service } = makeService({ reservation: { findMany } });

    const [pending] = (await service.listMyTickets(ME)).pendingReservations;

    expect(pending.isPendingCommitEvidence).toBe(true);
    expect(pending.effectiveStatus).toBe('PENDING_COMMIT_EVIDENCE');
    expect(pending.isRefundReleased).toBe(false);
    expect(pending.hasAllocation).toBe(true);
  });

  it('CONFIRMED đã hoàn tiền ngoài hệ thống thì isRefundReleased và không còn pending evidence', async () => {
    const row = reservationRow({
      status: ReservationStatus.CONFIRMED,
      allocation: null,
      confirmingPaymentReceipt: {
        evidence: { rule: 'R11_PENDING_COMMIT_TIME_EVIDENCE' },
        externalRefund: { id: 'ref_1' },
      },
    });
    const findMany = vi.fn().mockResolvedValue([row]);
    const { service } = makeService({ reservation: { findMany } });

    const [pending] = (await service.listMyTickets(ME)).pendingReservations;

    expect(pending.isRefundReleased).toBe(true);
    expect(pending.isPendingCommitEvidence).toBe(false);
    expect(pending.hasAllocation).toBe(false);
  });

  it('HOLDING có exception br20-pending đang mở thì tính là pending evidence dù chưa quá hạn', async () => {
    const row = reservationRow({
      paymentExceptions: [
        {
          id: 'ex_1',
          kind: PaymentExceptionKind.LATE_PAYMENT,
          dedupKey: 'br20-pending:res_1',
          evidence: null,
        },
      ],
    });
    const findMany = vi.fn().mockResolvedValue([row]);
    const { service } = makeService({ reservation: { findMany } });

    const [pending] = (await service.listMyTickets(ME)).pendingReservations;

    expect(pending.isPendingCommitEvidence).toBe(true);
    expect(pending.effectiveStatus).toBe('PENDING_COMMIT_EVIDENCE');
    expect(pending.hasOpenException).toBe(true);
    expect(pending.hasReportedPayment).toBe(false);
  });

  it('hasReportedPayment chỉ true khi có exception REPORTED_NO_IPN đang mở', async () => {
    const reported = reservationRow({
      id: 'r_rep',
      paymentExceptions: [
        {
          id: 'ex_r',
          kind: PaymentExceptionKind.REPORTED_NO_IPN,
          dedupKey: 'reported:r_rep:abc',
          evidence: null,
        },
      ],
    });
    const other = reservationRow({
      id: 'r_other',
      paymentExceptions: [
        {
          id: 'ex_o',
          kind: PaymentExceptionKind.MISMATCH,
          dedupKey: 'k',
          evidence: null,
        },
      ],
    });
    const findMany = vi.fn().mockResolvedValue([reported, other]);
    const { service } = makeService({ reservation: { findMany } });

    const { pendingReservations } = await service.listMyTickets(ME);
    const byId = Object.fromEntries(pendingReservations.map((r) => [r.id, r]));

    expect(byId.r_rep.hasReportedPayment).toBe(true);
    expect(byId.r_rep.hasOpenException).toBe(true);
    expect(byId.r_other.hasReportedPayment).toBe(false);
    expect(byId.r_other.hasOpenException).toBe(true);
  });

  it('đơn miễn phí HOLDING không bao giờ bị coi là pending evidence hoặc refund released', async () => {
    const row = reservationRow({ priceVnd: 0, allocation: null });
    const findMany = vi.fn().mockResolvedValue([row]);
    const { service } = makeService({ reservation: { findMany } });

    const [pending] = (await service.listMyTickets(ME)).pendingReservations;

    expect(pending.isPendingCommitEvidence).toBe(false);
    expect(pending.isRefundReleased).toBe(false);
  });
});

function ticketRow(overrides: Record<string, unknown> = {}) {
  return {
    id: 'tkt_1',
    reservationId: 'res_issued',
    issuedAt: new Date('2026-12-20T11:55:00.000Z'),
    attendance: null,
    emailDispatches: [],
    reservation: {
      id: 'res_issued',
      attendeeId: ME.id,
      status: ReservationStatus.ISSUED,
      priceVnd: 50000,
      invoiceCode: 'UE-INV-1',
      ticketType: TICKET_TYPE,
    },
    ...overrides,
  };
}

describe('MyTicketsService.getMyTicket (FR-F06-04, TC-F06-12)', () => {
  it('404 TICKET_NOT_FOUND khi không có vé', async () => {
    const findUnique = vi.fn().mockResolvedValue(null);
    const { service } = makeService({ ticket: { findUnique } });

    const error = await service.getMyTicket(ME, 'missing').catch((e) => e);

    expect(error).toBeInstanceOf(NotFoundException);
    expect(error.getResponse()).toMatchObject({ code: 'TICKET_NOT_FOUND' });
    expect(findUnique.mock.calls[0][0].where).toEqual({ id: 'missing' });
  });

  it('403 TICKET_FORBIDDEN khi vé thuộc người khác và không sinh QR', async () => {
    const findUnique = vi.fn().mockResolvedValue(ticketRow());
    const { service, qr } = makeService({ ticket: { findUnique } });
    const signSpy = vi.spyOn(qr, 'sign');

    const error = await service.getMyTicket(OTHER, 'tkt_1').catch((e) => e);

    expect(error).toBeInstanceOf(ForbiddenException);
    expect(error.getResponse()).toMatchObject({ code: 'TICKET_FORBIDDEN' });
    expect(signSpy).not.toHaveBeenCalled();
  });

  it('409 TICKET_NOT_ISSUED khi đơn chưa ở trạng thái ISSUED', async () => {
    const row = ticketRow();
    (row.reservation as { status: ReservationStatus }).status =
      ReservationStatus.CONFIRMED;
    const findUnique = vi.fn().mockResolvedValue(row);
    const { service, qr } = makeService({ ticket: { findUnique } });
    const signSpy = vi.spyOn(qr, 'sign');

    const error = await service.getMyTicket(ME, 'tkt_1').catch((e) => e);

    expect(error).toBeInstanceOf(ConflictException);
    expect(error.getResponse()).toMatchObject({ code: 'TICKET_NOT_ISSUED' });
    expect(signSpy).not.toHaveBeenCalled();
  });

  it('chủ vé nhận QR ký hợp lệ gắn đúng ticketId + eventId và chi tiết đầy đủ', async () => {
    const findUnique = vi.fn().mockResolvedValue(
      ticketRow({
        attendance: {
          checkedInAt: new Date('2026-12-25T10:05:00.000Z'),
          checkedOutAt: null,
        },
        emailDispatches: [
          {
            status: 'ACCEPTED',
            initiatedAt: new Date('2026-12-20T11:56:00.000Z'),
          },
        ],
      }),
    );
    const { service, qr } = makeService({ ticket: { findUnique } });

    const detail = await service.getMyTicket(ME, 'tkt_1');

    expect(qr.verify(detail.qrToken)).toEqual({
      v: 1,
      ticketId: 'tkt_1',
      eventId: 'evt_1',
    });
    expect(detail).toMatchObject({
      id: 'tkt_1',
      attendanceState: 'CHECKED_IN',
      checkedOutAt: null,
      invoiceCode: 'UE-INV-1',
      latestEmailDispatch: { status: 'ACCEPTED' },
    });
    expect(detail.qrToken).not.toContain(ME.id);
  });

  it('vẫn xem được vé khi Club đã bị vô hiệu hóa (clubStatus phản ánh trạng thái)', async () => {
    const row = ticketRow();
    row.reservation.ticketType = {
      ...TICKET_TYPE,
      event: { ...EVENT, club: { name: 'Club X', status: 'DISABLED' } },
    };
    const findUnique = vi.fn().mockResolvedValue(row);
    const { service } = makeService({ ticket: { findUnique } });

    const detail = await service.getMyTicket(ME, 'tkt_1');

    expect(detail.event.clubStatus).toBe('DISABLED');
    expect(detail.qrToken).toMatch(/^UE1\./);
  });
});

describe('MyTicketsService.reportPaymentWithoutIpn (FR-F06-05, TC-F06-13)', () => {
  const baseReservation = {
    id: 'res_1',
    attendeeId: ME.id,
    status: ReservationStatus.HOLDING,
    priceVnd: 50000,
    invoiceCode: 'UE-INV-1',
    confirmingPaymentReceiptId: null,
  };

  function makeReportService(opts: {
    reservation?: unknown;
    existing?: unknown;
  }) {
    const reservationFindUnique = vi
      .fn()
      .mockResolvedValue(
        opts.reservation === undefined ? baseReservation : opts.reservation,
      );
    const exceptionFindFirst = vi.fn().mockResolvedValue(opts.existing ?? null);
    const exceptionCreate = vi.fn().mockImplementation(async ({ data }) => ({
      id: 'ex_new',
      status: data.status,
      kind: data.kind,
    }));
    const receiptCreate = vi.fn();
    const ticketCreate = vi.fn();
    const { service } = makeService({
      reservation: { findUnique: reservationFindUnique },
      paymentException: {
        findFirst: exceptionFindFirst,
        create: exceptionCreate,
      },
      paymentReceipt: { create: receiptCreate },
      ticket: { create: ticketCreate },
    });
    return {
      service,
      reservationFindUnique,
      exceptionFindFirst,
      exceptionCreate,
      receiptCreate,
      ticketCreate,
    };
  }

  it.each([
    ['không có body', undefined],
    ['body là mảng', []],
    ['body rỗng', {}],
    ['chỉ khoảng trắng', { note: '   ', evidenceReference: ' ', returnStatus: '' }],
    ['sai kiểu dữ liệu', { note: 123, evidenceReference: {}, returnStatus: null }],
  ])('400 REPORT_EVIDENCE_REQUIRED khi %s và không đọc DB', async (_label, body) => {
    const ctx = makeReportService({});

    const error = await ctx.service
      .reportPaymentWithoutIpn(ME, 'res_1', body)
      .catch((e) => e);

    expect(error).toBeInstanceOf(BadRequestException);
    expect(error.getResponse()).toMatchObject({
      code: 'REPORT_EVIDENCE_REQUIRED',
    });
    expect(ctx.reservationFindUnique).not.toHaveBeenCalled();
    expect(ctx.exceptionCreate).not.toHaveBeenCalled();
  });

  it('404 RESERVATION_NOT_FOUND', async () => {
    const ctx = makeReportService({ reservation: null });

    const error = await ctx.service
      .reportPaymentWithoutIpn(ME, 'nope', { note: 'đã chuyển khoản' })
      .catch((e) => e);

    expect(error).toBeInstanceOf(NotFoundException);
    expect(error.getResponse()).toMatchObject({ code: 'RESERVATION_NOT_FOUND' });
    expect(ctx.exceptionCreate).not.toHaveBeenCalled();
  });

  it('403 RESERVATION_FORBIDDEN khi báo cho đơn của người khác', async () => {
    const ctx = makeReportService({});

    const error = await ctx.service
      .reportPaymentWithoutIpn(OTHER, 'res_1', { note: 'x' })
      .catch((e) => e);

    expect(error).toBeInstanceOf(ForbiddenException);
    expect(error.getResponse()).toMatchObject({ code: 'RESERVATION_FORBIDDEN' });
    expect(ctx.exceptionCreate).not.toHaveBeenCalled();
  });

  it('409 FREE_RESERVATION_REPORT_INVALID với đơn 0 VND', async () => {
    const ctx = makeReportService({
      reservation: { ...baseReservation, priceVnd: 0 },
    });

    const error = await ctx.service
      .reportPaymentWithoutIpn(ME, 'res_1', { note: 'x' })
      .catch((e) => e);

    expect(error).toBeInstanceOf(ConflictException);
    expect(error.getResponse()).toMatchObject({
      code: 'FREE_RESERVATION_REPORT_INVALID',
    });
    expect(ctx.exceptionCreate).not.toHaveBeenCalled();
  });

  it.each([
    ['đơn đã ISSUED', { status: ReservationStatus.ISSUED }],
    ['đã có confirming receipt', { confirmingPaymentReceiptId: 'rcpt_1' }],
  ])('409 RESERVATION_ALREADY_CONFIRMED khi %s', async (_label, patch) => {
    const ctx = makeReportService({
      reservation: { ...baseReservation, ...patch },
    });

    const error = await ctx.service
      .reportPaymentWithoutIpn(ME, 'res_1', { note: 'x' })
      .catch((e) => e);

    expect(error).toBeInstanceOf(ConflictException);
    expect(error.getResponse()).toMatchObject({
      code: 'RESERVATION_ALREADY_CONFIRMED',
    });
    expect(ctx.exceptionCreate).not.toHaveBeenCalled();
  });

  it('báo lặp khi đã có REPORTED_NO_IPN đang mở thì trả alreadyReported và không tạo bản mới', async () => {
    const ctx = makeReportService({
      existing: {
        id: 'ex_old',
        status: PaymentExceptionStatus.OPEN,
        kind: PaymentExceptionKind.REPORTED_NO_IPN,
      },
    });

    const result = await ctx.service.reportPaymentWithoutIpn(ME, 'res_1', {
      note: 'báo lại',
    });

    expect(result).toEqual({
      exceptionId: 'ex_old',
      reservationId: 'res_1',
      status: PaymentExceptionStatus.OPEN,
      kind: PaymentExceptionKind.REPORTED_NO_IPN,
      alreadyReported: true,
    });
    expect(ctx.exceptionFindFirst.mock.calls[0][0].where).toEqual({
      reservationId: 'res_1',
      kind: PaymentExceptionKind.REPORTED_NO_IPN,
      status: PaymentExceptionStatus.OPEN,
    });
    expect(ctx.exceptionCreate).not.toHaveBeenCalled();
  });

  it('thành công chỉ tạo OPEN REPORTED_NO_IPN, không tạo receipt hay ticket, evidence không coi là settlement', async () => {
    const ctx = makeReportService({});

    const result = await ctx.service.reportPaymentWithoutIpn(ME, 'res_1', {
      note: '  đã chuyển khoản  ',
      evidenceReference: 'IMG-001',
      returnStatus: 'success',
    });

    expect(result).toEqual({
      exceptionId: 'ex_new',
      reservationId: 'res_1',
      status: PaymentExceptionStatus.OPEN,
      kind: PaymentExceptionKind.REPORTED_NO_IPN,
      alreadyReported: false,
    });
    expect(ctx.exceptionCreate).toHaveBeenCalledTimes(1);
    const data = ctx.exceptionCreate.mock.calls[0][0].data;
    expect(data).toMatchObject({
      reservationId: 'res_1',
      paymentReceiptId: null,
      kind: PaymentExceptionKind.REPORTED_NO_IPN,
      status: PaymentExceptionStatus.OPEN,
    });
    expect(data.dedupKey).toMatch(/^reported:res_1:[0-9a-f]{24}$/);
    expect(data.evidence).toEqual({
      reportedByUserId: ME.id,
      reportedAt: NOW.toISOString(),
      invoiceCode: 'UE-INV-1',
      note: 'đã chuyển khoản',
      evidenceReference: 'IMG-001',
      returnStatus: 'success',
      credibleServerSettlement: false,
    });
    expect(ctx.receiptCreate).not.toHaveBeenCalled();
    expect(ctx.ticketCreate).not.toHaveBeenCalled();
  });

  it('cắt ngắn các trường dài (500/300/64) và lưu null cho trường bỏ trống', async () => {
    const ctx = makeReportService({});

    await ctx.service.reportPaymentWithoutIpn(ME, 'res_1', {
      note: 'n'.repeat(900),
      evidenceReference: 'e'.repeat(900),
    });

    const evidence = ctx.exceptionCreate.mock.calls[0][0].data.evidence;
    expect(evidence.note).toHaveLength(500);
    expect(evidence.evidenceReference).toHaveLength(300);
    expect(evidence.returnStatus).toBeNull();

    await ctx.service.reportPaymentWithoutIpn(ME, 'res_1', {
      returnStatus: 'r'.repeat(200),
    });
    const second = ctx.exceptionCreate.mock.calls[1][0].data.evidence;
    expect(second.returnStatus).toHaveLength(64);
    expect(second.note).toBeNull();
  });

  it('dedupKey ổn định theo nội dung báo cáo và khác khi nội dung khác', async () => {
    const ctx = makeReportService({});

    await ctx.service.reportPaymentWithoutIpn(ME, 'res_1', { note: 'a' });
    await ctx.service.reportPaymentWithoutIpn(ME, 'res_1', { note: 'a' });
    await ctx.service.reportPaymentWithoutIpn(ME, 'res_1', { note: 'b' });

    const keys = ctx.exceptionCreate.mock.calls.map((c) => c[0].data.dedupKey);
    expect(keys[0]).toBe(keys[1]);
    expect(keys[0]).not.toBe(keys[2]);
  });
});
