import {
  ConflictException,
  Inject,
  Injectable,
  NotFoundException,
  Optional,
} from '@nestjs/common';
import {
  PaymentExceptionKind,
  PaymentExceptionStatus,
  Prisma,
  ReservationStatus,
  ScopeType,
} from '../../generated/prisma/client.js';
import { AuditService } from '../audit.service.js';
import { ClockService } from '../events/clock.service.js';
import { TX_HOOK, type TxHook } from '../events/tx-hook.js';
import { PrismaService } from '../prisma.service.js';
import { isReceiptEligibleForConfirmedGross } from '../payments/br20-commit-evidence.policy.js';
import { MAIL_ADAPTER_PORT, type MailAdapterPort } from './mail-adapter.port.js';
import { TicketQrService } from './ticket-qr.service.js';

export interface FreeTicketIssuanceInput {
  reservationId: string;
  eventId: string;
  ticketTypeId: string;
  issuedAt: Date;
}

export interface IssuedTicketSummary {
  id: string;
  reservationId: string;
  eventId: string;
  issuedAt: string;
  qrToken: string;
}

export interface PaidIssuanceAdminContext {
  actorId: string;
  exceptionId: string;
}

export interface PaidIssuanceOutcome {
  status: 'ISSUED' | 'ALREADY_ISSUED' | 'ISSUANCE_FAILED' | 'INELIGIBLE';
  ticket: IssuedTicketSummary | null;
  emailDispatch?: {
    initiatedAt: string;
    accepted: boolean;
    errorCode?: string | null;
  };
  exceptionId?: string;
  errorCode?: string;
  message?: string;
}

export interface ResendEmailOutcome {
  ticketId: string;
  reservationId: string;
  recipientEmail: string;
  initiatedAt: string;
  accepted: boolean;
  errorCode: string | null;
}

@Injectable()
export class TicketIssuanceService {
  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(ClockService) private readonly clock: ClockService,
    @Inject(AuditService) private readonly audit: AuditService,
    @Inject(TicketQrService) private readonly qr: TicketQrService,
    @Inject(MAIL_ADAPTER_PORT) private readonly mail: MailAdapterPort,
    @Optional() @Inject(TX_HOOK) private readonly txHook?: TxHook,
  ) {}

  buildSignedQrToken(ticketId: string, eventId: string): string {
    return this.qr.sign(ticketId, eventId);
  }

  /**
   * F05 -> F06 single-transaction 0 VND free ticket issuance (FR-F05-03, FR-F06-02, TC-F06-10).
   * Executes inside the caller's Prisma transaction so any failure rolls back Reservation,
   * Allocation and Ticket atomically. Never creates a paid PaymentReceipt or IPN.
   */
  async issueFreeTicketInTransaction(
    tx: Prisma.TransactionClient,
    input: FreeTicketIssuanceInput,
  ): Promise<{ id: string; issuedAt: Date; qrToken: string }> {
    const existing = await tx.ticket.findUnique({
      where: { reservationId: input.reservationId },
      select: { id: true, issuedAt: true },
    });
    if (existing) {
      return {
        id: existing.id,
        issuedAt: existing.issuedAt,
        qrToken: this.qr.sign(existing.id, input.eventId),
      };
    }

    const created = await tx.ticket.create({
      data: {
        reservationId: input.reservationId,
        issuedAt: input.issuedAt,
      },
      select: { id: true, issuedAt: true },
    });

    return {
      id: created.id,
      issuedAt: created.issuedAt,
      qrToken: this.qr.sign(created.id, input.eventId),
    };
  }

  /**
   * FR-F06-03 / UC-17 / ADR-003: Initiates and logs confirmation email strictly AFTER
   * a 0 VND free-ticket transaction has committed. Failure never revokes the committed Ticket.
   */
  async dispatchFreeTicketEmailAfterCommit(ticketId: string): Promise<void> {
    const ticket = await this.prisma.ticket.findUnique({
      where: { id: ticketId },
      include: {
        reservation: {
          include: {
            attendee: {
              select: { id: true, email: true, displayName: true },
            },
            ticketType: {
              select: {
                name: true,
                event: { select: { id: true, title: true } },
              },
            },
          },
        },
      },
    });
    if (!ticket) return;

    const eventId = ticket.reservation.ticketType.event.id;
    const qrToken = this.qr.sign(ticket.id, eventId);
    await this.dispatchAndLogTicketEmail({
      ticketId: ticket.id,
      reservationId: ticket.reservationId,
      eventId,
      eventTitle: ticket.reservation.ticketType.event.title,
      ticketTypeName: ticket.reservation.ticketType.name,
      recipientEmail: ticket.reservation.attendee.email,
      recipientName: ticket.reservation.attendee.displayName,
      issuedAt: ticket.issuedAt.toISOString(),
      qrToken,
      triggeredBy: 'AUTO_ISSUANCE',
      actorId: null,
    });
  }

  /**
   * TX-B: Issues or reuses the single signed Ticket for an eligible CONFIRMED paid Reservation.
   * Serialises on `reservations FOR UPDATE` (shared lock order with F05 expiry, TX-A, and BR-19 refund).
   * Email delivery is initiated strictly AFTER TX-B commits (ADR-003, FR-F06-03).
   */
  async issuePaidTicket(
    reservationId: string,
    options: { adminRetry?: PaidIssuanceAdminContext } = {},
  ): Promise<PaidIssuanceOutcome> {
    const isAdminRetry = Boolean(options.adminRetry);
    let txResult:
      | {
          newlyIssued: boolean;
          ticket: IssuedTicketSummary;
          recipientEmail: string;
          recipientName: string;
          eventTitle: string;
          ticketTypeName: string;
        }
      | {
          ineligible: true;
          errorCode: string;
          message: string;
        };

    try {
      txResult = await this.prisma.$transaction(async (tx) => {
        const locked = await tx.$queryRaw<{ id: string }[]>`
          SELECT id FROM reservations WHERE id = ${reservationId} FOR UPDATE
        `;
        if (locked.length === 0) {
          throw new NotFoundException({
            code: 'RESERVATION_NOT_FOUND',
            message: 'Không tìm thấy đơn đặt vé.',
          });
        }

        await this.txHook?.onAfterLock?.(
          isAdminRetry ? 'adminRetryIssuance' : 'txBIssueTicket',
          reservationId,
          tx,
        );

        const reservation = await tx.reservation.findUniqueOrThrow({
          where: { id: reservationId },
          include: {
            allocation: { select: { id: true } },
            ticket: { select: { id: true, issuedAt: true } },
            confirmingPaymentReceipt: {
              select: {
                id: true,
                evidence: true,
                externalRefund: { select: { id: true } },
              },
            },
            attendee: {
              select: { id: true, email: true, displayName: true },
            },
            ticketType: {
              select: {
                id: true,
                name: true,
                event: { select: { id: true, title: true } },
              },
            },
          },
        });

        const eventId = reservation.ticketType.event.id;

        // Idempotent reuse of an already-committed Ticket (AC-F06-02.2, TC-F06-03 step 6).
        if (reservation.ticket) {
          return {
            newlyIssued: false,
            ticket: {
              id: reservation.ticket.id,
              reservationId: reservation.id,
              eventId,
              issuedAt: reservation.ticket.issuedAt.toISOString(),
              qrToken: this.qr.sign(reservation.ticket.id, eventId),
            },
            recipientEmail: reservation.attendee.email,
            recipientName: reservation.attendee.displayName,
            eventTitle: reservation.ticketType.event.title,
            ticketTypeName: reservation.ticketType.name,
          };
        }

        // Verify paid entitlement under lock: CONFIRMED, selected Confirming Receipt unrefunded, Allocation retained.
        if (
          reservation.status !== ReservationStatus.CONFIRMED ||
          !reservation.confirmingPaymentReceipt
        ) {
          return {
            ineligible: true as const,
            errorCode: 'RESERVATION_NOT_CONFIRMED',
            message: 'Đơn đặt vé chưa được xác nhận thanh toán hợp lệ.',
          };
        }

        if (reservation.confirmingPaymentReceipt.externalRefund) {
          return {
            ineligible: true as const,
            errorCode: 'CONFIRMING_RECEIPT_REFUNDED',
            message:
              'Biên nhận xác nhận đã được ghi nhận hoàn tiền ngoài hệ thống nên không thể phát vé.',
          };
        }

        // BR-20 defense-in-depth: never issue a Ticket when commit-before-expiry is unproven or in-flight.
        if (
          !isReceiptEligibleForConfirmedGross(
            reservation.confirmingPaymentReceipt.evidence,
          )
        ) {
          return {
            ineligible: true as const,
            errorCode: 'PENDING_COMMIT_TIME_EVIDENCE',
            message:
              'Chưa có bằng chứng xác minh mốc commit trước hạn theo BR-20 nên chưa thể phát vé.',
          };
        }

        if (!reservation.allocation) {
          return {
            ineligible: true as const,
            errorCode: 'ALLOCATION_NOT_RETAINED',
            message: 'Đơn không còn giữ suất vé hợp lệ để phát vé.',
          };
        }

        const now = this.clock.now();
        const ticket = await tx.ticket.create({
          data: {
            reservationId: reservation.id,
            issuedAt: now,
          },
          select: { id: true, issuedAt: true },
        });

        await tx.reservation.update({
          where: { id: reservation.id },
          data: { status: ReservationStatus.ISSUED },
        });

        if (options.adminRetry) {
          await tx.paymentException.updateMany({
            where: {
              id: options.adminRetry.exceptionId,
              reservationId: reservation.id,
              status: PaymentExceptionStatus.OPEN,
            },
            data: {
              status: PaymentExceptionStatus.RESOLVED,
              resolvedAt: now,
              resolvedById: options.adminRetry.actorId,
              resolutionNote: `Issued Ticket ${ticket.id} via Administrator retry.`,
            },
          });

          // BR-11 & TC-F06-03 step 8: audit entry commits atomically with issuance resolution.
          await this.audit.record(tx, {
            actorId: options.adminRetry.actorId,
            action: 'PAYMENT_EXCEPTION_ISSUANCE_RETRIED',
            targetType: 'PaymentException',
            targetId: options.adminRetry.exceptionId,
            scopeType: ScopeType.EVENT,
            scopeId: eventId,
            result: 'SUCCESS',
          });
        } else {
          // Resolve any open ISSUANCE_FAILURE exception if auto TX-B succeeded on a pending order.
          await tx.paymentException.updateMany({
            where: {
              reservationId: reservation.id,
              kind: PaymentExceptionKind.ISSUANCE_FAILURE,
              status: PaymentExceptionStatus.OPEN,
            },
            data: {
              status: PaymentExceptionStatus.RESOLVED,
              resolvedAt: now,
              resolutionNote: `Issued Ticket ${ticket.id}.`,
            },
          });
        }

        await this.txHook?.onAfterLock?.(
          'txBBeforeCommit',
          reservation.id,
          tx,
        );

        return {
          newlyIssued: true,
          ticket: {
            id: ticket.id,
            reservationId: reservation.id,
            eventId,
            issuedAt: ticket.issuedAt.toISOString(),
            qrToken: this.qr.sign(ticket.id, eventId),
          },
          recipientEmail: reservation.attendee.email,
          recipientName: reservation.attendee.displayName,
          eventTitle: reservation.ticketType.event.title,
          ticketTypeName: reservation.ticketType.name,
        };
      });
    } catch (error) {
      if (isAdminRetry) {
        // Admin retry errors must surface cleanly (UC-19 E2) while keeping exception OPEN & confirmed state intact.
        throw error;
      }
      // Automatic TX-B failure after TX-A: durably record OPEN ISSUANCE_FAILURE without losing CONFIRMED/Allocation.
      const exceptionId = await this.recordIssuanceFailureAfterRollback(
        reservationId,
        error,
      );
      return {
        status: 'ISSUANCE_FAILED',
        ticket: null,
        exceptionId,
        errorCode: 'TICKET_ISSUANCE_FAILED',
        message:
          error instanceof Error
            ? error.message
            : 'Ticket issuance failed before commit.',
      };
    }

    if ('ineligible' in txResult) {
      if (isAdminRetry) {
        throw new ConflictException({
          code: txResult.errorCode,
          message: txResult.message,
        });
      }
      return {
        status: 'INELIGIBLE',
        ticket: null,
        errorCode: txResult.errorCode,
        message: txResult.message,
      };
    }

    if (!txResult.newlyIssued) {
      return {
        status: 'ALREADY_ISSUED',
        ticket: txResult.ticket,
      };
    }

    // Strictly post-commit email dispatch (ADR-003, FR-F06-03): failure preserves the committed Ticket.
    const emailDispatch = await this.dispatchAndLogTicketEmail({
      ticketId: txResult.ticket.id,
      reservationId: txResult.ticket.reservationId,
      eventId: txResult.ticket.eventId,
      eventTitle: txResult.eventTitle,
      ticketTypeName: txResult.ticketTypeName,
      recipientEmail: txResult.recipientEmail,
      recipientName: txResult.recipientName,
      issuedAt: txResult.ticket.issuedAt,
      qrToken: txResult.ticket.qrToken,
      triggeredBy: 'AUTO_ISSUANCE',
      actorId: options.adminRetry?.actorId ?? null,
    });

    return {
      status: 'ISSUED',
      ticket: txResult.ticket,
      emailDispatch,
    };
  }

  /**
   * Administrator operations resend for an already-issued Ticket (FR-F06-03, TC-F06-11).
   * Always reuses the exact committed Ticket and signed QR without creating a new Ticket.
   */
  async resendTicketEmail(
    actorId: string,
    ticketId: string,
  ): Promise<ResendEmailOutcome> {
    const ticket = await this.prisma.ticket.findUnique({
      where: { id: ticketId },
      include: {
        reservation: {
          include: {
            attendee: {
              select: { id: true, email: true, displayName: true },
            },
            ticketType: {
              select: {
                name: true,
                event: { select: { id: true, title: true } },
              },
            },
          },
        },
      },
    });
    if (!ticket) {
      throw new NotFoundException({
        code: 'TICKET_NOT_FOUND',
        message: 'Không tìm thấy vé đã phát.',
      });
    }

    const eventId = ticket.reservation.ticketType.event.id;
    const qrToken = this.qr.sign(ticket.id, eventId);
    const dispatch = await this.dispatchAndLogTicketEmail({
      ticketId: ticket.id,
      reservationId: ticket.reservationId,
      eventId,
      eventTitle: ticket.reservation.ticketType.event.title,
      ticketTypeName: ticket.reservation.ticketType.name,
      recipientEmail: ticket.reservation.attendee.email,
      recipientName: ticket.reservation.attendee.displayName,
      issuedAt: ticket.issuedAt.toISOString(),
      qrToken,
      triggeredBy: 'ADMIN_RESEND',
      actorId,
    });

    await this.prisma.$transaction(async (tx) => {
      await this.audit.record(tx, {
        actorId,
        action: 'TICKET_EMAIL_RESENT',
        targetType: 'Ticket',
        targetId: ticket.id,
        scopeType: ScopeType.EVENT,
        scopeId: eventId,
        result: dispatch.accepted ? 'SUCCESS' : 'FAILED',
      });
    });

    return {
      ticketId: ticket.id,
      reservationId: ticket.reservationId,
      recipientEmail: ticket.reservation.attendee.email,
      initiatedAt: dispatch.initiatedAt,
      accepted: dispatch.accepted,
      errorCode: dispatch.errorCode ?? null,
    };
  }

  private async dispatchAndLogTicketEmail(input: {
    ticketId: string;
    reservationId: string;
    eventId: string;
    eventTitle: string;
    ticketTypeName: string;
    recipientEmail: string;
    recipientName: string;
    issuedAt: string;
    qrToken: string;
    triggeredBy: 'AUTO_ISSUANCE' | 'ADMIN_RESEND';
    actorId: string | null;
  }): Promise<{
    initiatedAt: string;
    accepted: boolean;
    errorCode: string | null;
  }> {
    const initiatedAt = this.clock.now();
    let accepted = false;
    let errorCode: string | null = null;
    try {
      const result = await this.mail.sendTicketEmail({
        ticketId: input.ticketId,
        reservationId: input.reservationId,
        eventId: input.eventId,
        eventTitle: input.eventTitle,
        ticketTypeName: input.ticketTypeName,
        recipientEmail: input.recipientEmail,
        recipientName: input.recipientName,
        issuedAt: input.issuedAt,
        qrToken: input.qrToken,
        triggeredBy: input.triggeredBy,
      });
      accepted = result.accepted;
      errorCode = result.accepted
        ? null
        : (result.errorCode ?? 'MAIL_DISPATCH_FAILED');
    } catch (error) {
      accepted = false;
      errorCode =
        error instanceof Error ? error.message.slice(0, 120) : 'MAIL_THROW';
    }

    await this.prisma.ticketEmailDispatch.create({
      data: {
        ticketId: input.ticketId,
        recipientEmail: input.recipientEmail,
        triggeredBy: input.triggeredBy,
        actorId: input.actorId,
        status: accepted ? 'ACCEPTED' : 'FAILED',
        errorCode,
        initiatedAt,
      },
    });

    return {
      initiatedAt: initiatedAt.toISOString(),
      accepted,
      errorCode,
    };
  }

  private async recordIssuanceFailureAfterRollback(
    reservationId: string,
    error: unknown,
  ): Promise<string | undefined> {
    const reservation = await this.prisma.reservation.findUnique({
      where: { id: reservationId },
      select: {
        id: true,
        confirmingPaymentReceiptId: true,
      },
    });
    if (!reservation) return undefined;

    const existing = await this.prisma.paymentException.findFirst({
      where: {
        reservationId: reservation.id,
        kind: PaymentExceptionKind.ISSUANCE_FAILURE,
        status: PaymentExceptionStatus.OPEN,
      },
      select: { id: true },
    });
    if (existing) return existing.id;

    const reason =
      error instanceof Error
        ? `Ticket issuance failed before commit: ${error.message}`
        : 'Ticket issuance failed before commit.';

    const dedupKey = `issuance-failure:${reservation.id}`;
    try {
      const created = await this.prisma.paymentException.create({
        data: {
          reservationId: reservation.id,
          paymentReceiptId: reservation.confirmingPaymentReceiptId,
          kind: PaymentExceptionKind.ISSUANCE_FAILURE,
          status: PaymentExceptionStatus.OPEN,
          dedupKey,
          reason: reason.slice(0, 500),
          evidence: {
            stage: 'TX_B',
            recordedAt: this.clock.now().toISOString(),
            errorMessage: reason.slice(0, 500),
          },
        },
        select: { id: true },
      });
      return created.id;
    } catch (createError) {
      if (
        createError instanceof Prisma.PrismaClientKnownRequestError &&
        createError.code === 'P2002'
      ) {
        const raced = await this.prisma.paymentException.findUnique({
          where: { dedupKey },
          select: { id: true },
        });
        return raced?.id;
      }
      throw createError;
    }
  }
}
