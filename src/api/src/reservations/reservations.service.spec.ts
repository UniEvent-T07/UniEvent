import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import {
  EventStatus,
  OrganisationStatus,
  ReservationStatus,
} from '../../generated/prisma/client.js';
import type { SessionRequest } from '../auth/session.service.js';
import type { DemoService } from '../demo/demo.service.js';
import type { PrismaService } from '../prisma.service.js';
import type { TxHook } from '../events/tx-hook.js';
import type { PaymentProviderPort } from './payment-provider.port.js';
import { computeHoldExpiresAt } from './reservation.rules.js';
import type { TicketIssuancePort } from './ticket-issuance.port.js';
import { ReservationsService } from './reservations.service.js';
import {
  makeClock,
  makeConfig,
  makeP2002,
} from '../testing/service-test-kit-spec.js';

/**
 * Unit test bổ sung cho ReservationsService (FR-F05-01..05, BR-14, BR-15, BR-18, BR-20).
 * Không nhân đôi `reservations-expiry-worker.spec.ts` (đã phủ: bật/tắt worker, hủy timer,
 * chống chồng sweep, mặc định tắt trong test). File này phủ phần nghiệp vụ còn thiếu.
 *
 * Mock `$transaction` chỉ chạy callback: KHÔNG chứng minh khóa FOR UPDATE / SKIP LOCKED,
 * ràng buộc DB, nhả suất đúng một lần dưới đồng thời hay rollback. Phần đó do
 * `test/f05-reservations.e2e-spec.ts` (PostgreSQL) đảm nhiệm.
 */

type SessionUser = NonNullable<SessionRequest['sessionUser']>;
const ME = { id: 'u_me' } as unknown as SessionUser;
const NOW = new Date('2026-12-20T12:00:00.000Z');
const minutes = (n: number) => new Date(NOW.getTime() + n * 60_000);
const BODY = { ticketTypeId: 'tt_1', quantity: 1, requestCode: 'req-1' };

function detail(overrides: Record<string, unknown> = {}) {
  return {
    id: 'res_1',
    attendeeId: ME.id,
    ticketTypeId: 'tt_1',
    requestCode: 'req-1',
    status: ReservationStatus.HOLDING,
    priceVnd: 50000,
    invoiceCode: 'UEINV-TEST',
    createdAt: NOW,
    expiresAt: minutes(10),
    allocation: { id: 'al_1' },
    confirmingPaymentReceipt: null,
    ticket: null,
    paymentExceptions: [],
    ticketType: {
      id: 'tt_1',
      name: 'Standard',
      priceVnd: 50000,
      salesStart: minutes(-60),
      salesEnd: minutes(600),
      event: {
        id: 'evt_1',
        title: 'Demo Event',
        eventStart: minutes(1000),
        eventEnd: minutes(1100),
        location: 'Hall A',
        status: EventStatus.PUBLISHED,
        club: { id: 'club_1', name: 'Club X', status: OrganisationStatus.ACTIVE },
      },
    },
    ...overrides,
  };
}

function ticketTypeRow(overrides: Record<string, unknown> = {}) {
  return {
    id: 'tt_1',
    eventId: 'evt_1',
    priceVnd: 50000,
    perAccountLimit: 2,
    salesStart: minutes(-60),
    salesEnd: minutes(600),
    event: {
      status: EventStatus.PUBLISHED,
      club: { id: 'club_1', name: 'Club X', status: OrganisationStatus.ACTIVE },
    },
    ...overrides,
  };
}

function setup(
  options: {
    env?: Record<string, string | undefined>;
    clock?: Date;
    txHook?: TxHook;
    demo?: unknown;
  } = {},
) {
  const tx = {
    $queryRaw: vi.fn(),
    reservation: {
      findUnique: vi.fn().mockResolvedValue(null),
      findMany: vi.fn().mockResolvedValue([]),
      updateMany: vi.fn().mockResolvedValue({ count: 0 }),
      create: vi.fn().mockResolvedValue({ id: 'res_new' }),
      update: vi.fn().mockResolvedValue({}),
      findUniqueOrThrow: vi.fn(),
    },
    ticketType: { findUnique: vi.fn().mockResolvedValue(ticketTypeRow()) },
    allocation: {
      updateMany: vi.fn().mockResolvedValue({ count: 1 }),
      findFirst: vi.fn().mockResolvedValue({ id: 'al_free' }),
      update: vi.fn().mockResolvedValue({}),
    },
  };
  // Mặc định: khóa ticket type thành công, không có hold hết hạn để thu hồi.
  tx.$queryRaw.mockResolvedValueOnce([{ id: 'tt_1' }]).mockResolvedValue([]);
  const prisma = {
    $transaction: vi.fn(async (fn: (t: typeof tx) => unknown) => fn(tx)),
    reservation: {
      findUnique: vi.fn().mockResolvedValue(null),
      findMany: vi.fn().mockResolvedValue([]),
    },
  };
  const paymentProvider = {
    prepareCheckout: vi.fn().mockReturnValue({ provider: 'SEPAY' }),
  };
  const ticketIssuance = {
    issueFreeTicketInTransaction: vi.fn().mockResolvedValue({
      id: 'tkt_free',
      issuedAt: NOW,
      qrToken: 'signed-qr',
    }),
    buildSignedQrToken: vi.fn(() => 'signed-qr'),
    dispatchFreeTicketEmailAfterCommit: vi.fn().mockResolvedValue(undefined),
  };
  const demo = options.demo ?? { withActiveRun: vi.fn(async () => undefined) };
  const service = new ReservationsService(
    prisma as unknown as PrismaService,
    makeConfig(options.env ?? {}),
    makeClock(options.clock ?? NOW),
    paymentProvider as unknown as PaymentProviderPort,
    ticketIssuance as unknown as TicketIssuancePort,
    demo as DemoService,
    options.txHook,
  );
  return { service, tx, prisma, paymentProvider, ticketIssuance, demo };
}

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('ReservationsService.createReservation — từ chối và idempotent (FR-F05-01, BR-18)', () => {
  it('đầu vào sai (số lượng khác 1) thì 400 INVALID_RESERVATION_INPUT và không đọc DB', async () => {
    const ctx = setup();

    const error = await ctx.service
      .createReservation(ME, { ...BODY, quantity: 2 })
      .catch((e) => e);

    expect(error).toBeInstanceOf(BadRequestException);
    expect(error.getResponse()).toMatchObject({
      code: 'INVALID_RESERVATION_INPUT',
      fieldErrors: { quantity: expect.any(String) },
    });
    expect(ctx.prisma.reservation.findUnique).not.toHaveBeenCalled();
    expect(ctx.prisma.$transaction).not.toHaveBeenCalled();
  });

  it('gửi lại cùng requestCode + loại vé trả đơn cũ (created=false), không mở transaction', async () => {
    const ctx = setup();
    ctx.prisma.reservation.findUnique.mockResolvedValue(detail());

    const result = await ctx.service.createReservation(ME, BODY);

    expect(result.created).toBe(false);
    expect(result.reservation.id).toBe('res_1');
    expect(ctx.prisma.reservation.findUnique.mock.calls[0][0].where).toEqual({
      attendeeId_requestCode: { attendeeId: 'u_me', requestCode: 'req-1' },
    });
    expect(ctx.prisma.$transaction).not.toHaveBeenCalled();
  });

  it('cùng requestCode nhưng khác loại vé thì 409 REQUEST_CODE_CONFLICT', async () => {
    const ctx = setup();
    ctx.prisma.reservation.findUnique.mockResolvedValue(
      detail({ ticketTypeId: 'tt_other' }),
    );

    const error = await ctx.service.createReservation(ME, BODY).catch((e) => e);

    expect(error).toBeInstanceOf(ConflictException);
    expect(error.getResponse()).toMatchObject({ code: 'REQUEST_CODE_CONFLICT' });
    expect(ctx.prisma.$transaction).not.toHaveBeenCalled();
  });

  it('trong khóa phát hiện requestCode đã có (retry đồng thời) thì trả đơn cũ, không tạo đơn/suất mới', async () => {
    const ctx = setup();
    ctx.tx.reservation.findUnique.mockResolvedValue(detail());

    const result = await ctx.service.createReservation(ME, BODY);

    expect(result.created).toBe(false);
    expect(ctx.tx.reservation.create).not.toHaveBeenCalled();
    expect(ctx.tx.allocation.update).not.toHaveBeenCalled();
  });

  it('đụng unique constraint khi tạo (P2002) thì nạp đơn thắng cuộc và trả created=false', async () => {
    const ctx = setup();
    ctx.prisma.reservation.findUnique
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce(detail());
    ctx.tx.reservation.create.mockRejectedValue(makeP2002('attendee_request'));

    const result = await ctx.service.createReservation(ME, BODY);

    expect(result.created).toBe(false);
    expect(result.reservation.id).toBe('res_1');
  });

  it('P2002 nhưng không tìm thấy đơn nào thì ném lại lỗi gốc; lỗi khác cũng được ném lại', async () => {
    const dup = setup();
    dup.tx.reservation.create.mockRejectedValue(makeP2002());
    await expect(dup.service.createReservation(ME, BODY)).rejects.toMatchObject({
      code: 'P2002',
    });

    const broken = setup();
    broken.tx.reservation.create.mockRejectedValue(new Error('db down'));
    await expect(broken.service.createReservation(ME, BODY)).rejects.toThrow(
      'db down',
    );
  });
});

describe('ReservationsService.createReservation — điều kiện bán vé (BR-14, BR-15)', () => {
  it('404 TICKET_TYPE_NOT_FOUND khi không khóa được dòng loại vé, không ghi gì', async () => {
    const ctx = setup();
    ctx.tx.$queryRaw.mockReset();
    ctx.tx.$queryRaw.mockResolvedValue([]);

    const error = await ctx.service.createReservation(ME, BODY).catch((e) => e);

    expect(error).toBeInstanceOf(NotFoundException);
    expect(error.getResponse()).toMatchObject({ code: 'TICKET_TYPE_NOT_FOUND' });
    expect(ctx.tx.reservation.create).not.toHaveBeenCalled();
    expect(ctx.tx.allocation.update).not.toHaveBeenCalled();
  });

  it.each([
    [
      'sự kiện chưa công bố',
      { event: { status: EventStatus.DRAFT, club: { status: OrganisationStatus.ACTIVE } } },
      NotFoundException,
      'EVENT_NOT_AVAILABLE',
    ],
    [
      'CLB đã bị vô hiệu hóa',
      { event: { status: EventStatus.PUBLISHED, club: { status: OrganisationStatus.DISABLED } } },
      ForbiddenException,
      'CLUB_DISABLED',
    ],
    [
      'chưa tới giờ mở bán',
      { salesStart: minutes(1) },
      ConflictException,
      'SALES_NOT_STARTED',
    ],
    [
      'đúng mốc salesEnd (đã đóng)',
      { salesEnd: NOW },
      ConflictException,
      'SALES_ENDED',
    ],
  ])('từ chối khi %s và không tạo đơn/không giữ suất', async (_label, patch, errorClass, code) => {
    const ctx = setup();
    ctx.tx.ticketType.findUnique.mockResolvedValue(ticketTypeRow(patch));

    const error = await ctx.service.createReservation(ME, BODY).catch((e) => e);

    expect(error).toBeInstanceOf(errorClass);
    expect(error.getResponse()).toMatchObject({ code });
    expect(ctx.tx.reservation.create).not.toHaveBeenCalled();
    expect(ctx.tx.allocation.update).not.toHaveBeenCalled();
  });

  it('loại vé không tồn tại sau khi khóa cũng trả EVENT_NOT_AVAILABLE', async () => {
    const ctx = setup();
    ctx.tx.ticketType.findUnique.mockResolvedValue(null);

    const error = await ctx.service.createReservation(ME, BODY).catch((e) => e);

    expect(error.getResponse()).toMatchObject({ code: 'EVENT_NOT_AVAILABLE' });
  });

  it('đạt giới hạn mỗi tài khoản thì 409 PER_ACCOUNT_LIMIT_REACHED; hold đã hết hạn và đơn EXPIRED không tính', async () => {
    const limited = setup();
    limited.tx.ticketType.findUnique.mockResolvedValue(
      ticketTypeRow({ perAccountLimit: 1 }),
    );
    limited.tx.reservation.findMany.mockResolvedValue([
      {
        id: 'r1',
        status: ReservationStatus.HOLDING,
        expiresAt: minutes(5),
        allocation: { id: 'a1' },
      },
    ]);
    const error = await limited.service
      .createReservation(ME, BODY)
      .catch((e) => e);
    expect(error).toBeInstanceOf(ConflictException);
    expect(error.getResponse()).toMatchObject({ code: 'PER_ACCOUNT_LIMIT_REACHED' });
    expect(limited.tx.reservation.create).not.toHaveBeenCalled();

    const ok = setup();
    ok.tx.ticketType.findUnique.mockResolvedValue(
      ticketTypeRow({ perAccountLimit: 1 }),
    );
    ok.tx.reservation.findMany.mockResolvedValue([
      {
        id: 'r_old',
        status: ReservationStatus.HOLDING,
        expiresAt: minutes(-1),
        allocation: { id: 'a_old' },
      },
      {
        id: 'r_exp',
        status: ReservationStatus.EXPIRED,
        expiresAt: minutes(-30),
        allocation: null,
      },
    ]);
    ok.tx.reservation.findUniqueOrThrow.mockResolvedValue(detail({ id: 'res_new' }));
    const result = await ok.service.createReservation(ME, BODY);
    expect(result.created).toBe(true);
  });

  it('hết suất khả dụng thì 409 SOLD_OUT, không tạo đơn', async () => {
    const ctx = setup();
    ctx.tx.allocation.findFirst.mockResolvedValue(null);

    const error = await ctx.service.createReservation(ME, BODY).catch((e) => e);

    expect(error).toBeInstanceOf(ConflictException);
    expect(error.getResponse()).toMatchObject({ code: 'SOLD_OUT' });
    expect(ctx.tx.reservation.create).not.toHaveBeenCalled();
    expect(ctx.tx.allocation.update).not.toHaveBeenCalled();
  });

  it('thu hồi hold quá hạn trên cùng loại vé trước khi chọn suất trống', async () => {
    const ctx = setup();
    ctx.tx.$queryRaw.mockReset();
    ctx.tx.$queryRaw
      .mockResolvedValueOnce([{ id: 'tt_1' }])
      .mockResolvedValueOnce([{ id: 'res_old1' }, { id: 'res_old2' }]);
    ctx.tx.reservation.findUniqueOrThrow.mockResolvedValue(detail({ id: 'res_new' }));

    await ctx.service.createReservation(ME, BODY);

    expect(ctx.tx.reservation.updateMany).toHaveBeenCalledWith({
      where: {
        id: { in: ['res_old1', 'res_old2'] },
        status: ReservationStatus.HOLDING,
      },
      data: { status: ReservationStatus.EXPIRED },
    });
    expect(ctx.tx.allocation.updateMany).toHaveBeenCalledWith({
      where: { ticketTypeId: 'tt_1', reservationId: { in: ['res_old1', 'res_old2'] } },
      data: { reservationId: null },
    });
  });
});

describe('ReservationsService.createReservation — thành công (FR-F05-01/03)', () => {
  it('vé có phí: tạo HOLDING 15 phút với invoiceCode, gán đúng 1 suất, không phát vé/không gửi mail', async () => {
    const onAfterLock = vi.fn().mockResolvedValue(undefined);
    const ctx = setup({ txHook: { onAfterLock } });
    ctx.tx.reservation.findUniqueOrThrow.mockResolvedValue(detail({ id: 'res_new' }));

    const result = await ctx.service.createReservation(ME, BODY);

    const data = ctx.tx.reservation.create.mock.calls[0][0].data;
    expect(data).toMatchObject({
      attendeeId: 'u_me',
      ticketTypeId: 'tt_1',
      status: ReservationStatus.HOLDING,
      priceVnd: 50000,
      requestCode: 'req-1',
      createdAt: NOW,
    });
    expect(data.invoiceCode).toContain('UEINV-');
    expect(data.expiresAt).toEqual(computeHoldExpiresAt(NOW));
    expect(ctx.tx.allocation.update).toHaveBeenCalledTimes(1);
    expect(ctx.tx.allocation.update).toHaveBeenCalledWith({
      where: { id: 'al_free' },
      data: { reservationId: 'res_new' },
    });
    expect(ctx.ticketIssuance.issueFreeTicketInTransaction).not.toHaveBeenCalled();
    expect(
      ctx.ticketIssuance.dispatchFreeTicketEmailAfterCommit,
    ).not.toHaveBeenCalled();
    expect(result.created).toBe(true);
    expect(result.reservation).toMatchObject({
      status: ReservationStatus.HOLDING,
      canCheckout: true,
      remainingSeconds: 600,
      ticket: null,
    });
    expect(onAfterLock.mock.calls.map((c) => c[0])).toEqual(['createReservation']);
  });

  it('vé miễn phí: tạo ISSUED, phát vé trong cùng transaction, gửi mail chỉ sau commit', async () => {
    const onAfterLock = vi.fn().mockResolvedValue(undefined);
    const ctx = setup({ txHook: { onAfterLock } });
    ctx.tx.ticketType.findUnique.mockResolvedValue(ticketTypeRow({ priceVnd: 0 }));
    ctx.tx.reservation.findUniqueOrThrow.mockResolvedValue(
      detail({
        id: 'res_new',
        priceVnd: 0,
        status: ReservationStatus.ISSUED,
        invoiceCode: null,
        expiresAt: null,
        ticket: { id: 'tkt_free', issuedAt: NOW },
      }),
    );

    const result = await ctx.service.createReservation(ME, BODY);

    const data = ctx.tx.reservation.create.mock.calls[0][0].data;
    expect(data).toMatchObject({
      status: ReservationStatus.ISSUED,
      priceVnd: 0,
      invoiceCode: null,
      expiresAt: null,
    });
    expect(ctx.ticketIssuance.issueFreeTicketInTransaction).toHaveBeenCalledWith(
      ctx.tx,
      {
        reservationId: 'res_new',
        eventId: 'evt_1',
        ticketTypeId: 'tt_1',
        issuedAt: NOW,
      },
    );
    expect(onAfterLock.mock.calls.map((c) => c[0])).toEqual([
      'createReservation',
      'beforeFreeCommit',
    ]);
    expect(result.reservation.ticket).toEqual({
      id: 'tkt_free',
      issuedAt: NOW.toISOString(),
      qrToken: 'signed-qr',
    });
    const dispatch = ctx.ticketIssuance.dispatchFreeTicketEmailAfterCommit;
    expect(dispatch).toHaveBeenCalledTimes(1);
    expect(dispatch).toHaveBeenCalledWith('tkt_free');
    expect(dispatch.mock.invocationCallOrder[0]).toBeGreaterThan(
      ctx.prisma.$transaction.mock.invocationCallOrder[0],
    );
  });

  it('vé miễn phí lỗi khi phát vé thì lỗi lan ra caller và KHÔNG gửi mail (rollback do DB, xem E2E)', async () => {
    const ctx = setup();
    ctx.tx.ticketType.findUnique.mockResolvedValue(ticketTypeRow({ priceVnd: 0 }));
    ctx.ticketIssuance.issueFreeTicketInTransaction.mockRejectedValue(
      new Error('ticket insert failed'),
    );

    await expect(ctx.service.createReservation(ME, BODY)).rejects.toThrow(
      'ticket insert failed',
    );
    expect(
      ctx.ticketIssuance.dispatchFreeTicketEmailAfterCommit,
    ).not.toHaveBeenCalled();
  });
});

describe('ReservationsService — đọc đơn và trạng thái hiệu lực (FR-F05-02, BR-18, BR-20)', () => {
  it('listMyReservations chỉ lấy đơn của user và trả serverNow', async () => {
    const ctx = setup();
    ctx.prisma.reservation.findMany.mockResolvedValue([detail()]);

    const result = await ctx.service.listMyReservations(ME);

    expect(ctx.prisma.reservation.findMany.mock.calls[0][0].where).toEqual({
      attendeeId: 'u_me',
    });
    expect(result.serverNow).toBe(NOW.toISOString());
    expect(result.reservations).toHaveLength(1);
  });

  it('getReservation: 404 khi không có, 403 khi đơn của người khác (không lộ nội dung)', async () => {
    const missing = setup();
    const notFound = await missing.service
      .getReservation(ME, 'nope')
      .catch((e) => e);
    expect(notFound).toBeInstanceOf(NotFoundException);
    expect(notFound.getResponse()).toMatchObject({ code: 'RESERVATION_NOT_FOUND' });

    const other = setup();
    other.prisma.reservation.findUnique.mockResolvedValue(
      detail({ attendeeId: 'u_other' }),
    );
    const forbidden = await other.service
      .getReservation(ME, 'res_1')
      .catch((e) => e);
    expect(forbidden).toBeInstanceOf(ForbiddenException);
    expect(forbidden.getResponse()).toMatchObject({ code: 'RESERVATION_FORBIDDEN' });
  });

  it('HOLDING đã quá hạn hiển thị EXPIRED, không cho checkout, nhưng persistedStatus giữ nguyên', async () => {
    const ctx = setup();
    ctx.prisma.reservation.findUnique.mockResolvedValue(
      detail({ expiresAt: minutes(-1) }),
    );

    const dto = await ctx.service.getReservation(ME, 'res_1');

    expect(dto).toMatchObject({
      status: ReservationStatus.EXPIRED,
      persistedStatus: ReservationStatus.HOLDING,
      canCheckout: false,
      remainingSeconds: 0,
    });
  });

  it('đơn ISSUED trả vé kèm QR đã ký theo đúng ticketId + eventId', async () => {
    const ctx = setup();
    ctx.prisma.reservation.findUnique.mockResolvedValue(
      detail({
        status: ReservationStatus.ISSUED,
        expiresAt: null,
        ticket: { id: 'tkt_1', issuedAt: NOW },
      }),
    );

    const dto = await ctx.service.getReservation(ME, 'res_1');

    expect(dto.ticket).toEqual({
      id: 'tkt_1',
      issuedAt: NOW.toISOString(),
      qrToken: 'signed-qr',
    });
    expect(ctx.ticketIssuance.buildSignedQrToken).toHaveBeenCalledWith(
      'tkt_1',
      'evt_1',
    );
  });

  it('CONFIRMED đang chờ bằng chứng BR-20: status PENDING_COMMIT_EVIDENCE, không checkout, không có vé', async () => {
    const ctx = setup();
    ctx.prisma.reservation.findUnique.mockResolvedValue(
      detail({
        status: ReservationStatus.CONFIRMED,
        confirmingPaymentReceipt: {
          id: 'rcpt_1',
          evidence: { rule: 'R11_PENDING_COMMIT_TIME_EVIDENCE' },
          externalRefund: null,
        },
      }),
    );

    const dto = await ctx.service.getReservation(ME, 'res_1');

    expect(dto).toMatchObject({
      status: 'PENDING_COMMIT_EVIDENCE',
      persistedStatus: ReservationStatus.CONFIRMED,
      isPendingCommitEvidence: true,
      canCheckout: false,
      remainingSeconds: 0,
      ticket: null,
    });
  });

  it('CONFIRMED đã hoàn tiền ngoài hệ thống: isRefundReleased và không còn pending evidence', async () => {
    const ctx = setup();
    ctx.prisma.reservation.findUnique.mockResolvedValue(
      detail({
        status: ReservationStatus.CONFIRMED,
        allocation: null,
        confirmingPaymentReceipt: {
          id: 'rcpt_1',
          evidence: { rule: 'R11_PENDING_COMMIT_TIME_EVIDENCE' },
          externalRefund: { id: 'ref_1' },
        },
      }),
    );

    const dto = await ctx.service.getReservation(ME, 'res_1');

    expect(dto).toMatchObject({
      isRefundReleased: true,
      isPendingCommitEvidence: false,
      hasAllocation: false,
    });
  });
});

describe('ReservationsService.prepareCheckout (FR-F05-04)', () => {
  it('404/403 và đơn miễn phí không có checkout', async () => {
    const missing = setup();
    await expect(missing.service.prepareCheckout(ME, 'nope')).rejects.toBeInstanceOf(
      NotFoundException,
    );

    const other = setup();
    other.prisma.reservation.findUnique.mockResolvedValue(
      detail({ attendeeId: 'u_other' }),
    );
    await expect(other.service.prepareCheckout(ME, 'res_1')).rejects.toBeInstanceOf(
      ForbiddenException,
    );
    expect(other.paymentProvider.prepareCheckout).not.toHaveBeenCalled();

    const free = setup();
    free.prisma.reservation.findUnique.mockResolvedValue(detail({ priceVnd: 0 }));
    const error = await free.service.prepareCheckout(ME, 'res_1').catch((e) => e);
    expect(error).toBeInstanceOf(ConflictException);
    expect(error.getResponse()).toMatchObject({ code: 'FREE_RESERVATION_NO_CHECKOUT' });
    expect(free.paymentProvider.prepareCheckout).not.toHaveBeenCalled();
  });

  it('đơn đã có biên nhận chờ đối soát BR-20 thì không mở lại cổng thanh toán', async () => {
    const ctx = setup();
    ctx.prisma.reservation.findUnique.mockResolvedValue(
      detail({
        status: ReservationStatus.CONFIRMED,
        confirmingPaymentReceipt: {
          id: 'rcpt_1',
          evidence: { rule: 'R11_CONFIRMING' },
          externalRefund: null,
        },
      }),
    );

    const error = await ctx.service.prepareCheckout(ME, 'res_1').catch((e) => e);

    expect(error).toBeInstanceOf(ConflictException);
    expect(error.getResponse()).toMatchObject({
      code: 'RESERVATION_PENDING_COMMIT_EVIDENCE',
    });
    expect(ctx.paymentProvider.prepareCheckout).not.toHaveBeenCalled();
  });

  it('hold quá hạn và thực sự hết hạn thì 409 RESERVATION_EXPIRED, không tạo checkout', async () => {
    const ctx = setup();
    ctx.prisma.reservation.findUnique.mockResolvedValue(
      detail({ expiresAt: minutes(-1) }),
    );
    const expire = vi.spyOn(ctx.service, 'expireSingleReservation').mockResolvedValue({
      reservationId: 'res_1',
      expired: true,
      releasedAllocationCount: 1,
    });

    const error = await ctx.service.prepareCheckout(ME, 'res_1').catch((e) => e);

    expect(expire).toHaveBeenCalledWith('res_1');
    expect(error.getResponse()).toMatchObject({ code: 'RESERVATION_EXPIRED' });
    expect(ctx.paymentProvider.prepareCheckout).not.toHaveBeenCalled();
  });

  it('hold quá hạn nhưng IPN thắng khóa (đã CONFIRMED) thì RESERVATION_NOT_PAYABLE; nếu vẫn EXPIRED/mất thì RESERVATION_EXPIRED', async () => {
    const won = setup();
    won.prisma.reservation.findUnique
      .mockResolvedValueOnce(detail({ expiresAt: minutes(-1) }))
      .mockResolvedValueOnce({ status: ReservationStatus.CONFIRMED });
    vi.spyOn(won.service, 'expireSingleReservation').mockResolvedValue({
      reservationId: 'res_1',
      expired: false,
      releasedAllocationCount: 0,
    });
    const wonError = await won.service.prepareCheckout(ME, 'res_1').catch((e) => e);
    expect(wonError.getResponse()).toMatchObject({ code: 'RESERVATION_NOT_PAYABLE' });

    const gone = setup();
    gone.prisma.reservation.findUnique
      .mockResolvedValueOnce(detail({ expiresAt: minutes(-1) }))
      .mockResolvedValueOnce(null);
    vi.spyOn(gone.service, 'expireSingleReservation').mockResolvedValue({
      reservationId: 'res_1',
      expired: false,
      releasedAllocationCount: 0,
    });
    const goneError = await gone.service.prepareCheckout(ME, 'res_1').catch((e) => e);
    expect(goneError.getResponse()).toMatchObject({ code: 'RESERVATION_EXPIRED' });
    expect(won.paymentProvider.prepareCheckout).not.toHaveBeenCalled();
    expect(gone.paymentProvider.prepareCheckout).not.toHaveBeenCalled();
  });

  it.each([
    ['đơn không còn HOLDING', { status: ReservationStatus.ISSUED, expiresAt: null }],
    ['đơn thiếu invoiceCode', { invoiceCode: null }],
  ])('409 RESERVATION_NOT_PAYABLE khi %s', async (_label, patch) => {
    const ctx = setup();
    ctx.prisma.reservation.findUnique.mockResolvedValue(detail(patch));

    const error = await ctx.service.prepareCheckout(ME, 'res_1').catch((e) => e);

    expect(error).toBeInstanceOf(ConflictException);
    expect(error.getResponse()).toMatchObject({ code: 'RESERVATION_NOT_PAYABLE' });
    expect(ctx.paymentProvider.prepareCheckout).not.toHaveBeenCalled();
  });

  it('thành công: dùng lại invoiceCode và giá đã khóa, không tạo hóa đơn mới; bỏ dấu / cuối của WEB_ORIGIN', async () => {
    const ctx = setup({ env: { WEB_ORIGIN: 'https://web.example.test/' } });
    ctx.prisma.reservation.findUnique.mockResolvedValue(detail());

    const result = await ctx.service.prepareCheckout(ME, 'res_1');

    expect(ctx.paymentProvider.prepareCheckout).toHaveBeenCalledTimes(1);
    expect(ctx.paymentProvider.prepareCheckout).toHaveBeenCalledWith({
      reservationId: 'res_1',
      invoiceCode: 'UEINV-TEST',
      amountVnd: 50000,
      eventTitle: 'Demo Event',
      ticketTypeName: 'Standard',
      expiresAt: minutes(10),
      returnBaseUrl: 'https://web.example.test',
    });
    expect(result.checkout).toEqual({ provider: 'SEPAY' });
    expect(result.reservation.invoiceCode).toBe('UEINV-TEST');
    expect(ctx.tx.reservation.create).not.toHaveBeenCalled();
  });

  it('WEB_ORIGIN mặc định là http://localhost:3000', async () => {
    const ctx = setup();
    ctx.prisma.reservation.findUnique.mockResolvedValue(detail());

    await ctx.service.prepareCheckout(ME, 'res_1');

    expect(
      ctx.paymentProvider.prepareCheckout.mock.calls[0][0].returnBaseUrl,
    ).toBe('http://localhost:3000');
  });
});

describe('ReservationsService.expireSingleReservation — nhả suất tối đa một lần (FR-F05-02, TC-F05-02)', () => {
  const expiredRow = (overrides: Record<string, unknown> = {}) => ({
    id: 'res_1',
    status: ReservationStatus.HOLDING,
    expiresAt: minutes(-1),
    allocation: { id: 'al_1' },
    ...overrides,
  });

  it('không khóa được dòng thì không làm gì', async () => {
    const ctx = setup();
    ctx.tx.$queryRaw.mockReset();
    ctx.tx.$queryRaw.mockResolvedValue([]);

    const result = await ctx.service.expireSingleReservation('res_1');

    expect(result).toEqual({
      reservationId: 'res_1',
      expired: false,
      releasedAllocationCount: 0,
    });
    expect(ctx.tx.reservation.findUnique).not.toHaveBeenCalled();
    expect(ctx.tx.reservation.update).not.toHaveBeenCalled();
    expect(ctx.tx.allocation.updateMany).not.toHaveBeenCalled();
  });

  it('hold quá hạn: chuyển EXPIRED và nhả đúng suất của đơn đó, gọi hook sau khóa', async () => {
    const onAfterLock = vi.fn().mockResolvedValue(undefined);
    const ctx = setup({ txHook: { onAfterLock } });
    ctx.tx.$queryRaw.mockReset();
    ctx.tx.$queryRaw.mockResolvedValue([{ id: 'res_1' }]);
    ctx.tx.reservation.findUnique.mockResolvedValue(expiredRow());

    const result = await ctx.service.expireSingleReservation('res_1');

    expect(result).toEqual({
      reservationId: 'res_1',
      expired: true,
      releasedAllocationCount: 1,
    });
    expect(ctx.tx.reservation.update).toHaveBeenCalledWith({
      where: { id: 'res_1' },
      data: { status: ReservationStatus.EXPIRED },
    });
    expect(ctx.tx.allocation.updateMany).toHaveBeenCalledWith({
      where: { reservationId: 'res_1' },
      data: { reservationId: null },
    });
    expect(onAfterLock).toHaveBeenCalledWith('expireReservation', 'res_1', ctx.tx);
  });

  it('chạy lần hai trên đơn đã EXPIRED thì không đổi gì và không nhả thêm suất nào', async () => {
    const ctx = setup();
    ctx.tx.$queryRaw.mockReset();
    ctx.tx.$queryRaw.mockResolvedValue([{ id: 'res_1' }]);
    ctx.tx.reservation.findUnique
      .mockResolvedValueOnce(expiredRow())
      .mockResolvedValueOnce(
        expiredRow({ status: ReservationStatus.EXPIRED, allocation: null }),
      );

    const first = await ctx.service.expireSingleReservation('res_1');
    const second = await ctx.service.expireSingleReservation('res_1');

    expect(first.expired).toBe(true);
    expect(second).toEqual({
      reservationId: 'res_1',
      expired: false,
      releasedAllocationCount: 0,
    });
    expect(ctx.tx.reservation.update).toHaveBeenCalledTimes(1);
    expect(ctx.tx.allocation.updateMany).toHaveBeenCalledTimes(1);
  });

  it.each([
    ['đơn CONFIRMED trước hạn (giữ suất)', expiredRow({ status: ReservationStatus.CONFIRMED })],
    ['đơn ISSUED', expiredRow({ status: ReservationStatus.ISSUED })],
    ['hold chưa tới hạn', expiredRow({ expiresAt: minutes(5) })],
    ['đơn đã bị xóa sau khi khóa', null],
  ])('%s thì không hết hạn và không nhả suất', async (_label, row) => {
    const ctx = setup();
    ctx.tx.$queryRaw.mockReset();
    ctx.tx.$queryRaw.mockResolvedValue([{ id: 'res_1' }]);
    ctx.tx.reservation.findUnique.mockResolvedValue(row);

    const result = await ctx.service.expireSingleReservation('res_1');

    expect(result).toEqual({
      reservationId: 'res_1',
      expired: false,
      releasedAllocationCount: 0,
    });
    expect(ctx.tx.reservation.update).not.toHaveBeenCalled();
    expect(ctx.tx.allocation.updateMany).not.toHaveBeenCalled();
  });

  it('hold đúng mốc expiresAt (<= now) đã được coi là hết hạn (BR-18, BR-20)', async () => {
    const ctx = setup();
    ctx.tx.$queryRaw.mockReset();
    ctx.tx.$queryRaw.mockResolvedValue([{ id: 'res_1' }]);
    ctx.tx.reservation.findUnique.mockResolvedValue(expiredRow({ expiresAt: NOW }));

    const result = await ctx.service.expireSingleReservation('res_1');

    expect(result.expired).toBe(true);
    expect(ctx.tx.allocation.updateMany).toHaveBeenCalledTimes(1);
  });
});

describe('ReservationsService.expireDueReservations / runScheduledExpirySweep (FR-F05-02, BR-18)', () => {
  it('chỉ quét HOLDING đã tới hạn theo giờ server, giới hạn mặc định 100, tổng hợp kết quả từng đơn', async () => {
    const ctx = setup();
    ctx.prisma.reservation.findMany.mockResolvedValue([
      { id: 'r1' },
      { id: 'r2' },
      { id: 'r3' },
    ]);
    const expire = vi
      .spyOn(ctx.service, 'expireSingleReservation')
      .mockResolvedValueOnce({ reservationId: 'r1', expired: true, releasedAllocationCount: 1 })
      .mockResolvedValueOnce({ reservationId: 'r2', expired: false, releasedAllocationCount: 0 })
      .mockResolvedValueOnce({ reservationId: 'r3', expired: true, releasedAllocationCount: 1 });

    const result = await ctx.service.expireDueReservations();

    expect(ctx.prisma.reservation.findMany.mock.calls[0][0]).toMatchObject({
      where: { status: ReservationStatus.HOLDING, expiresAt: { lte: NOW } },
      orderBy: { expiresAt: 'asc' },
      take: 100,
    });
    expect(expire.mock.calls.map((c) => c[0])).toEqual(['r1', 'r2', 'r3']);
    expect(result).toEqual({
      checkedCount: 3,
      expiredCount: 2,
      releasedAllocationCount: 2,
    });
  });

  it('tôn trọng tham số limit', async () => {
    const ctx = setup();

    await ctx.service.expireDueReservations(5);

    expect(ctx.prisma.reservation.findMany.mock.calls[0][0].take).toBe(5);
  });

  it('sweep gộp kết quả primary và demo run đang hoạt động', async () => {
    const withActiveRun = vi.fn(async (fn: () => Promise<unknown>) => fn());
    const ctx = setup({ demo: { withActiveRun } });
    vi.spyOn(ctx.service, 'expireDueReservations')
      .mockResolvedValueOnce({ checkedCount: 2, expiredCount: 1, releasedAllocationCount: 1 })
      .mockResolvedValueOnce({ checkedCount: 3, expiredCount: 2, releasedAllocationCount: 2 });

    const result = await ctx.service.runScheduledExpirySweep();

    expect(withActiveRun).toHaveBeenCalledTimes(1);
    expect(result).toEqual({
      skipped: false,
      checkedCount: 5,
      expiredCount: 3,
      releasedAllocationCount: 3,
    });
  });

  it('không có demo run đang hoạt động thì chỉ tính primary', async () => {
    const ctx = setup();
    vi.spyOn(ctx.service, 'expireDueReservations').mockResolvedValue({
      checkedCount: 2,
      expiredCount: 1,
      releasedAllocationCount: 1,
    });

    const result = await ctx.service.runScheduledExpirySweep();

    expect(result).toEqual({
      skipped: false,
      checkedCount: 2,
      expiredCount: 1,
      releasedAllocationCount: 1,
    });
  });

  it('lỗi trong sweep được nuốt và cảnh báo, kết quả 0, và cờ chạy được giải phóng cho lần sau', async () => {
    const ctx = setup();
    const warn = vi.spyOn(Logger.prototype, 'warn').mockImplementation(() => {});
    const expire = vi
      .spyOn(ctx.service, 'expireDueReservations')
      .mockRejectedValueOnce(new Error('db unavailable'))
      .mockResolvedValue({ checkedCount: 1, expiredCount: 1, releasedAllocationCount: 1 });

    const failed = await ctx.service.runScheduledExpirySweep();
    const next = await ctx.service.runScheduledExpirySweep();

    expect(failed).toEqual({
      skipped: false,
      checkedCount: 0,
      expiredCount: 0,
      releasedAllocationCount: 0,
    });
    expect(warn).toHaveBeenCalledTimes(1);
    expect(String(warn.mock.calls[0][0])).toContain('db unavailable');
    expect(next.skipped).toBe(false);
    expect(next.expiredCount).toBe(1);
    // Lần 1 lỗi ngay ở primary (không tới demo); lần 2 chỉ chạy primary vì demo không có run hoạt động.
    expect(expire).toHaveBeenCalledTimes(2);
  });

  it('lỗi không phải Error vẫn được ghi cảnh báo dạng chuỗi', async () => {
    const ctx = setup();
    const warn = vi.spyOn(Logger.prototype, 'warn').mockImplementation(() => {});
    vi.spyOn(ctx.service, 'expireDueReservations').mockRejectedValue('weird');

    await ctx.service.runScheduledExpirySweep();

    expect(String(warn.mock.calls[0][0])).toContain('weird');
  });
});

describe('ReservationsService.onModuleInit — cấu hình chu kỳ worker', () => {
  it.each([
    ['không phải số', 'abc'],
    ['nhỏ hơn mức tối thiểu 1000 ms', '500'],
  ])('interval %s thì dùng mặc định 30 giây', async (_label, interval) => {
    vi.useFakeTimers();
    const ctx = setup({
      env: {
        RESERVATION_EXPIRY_WORKER_ENABLED: 'true',
        RESERVATION_EXPIRY_INTERVAL_MS: interval,
      },
    });
    const sweep = vi
      .spyOn(ctx.service, 'expireDueReservations')
      .mockResolvedValue({ checkedCount: 0, expiredCount: 0, releasedAllocationCount: 0 });

    ctx.service.onModuleInit();
    await vi.advanceTimersByTimeAsync(29_999);
    expect(sweep).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(sweep).toHaveBeenCalledTimes(1);

    ctx.service.onModuleDestroy();
  });

  it('RESERVATION_EXPIRY_WORKER_ENABLED=false thì không lên lịch dù là môi trường nào', async () => {
    vi.useFakeTimers();
    const ctx = setup({ env: { RESERVATION_EXPIRY_WORKER_ENABLED: 'false' } });
    const sweep = vi.spyOn(ctx.service, 'expireDueReservations');

    ctx.service.onModuleInit();
    await vi.advanceTimersByTimeAsync(120_000);

    expect(sweep).not.toHaveBeenCalled();
    ctx.service.onModuleDestroy();
  });
});
