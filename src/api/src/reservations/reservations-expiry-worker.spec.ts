import { ConfigService } from '@nestjs/config';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ReservationsService } from './reservations.service.js';
import type { DemoService } from '../demo/demo.service.js';
import type { PrismaService } from '../prisma.service.js';
import type { ClockService } from '../events/clock.service.js';
import type { PaymentProviderPort } from './payment-provider.port.js';
import type { TicketIssuancePort } from './ticket-issuance.port.js';

function makeService(env: Record<string, string | undefined>) {
  const config = {
    get: (key: string, defaultValue?: unknown) =>
      env[key] !== undefined ? env[key] : defaultValue,
  } as unknown as ConfigService;
  const prisma = {
    reservation: {
      findMany: vi.fn().mockResolvedValue([]),
    },
  } as unknown as PrismaService;
  const clock = {
    now: () => new Date('2026-12-20T12:00:00.000Z'),
  } as unknown as ClockService;
  const payment = {} as unknown as PaymentProviderPort;
  const ticketIssuance = {} as unknown as TicketIssuancePort;
  return new ReservationsService(
    prisma,
    config,
    clock,
    payment,
    ticketIssuance,
    { withActiveRun: async () => undefined } as unknown as DemoService,
  );
}

describe('ReservationsService scheduled expiry worker (FR-F05-02, BR-10)', () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it('schedules periodic expireDueReservations sweeps when enabled and cleans up on destroy', async () => {
    vi.useFakeTimers();
    const service = makeService({
      RESERVATION_EXPIRY_WORKER_ENABLED: 'true',
      RESERVATION_EXPIRY_INTERVAL_MS: '5000',
    });
    const expireSpy = vi.spyOn(service, 'expireDueReservations').mockResolvedValue({
      checkedCount: 1,
      expiredCount: 1,
      releasedAllocationCount: 1,
    });

    service.onModuleInit();
    await vi.advanceTimersByTimeAsync(5000);
    expect(expireSpy).toHaveBeenCalledTimes(1);

    await vi.advanceTimersByTimeAsync(5000);
    expect(expireSpy).toHaveBeenCalledTimes(2);

    service.onModuleDestroy();
    await vi.advanceTimersByTimeAsync(10000);
    expect(expireSpy).toHaveBeenCalledTimes(2);
  });

  it('prevents overlapping expiry sweeps while a previous sweep is still in flight', async () => {
    const service = makeService({ RESERVATION_EXPIRY_WORKER_ENABLED: 'false' });
    let resolveFirst!: (val: {
      checkedCount: number;
      expiredCount: number;
      releasedAllocationCount: number;
    }) => void;
    const firstPromise = new Promise<{
      checkedCount: number;
      expiredCount: number;
      releasedAllocationCount: number;
    }>((resolve) => {
      resolveFirst = resolve;
    });
    const expireSpy = vi
      .spyOn(service, 'expireDueReservations')
      .mockReturnValueOnce(firstPromise);

    const run1 = service.runScheduledExpirySweep();
    const run2 = await service.runScheduledExpirySweep();
    expect(run2.skipped).toBe(true);
    expect(expireSpy).toHaveBeenCalledTimes(1);

    resolveFirst({
      checkedCount: 2,
      expiredCount: 1,
      releasedAllocationCount: 1,
    });
    const result1 = await run1;
    expect(result1).toEqual({
      skipped: false,
      checkedCount: 2,
      expiredCount: 1,
      releasedAllocationCount: 1,
    });
  });

  it('stays disabled by default in test environments unless explicitly enabled', async () => {
    vi.useFakeTimers();
    const service = makeService({});
    const expireSpy = vi.spyOn(service, 'expireDueReservations');

    service.onModuleInit();
    await vi.advanceTimersByTimeAsync(60_000);
    expect(expireSpy).not.toHaveBeenCalled();
    service.onModuleDestroy();
  });
});
