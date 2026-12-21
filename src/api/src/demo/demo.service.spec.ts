import { describe, expect, it, vi } from 'vitest';
import {
  BadRequestException,
  ForbiddenException,
  ServiceUnavailableException,
} from '@nestjs/common';
import type { SessionRequest } from '../auth/session.service.js';
import type { PrismaService } from '../prisma.service.js';
import { DemoService } from './demo.service.js';
import { makeConfig } from '../testing/service-test-kit-spec.js';

/**
 * Unit test cho các guard của DemoService (ADR-005): trạng thái, xác nhận reset,
 * cấu hình kết nối, registry run. KHÔNG kết nối PostgreSQL và KHÔNG chứng minh
 * reset nguyên tử, giữ danh tính, cô lập catalogue hay vô hiệu vé/QR cũ; các phần đó
 * do `test/demo.e2e-spec.ts` (PostgreSQL) đảm nhiệm. Đường dùng PrismaClient thật
 * nằm ở `demo.service.client.spec.ts` (mock PrismaClient/adapter).
 */

type User = NonNullable<SessionRequest['sessionUser']>;

const RUN_ID = 'a'.repeat(32);
const POOLED_URL = 'postgresql://demo_user:demo_pass@localhost:6543/demo_db';
const PGBOUNCER_URL =
  'postgresql://demo_user:demo_pass@localhost:5432/demo_db?pgbouncer=true';

function makeUser(overrides: Record<string, unknown> = {}): User {
  return {
    id: 'usr_admin_demo',
    demo: true,
    roles: [{ role: 'ADMINISTRATOR', scopeType: 'GLOBAL', scopeId: null }],
    ...overrides,
  } as unknown as User;
}

function setup(env: Record<string, string | undefined> = {}) {
  const queryRaw = vi.fn().mockResolvedValue([]);
  const prisma = { primary: { $queryRaw: queryRaw } };
  const service = new DemoService(
    prisma as unknown as PrismaService,
    makeConfig(env),
  );
  return { service, queryRaw };
}

describe('DemoService.enabled', () => {
  it.each([
    ['true', true],
    ['false', false],
    ['TRUE', false], // chỉ chấp nhận đúng chuỗi "true"
    [undefined, false],
  ])('DEMO_ENABLED=%s thì enabled=%s', (value, expected) => {
    const { service } = setup({ DEMO_ENABLED: value });

    expect(service.enabled).toBe(expected);
  });
});

describe('DemoService.status', () => {
  it('403 khi không phải phiên demo, không đọc DB', async () => {
    const { service, queryRaw } = setup({ DEMO_ENABLED: 'true' });

    await expect(
      service.status(makeUser({ demo: false })),
    ).rejects.toBeInstanceOf(ForbiddenException);
    expect(queryRaw).not.toHaveBeenCalled();
  });

  it('503 khi demo bị tắt', async () => {
    const { service, queryRaw } = setup({ DEMO_ENABLED: 'false' });

    await expect(service.status(makeUser())).rejects.toBeInstanceOf(
      ServiceUnavailableException,
    );
    expect(queryRaw).not.toHaveBeenCalled();
  });

  it('503 khi chưa có run active', async () => {
    const { service, queryRaw } = setup({ DEMO_ENABLED: 'true' });
    queryRaw.mockResolvedValue([]);

    await expect(service.status(makeUser())).rejects.toThrow(
      'Demo has not been initialised.',
    );
  });

  it('trả runId/createdAt và canReset chỉ cho ADMINISTRATOR', async () => {
    const { service, queryRaw } = setup({ DEMO_ENABLED: 'true' });
    const createdAt = new Date('2026-12-20T12:00:00.000Z');
    queryRaw.mockResolvedValue([
      { id: RUN_ID, schema_name: `unievent_demo_${RUN_ID}`, created_at: createdAt, active: true },
    ]);

    const admin = await service.status(makeUser());
    const attendee = await service.status(
      makeUser({
        roles: [{ role: 'ATTENDEE', scopeType: 'GLOBAL', scopeId: null }],
      }),
    );

    expect(admin).toEqual({
      runId: RUN_ID,
      createdAt: createdAt.toISOString(),
      canReset: true,
    });
    expect(attendee.canReset).toBe(false);
  });
});

describe('DemoService.reset — guard trước khi chạm DB (ADR-005)', () => {
  it('403 với phiên không phải demo hoặc không phải ADMINISTRATOR', async () => {
    const { service } = setup({ DEMO_ENABLED: 'true', DEMO_DATABASE_URL: POOLED_URL });

    await expect(
      service.reset(makeUser({ demo: false }), RUN_ID, 'RESET_DEMO'),
    ).rejects.toBeInstanceOf(ForbiddenException);
    await expect(
      service.reset(
        makeUser({ roles: [{ role: 'ORGANISER', scopeType: 'CLUB', scopeId: 'c1' }] }),
        RUN_ID,
        'RESET_DEMO',
      ),
    ).rejects.toBeInstanceOf(ForbiddenException);
  });

  it.each([
    ['thiếu confirm', undefined],
    ['sai confirm', 'reset_demo'],
    ['confirm sai kiểu', true],
  ])('400 khi %s (không có reset ngầm)', async (_label, confirm) => {
    const { service } = setup({ DEMO_ENABLED: 'true', DEMO_DATABASE_URL: POOLED_URL });

    const error = await service.reset(makeUser(), RUN_ID, confirm).catch((e) => e);

    expect(error).toBeInstanceOf(BadRequestException);
    expect(String(error.message)).toContain('confirmation');
  });

  it('503 khi demo bị tắt, trước khi mở kết nối', async () => {
    const { service } = setup({ DEMO_ENABLED: 'false' });

    await expect(
      service.reset(makeUser(), RUN_ID, 'RESET_DEMO'),
    ).rejects.toThrow('Demo is disabled.');
  });

  it.each([
    ['cổng pooler 6543', POOLED_URL],
    ['tham số pgbouncer', PGBOUNCER_URL],
  ])('503 khi chuỗi kết nối dùng %s (reset cần kết nối trực tiếp/session)', async (_label, url) => {
    const { service } = setup({ DEMO_ENABLED: 'true', DEMO_DATABASE_URL: url });

    await expect(
      service.reset(makeUser(), RUN_ID, 'RESET_DEMO'),
    ).rejects.toThrow('Demo requires a direct or session-pooled database connection.');
  });
});

describe('DemoService — registry run và định tuyến (ADR-005)', () => {
  const run = (overrides: Record<string, unknown> = {}) => ({
    id: RUN_ID,
    schema_name: `unievent_demo_${RUN_ID}`,
    created_at: new Date('2026-12-20T12:00:00.000Z'),
    active: true,
    ...overrides,
  });

  it('withActiveRun: demo tắt thì không đọc DB và không chạy action', async () => {
    const { service, queryRaw } = setup({ DEMO_ENABLED: 'false' });
    const action = vi.fn().mockResolvedValue('x');

    const result = await service.withActiveRun(action);

    expect(result).toBeUndefined();
    expect(queryRaw).not.toHaveBeenCalled();
    expect(action).not.toHaveBeenCalled();
  });

  it('withActiveRun: chưa có run active thì bỏ qua action', async () => {
    const { service, queryRaw } = setup({ DEMO_ENABLED: 'true' });
    queryRaw.mockResolvedValue([]);
    const action = vi.fn();

    await expect(service.withActiveRun(action)).resolves.toBeUndefined();
    expect(action).not.toHaveBeenCalled();
  });

  it.each([
    ['id không phải 32 ký tự hex', run({ id: 'not-hex', schema_name: 'unievent_demo_not-hex' })],
    ['schema không khớp id (chống tiêm schema)', run({ schema_name: 'public' })],
  ])('registry không hợp lệ (%s) thì 503 và không chạy action', async (_label, bad) => {
    const { service, queryRaw } = setup({
      DEMO_ENABLED: 'true',
      DEMO_DATABASE_URL: 'postgresql://demo_user:demo_pass@localhost:5432/demo_db',
    });
    queryRaw.mockResolvedValue([bad]);
    const action = vi.fn();

    await expect(service.withActiveRun(action)).rejects.toThrow('Invalid demo registry.');
    expect(action).not.toHaveBeenCalled();
  });

  it('withInvoice: hóa đơn thường (không có tiền tố DEMO-) chạy action trực tiếp, không đọc registry', async () => {
    const { service, queryRaw } = setup({ DEMO_ENABLED: 'true' });
    const action = vi.fn().mockResolvedValue('regular');

    await expect(service.withInvoice('UEINV-123', action)).resolves.toBe('regular');
    await expect(service.withInvoice(undefined, action)).resolves.toBe('regular');
    expect(queryRaw).not.toHaveBeenCalled();
    expect(action).toHaveBeenCalledTimes(2);
  });

  it('withInvoice: hóa đơn DEMO- sai định dạng thì 400 và không chạy action', async () => {
    const { service, queryRaw } = setup({ DEMO_ENABLED: 'true' });
    const action = vi.fn();

    const error = await service.withInvoice('DEMO-xyz-UEINV-1', action).then(
      () => undefined,
      (e: unknown) => e,
    );

    // Thất bại nếu không có exception, hoặc exception không phải BadRequestException.
    expect(error).toBeInstanceOf(BadRequestException);
    if (!(error instanceof BadRequestException)) {
      throw new Error('Expected a BadRequestException');
    }
    expect(error.message).toBe('Invalid demo invoice.');
    expect(queryRaw).not.toHaveBeenCalled();
    expect(action).not.toHaveBeenCalled();
  });

  it('withInvoice: hóa đơn DEMO- đúng định dạng nhưng run không tồn tại thì 400', async () => {
    const { service, queryRaw } = setup({ DEMO_ENABLED: 'true' });
    queryRaw.mockResolvedValue([]);
    const action = vi.fn();

    const error = await service
      .withInvoice(`DEMO-${RUN_ID}-UEINV-1`, action)
      .then(
        () => undefined,
        (e: unknown) => e,
      );

    // Thất bại nếu không có exception, hoặc exception không phải BadRequestException.
    expect(error).toBeInstanceOf(BadRequestException);
    if (!(error instanceof BadRequestException)) {
      throw new Error('Expected a BadRequestException');
    }
    expect(error.message).toBe('Unknown demo invoice.');
    expect(action).not.toHaveBeenCalled();
  });

  it('withInvoice(forceDemo) khi chưa có run active thì 503', async () => {
    const { service, queryRaw } = setup({ DEMO_ENABLED: 'true' });
    queryRaw.mockResolvedValue([]);

    await expect(
      service.withInvoice('UEINV-123', vi.fn(), true),
    ).rejects.toThrow('Demo has not been initialised.');
  });

  it('activate: 503 khi chưa có run; registry hỏng thì không dựng client', async () => {
    const none = setup({ DEMO_ENABLED: 'true' });
    none.queryRaw.mockResolvedValue([]);
    await expect(none.service.activate(makeUser(), false)).rejects.toThrow(
      'Demo has not been initialised.',
    );

    const bad = setup({ DEMO_ENABLED: 'true' });
    bad.queryRaw.mockResolvedValue([run({ schema_name: 'public' })]);
    await expect(bad.service.activate(makeUser(), true)).rejects.toThrow(
      'Invalid demo registry.',
    );
  });
});
