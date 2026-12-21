import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  BadRequestException,
  ForbiddenException,
  HttpException,
  Logger,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import {
  ReservationStatus,
  Role,
  ScopeType,
  UserStatus,
} from '../../generated/prisma/client.js';
import type { SessionRequest } from '../auth/session.service.js';
import type { PrismaService } from '../prisma.service.js';
import type { TxHook } from '../events/tx-hook.js';
import { AttendanceService } from './attendance.service.js';
import { verifyF07TicketQrToken } from './attendance.rules.js';
import {
  makeClock,
  makeConfig,
  makeQrService,
  TEST_QR_SECRET,
} from '../testing/service-test-kit-spec.js';

/**
 * Unit test cho AttendanceService (FR-F07-01..04, BR-21, DT-F07-01/02).
 * Prisma/Clock được mock ở biên. Mock `$transaction` chỉ chạy callback: KHÔNG chứng minh
 * khóa `tickets FOR UPDATE`, quét đồng thời hay rollback. Phần đó do
 * `test/f07-attendance.e2e-spec.ts` (PostgreSQL) đảm nhiệm.
 */

type SessionUser = NonNullable<SessionRequest['sessionUser']>;
const CHECKER = { id: 'chk_1' } as unknown as SessionUser;
const NOW = new Date('2026-12-25T10:30:00.000Z');
const EVENT_ID = 'evt_1';

function setup(
  options: {
    env?: Record<string, string | undefined>;
    clock?: Date;
    assigned?: boolean;
    txHook?: TxHook;
  } = {},
) {
  const tx = {
    $queryRaw: vi.fn().mockResolvedValue([{ id: 'tkt_1' }]),
    ticket: { findUnique: vi.fn() },
    attendanceRecord: {
      create: vi.fn().mockResolvedValue({}),
      update: vi.fn().mockResolvedValue({}),
    },
  };
  const prisma = {
    $transaction: vi.fn(async (fn: (t: typeof tx) => unknown) => fn(tx)),
    $queryRaw: vi.fn().mockResolvedValue([]),
    roleAssignment: {
      findFirst: vi
        .fn()
        .mockResolvedValue(options.assigned === false ? null : { id: 'ra_1' }),
      findMany: vi.fn().mockResolvedValue([]),
    },
    event: { findMany: vi.fn().mockResolvedValue([]) },
    ticket: { findUnique: vi.fn() },
  };
  const service = new AttendanceService(
    prisma as unknown as PrismaService,
    makeConfig({ TICKET_QR_SECRET: TEST_QR_SECRET, ...options.env }),
    makeClock(options.clock ?? NOW),
    options.txHook,
  );
  return { service, tx, prisma };
}

function ticketRow(
  attendance: {
    ticketId?: string;
    checkedInAt: Date | null;
    checkedOutAt: Date | null;
  } | null,
  overrides: Record<string, unknown> = {},
) {
  return {
    id: 'tkt_1',
    reservation: {
      status: ReservationStatus.ISSUED,
      ticketType: { eventId: EVENT_ID },
    },
    attendance,
    ...overrides,
  };
}

const CHECKED_IN_AT = new Date('2026-12-25T10:00:00.000Z');
const CHECKED_OUT_AT = new Date('2026-12-25T10:20:00.000Z');

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
});

describe('AttendanceService — quyền Checker theo sự kiện (FR-F07-01, TC-F07-04)', () => {
  it('truy vấn quyền đòi hỏi CHECKER EVENT còn hiệu lực, chưa thu hồi, tài khoản ACTIVE đã xác minh email và không phải slot demo', async () => {
    const ctx = setup();
    ctx.tx.ticket.findUnique.mockResolvedValue(ticketRow(null));

    await ctx.service.scanTicket(CHECKER, EVENT_ID, {
      operation: 'CHECK_IN',
      qrPayload: ctx.service.signTicketQr('tkt_1', EVENT_ID),
    });

    expect(ctx.prisma.roleAssignment.findFirst.mock.calls[0][0].where).toEqual({
      userId: 'chk_1',
      role: Role.CHECKER,
      scopeType: ScopeType.EVENT,
      scopeId: EVENT_ID,
      revokedAt: null,
      user: {
        status: UserStatus.ACTIVE,
        emailVerifiedAt: { not: null },
        demoSlot: null,
      },
    });
  });

  const deniedCalls: Array<[string, (s: AttendanceService) => Promise<unknown>]> = [
    [
      'scanTicket',
      (s) =>
        s.scanTicket(CHECKER, EVENT_ID, { operation: 'CHECK_IN', qrPayload: 'x' }),
    ],
    [
      'reconcileTicketStatus',
      (s) => s.reconcileTicketStatus(CHECKER, EVENT_ID, { qrPayload: 'x' }),
    ],
    ['getScannerEvent', (s) => s.getScannerEvent(CHECKER, EVENT_ID)],
  ];

  it.each(deniedCalls)('%s: Checker bị thu hồi/không được giao thì 403 CHECKER_NOT_ASSIGNED, không đọc/ghi vé', async (_name, call) => {
    const ctx = setup({ assigned: false });

    const error = await call(ctx.service).then(
      () => undefined,
      (e: unknown) => e,
    );

    // Thất bại nếu không có exception, hoặc exception không phải ForbiddenException.
    expect(error).toBeInstanceOf(ForbiddenException);
    if (!(error instanceof HttpException)) {
      throw new Error('Expected a ForbiddenException (HttpException)');
    }
    expect(error.getResponse()).toMatchObject({ code: 'CHECKER_NOT_ASSIGNED' });
    expect(ctx.prisma.$transaction).not.toHaveBeenCalled();
    expect(ctx.prisma.ticket.findUnique).not.toHaveBeenCalled();
    expect(ctx.prisma.event.findMany).not.toHaveBeenCalled();
    expect(ctx.tx.attendanceRecord.create).not.toHaveBeenCalled();
    expect(ctx.tx.attendanceRecord.update).not.toHaveBeenCalled();
  });
});

describe('AttendanceService.scanTicket — từ chối trước khi ghi (DT-F07-01)', () => {
  it('đầu vào sai thì 400 INVALID_SCAN_INPUT kèm fieldErrors, không mở transaction', async () => {
    const ctx = setup();

    const error = await ctx.service
      .scanTicket(CHECKER, EVENT_ID, { operation: 'WALK_IN', qrPayload: '' })
      .catch((e) => e);

    expect(error).toBeInstanceOf(BadRequestException);
    expect(error.getResponse()).toMatchObject({
      code: 'INVALID_SCAN_INPUT',
      fieldErrors: {
        operation: expect.any(String),
        qrPayload: expect.any(String),
      },
    });
    expect(ctx.prisma.$transaction).not.toHaveBeenCalled();
  });

  it('chữ ký QR sai: INVALID_QR_SIGNATURE, không mở transaction, giữ scanId của client và sinh trace id', async () => {
    const ctx = setup();
    const valid = ctx.service.signTicketQr('tkt_1', EVENT_ID);
    const forged = `${valid.slice(0, -2)}xx`;

    const result = await ctx.service.scanTicket(CHECKER, EVENT_ID, {
      operation: 'CHECK_IN',
      qrPayload: forged,
      scanId: ' client-scan-1 ',
    });

    expect(result).toMatchObject({
      scanId: 'client-scan-1',
      eventId: EVENT_ID,
      ticketId: null,
      operation: 'CHECK_IN',
      outcome: 'INVALID',
      reason: 'INVALID_QR_SIGNATURE',
      state: null,
      recordedAt: null,
      serverNow: NOW.toISOString(),
    });
    expect(result.serverTraceId).toMatch(/^trc_/);
    expect(ctx.prisma.$transaction).not.toHaveBeenCalled();
  });

  it('QR ký bằng secret khác bị từ chối; không có scanId thì server sinh scan_*', async () => {
    const ctx = setup();
    const foreign = makeQrService('another-secret').sign('tkt_1', EVENT_ID);

    const result = await ctx.service.scanTicket(CHECKER, EVENT_ID, {
      operation: 'CHECK_OUT',
      qrPayload: foreign,
    });

    expect(result.reason).toBe('INVALID_QR_SIGNATURE');
    expect(result.scanId).toMatch(/^scan_/);
    expect(ctx.prisma.$transaction).not.toHaveBeenCalled();
  });

  it('chữ ký đúng nhưng vé không tồn tại: TICKET_NOT_FOUND, không đọc/ghi attendance', async () => {
    const ctx = setup();
    ctx.tx.$queryRaw.mockResolvedValue([]);

    const result = await ctx.service.scanTicket(CHECKER, EVENT_ID, {
      operation: 'CHECK_IN',
      qrPayload: ctx.service.signTicketQr('tkt_ghost', EVENT_ID),
    });

    expect(result).toMatchObject({
      outcome: 'INVALID',
      reason: 'TICKET_NOT_FOUND',
      ticketId: 'tkt_ghost',
    });
    expect(ctx.tx.ticket.findUnique).not.toHaveBeenCalled();
    expect(ctx.tx.attendanceRecord.create).not.toHaveBeenCalled();
    expect(ctx.tx.attendanceRecord.update).not.toHaveBeenCalled();
  });

  it.each([
    ['đơn chưa ở trạng thái ISSUED', ticketRow(null, {
      reservation: {
        status: ReservationStatus.CONFIRMED,
        ticketType: { eventId: EVENT_ID },
      },
    })],
    ['bản ghi vé biến mất sau khi khóa', null],
  ])('TICKET_NOT_FOUND khi %s', async (_label, row) => {
    const ctx = setup();
    ctx.tx.ticket.findUnique.mockResolvedValue(row);

    const result = await ctx.service.scanTicket(CHECKER, EVENT_ID, {
      operation: 'CHECK_IN',
      qrPayload: ctx.service.signTicketQr('tkt_1', EVENT_ID),
    });

    expect(result.reason).toBe('TICKET_NOT_FOUND');
    expect(result.outcome).toBe('INVALID');
    expect(ctx.tx.attendanceRecord.create).not.toHaveBeenCalled();
    expect(ctx.tx.attendanceRecord.update).not.toHaveBeenCalled();
  });

  it.each([
    [
      'vé thuộc sự kiện khác (theo dữ liệu DB)',
      ticketRow(null, {
        reservation: {
          status: ReservationStatus.ISSUED,
          ticketType: { eventId: 'evt_other' },
        },
      }),
      EVENT_ID,
    ],
    ['QR ký cho sự kiện khác dù vé thuộc sự kiện này', ticketRow(null), 'evt_other'],
  ])('WRONG_EVENT khi %s, không ghi attendance', async (_label, row, qrEventId) => {
    const ctx = setup();
    ctx.tx.ticket.findUnique.mockResolvedValue(row);

    const result = await ctx.service.scanTicket(CHECKER, EVENT_ID, {
      operation: 'CHECK_IN',
      qrPayload: ctx.service.signTicketQr('tkt_1', qrEventId),
    });

    expect(result).toMatchObject({
      outcome: 'INVALID',
      reason: 'WRONG_EVENT',
      ticketId: 'tkt_1',
      state: null,
    });
    expect(ctx.tx.attendanceRecord.create).not.toHaveBeenCalled();
    expect(ctx.tx.attendanceRecord.update).not.toHaveBeenCalled();
  });
});

describe('AttendanceService.scanTicket — vòng đời một chiều NOT_CHECKED_IN → CHECKED_IN → CHECKED_OUT (BR-21)', () => {
  const scan = (
    ctx: ReturnType<typeof setup>,
    operation: 'CHECK_IN' | 'CHECK_OUT',
  ) =>
    ctx.service.scanTicket(CHECKER, EVENT_ID, {
      operation,
      qrPayload: ctx.service.signTicketQr('tkt_1', EVENT_ID),
    });

  it('check-in lần đầu (chưa có attendance): tạo đúng một bản ghi với thời điểm server', async () => {
    const onAfterLock = vi.fn().mockResolvedValue(undefined);
    const ctx = setup({ txHook: { onAfterLock } });
    ctx.tx.ticket.findUnique.mockResolvedValue(ticketRow(null));

    const result = await scan(ctx, 'CHECK_IN');

    expect(result).toMatchObject({
      outcome: 'VALID',
      reason: 'CHECKED_IN_OK',
      state: 'CHECKED_IN',
      ticketId: 'tkt_1',
      recordedAt: NOW.toISOString(),
      checkedInAt: NOW.toISOString(),
      checkedOutAt: null,
    });
    expect(ctx.tx.attendanceRecord.create).toHaveBeenCalledTimes(1);
    expect(ctx.tx.attendanceRecord.create).toHaveBeenCalledWith({
      data: { ticketId: 'tkt_1', checkedInAt: NOW, checkedOutAt: null },
    });
    expect(ctx.tx.attendanceRecord.update).not.toHaveBeenCalled();
    expect(onAfterLock.mock.calls.map((c) => c[0])).toEqual([
      'scanTicket',
      'beforeScanCommit',
    ]);
    expect(ctx.tx.$queryRaw).toHaveBeenCalledTimes(1); // khóa dòng vé
  });

  it('check-in trên dòng attendance rỗng (fixture tương thích) thì cập nhật chứ không tạo mới', async () => {
    const ctx = setup();
    ctx.tx.ticket.findUnique.mockResolvedValue(
      ticketRow({ ticketId: 'tkt_1', checkedInAt: null, checkedOutAt: null }),
    );

    const result = await scan(ctx, 'CHECK_IN');

    expect(result.reason).toBe('CHECKED_IN_OK');
    expect(ctx.tx.attendanceRecord.create).not.toHaveBeenCalled();
    expect(ctx.tx.attendanceRecord.update).toHaveBeenCalledWith({
      where: { ticketId: 'tkt_1' },
      data: { checkedInAt: NOW },
    });
  });

  it('quét check-in lặp: ALREADY_USED/ALREADY_CHECKED_IN, giữ nguyên giờ cũ, không ghi gì', async () => {
    const onAfterLock = vi.fn().mockResolvedValue(undefined);
    const ctx = setup({ txHook: { onAfterLock } });
    ctx.tx.ticket.findUnique.mockResolvedValue(
      ticketRow({ checkedInAt: CHECKED_IN_AT, checkedOutAt: null }),
    );

    const result = await scan(ctx, 'CHECK_IN');

    expect(result).toMatchObject({
      outcome: 'ALREADY_USED',
      reason: 'ALREADY_CHECKED_IN',
      state: 'CHECKED_IN',
      recordedAt: CHECKED_IN_AT.toISOString(),
      checkedInAt: CHECKED_IN_AT.toISOString(),
    });
    expect(ctx.tx.attendanceRecord.create).not.toHaveBeenCalled();
    expect(ctx.tx.attendanceRecord.update).not.toHaveBeenCalled();
    expect(onAfterLock.mock.calls.map((c) => c[0])).toEqual(['scanTicket']);
  });

  it('check-in sau khi đã check-out: REENTRY_NOT_ALLOWED, không ghi', async () => {
    const ctx = setup();
    ctx.tx.ticket.findUnique.mockResolvedValue(
      ticketRow({ checkedInAt: CHECKED_IN_AT, checkedOutAt: CHECKED_OUT_AT }),
    );

    const result = await scan(ctx, 'CHECK_IN');

    expect(result).toMatchObject({
      outcome: 'ALREADY_USED',
      reason: 'REENTRY_NOT_ALLOWED',
      state: 'CHECKED_OUT',
      checkedInAt: CHECKED_IN_AT.toISOString(),
      checkedOutAt: CHECKED_OUT_AT.toISOString(),
    });
    expect(ctx.tx.attendanceRecord.create).not.toHaveBeenCalled();
    expect(ctx.tx.attendanceRecord.update).not.toHaveBeenCalled();
  });

  it('check-out trước khi check-in: INVALID/NOT_CHECKED_IN_YET, không tạo bản ghi', async () => {
    const ctx = setup();
    ctx.tx.ticket.findUnique.mockResolvedValue(ticketRow(null));

    const result = await scan(ctx, 'CHECK_OUT');

    expect(result).toMatchObject({
      outcome: 'INVALID',
      reason: 'NOT_CHECKED_IN_YET',
      state: 'NOT_CHECKED_IN',
      recordedAt: null,
    });
    expect(ctx.tx.attendanceRecord.create).not.toHaveBeenCalled();
    expect(ctx.tx.attendanceRecord.update).not.toHaveBeenCalled();
  });

  it('check-out hợp lệ: chỉ ghi checkedOutAt, giữ nguyên checkedInAt gốc', async () => {
    const ctx = setup();
    ctx.tx.ticket.findUnique.mockResolvedValue(
      ticketRow({ checkedInAt: CHECKED_IN_AT, checkedOutAt: null }),
    );

    const result = await scan(ctx, 'CHECK_OUT');

    expect(result).toMatchObject({
      outcome: 'VALID',
      reason: 'CHECKED_OUT_OK',
      state: 'CHECKED_OUT',
      checkedInAt: CHECKED_IN_AT.toISOString(),
      checkedOutAt: NOW.toISOString(),
    });
    expect(ctx.tx.attendanceRecord.update).toHaveBeenCalledTimes(1);
    expect(ctx.tx.attendanceRecord.update).toHaveBeenCalledWith({
      where: { ticketId: 'tkt_1' },
      data: { checkedOutAt: NOW },
    });
    expect(ctx.tx.attendanceRecord.create).not.toHaveBeenCalled();
  });

  it('đồng hồ server lùi trước giờ check-in thì check-out không bao giờ sớm hơn check-in', async () => {
    const ctx = setup({ clock: new Date('2026-12-25T09:00:00.000Z') });
    ctx.tx.ticket.findUnique.mockResolvedValue(
      ticketRow({ checkedInAt: CHECKED_IN_AT, checkedOutAt: null }),
    );

    const result = await scan(ctx, 'CHECK_OUT');

    expect(result.checkedOutAt).toBe(CHECKED_IN_AT.toISOString());
    expect(ctx.tx.attendanceRecord.update.mock.calls[0][0].data.checkedOutAt).toEqual(
      CHECKED_IN_AT,
    );
  });

  it('check-out lặp: ALREADY_CHECKED_OUT, không ghi', async () => {
    const ctx = setup();
    ctx.tx.ticket.findUnique.mockResolvedValue(
      ticketRow({ checkedInAt: CHECKED_IN_AT, checkedOutAt: CHECKED_OUT_AT }),
    );

    const result = await scan(ctx, 'CHECK_OUT');

    expect(result).toMatchObject({
      outcome: 'ALREADY_USED',
      reason: 'ALREADY_CHECKED_OUT',
      recordedAt: CHECKED_OUT_AT.toISOString(),
    });
    expect(ctx.tx.attendanceRecord.update).not.toHaveBeenCalled();
  });

  it('lỗi ghi trước commit được ném cho caller, không trả kết quả VALID giả', async () => {
    const ctx = setup();
    ctx.tx.ticket.findUnique.mockResolvedValue(ticketRow(null));
    ctx.tx.attendanceRecord.create.mockRejectedValue(new Error('insert failed'));
    const logSpy = vi.spyOn(Logger.prototype, 'log').mockImplementation(() => {});

    await expect(scan(ctx, 'CHECK_IN')).rejects.toThrow('insert failed');

    expect(logSpy).not.toHaveBeenCalled(); // không có trace "đã hoàn tất" cho thao tác thất bại
  });

  it('hook lỗi sau khi ghi nhưng trước commit cũng làm scan thất bại (tại tầng DB sẽ rollback)', async () => {
    const onAfterLock = vi.fn(async (op: string) => {
      if (op === 'beforeScanCommit') throw new Error('injected before commit');
    });
    const ctx = setup({ txHook: { onAfterLock } });
    ctx.tx.ticket.findUnique.mockResolvedValue(ticketRow(null));

    await expect(scan(ctx, 'CHECK_IN')).rejects.toThrow('injected before commit');
  });

  it('ghi log trace JSON không chứa dữ liệu QR hay thông tin cá nhân', async () => {
    const ctx = setup();
    ctx.tx.ticket.findUnique.mockResolvedValue(ticketRow(null));
    const logSpy = vi.spyOn(Logger.prototype, 'log').mockImplementation(() => {});
    const qrPayload = ctx.service.signTicketQr('tkt_1', EVENT_ID);

    await ctx.service.scanTicket(CHECKER, EVENT_ID, {
      operation: 'CHECK_IN',
      qrPayload,
    });

    expect(logSpy).toHaveBeenCalledTimes(1);
    const line = String(logSpy.mock.calls[0][0]);
    const parsed = JSON.parse(line);
    expect(parsed).toMatchObject({
      event: 'f07.scan.completed',
      checkerUserId: 'chk_1',
      ticketId: 'tkt_1',
      outcome: 'VALID',
    });
    expect(line).not.toContain(qrPayload);
    expect(line).not.toContain(TEST_QR_SECRET);
  });
});

describe('AttendanceService.reconcileTicketStatus — tra cứu chỉ đọc (TC-F07-13)', () => {
  const reconcile = (ctx: ReturnType<typeof setup>, body: unknown) =>
    ctx.service.reconcileTicketStatus(CHECKER, EVENT_ID, body);

  it.each([
    ['không có body', undefined],
    ['body không phải object', 'qr'],
    ['qrPayload không phải chuỗi', { qrPayload: 5 }],
    ['qrPayload toàn khoảng trắng', { qrPayload: '   ' }],
  ])('400 INVALID_RECONCILE_INPUT khi %s', async (_label, body) => {
    const ctx = setup();

    const error = await reconcile(ctx, body).catch((e) => e);

    expect(error).toBeInstanceOf(BadRequestException);
    expect(error.getResponse()).toMatchObject({ code: 'INVALID_RECONCILE_INPUT' });
    expect(ctx.prisma.ticket.findUnique).not.toHaveBeenCalled();
  });

  it('chữ ký sai: validSignature=false, không tra vé', async () => {
    const ctx = setup();

    const result = await reconcile(ctx, { qrPayload: 'UE1.tkt_1.evt_1.bad' });

    expect(result).toEqual({
      eventId: EVENT_ID,
      ticketId: null,
      validSignature: false,
      belongsToEvent: false,
      state: null,
      checkedInAt: null,
      checkedOutAt: null,
      serverNow: NOW.toISOString(),
    });
    expect(ctx.prisma.ticket.findUnique).not.toHaveBeenCalled();
  });

  it.each([
    ['vé không tồn tại', null, EVENT_ID],
    ['đơn chưa ISSUED', ticketRow(null, {
      reservation: {
        status: ReservationStatus.HOLDING,
        ticketType: { eventId: EVENT_ID },
      },
    }), EVENT_ID],
    ['vé của sự kiện khác', ticketRow(null, {
      reservation: {
        status: ReservationStatus.ISSUED,
        ticketType: { eventId: 'evt_other' },
      },
    }), EVENT_ID],
    ['QR ký cho sự kiện khác', ticketRow(null), 'evt_other'],
  ])('%s: chữ ký hợp lệ nhưng belongsToEvent=false và không lộ trạng thái', async (_label, row, qrEventId) => {
    const ctx = setup();
    ctx.prisma.ticket.findUnique.mockResolvedValue(row);

    const result = await reconcile(ctx, {
      qrPayload: ctx.service.signTicketQr('tkt_1', qrEventId),
    });

    expect(result).toMatchObject({
      ticketId: 'tkt_1',
      validSignature: true,
      belongsToEvent: false,
      state: null,
      checkedInAt: null,
      checkedOutAt: null,
    });
  });

  it('đúng sự kiện: trả trạng thái bền vững hiện tại và không ghi/không mở transaction', async () => {
    const ctx = setup();
    ctx.prisma.ticket.findUnique.mockResolvedValue(
      ticketRow({ checkedInAt: CHECKED_IN_AT, checkedOutAt: null }),
    );

    const result = await reconcile(ctx, {
      qrPayload: ` ${ctx.service.signTicketQr('tkt_1', EVENT_ID)} `,
    });

    expect(result).toEqual({
      eventId: EVENT_ID,
      ticketId: 'tkt_1',
      validSignature: true,
      belongsToEvent: true,
      state: 'CHECKED_IN',
      checkedInAt: CHECKED_IN_AT.toISOString(),
      checkedOutAt: null,
      serverNow: NOW.toISOString(),
    });
    expect(ctx.prisma.$transaction).not.toHaveBeenCalled();
    expect(ctx.tx.attendanceRecord.create).not.toHaveBeenCalled();
    expect(ctx.tx.attendanceRecord.update).not.toHaveBeenCalled();
  });

  it('vé chưa quét (không có attendance) báo NOT_CHECKED_IN với thời gian null', async () => {
    const ctx = setup();
    ctx.prisma.ticket.findUnique.mockResolvedValue(ticketRow(null));

    const result = await reconcile(ctx, {
      qrPayload: ctx.service.signTicketQr('tkt_1', EVENT_ID),
    });

    expect(result).toMatchObject({
      state: 'NOT_CHECKED_IN',
      checkedInAt: null,
      checkedOutAt: null,
      belongsToEvent: true,
    });
  });
});

describe('AttendanceService — danh sách sự kiện được giao và tổng hợp (FR-F07-01)', () => {
  function eventRow(id: string) {
    return {
      id,
      title: `Event ${id}`,
      eventStart: new Date('2026-12-25T10:00:00.000Z'),
      eventEnd: new Date('2026-12-25T12:00:00.000Z'),
      location: 'Hall',
      status: 'PUBLISHED',
      club: { name: 'Club X' },
    };
  }

  it('listAssignedEvents chỉ lấy phân quyền còn hiệu lực của chính user, khử trùng và bỏ scope rỗng', async () => {
    const ctx = setup();
    ctx.prisma.roleAssignment.findMany.mockResolvedValue([
      { scopeId: 'evt_1' },
      { scopeId: 'evt_1' },
      { scopeId: null },
      { scopeId: '' },
      { scopeId: 'evt_2' },
    ]);
    ctx.prisma.event.findMany.mockResolvedValue([eventRow('evt_1'), eventRow('evt_2')]);
    ctx.prisma.$queryRaw.mockResolvedValue([
      {
        event_id: 'evt_1',
        issued_tickets: '5',
        checked_in_tickets: '3',
        checked_out_tickets: '1',
      },
    ]);

    const result = await ctx.service.listAssignedEvents(CHECKER);

    expect(ctx.prisma.roleAssignment.findMany.mock.calls[0][0].where).toEqual({
      userId: 'chk_1',
      role: Role.CHECKER,
      scopeType: ScopeType.EVENT,
      scopeId: { not: null },
      revokedAt: null,
      user: {
        status: UserStatus.ACTIVE,
        emailVerifiedAt: { not: null },
        demoSlot: null,
      },
    });
    expect(ctx.prisma.event.findMany.mock.calls[0][0].where).toEqual({
      id: { in: ['evt_1', 'evt_2'] },
    });
    expect(result.serverNow).toBe(NOW.toISOString());
    expect(result.events).toHaveLength(2);
    expect(result.events[0]).toMatchObject({
      id: 'evt_1',
      clubName: 'Club X',
      counts: { issuedTickets: 5, checkedInTickets: 3, checkedOutTickets: 1 },
    });
    // Sự kiện chưa có vé nào thì đếm 0.
    expect(result.events[1].counts).toEqual({
      issuedTickets: 0,
      checkedInTickets: 0,
      checkedOutTickets: 0,
    });
  });

  it('không được giao sự kiện nào thì không truy vấn event/đếm', async () => {
    const ctx = setup();

    const result = await ctx.service.listAssignedEvents(CHECKER);

    expect(result.events).toEqual([]);
    expect(ctx.prisma.event.findMany).not.toHaveBeenCalled();
    expect(ctx.prisma.$queryRaw).not.toHaveBeenCalled();
  });

  it('phân quyền trỏ tới sự kiện không còn tồn tại thì trả rỗng và không đếm', async () => {
    const ctx = setup();
    ctx.prisma.roleAssignment.findMany.mockResolvedValue([{ scopeId: 'evt_gone' }]);

    const result = await ctx.service.listAssignedEvents(CHECKER);

    expect(result.events).toEqual([]);
    expect(ctx.prisma.$queryRaw).not.toHaveBeenCalled();
  });

  it('getScannerEvent: Checker được giao thì nhận tóm tắt sự kiện; sự kiện không tồn tại thì 404', async () => {
    const ok = setup();
    ok.prisma.event.findMany.mockResolvedValue([eventRow('evt_1')]);
    const result = await ok.service.getScannerEvent(CHECKER, EVENT_ID);
    expect(result.event).toMatchObject({ id: 'evt_1', title: 'Event evt_1' });
    expect(result.serverNow).toBe(NOW.toISOString());

    const missing = setup();
    const error = await missing.service
      .getScannerEvent(CHECKER, EVENT_ID)
      .catch((e) => e);
    expect(error).toBeInstanceOf(NotFoundException);
    expect(error.getResponse()).toMatchObject({ code: 'EVENT_NOT_FOUND' });
  });
});

describe('AttendanceService — secret ký QR (NFR-09)', () => {
  it('token do F07 ký trùng định dạng và chữ ký với TicketQrService (F05/F06) và verify được', () => {
    const ctx = setup();

    const token = ctx.service.signTicketQr('tkt_1', EVENT_ID);

    expect(token).toBe(makeQrService().sign('tkt_1', EVENT_ID));
    expect(verifyF07TicketQrToken(token, TEST_QR_SECRET)).toEqual({
      v: 1,
      ticketId: 'tkt_1',
      eventId: EVENT_ID,
    });
  });

  it('ngoài production, thiếu TICKET_QR_SECRET thì dùng SESSION_SECRET', () => {
    const ctx = setup({
      env: { TICKET_QR_SECRET: undefined, SESSION_SECRET: 'session-fallback' },
    });

    const token = ctx.service.signTicketQr('tkt_1', EVENT_ID);

    expect(verifyF07TicketQrToken(token, 'session-fallback')).not.toBeNull();
  });

  it('thiếu cả hai secret thì 503', () => {
    const ctx = setup({
      env: { TICKET_QR_SECRET: undefined, SESSION_SECRET: undefined },
    });

    expect(() => ctx.service.signTicketQr('tkt_1', EVENT_ID)).toThrow(
      ServiceUnavailableException,
    );
  });

  it('production không có TICKET_QR_SECRET chuyên dụng thì 503, không dùng SESSION_SECRET', () => {
    vi.stubEnv('NODE_ENV', 'production');
    const ctx = setup({
      env: { TICKET_QR_SECRET: undefined, SESSION_SECRET: 'session-fallback' },
    });

    expect(() => ctx.service.signTicketQr('tkt_1', EVENT_ID)).toThrow(
      ServiceUnavailableException,
    );
  });
});
