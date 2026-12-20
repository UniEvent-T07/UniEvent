import { DemoService } from '../demo/demo.service.js';
import { databaseContext } from '../demo/database-context.js';
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
  OnModuleDestroy,
  OnModuleInit,
  Optional,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
  EventStatus,
  OrganisationStatus,
  PaymentExceptionStatus,
  Prisma,
  ReservationStatus,
} from '../../generated/prisma/client.js';
import type { SessionRequest } from '../auth/session.service.js';
import { ClockService } from '../events/clock.service.js';
import { TX_HOOK, type TxHook } from '../events/tx-hook.js';
import { PrismaService } from '../prisma.service.js';
import {
  isReservationPendingCommitEvidence,
  isReservationRefundReleased,
} from '../payments/br20-commit-evidence.policy.js';
import {
  PAYMENT_PROVIDER_PORT,
  type PaymentProviderPort,
  type PreparedCheckoutPayload,
} from './payment-provider.port.js';
import {
  computeAuthoritativeReservationView,
  computeHoldExpiresAt,
  generateInvoiceCode,
  getSalesWindowState,
  isReservationActiveForLimits,
  isUnpaidHoldExpired,
  validateCreateReservationInput,
} from './reservation.rules.js';
import {
  TICKET_ISSUANCE_PORT,
  type TicketIssuancePort,
} from './ticket-issuance.port.js';

type SessionUser = NonNullable<SessionRequest['sessionUser']>;

const reservationDetailInclude = {
  allocation: { select: { id: true } },
  confirmingPaymentReceipt: {
    select: {
      id: true,
      evidence: true,
      externalRefund: { select: { id: true } },
    },
  },
  ticket: { select: { id: true, issuedAt: true } },
  paymentExceptions: {
    where: { status: PaymentExceptionStatus.OPEN },
    select: { id: true, kind: true, dedupKey: true, evidence: true },
  },
  ticketType: {
    select: {
      id: true,
      name: true,
      priceVnd: true,
      salesStart: true,
      salesEnd: true,
      event: {
        select: {
          id: true,
          title: true,
          eventStart: true,
          eventEnd: true,
          location: true,
          status: true,
          club: { select: { id: true, name: true, status: true } },
        },
      },
    },
  },
} as const;

type ReservationDetailRecord = Prisma.ReservationGetPayload<{
  include: typeof reservationDetailInclude;
}>;

export type ReservationEffectiveStatus =
  | ReservationStatus
  | 'PENDING_COMMIT_EVIDENCE';

export interface ReservationResponseDto {
  id: string;
  attendeeId: string;
  ticketTypeId: string;
  requestCode: string;
  status: ReservationEffectiveStatus;
  persistedStatus: ReservationStatus;
  priceVnd: number;
  invoiceCode: string | null;
  createdAt: string;
  expiresAt: string | null;
  serverNow: string;
  remainingSeconds: number;
  canCheckout: boolean;
  isRefundReleased: boolean;
  isPendingCommitEvidence: boolean;
  hasAllocation: boolean;
  hasOpenPaymentException: boolean;
  event: {
    id: string;
    title: string;
    eventStart: string;
    eventEnd: string;
    location: string;
    clubName: string;
  };
  ticketType: {
    id: string;
    name: string;
    priceVnd: number;
    salesStart: string;
    salesEnd: string;
  };
  ticket: {
    id: string;
    issuedAt: string;
    qrToken: string;
  } | null;
}

export interface CreateReservationResult {
  created: boolean;
  reservation: ReservationResponseDto;
}

export interface PrepareCheckoutResult {
  reservation: ReservationResponseDto;
  checkout: PreparedCheckoutPayload;
}

export interface ExpireReservationResult {
  reservationId: string;
  expired: boolean;
  releasedAllocationCount: number;
}

function isUniqueConstraintError(error: unknown): boolean {
  return (
    error instanceof Prisma.PrismaClientKnownRequestError &&
    error.code === 'P2002'
  );
}

const DEFAULT_EXPIRY_SWEEP_INTERVAL_MS = 30_000;
const MIN_EXPIRY_SWEEP_INTERVAL_MS = 1_000;

@Injectable()
export class ReservationsService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(ReservationsService.name);
  private expiryTimer: ReturnType<typeof setInterval> | null = null;
  private isExpirySweepRunning = false;

  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(ConfigService) private readonly config: ConfigService,
    @Inject(ClockService) private readonly clock: ClockService,
    @Inject(PAYMENT_PROVIDER_PORT)
    private readonly paymentProvider: PaymentProviderPort,
    @Inject(TICKET_ISSUANCE_PORT)
    private readonly ticketIssuance: TicketIssuancePort,
    @Inject(DemoService) private readonly demo: DemoService,
    @Optional() @Inject(TX_HOOK) private readonly txHook?: TxHook,
  ) {}

  private toDto(record: ReservationDetailRecord, now: Date): ReservationResponseDto {
    const hasAllocation = record.allocation !== null;
    const hasTicket = Boolean(record.ticket);
    const isRefundReleased = isReservationRefundReleased({
      status: record.status,
      priceVnd: record.priceVnd,
      hasAllocation,
      hasTicket,
      confirmingPaymentReceipt: record.confirmingPaymentReceipt,
    });
    const isPendingCommitEvidence = isReservationPendingCommitEvidence({
      status: record.status,
      priceVnd: record.priceVnd,
      hasAllocation,
      hasTicket,
      confirmingPaymentReceipt: record.confirmingPaymentReceipt,
      paymentExceptions: record.paymentExceptions,
    });
    const view = computeAuthoritativeReservationView(
      {
        status: record.status,
        priceVnd: record.priceVnd,
        expiresAt: record.expiresAt,
        hasAllocation,
      },
      now,
    );
    const event = record.ticketType.event;
    const ticket =
      !isPendingCommitEvidence &&
      record.ticket &&
      view.effectiveStatus === ReservationStatus.ISSUED
        ? {
            id: record.ticket.id,
            issuedAt: record.ticket.issuedAt.toISOString(),
            qrToken: this.ticketIssuance.buildSignedQrToken(
              record.ticket.id,
              event.id,
            ),
          }
        : null;

    return {
      id: record.id,
      attendeeId: record.attendeeId,
      ticketTypeId: record.ticketTypeId,
      requestCode: record.requestCode,
      status: isPendingCommitEvidence
        ? 'PENDING_COMMIT_EVIDENCE'
        : view.effectiveStatus,
      persistedStatus: record.status,
      priceVnd: record.priceVnd,
      invoiceCode: record.invoiceCode,
      createdAt: record.createdAt.toISOString(),
      expiresAt: record.expiresAt ? record.expiresAt.toISOString() : null,
      serverNow: now.toISOString(),
      remainingSeconds: isPendingCommitEvidence ? 0 : view.remainingSeconds,
      canCheckout: isPendingCommitEvidence ? false : view.canCheckout,
      isRefundReleased,
      isPendingCommitEvidence,
      hasAllocation,
      hasOpenPaymentException: record.paymentExceptions.length > 0,
      event: {
        id: event.id,
        title: event.title,
        eventStart: event.eventStart.toISOString(),
        eventEnd: event.eventEnd.toISOString(),
        location: event.location,
        clubName: event.club.name,
      },
      ticketType: {
        id: record.ticketType.id,
        name: record.ticketType.name,
        priceVnd: record.ticketType.priceVnd,
        salesStart: record.ticketType.salesStart.toISOString(),
        salesEnd: record.ticketType.salesEnd.toISOString(),
      },
      ticket,
    };
  }

  private async findExistingByRequestCode(
    tx: Prisma.TransactionClient | PrismaService,
    attendeeId: string,
    requestCode: string,
    ticketTypeId: string,
    now: Date,
  ): Promise<CreateReservationResult | null> {
    const existing = await tx.reservation.findUnique({
      where: {
        attendeeId_requestCode: { attendeeId, requestCode },
      },
      include: reservationDetailInclude,
    });
    if (!existing) return null;
    if (existing.ticketTypeId !== ticketTypeId) {
      throw new ConflictException({
        code: 'REQUEST_CODE_CONFLICT',
        message:
          'Mã yêu cầu đặt vé đã được dùng cho loại vé khác. Vui lòng tạo yêu cầu mới.',
      });
    }
    return {
      created: false,
      reservation: this.toDto(existing, now),
    };
  }

  async createReservation(
    user: SessionUser,
    body: unknown,
  ): Promise<CreateReservationResult> {
    const parsed = validateCreateReservationInput(body);
    if (!parsed.ok) {
      throw new BadRequestException({
        code: parsed.code,
        message: parsed.message,
        fieldErrors: parsed.fieldErrors,
      });
    }
    const { ticketTypeId, requestCode } = parsed.value;

    // Fast-path idempotency check before acquiring TicketType lock (handles conflicting ticketTypeId too).
    const preExisting = await this.findExistingByRequestCode(
      this.prisma,
      user.id,
      requestCode,
      ticketTypeId,
      this.clock.now(),
    );
    if (preExisting) return preExisting;

    try {
      const result = await this.prisma.$transaction(async (tx) => {
        // Serialize concurrent reservations on the same TicketType (NFR-08, BR-14, TC-F05-01).
        const lockedRows = await tx.$queryRaw<{ id: string }[]>`
          SELECT id FROM ticket_types WHERE id = ${ticketTypeId} FOR UPDATE
        `;
        if (lockedRows.length === 0) {
          throw new NotFoundException({
            code: 'TICKET_TYPE_NOT_FOUND',
            message: 'Không tìm thấy loại vé yêu cầu.',
          });
        }
        await this.txHook?.onAfterLock?.('createReservation', ticketTypeId, tx);

        // Read authoritative server time AFTER acquiring the TicketType row lock.
        const now = this.clock.now();

        // Re-check idempotency after acquiring lock for concurrent identical request_code retries.
        const existingInTx = await this.findExistingByRequestCode(
          tx,
          user.id,
          requestCode,
          ticketTypeId,
          now,
        );
        if (existingInTx) return existingInTx;

        const ticketType = await tx.ticketType.findUnique({
          where: { id: ticketTypeId },
          include: {
            event: {
              include: {
                club: { select: { id: true, name: true, status: true } },
              },
            },
          },
        });
        if (
          !ticketType ||
          ticketType.event.status !== EventStatus.PUBLISHED
        ) {
          throw new NotFoundException({
            code: 'EVENT_NOT_AVAILABLE',
            message: 'Sự kiện không tồn tại hoặc chưa được công bố.',
          });
        }
        if (ticketType.event.club.status !== OrganisationStatus.ACTIVE) {
          throw new ForbiddenException({
            code: 'CLUB_DISABLED',
            message: 'CLB tổ chức sự kiện này hiện không còn hoạt động.',
          });
        }

        const windowState = getSalesWindowState(
          ticketType.salesStart,
          ticketType.salesEnd,
          now,
        );
        if (windowState === 'BEFORE_START') {
          throw new ConflictException({
            code: 'SALES_NOT_STARTED',
            message: 'Loại vé này chưa đến giờ mở bán.',
          });
        }
        if (windowState === 'ENDED') {
          throw new ConflictException({
            code: 'SALES_ENDED',
            message: 'Loại vé này đã kết thúc thời gian mở bán.',
          });
        }

        // Safely reclaim expired unpaid HOLDING allocations on this TicketType without deadlocking
        // any concurrent Reservation row lock held by the expiry worker or F06 TX-A.
        const expiredHoldRows = await tx.$queryRaw<{ id: string }[]>`
          SELECT id
          FROM reservations
          WHERE ticket_type_id = ${ticketTypeId}
            AND status = 'HOLDING'
            AND expires_at IS NOT NULL
            AND expires_at <= ${now}
          FOR UPDATE SKIP LOCKED
        `;
        if (expiredHoldRows.length > 0) {
          const expiredIds = expiredHoldRows.map((row) => row.id);
          await tx.reservation.updateMany({
            where: { id: { in: expiredIds }, status: ReservationStatus.HOLDING },
            data: { status: ReservationStatus.EXPIRED },
          });
          await tx.allocation.updateMany({
            where: { ticketTypeId, reservationId: { in: expiredIds } },
            data: { reservationId: null },
          });
        }

        // BR-15: per-account active count inside the TicketType lock.
        const userReservations = await tx.reservation.findMany({
          where: { attendeeId: user.id, ticketTypeId },
          select: {
            id: true,
            status: true,
            expiresAt: true,
            allocation: { select: { id: true } },
          },
        });
        const activeCount = userReservations.filter((r) =>
          isReservationActiveForLimits(
            {
              status: r.status,
              expiresAt: r.expiresAt,
              hasAllocation: r.allocation !== null,
            },
            now,
          ),
        ).length;
        if (activeCount >= ticketType.perAccountLimit) {
          throw new ConflictException({
            code: 'PER_ACCOUNT_LIMIT_REACHED',
            message: `Bạn đã đạt giới hạn tối đa ${ticketType.perAccountLimit} vé cho loại vé này.`,
          });
        }

        // BR-14: atomically claim one unallocated Allocation slot.
        const freeAllocation = await tx.allocation.findFirst({
          where: { ticketTypeId, reservationId: null },
          orderBy: { id: 'asc' },
          select: { id: true },
        });
        if (!freeAllocation) {
          throw new ConflictException({
            code: 'SOLD_OUT',
            message: 'Loại vé này đã hết suất khả dụng.',
          });
        }

        const isFree = ticketType.priceVnd === 0;
        const createdReservation = await tx.reservation.create({
          data: {
            attendeeId: user.id,
            ticketTypeId,
            status: isFree
              ? ReservationStatus.ISSUED
              : ReservationStatus.HOLDING,
            priceVnd: ticketType.priceVnd,
            requestCode,
            invoiceCode: isFree ? null : generateInvoiceCode(now),
            createdAt: now,
            expiresAt: isFree ? null : computeHoldExpiresAt(now),
          },
          select: { id: true },
        });

        await tx.allocation.update({
          where: { id: freeAllocation.id },
          data: { reservationId: createdReservation.id },
        });

        if (isFree) {
          // FR-F05-03: single-transaction free ticket issuance via F06 seam, zero SePay calls.
          await this.ticketIssuance.issueFreeTicketInTransaction(tx, {
            reservationId: createdReservation.id,
            eventId: ticketType.eventId,
            ticketTypeId,
            issuedAt: now,
          });
          await this.txHook?.onAfterLock?.(
            'beforeFreeCommit',
            createdReservation.id,
            tx,
          );
        }

        const full = await tx.reservation.findUniqueOrThrow({
          where: { id: createdReservation.id },
          include: reservationDetailInclude,
        });

        return {
          created: true,
          reservation: this.toDto(full, now),
        };
      });

      // FR-F06-03 / UC-17 / ADR-003: Dispatch confirmation email strictly AFTER the 0 VND transaction commits.
      if (
        result.created &&
        result.reservation.priceVnd === 0 &&
        result.reservation.ticket
      ) {
        await this.ticketIssuance.dispatchFreeTicketEmailAfterCommit?.(
          result.reservation.ticket.id,
        );
      }

      return result;
    } catch (error) {
      if (isUniqueConstraintError(error)) {
        const raced = await this.findExistingByRequestCode(
          this.prisma,
          user.id,
          requestCode,
          ticketTypeId,
          this.clock.now(),
        );
        if (raced) return raced;
      }
      throw error;
    }
  }

  async listMyReservations(user: SessionUser): Promise<{
    serverNow: string;
    reservations: ReservationResponseDto[];
  }> {
    const now = this.clock.now();
    const records = await this.prisma.reservation.findMany({
      where: { attendeeId: user.id },
      include: reservationDetailInclude,
      orderBy: { createdAt: 'desc' },
    });
    return {
      serverNow: now.toISOString(),
      reservations: records.map((r) => this.toDto(r, now)),
    };
  }

  async getReservation(
    user: SessionUser,
    reservationId: string,
  ): Promise<ReservationResponseDto> {
    const now = this.clock.now();
    const record = await this.prisma.reservation.findUnique({
      where: { id: reservationId },
      include: reservationDetailInclude,
    });
    if (!record) {
      throw new NotFoundException({
        code: 'RESERVATION_NOT_FOUND',
        message: 'Không tìm thấy đơn đặt vé.',
      });
    }
    if (record.attendeeId !== user.id) {
      throw new ForbiddenException({
        code: 'RESERVATION_FORBIDDEN',
        message: 'Bạn không có quyền xem đơn đặt vé này.',
      });
    }
    return this.toDto(record, now);
  }

  async prepareCheckout(
    user: SessionUser,
    reservationId: string,
  ): Promise<PrepareCheckoutResult> {
    const now = this.clock.now();
    const record = await this.prisma.reservation.findUnique({
      where: { id: reservationId },
      include: reservationDetailInclude,
    });
    if (!record) {
      throw new NotFoundException({
        code: 'RESERVATION_NOT_FOUND',
        message: 'Không tìm thấy đơn đặt vé.',
      });
    }
    if (record.attendeeId !== user.id) {
      throw new ForbiddenException({
        code: 'RESERVATION_FORBIDDEN',
        message: 'Bạn không có quyền mở thanh toán cho đơn đặt vé này.',
      });
    }
    if (record.priceVnd === 0) {
      throw new ConflictException({
        code: 'FREE_RESERVATION_NO_CHECKOUT',
        message: 'Đơn vé miễn phí không sử dụng cổng thanh toán SePay.',
      });
    }

    if (
      isReservationPendingCommitEvidence({
        status: record.status,
        priceVnd: record.priceVnd,
        hasAllocation: record.allocation !== null,
        hasTicket: Boolean(record.ticket),
        confirmingPaymentReceipt: record.confirmingPaymentReceipt,
        paymentExceptions: record.paymentExceptions,
      })
    ) {
      throw new ConflictException({
        code: 'RESERVATION_PENDING_COMMIT_EVIDENCE',
        message:
          'Đơn đặt vé đã có biên nhận thanh toán đang chờ đối soát BR-20 và không thể mở lại cổng thanh toán.',
      });
    }

    if (isUnpaidHoldExpired(record.status, record.expiresAt, now)) {
      const expiry = await this.expireSingleReservation(record.id);
      if (expiry.expired) {
        throw new ConflictException({
          code: 'RESERVATION_EXPIRED',
          message: 'Đơn giữ chỗ đã hết hạn thanh toán (15 phút).',
        });
      }
      // Re-read committed status in case TX-A won the Reservation lock and moved it to CONFIRMED/ISSUED.
      const latest = await this.prisma.reservation.findUnique({
        where: { id: record.id },
        select: { status: true },
      });
      if (!latest || latest.status === ReservationStatus.EXPIRED) {
        throw new ConflictException({
          code: 'RESERVATION_EXPIRED',
          message: 'Đơn giữ chỗ đã hết hạn thanh toán (15 phút).',
        });
      }
      throw new ConflictException({
        code: 'RESERVATION_NOT_PAYABLE',
        message: 'Đơn đặt vé này đã được cập nhật và không còn chờ thanh toán.',
      });
    }

    if (record.status !== ReservationStatus.HOLDING || !record.invoiceCode || !record.expiresAt) {
      throw new ConflictException({
        code: 'RESERVATION_NOT_PAYABLE',
        message: 'Đơn đặt vé này không còn ở trạng thái chờ thanh toán.',
      });
    }

    const webOrigin = this.config
      .get<string>('WEB_ORIGIN', 'http://localhost:3000')
      .replace(/\/$/, '');

    // FR-F05-04: always reuse stored invoiceCode and locked priceVnd; never generate a second invoice.
    const checkout = this.paymentProvider.prepareCheckout({
      reservationId: record.id,
      invoiceCode: record.invoiceCode,
      amountVnd: record.priceVnd,
      eventTitle: record.ticketType.event.title,
      ticketTypeName: record.ticketType.name,
      expiresAt: record.expiresAt,
      returnBaseUrl: webOrigin,
    });

    return {
      reservation: this.toDto(record, now),
      checkout,
    };
  }

  /**
   * FR-F05-02 & TC-F05-02: Serialises expiry on the same Reservation row lock shared with
   * F06 TX-A (ADR-002, ADR-003). Releases an unpaid expired Allocation at most once and never
   * releases a pre-deadline CONFIRMED or ISSUED Allocation.
   */
  async expireSingleReservation(
    reservationId: string,
  ): Promise<ExpireReservationResult> {
    return this.prisma.$transaction(async (tx) => {
      const locked = await tx.$queryRaw<{ id: string }[]>`
        SELECT id FROM reservations WHERE id = ${reservationId} FOR UPDATE
      `;
      if (locked.length === 0) {
        return {
          reservationId,
          expired: false,
          releasedAllocationCount: 0,
        };
      }
      await this.txHook?.onAfterLock?.('expireReservation', reservationId, tx);

      const now = this.clock.now();
      const current = await tx.reservation.findUnique({
        where: { id: reservationId },
        select: {
          id: true,
          status: true,
          expiresAt: true,
          allocation: { select: { id: true } },
        },
      });
      if (
        !current ||
        !isUnpaidHoldExpired(current.status, current.expiresAt, now)
      ) {
        return {
          reservationId,
          expired: false,
          releasedAllocationCount: 0,
        };
      }

      await tx.reservation.update({
        where: { id: current.id },
        data: { status: ReservationStatus.EXPIRED },
      });

      const released = await tx.allocation.updateMany({
        where: { reservationId: current.id },
        data: { reservationId: null },
      });

      return {
        reservationId: current.id,
        expired: true,
        releasedAllocationCount: released.count,
      };
    });
  }

  /**
   * Sweeps all due unpaid HOLDING reservations at server time `now`.
   */
  async expireDueReservations(limit = 100): Promise<{
    checkedCount: number;
    expiredCount: number;
    releasedAllocationCount: number;
  }> {
    const now = this.clock.now();
    const candidates = await this.prisma.reservation.findMany({
      where: {
        status: ReservationStatus.HOLDING,
        expiresAt: { lte: now },
      },
      select: { id: true },
      orderBy: { expiresAt: 'asc' },
      take: limit,
    });

    let expiredCount = 0;
    let releasedAllocationCount = 0;
    for (const candidate of candidates) {
      const res = await this.expireSingleReservation(candidate.id);
      if (res.expired) expiredCount += 1;
      releasedAllocationCount += res.releasedAllocationCount;
    }

    return {
      checkedCount: candidates.length,
      expiredCount,
      releasedAllocationCount,
    };
  }

  onModuleInit(): void {
    const workerFlag = this.config
      .get<string>('RESERVATION_EXPIRY_WORKER_ENABLED')
      ?.trim()
      .toLowerCase();
    const isTestEnv =
      process.env.NODE_ENV === 'test' || process.env.VITEST === 'true';
    const enabled =
      workerFlag === 'true'
        ? true
        : workerFlag === 'false'
          ? false
          : !isTestEnv;
    if (!enabled) {
      return;
    }

    const rawInterval = Number(
      this.config.get<string>(
        'RESERVATION_EXPIRY_INTERVAL_MS',
        String(DEFAULT_EXPIRY_SWEEP_INTERVAL_MS),
      ),
    );
    const intervalMs =
      Number.isFinite(rawInterval) && rawInterval >= MIN_EXPIRY_SWEEP_INTERVAL_MS
        ? Math.floor(rawInterval)
        : DEFAULT_EXPIRY_SWEEP_INTERVAL_MS;

    this.expiryTimer = setInterval(() => {
      void this.runScheduledExpirySweep();
    }, intervalMs);
    this.expiryTimer.unref?.();
  }

  onModuleDestroy(): void {
    if (this.expiryTimer) {
      clearInterval(this.expiryTimer);
      this.expiryTimer = null;
    }
  }

  async runScheduledExpirySweep(): Promise<{
    skipped: boolean;
    checkedCount: number;
    expiredCount: number;
    releasedAllocationCount: number;
  }> {
    if (this.isExpirySweepRunning) {
      return {
        skipped: true,
        checkedCount: 0,
        expiredCount: 0,
        releasedAllocationCount: 0,
      };
    }
    this.isExpirySweepRunning = true;
    try {
      // Never inherit a request client if invoked from a demo request or test.
      return await databaseContext.run({}, async () => {
        const primary = await this.expireDueReservations();
        const demo = await this.demo.withActiveRun(() =>
          this.expireDueReservations(),
        );
        return {
          skipped: false,
          checkedCount: primary.checkedCount + (demo?.checkedCount ?? 0),
          expiredCount: primary.expiredCount + (demo?.expiredCount ?? 0),
          releasedAllocationCount:
            primary.releasedAllocationCount + (demo?.releasedAllocationCount ?? 0),
        };
      });
    } catch (error) {
      const detail = error instanceof Error ? error.message : String(error);
      this.logger.warn(`Scheduled reservation expiry sweep failed: ${detail}`);
      return {
        skipped: false,
        checkedCount: 0,
        expiredCount: 0,
        releasedAllocationCount: 0,
      };
    } finally {
      this.isExpirySweepRunning = false;
    }
  }
}
