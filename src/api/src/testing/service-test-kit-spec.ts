/**
 * Helper nhỏ dùng chung cho các spec service (mock biên Prisma/Clock/Config).
 * Tên file kết thúc bằng `-spec.ts` để `tsconfig.build.json` (exclude `**\/*spec.ts`)
 * không đưa vào bản build, còn Vitest (`**\/*.spec.ts`) không coi đây là suite.
 *
 * Lưu ý: các mock này chỉ chứng minh logic nhánh của service. Chúng KHÔNG chứng minh
 * khóa `FOR UPDATE`, tính nguyên tử hay đồng thời; phần đó do PostgreSQL E2E đảm nhiệm.
 */
import { ConfigService } from '@nestjs/config';
import { vi } from 'vitest';
import { Prisma } from '../../generated/prisma/client.js';
import type { ClockService } from '../events/clock.service.js';
import { TicketQrService } from '../tickets/ticket-qr.service.js';

export const TEST_QR_SECRET = 'unit-test-qr-secret-not-a-real-secret';

export function makeConfig(env: Record<string, string | undefined> = {}) {
  return {
    get: (key: string, defaultValue?: unknown) =>
      env[key] !== undefined ? env[key] : defaultValue,
  } as unknown as ConfigService;
}

export function makeQrService(secret: string = TEST_QR_SECRET): TicketQrService {
  return new TicketQrService(makeConfig({ TICKET_QR_SECRET: secret }));
}

/**
 * Clock giả. Truyền một Date để cố định; truyền mảng để trả lần lượt (lần cuối lặp lại mãi).
 */
export function makeClock(value: Date | Date[]): ClockService & {
  now: ReturnType<typeof vi.fn>;
} {
  const queue = Array.isArray(value) ? [...value] : [value];
  const now = vi.fn(() => {
    const next = queue.length > 1 ? queue.shift()! : queue[0];
    return new Date(next.getTime());
  });
  return { now } as unknown as ClockService & { now: ReturnType<typeof vi.fn> };
}

export function makeP2002(target = 'unique'): Prisma.PrismaClientKnownRequestError {
  return new Prisma.PrismaClientKnownRequestError('Unique constraint failed', {
    code: 'P2002',
    clientVersion: 'unit-test',
    meta: { target },
  });
}
