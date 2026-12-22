import { beforeEach, describe, expect, it, vi } from 'vitest';
import { UnauthorizedException } from '@nestjs/common';
import type { SessionRequest } from '../auth/session.service.js';
import type { PrismaService } from '../prisma.service.js';
import { databaseContext } from './database-context.js';
import { DemoService } from './demo.service.js';
import { makeConfig } from '../testing/service-test-kit-spec.js';

/**
 * Unit test cho các đường DemoService tạo PrismaClient cho schema demo (ADR-005),
 * với PrismaClient và adapter pg được mock (không kết nối DB, không có secret thật).
 * Chứng minh: client bị ngắt kết nối trong mọi nhánh, ngữ cảnh DB theo run được cài đặt
 * đúng và cô lập, adapter được cấu hình theo schema của run.
 * KHÔNG chứng minh reset nguyên tử/cô lập dữ liệu; phần đó do `test/demo.e2e-spec.ts` đảm nhiệm.
 */

const h = vi.hoisted(() => {
  const client = {
    user: { findUnique: vi.fn() },
    $disconnect: vi.fn(),
  };
  return {
    client,
    PrismaClientCtor: vi.fn(function () {
      return client;
    }),
    PrismaPgCtor: vi.fn(function (this: Record<string, unknown>, config: unknown, opts: unknown) {
      this.config = config;
      this.opts = opts;
    }),
  };
});

vi.mock('../../generated/prisma/client.js', async (importOriginal) => {
  const actual =
    await importOriginal<typeof import('../../generated/prisma/client.js')>();
  return { ...actual, PrismaClient: h.PrismaClientCtor };
});
vi.mock('@prisma/adapter-pg', () => ({ PrismaPg: h.PrismaPgCtor }));
vi.mock('../prisma.service.js', () => ({ PrismaService: class PrismaService {} }));

type User = NonNullable<SessionRequest['sessionUser']>;

const RUN_ID = 'b'.repeat(32);
const SCHEMA = `unievent_demo_${RUN_ID}`;
const DB_URL =
  'postgresql://demo_user:demo_pass@localhost:5432/demo_db?schema=public&options=x';

const runRow = {
  id: RUN_ID,
  schema_name: SCHEMA,
  created_at: new Date('2026-12-20T12:00:00.000Z'),
  active: true,
};

function setup(rows: unknown[] = [runRow]) {
  const queryRaw = vi.fn().mockResolvedValue(rows);
  const service = new DemoService(
    { primary: { $queryRaw: queryRaw } } as unknown as PrismaService,
    makeConfig({ DEMO_ENABLED: 'true', DEMO_DATABASE_URL: DB_URL }),
  );
  return { service, queryRaw };
}

function makeUser(): User {
  return { id: 'usr_demo_1', demo: true, roles: [] } as unknown as User;
}

const localUser = (overrides: Record<string, unknown> = {}) => ({
  id: 'usr_demo_1',
  status: 'ACTIVE',
  emailVerifiedAt: new Date('2026-12-01T00:00:00.000Z'),
  roleAssignments: [{ role: 'ATTENDEE', scopeType: 'GLOBAL', scopeId: null }],
  ...overrides,
});

beforeEach(() => {
  vi.clearAllMocks();
  h.client.$disconnect.mockResolvedValue(undefined);
});

describe('DemoService — cấu hình client theo schema của run', () => {
  it('withActiveRun: dựng adapter với search_path của run, bỏ tham số schema/options của URL, tối đa 2 kết nối', async () => {
    const { service } = setup();

    await service.withActiveRun(async () => 'ok');

    expect(h.PrismaPgCtor).toHaveBeenCalledTimes(1);
    const [config, options] = h.PrismaPgCtor.mock.calls[0] as unknown as [
      { connectionString: string; options: string; max: number },
      { schema: string },
    ];
    expect(config.options).toBe(`-c search_path=${SCHEMA},pg_catalog`);
    expect(config.max).toBe(2);
    const url = new URL(config.connectionString);
    expect(url.searchParams.has('schema')).toBe(false);
    expect(url.searchParams.has('options')).toBe(false);
    expect(options).toEqual({ schema: SCHEMA });
  });

  it('withActiveRun: chạy action trong ngữ cảnh DB của run, trả kết quả và ngắt kết nối client', async () => {
    const { service } = setup();
    let seen: { client?: unknown; runId?: string } | undefined;

    const result = await service.withActiveRun(async () => {
      seen = databaseContext.getStore();
      return 'done';
    });

    expect(result).toBe('done');
    expect(seen).toMatchObject({ client: h.client, runId: RUN_ID });
    expect(h.client.$disconnect).toHaveBeenCalledTimes(1);
    // Ngữ cảnh không rò ra ngoài action.
    expect(databaseContext.getStore()).toBeUndefined();
  });

  it('withActiveRun: action lỗi vẫn ngắt kết nối và ném lại lỗi', async () => {
    const { service } = setup();

    await expect(
      service.withActiveRun(async () => {
        throw new Error('sweep failed');
      }),
    ).rejects.toThrow('sweep failed');
    expect(h.client.$disconnect).toHaveBeenCalledTimes(1);
  });

  it('withInvoice: hóa đơn DEMO- định tuyến tới đúng run (kể cả run đã lưu trữ) và ngắt kết nối', async () => {
    const archived = { ...runRow, active: false };
    const { service, queryRaw } = setup([archived]);
    let seenRun: string | undefined;

    const result = await service.withInvoice(
      `DEMO-${RUN_ID}-UEINV-20261220-ABC`,
      async () => {
        seenRun = databaseContext.getStore()?.runId;
        return 'routed';
      },
    );

    expect(result).toBe('routed');
    expect(seenRun).toBe(RUN_ID);
    expect(queryRaw).toHaveBeenCalledTimes(1);
    expect(h.client.$disconnect).toHaveBeenCalledTimes(1);
  });

  it('withInvoice(forceDemo) dùng run đang active cho hóa đơn không có tiền tố', async () => {
    const { service } = setup();
    let seenRun: string | undefined;

    await service.withInvoice(
      'UEINV-REGULAR',
      async () => {
        seenRun = databaseContext.getStore()?.runId;
      },
      true,
    );

    expect(seenRun).toBe(RUN_ID);
    expect(h.client.$disconnect).toHaveBeenCalledTimes(1);
  });
});

describe('DemoService.activate — định danh demo và ngữ cảnh request', () => {
  it.each([
    ['tài khoản không có trong schema demo', null],
    ['tài khoản không ACTIVE', localUser({ status: 'LOCKED' })],
    ['tài khoản chưa xác minh email', localUser({ emailVerifiedAt: null })],
  ])('401 khi %s và client được ngắt kết nối', async (_label, local) => {
    const { service } = setup();
    h.client.user.findUnique.mockResolvedValue(local);
    const user = makeUser();

    await expect(service.activate(user, false)).rejects.toBeInstanceOf(
      UnauthorizedException,
    );

    expect(h.client.$disconnect).toHaveBeenCalledTimes(1);
    expect(user.demoRun).toBeUndefined();
  });

  it('request không dùng tài nguyên: gán roles + demoRun từ schema demo rồi ngắt kết nối', async () => {
    const { service } = setup();
    h.client.user.findUnique.mockResolvedValue(localUser());
    const user = makeUser();

    await service.activate(user, false);

    expect(h.client.user.findUnique).toHaveBeenCalledWith({
      where: { id: 'usr_demo_1' },
      include: {
        roleAssignments: {
          where: { revokedAt: null },
          select: { role: true, scopeType: true, scopeId: true },
        },
      },
    });
    expect(user.roles).toEqual([
      { role: 'ATTENDEE', scopeType: 'GLOBAL', scopeId: null },
    ]);
    expect(user.demoRun).toBe(RUN_ID);
    expect(h.client.$disconnect).toHaveBeenCalledTimes(1);
  });

  it('request tài nguyên: cài client/runId/release vào store của request và CHƯA ngắt kết nối', async () => {
    const { service } = setup();
    h.client.user.findUnique.mockResolvedValue(localUser());
    const user = makeUser();

    await databaseContext.run({}, async () => {
      await service.activate(user, true);

      const store = databaseContext.getStore()!;
      expect(store.client).toBe(h.client);
      expect(store.runId).toBe(RUN_ID);
      expect(h.client.$disconnect).not.toHaveBeenCalled();

      await store.release!();
      expect(h.client.$disconnect).toHaveBeenCalledTimes(1);
    });
    expect(user.demoRun).toBe(RUN_ID);
  });

  it('request tài nguyên thiếu store thì 503 và client vẫn được ngắt kết nối', async () => {
    const { service } = setup();
    h.client.user.findUnique.mockResolvedValue(localUser());

    await expect(service.activate(makeUser(), true)).rejects.toThrow(
      'Demo request context is missing.',
    );
    expect(h.client.$disconnect).toHaveBeenCalledTimes(1);
  });
});
