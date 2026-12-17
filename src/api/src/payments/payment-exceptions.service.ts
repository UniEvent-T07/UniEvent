import {
  BadRequestException,
  ConflictException,
  Inject,
  Injectable,
  NotFoundException,
  Optional,
} from '@nestjs/common';
import {
  PaymentExceptionKind,
  PaymentExceptionStatus,
  PaymentReconciliationStatus,
  Prisma,
  ReservationStatus,
  ScopeType,
} from '../../generated/prisma/client.js';
import { AuditService } from '../audit.service.js';
import type { SessionRequest } from '../auth/session.service.js';
import { ClockService } from '../events/clock.service.js';
import { TX_HOOK, type TxHook } from '../events/tx-hook.js';
import { PrismaService } from '../prisma.service.js';
import {
  TicketIssuanceService,
  type PaidIssuanceOutcome,
  type ResendEmailOutcome,
} from '../tickets/ticket-issuance.service.js';
import { validateExternalRefundInput } from './sepay-ipn.rules.js';

type SessionUser = NonNullable<SessionRequest['sessionUser']>;

const exceptionDetailInclude = {
  paymentReceipt: {
    include: {
      externalRefund: true,
    },
  },
  externalRefund: true,
  policyReviews: {
    orderBy: { createdAt: 'desc' as const },
  },
  reservation: {
    include: {
      allocation: { select: { id: true } },
      ticket: {
        include: {
          attendance: true,
          emailDispatches: {
            orderBy: { initiatedAt: 'desc' as const },
            take: 5,
          },
        },
      },
      attendee: {
        select: { id: true, displayName: true, email: true },
      },
      ticketType: {
        select: {
          id: true,
          name: true,
          priceVnd: true,
          event: { select: { id: true, title: true } },
        },
      },
    },
  },
} as const;

type ExceptionDetailRecord = Prisma.PaymentExceptionGetPayload<{
  include: typeof exceptionDetailInclude;
}>;

function isUniqueConstraintError(error: unknown): boolean {
  return (
    error instanceof Prisma.PrismaClientKnownRequestError &&
    error.code === 'P2002'
  );
}

type Br20CommitProof =
  | 'PROVEN_BEFORE_EXPIRY'
  | 'OBSERVED_BEFORE_EXPIRY'
  | 'UNPROVEN_COMMIT_TIME';

function classifyBr20CommitProof(
  evidence: Prisma.JsonValue | null | undefined,
  expiresAt: Date | null,
  now: Date,
): Br20CommitProof {
  if (!evidence || typeof evidence !== 'object' || Array.isArray(evidence)) {
    return 'PROVEN_BEFORE_EXPIRY';
  }
  const evObj = evidence as Record<string, unknown>;
  const rule = typeof evObj.rule === 'string' ? evObj.rule : null;
  const br20Obj =
    evObj.br20Evidence &&
    typeof evObj.br20Evidence === 'object' &&
    !Array.isArray(evObj.br20Evidence)
      ? (evObj.br20Evidence as Record<string, unknown>)
      : null;
  const verdict = typeof br20Obj?.verdict === 'string' ? br20Obj.verdict : null;

  if (
    rule === 'R11_PENDING_COMMIT_TIME_EVIDENCE' ||
    verdict === 'PENDING_COMMIT_TIME_EVIDENCE' ||
    verdict === 'LATE'
  ) {
    return 'UNPROVEN_COMMIT_TIME';
  }
  if (verdict === 'BEFORE_EXPIRY') {
    return 'PROVEN_BEFORE_EXPIRY';
  }
  if (rule === 'R11_CONFIRMING') {
    if (expiresAt !== null && now.getTime() < expiresAt.getTime()) {
      return 'OBSERVED_BEFORE_EXPIRY';
    }
    return 'UNPROVEN_COMMIT_TIME';
  }
  return 'PROVEN_BEFORE_EXPIRY';
}

export interface PaymentExceptionSummaryDto {
  id: string;
  kind: PaymentExceptionKind;
  status: PaymentExceptionStatus;
  reason: string | null;
  resolutionNote: string | null;
  createdAt: string;
  resolvedAt: string | null;
  reservationId: string | null;
  paymentReceiptId: string | null;
  invoiceCode: string | null;
  providerReference: string | null;
  amountVnd: number | null;
  currency: string | null;
  reconciliationStatus: PaymentReconciliationStatus | null;
  reservationStatus: ReservationStatus | null;
  allocationRetained: boolean;
  isSelectedConfirmingReceipt: boolean;
  hasIssuedTicket: boolean;
  ticketId: string | null;
  hasExternalRefund: boolean;
  policyReviewCount: number;
  eventTitle: string | null;
  ticketTypeName: string | null;
  canRetryIssuance: boolean;
  canRecordExternalRefund: boolean;
  canResendEmail: boolean;
}

export interface PaymentExceptionDetailDto extends PaymentExceptionSummaryDto {
  evidence: unknown;
  receipt: {
    id: string;
    providerReference: string;
    invoiceCode: string | null;
    amountVnd: number | null;
    currency: string | null;
    reconciliationStatus: PaymentReconciliationStatus | null;
    receivedAt: string;
    evidence: unknown;
  } | null;
  reservation: {
    id: string;
    status: ReservationStatus;
    priceVnd: number;
    invoiceCode: string | null;
    expiresAt: string | null;
    confirmingPaymentReceiptId: string | null;
    allocationRetained: boolean;
    attendee: { id: string; displayName: string; email: string };
    event: { id: string; title: string };
    ticketType: { id: string; name: string; priceVnd: number };
    ticket: {
      id: string;
      issuedAt: string;
      checkedInAt: string | null;
      checkedOutAt: string | null;
      emailDispatches: {
        id: string;
        status: string;
        triggeredBy: string;
        initiatedAt: string;
        errorCode: string | null;
      }[];
    } | null;
  } | null;
  externalRefund: {
    id: string;
    paymentReceiptId: string;
    recordedById: string;
    transferReference: string;
    amountVnd: number;
    refundedAt: string;
    reason: string;
    transferEvidence: string;
    payerNotificationEvidence: string;
  } | null;
  policyReviews: {
    id: string;
    policyStatus: string;
    reasonCode: string;
    amountVnd: number;
    transferReference: string;
    refundedAt: string;
    reason: string;
    transferEvidence: string;
    payerNotificationEvidence: string;
    createdAt: string;
  }[];
  auditEntries: {
    id: string;
    actorId: string;
    action: string;
    targetType: string;
    targetId: string;
    result: string;
    occurredAt: string;
  }[];
}

export interface ExternalRefundResolutionResult {
  exceptionId: string;
  status: PaymentExceptionStatus;
  externalRefundId: string;
  paymentReceiptId: string;
  amountVnd: number;
  transferReference: string;
  allocationReleased: boolean;
  reservationStatus: ReservationStatus | null;
  auditId: string;
}

@Injectable()
export class PaymentExceptionsService {
  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(ClockService) private readonly clock: ClockService,
    @Inject(AuditService) private readonly audit: AuditService,
    @Inject(TicketIssuanceService)
    private readonly ticketIssuance: TicketIssuanceService,
    @Optional() @Inject(TX_HOOK) private readonly txHook?: TxHook,
  ) {}

  private toSummary(record: ExceptionDetailRecord): PaymentExceptionSummaryDto {
    const receipt = record.paymentReceipt;
    const reservation = record.reservation;
    const refund = record.externalRefund ?? receipt?.externalRefund ?? null;
    const allocationRetained = reservation?.allocation !== null && reservation !== null;
    const isSelectedConfirmingReceipt = Boolean(
      reservation &&
        receipt &&
        reservation.confirmingPaymentReceiptId === receipt.id,
    );
    const hasIssuedTicket = Boolean(reservation?.ticket);

    const canRetryIssuance =
      record.kind === PaymentExceptionKind.ISSUANCE_FAILURE &&
      reservation !== null &&
      ((record.status === PaymentExceptionStatus.OPEN &&
        reservation.status === ReservationStatus.CONFIRMED &&
        allocationRetained &&
        !refund) ||
        hasIssuedTicket);

    const canRecordExternalRefund =
      record.status === PaymentExceptionStatus.OPEN &&
      receipt !== null &&
      receipt.amountVnd !== null &&
      receipt.amountVnd > 0 &&
      !refund;

    const canResendEmail = Boolean(reservation?.ticket);

    return {
      id: record.id,
      kind: record.kind,
      status: record.status,
      reason: record.reason,
      resolutionNote: record.resolutionNote,
      createdAt: record.createdAt.toISOString(),
      resolvedAt: record.resolvedAt?.toISOString() ?? null,
      reservationId: record.reservationId,
      paymentReceiptId: record.paymentReceiptId,
      invoiceCode: receipt?.invoiceCode ?? reservation?.invoiceCode ?? null,
      providerReference: receipt?.providerReference ?? null,
      amountVnd: receipt?.amountVnd ?? reservation?.priceVnd ?? null,
      currency: receipt?.currency ?? 'VND',
      reconciliationStatus: receipt?.reconciliationStatus ?? null,
      reservationStatus: reservation?.status ?? null,
      allocationRetained,
      isSelectedConfirmingReceipt,
      hasIssuedTicket,
      ticketId: reservation?.ticket?.id ?? null,
      hasExternalRefund: refund !== null,
      policyReviewCount: record.policyReviews.length,
      eventTitle: reservation?.ticketType.event.title ?? null,
      ticketTypeName: reservation?.ticketType.name ?? null,
      canRetryIssuance,
      canRecordExternalRefund,
      canResendEmail,
    };
  }

  /**
   * App-level recovery for TC-F06-19 (FR-F06-05, FR-F06-07, BR-20, D1):
   * Discovers paid CONFIRMED Reservations that still retain their Allocation, have no Ticket,
   * no ExternalRefund, and no OPEN ISSUANCE_FAILURE exception yet (e.g. process stopped after
   * a durable TX-A commit before TX-B ran).
   *
   * - If timely TX-A commit before `expires_at` is proven (`BEFORE_EXPIRY` or observed strictly
   *   before `expires_at`), creates one idempotent OPEN `ISSUANCE_FAILURE` exception so an
   *   Administrator can retry TX-B under UC-19.
   * - If timely commit before `expires_at` is NOT proven under BR-20, withholds issuance,
   *   clears the unverified confirming link / CONFIRMED status so Gross Confirmed Revenue stays 0,
   *   and retains the receipt under an OPEN `LATE_PAYMENT` (Pending commit-time evidence) exception.
   */
  async reconcileUnissuedConfirmedReservations(): Promise<{
    recoveredIssuanceFailureIds: string[];
    pendingCommitEvidenceIds: string[];
  }> {
    const candidates = await this.prisma.reservation.findMany({
      where: {
        status: ReservationStatus.CONFIRMED,
        priceVnd: { gt: 0 },
        confirmingPaymentReceiptId: { not: null },
        allocation: { isNot: null },
        ticket: { is: null },
        confirmingPaymentReceipt: {
          externalRefund: { is: null },
        },
        paymentExceptions: {
          none: {
            kind: PaymentExceptionKind.ISSUANCE_FAILURE,
            status: PaymentExceptionStatus.OPEN,
          },
        },
      },
      select: { id: true },
    });

    const recoveredIssuanceFailureIds: string[] = [];
    const pendingCommitEvidenceIds: string[] = [];

    for (const candidate of candidates) {
      const outcome = await this.prisma.$transaction(async (tx) => {
        await tx.$queryRaw<{ id: string }[]>`
          SELECT id FROM reservations WHERE id = ${candidate.id} FOR UPDATE
        `;

        const reservation = await tx.reservation.findUnique({
          where: { id: candidate.id },
          include: {
            allocation: { select: { id: true } },
            ticket: { select: { id: true } },
            confirmingPaymentReceipt: {
              include: {
                externalRefund: { select: { id: true } },
              },
            },
            paymentExceptions: {
              where: {
                kind: PaymentExceptionKind.ISSUANCE_FAILURE,
                status: PaymentExceptionStatus.OPEN,
              },
              select: { id: true },
            },
          },
        });

        if (
          !reservation ||
          reservation.status !== ReservationStatus.CONFIRMED ||
          reservation.priceVnd <= 0 ||
          !reservation.allocation ||
          reservation.ticket ||
          !reservation.confirmingPaymentReceipt ||
          reservation.confirmingPaymentReceipt.externalRefund ||
          reservation.paymentExceptions.length > 0
        ) {
          return null;
        }

        const now = this.clock.now();
        const receipt = reservation.confirmingPaymentReceipt;
        const proof = classifyBr20CommitProof(
          receipt.evidence,
          reservation.expiresAt,
          now,
        );

        if (proof === 'UNPROVEN_COMMIT_TIME') {
          const existingEv =
            receipt.evidence &&
            typeof receipt.evidence === 'object' &&
            !Array.isArray(receipt.evidence)
              ? (receipt.evidence as Record<string, unknown>)
              : {};
          await tx.paymentReceipt.update({
            where: { id: receipt.id },
            data: {
              evidence: {
                ...existingEv,
                rule: 'R11_PENDING_COMMIT_TIME_EVIDENCE',
                br20Evidence: {
                  ...(existingEv.br20Evidence &&
                  typeof existingEv.br20Evidence === 'object' &&
                  !Array.isArray(existingEv.br20Evidence)
                    ? (existingEv.br20Evidence as Record<string, unknown>)
                    : {}),
                  originalExpiresAt: reservation.expiresAt?.toISOString() ?? null,
                  commitUpperBoundAt: now.toISOString(),
                  verdict: 'PENDING_COMMIT_TIME_EVIDENCE',
                  rolledBack: false,
                },
              } as unknown as Prisma.InputJsonValue,
            },
          });

          const pendingDedupKey = `br20-pending:${receipt.providerReference}`;
          const existingPending = await tx.paymentException.findUnique({
            where: { dedupKey: pendingDedupKey },
            select: { id: true },
          });
          if (existingPending) {
            return { kind: 'PENDING' as const, id: existingPending.id };
          }
          const createdPending = await tx.paymentException.create({
            data: {
              reservationId: reservation.id,
              paymentReceiptId: receipt.id,
              kind: PaymentExceptionKind.LATE_PAYMENT,
              status: PaymentExceptionStatus.OPEN,
              dedupKey: pendingDedupKey,
              reason:
                'Pending commit-time evidence: TX-A commit before original expires_at could not be proven during recovery; gross revenue recognition and Ticket issuance withheld pending reconciliation.',
              evidence: {
                rule: 'R11_PENDING_COMMIT_TIME_EVIDENCE',
                stage: 'POST_TX_A_RECOVERY',
                reconciledAt: now.toISOString(),
                originalExpiresAt: reservation.expiresAt?.toISOString() ?? null,
              },
            },
            select: { id: true },
          });
          return { kind: 'PENDING' as const, id: createdPending.id };
        }

        if (proof === 'OBSERVED_BEFORE_EXPIRY' && reservation.expiresAt) {
          const existingEv =
            receipt.evidence &&
            typeof receipt.evidence === 'object' &&
            !Array.isArray(receipt.evidence)
              ? (receipt.evidence as Record<string, unknown>)
              : {};
          await tx.paymentReceipt.update({
            where: { id: receipt.id },
            data: {
              evidence: {
                ...existingEv,
                rule: 'R11_CONFIRMING',
                br20Evidence: {
                  originalExpiresAt: reservation.expiresAt.toISOString(),
                  commitUpperBoundAt: now.toISOString(),
                  verdict: 'BEFORE_EXPIRY',
                  rolledBack: false,
                  observedDuringRecovery: true,
                },
              } as unknown as Prisma.InputJsonValue,
            },
          });
        }

        const dedupKey = `issuance-failure:${reservation.id}`;
        const existingByKey = await tx.paymentException.findUnique({
          where: { dedupKey },
          select: { id: true },
        });
        if (existingByKey) {
          return { kind: 'RECOVERED' as const, id: existingByKey.id };
        }

        const created = await tx.paymentException.create({
          data: {
            reservationId: reservation.id,
            paymentReceiptId: receipt.id,
            kind: PaymentExceptionKind.ISSUANCE_FAILURE,
            status: PaymentExceptionStatus.OPEN,
            dedupKey,
            reason:
              'Confirmed paid Reservation has no issued Ticket after durable timely TX-A commit; queued for Administrator issuance retry (UC-19).',
            evidence: {
              stage: 'POST_TX_A_RECOVERY',
              recoveredAt: now.toISOString(),
              br20Proof: proof,
            },
          },
          select: { id: true },
        });
        return { kind: 'RECOVERED' as const, id: created.id };
      });

      if (outcome?.kind === 'RECOVERED') {
        recoveredIssuanceFailureIds.push(outcome.id);
      } else if (outcome?.kind === 'PENDING') {
        pendingCommitEvidenceIds.push(outcome.id);
      }
    }

    return {
      recoveredIssuanceFailureIds,
      pendingCommitEvidenceIds,
    };
  }

  async listExceptions(query: {
    status?: string;
    kind?: string;
    providerReference?: string;
    invoiceCode?: string;
  }) {
    // Ensure any confirmed-unissued Reservations whose process stopped after TX-A are surfaced for UC-19 retry.
    await this.reconcileUnissuedConfirmedReservations();

    const where: Prisma.PaymentExceptionWhereInput = {};
    if (query.status === 'OPEN' || query.status === 'RESOLVED') {
      where.status = query.status;
    }
    if (
      query.kind &&
      Object.values(PaymentExceptionKind).includes(
        query.kind as PaymentExceptionKind,
      )
    ) {
      where.kind = query.kind as PaymentExceptionKind;
    }
    if (query.providerReference?.trim()) {
      where.paymentReceipt = {
        providerReference: query.providerReference.trim(),
      };
    }
    if (query.invoiceCode?.trim()) {
      const code = query.invoiceCode.trim();
      where.OR = [
        { paymentReceipt: { invoiceCode: code } },
        { reservation: { invoiceCode: code } },
      ];
    }

    const [records, anomalyEvidences, policyReviews, emailDispatches] =
      await Promise.all([
        this.prisma.paymentException.findMany({
          where,
          include: exceptionDetailInclude,
          orderBy: [{ status: 'asc' }, { createdAt: 'desc' }],
        }),
        this.prisma.paymentAnomalyEvidence.findMany({
          where: {
            ...(query.providerReference?.trim()
              ? { providerReference: query.providerReference.trim() }
              : {}),
            ...(query.invoiceCode?.trim()
              ? { invoiceCode: query.invoiceCode.trim() }
              : {}),
          },
          orderBy: { createdAt: 'desc' },
        }),
        this.prisma.policyReviewRecord.findMany({
          orderBy: { createdAt: 'desc' },
          take: 100,
        }),
        this.prisma.ticketEmailDispatch.findMany({
          orderBy: [{ initiatedAt: 'desc' }, { id: 'desc' }],
          take: 200,
          include: {
            ticket: {
              include: {
                reservation: {
                  select: {
                    id: true,
                    invoiceCode: true,
                    ticketType: {
                      select: {
                        name: true,
                        event: { select: { id: true, title: true } },
                      },
                    },
                  },
                },
              },
            },
          },
        }),
      ]);

    // Identify tickets whose email has never succeeded and whose latest dispatch failed (FR-F06-03, TC-F06-11).
    const acceptedTicketIds = new Set(
      emailDispatches
        .filter((dispatch) => dispatch.status === 'ACCEPTED')
        .map((dispatch) => dispatch.ticketId),
    );
    const seenTicketIds = new Set<string>();
    const failedEmailDispatches = [];
    for (const dispatch of emailDispatches) {
      if (
        seenTicketIds.has(dispatch.ticketId) ||
        acceptedTicketIds.has(dispatch.ticketId)
      ) {
        continue;
      }
      seenTicketIds.add(dispatch.ticketId);
      if (dispatch.status === 'FAILED') {
        failedEmailDispatches.push({
          dispatchId: dispatch.id,
          ticketId: dispatch.ticketId,
          reservationId: dispatch.ticket.reservationId,
          invoiceCode: dispatch.ticket.reservation.invoiceCode,
          eventTitle: dispatch.ticket.reservation.ticketType.event.title,
          ticketTypeName: dispatch.ticket.reservation.ticketType.name,
          recipientEmail: dispatch.recipientEmail,
          errorCode: dispatch.errorCode,
          initiatedAt: dispatch.initiatedAt.toISOString(),
        });
      }
    }

    return {
      exceptions: records.map((record) => this.toSummary(record)),
      anomalyEvidences: anomalyEvidences.map((item) => ({
        id: item.id,
        kind: item.kind,
        status: item.status,
        providerReference: item.providerReference,
        invoiceCode: item.invoiceCode,
        reservationId: item.reservationId,
        existingReceiptId: item.existingReceiptId,
        reason: item.reason,
        evidence: item.evidence,
        createdAt: item.createdAt.toISOString(),
      })),
      policyReviews: policyReviews.map((review) => ({
        id: review.id,
        policyStatus: review.policyStatus,
        reasonCode: review.reasonCode,
        paymentReceiptId: review.paymentReceiptId,
        paymentExceptionId: review.paymentExceptionId,
        reservationId: review.reservationId,
        ticketId: review.ticketId,
        amountVnd: review.amountVnd,
        transferReference: review.transferReference,
        refundedAt: review.refundedAt.toISOString(),
        reason: review.reason,
        transferEvidence: review.transferEvidence,
        payerNotificationEvidence: review.payerNotificationEvidence,
        createdAt: review.createdAt.toISOString(),
      })),
      failedEmailDispatches,
    };
  }

  async getExceptionDetail(id: string): Promise<PaymentExceptionDetailDto> {
    const record = await this.prisma.paymentException.findUnique({
      where: { id },
      include: exceptionDetailInclude,
    });
    if (!record) {
      throw new NotFoundException({
        code: 'PAYMENT_EXCEPTION_NOT_FOUND',
        message: 'Không tìm thấy hồ sơ ngoại lệ thanh toán.',
      });
    }

    const audits = await this.prisma.auditLog.findMany({
      where: {
        targetType: 'PaymentException',
        targetId: record.id,
      },
      orderBy: { occurredAt: 'desc' },
    });

    const summary = this.toSummary(record);
    const refund = record.externalRefund ?? record.paymentReceipt?.externalRefund ?? null;

    return {
      ...summary,
      evidence: record.evidence,
      receipt: record.paymentReceipt
        ? {
            id: record.paymentReceipt.id,
            providerReference: record.paymentReceipt.providerReference,
            invoiceCode: record.paymentReceipt.invoiceCode,
            amountVnd: record.paymentReceipt.amountVnd,
            currency: record.paymentReceipt.currency,
            reconciliationStatus: record.paymentReceipt.reconciliationStatus,
            receivedAt: record.paymentReceipt.receivedAt.toISOString(),
            evidence: record.paymentReceipt.evidence,
          }
        : null,
      reservation: record.reservation
        ? {
            id: record.reservation.id,
            status: record.reservation.status,
            priceVnd: record.reservation.priceVnd,
            invoiceCode: record.reservation.invoiceCode,
            expiresAt: record.reservation.expiresAt?.toISOString() ?? null,
            confirmingPaymentReceiptId:
              record.reservation.confirmingPaymentReceiptId,
            allocationRetained: record.reservation.allocation !== null,
            attendee: record.reservation.attendee,
            event: record.reservation.ticketType.event,
            ticketType: {
              id: record.reservation.ticketType.id,
              name: record.reservation.ticketType.name,
              priceVnd: record.reservation.ticketType.priceVnd,
            },
            ticket: record.reservation.ticket
              ? {
                  id: record.reservation.ticket.id,
                  issuedAt: record.reservation.ticket.issuedAt.toISOString(),
                  checkedInAt:
                    record.reservation.ticket.attendance?.checkedInAt?.toISOString() ??
                    null,
                  checkedOutAt:
                    record.reservation.ticket.attendance?.checkedOutAt?.toISOString() ??
                    null,
                  emailDispatches:
                    record.reservation.ticket.emailDispatches.map((d) => ({
                      id: d.id,
                      status: d.status,
                      triggeredBy: d.triggeredBy,
                      initiatedAt: d.initiatedAt.toISOString(),
                      errorCode: d.errorCode,
                    })),
                }
              : null,
          }
        : null,
      externalRefund: refund
        ? {
            id: refund.id,
            paymentReceiptId: refund.paymentReceiptId,
            recordedById: refund.recordedById,
            transferReference: refund.transferReference,
            amountVnd: refund.amountVnd,
            refundedAt: refund.refundedAt.toISOString(),
            reason: refund.reason,
            transferEvidence: refund.transferEvidence,
            payerNotificationEvidence: refund.payerNotificationEvidence,
          }
        : null,
      policyReviews: record.policyReviews.map((review) => ({
        id: review.id,
        policyStatus: review.policyStatus,
        reasonCode: review.reasonCode,
        amountVnd: review.amountVnd,
        transferReference: review.transferReference,
        refundedAt: review.refundedAt.toISOString(),
        reason: review.reason,
        transferEvidence: review.transferEvidence,
        payerNotificationEvidence: review.payerNotificationEvidence,
        createdAt: review.createdAt.toISOString(),
      })),
      auditEntries: audits.map((entry) => ({
        id: entry.id,
        actorId: entry.actorId,
        action: entry.action,
        targetType: entry.targetType,
        targetId: entry.targetId,
        result: entry.result,
        occurredAt: entry.occurredAt.toISOString(),
      })),
    };
  }

  /**
   * FR-F06-07, UC-19, TC-F06-03: Active Administrator safely retries TX-B issuance for an ISSUANCE_FAILURE exception.
   * Returns the exact same Ticket ID on post-commit retry (AC-F06-02.2, TC-F06-03 step 6).
   */
  async retryIssuance(
    actor: SessionUser,
    exceptionId: string,
  ): Promise<PaidIssuanceOutcome & { exceptionId: string }> {
    const exception = await this.prisma.paymentException.findUnique({
      where: { id: exceptionId },
      select: {
        id: true,
        kind: true,
        status: true,
        reservationId: true,
      },
    });
    if (!exception) {
      throw new NotFoundException({
        code: 'PAYMENT_EXCEPTION_NOT_FOUND',
        message: 'Không tìm thấy hồ sơ ngoại lệ thanh toán.',
      });
    }
    if (
      exception.kind !== PaymentExceptionKind.ISSUANCE_FAILURE ||
      !exception.reservationId
    ) {
      throw new ConflictException({
        code: 'EXCEPTION_NOT_RETRYABLE',
        message: 'Hồ sơ ngoại lệ này không thuộc loại lỗi phát hành vé.',
      });
    }

    const result = await this.ticketIssuance.issuePaidTicket(
      exception.reservationId,
      {
        adminRetry: {
          actorId: actor.id,
          exceptionId: exception.id,
        },
      },
    );

    return {
      ...result,
      exceptionId: exception.id,
    };
  }

  /**
   * FR-F06-03, TC-F06-11: Active Administrator resends email for an issued Ticket linked to an exception.
   */
  async resendTicketEmailForException(
    actor: SessionUser,
    exceptionId: string,
  ): Promise<ResendEmailOutcome> {
    const exception = await this.prisma.paymentException.findUnique({
      where: { id: exceptionId },
      include: {
        reservation: {
          select: {
            ticket: { select: { id: true } },
          },
        },
      },
    });
    if (!exception) {
      throw new NotFoundException({
        code: 'PAYMENT_EXCEPTION_NOT_FOUND',
        message: 'Không tìm thấy hồ sơ ngoại lệ thanh toán.',
      });
    }
    const ticketId = exception.reservation?.ticket?.id;
    if (!ticketId) {
      throw new ConflictException({
        code: 'TICKET_NOT_ISSUED',
        message: 'Chưa có vé đã phát để gửi lại email.',
      });
    }
    return this.ticketIssuance.resendTicketEmail(actor.id, ticketId);
  }

  /**
   * FR-F06-03, TC-F06-11: Active Administrator resends email directly by committed Ticket ID
   * even when TX-A/TX-B succeeded with no PaymentException.
   */
  async resendTicketEmailByTicketId(
    actor: SessionUser,
    ticketId: string,
  ): Promise<ResendEmailOutcome> {
    return this.ticketIssuance.resendTicketEmail(actor.id, ticketId);
  }

  /**
   * FR-F06-07, BR-19, DT-F06-03, DT-F06-04: Record a completed full external bank refund.
   * Never performs an outbound money transfer. Serialises on `reservations FOR UPDATE` with TX-B.
   * Only a valid full refund of the selected Confirming Receipt before issuance releases its Allocation.
   */
  async recordExternalRefund(
    actor: SessionUser,
    exceptionId: string,
    rawBody: unknown,
  ): Promise<ExternalRefundResolutionResult> {
    const now = this.clock.now();
    const validated = validateExternalRefundInput(rawBody, now);
    if (!validated.ok) {
      throw new BadRequestException({
        code: 'INVALID_EXTERNAL_REFUND_INPUT',
        message: validated.message,
        errors: validated.fieldErrors,
      });
    }
    const input = validated.value;

    const initialException = await this.prisma.paymentException.findUnique({
      where: { id: exceptionId },
      select: { id: true, reservationId: true, paymentReceiptId: true },
    });
    if (!initialException) {
      throw new NotFoundException({
        code: 'PAYMENT_EXCEPTION_NOT_FOUND',
        message: 'Không tìm thấy hồ sơ ngoại lệ thanh toán.',
      });
    }

    type TxOutcome =
      | { kind: 'RESOLVED'; result: ExternalRefundResolutionResult }
      | {
          kind: 'POLICY_REVIEW';
          code: string;
          message: string;
          policyReviewId: string;
        };

    let txOutcome: TxOutcome;
    try {
      txOutcome = await this.prisma.$transaction(async (tx) => {
        // Shared lock discipline with TX-B (DT-F06-04, TC-F06-21): lock Reservation FIRST when present.
        if (initialException.reservationId) {
          await tx.$queryRaw<{ id: string }[]>`
            SELECT id FROM reservations WHERE id = ${initialException.reservationId} FOR UPDATE
          `;
        } else {
          await tx.$queryRaw<{ id: string }[]>`
            SELECT id FROM payment_exceptions WHERE id = ${exceptionId} FOR UPDATE
          `;
        }

        await this.txHook?.onAfterLock?.(
          'recordExternalRefund',
          initialException.reservationId ?? exceptionId,
          tx,
        );

        const exception = await tx.paymentException.findUniqueOrThrow({
          where: { id: exceptionId },
          include: {
            externalRefund: true,
            paymentReceipt: {
              include: {
                externalRefund: true,
              },
            },
            reservation: {
              include: {
                allocation: { select: { id: true } },
                ticket: { include: { attendance: true } },
                ticketType: { select: { eventId: true } },
              },
            },
          },
        });

        const receipt = exception.paymentReceipt;
        const reservation = exception.reservation;
        const isSelectedConfirmingReceipt = Boolean(
          reservation &&
            receipt &&
            reservation.confirmingPaymentReceiptId === receipt.id,
        );

        // AC-F06-07.5, TC-F06-16, TC-F06-21 (issuance-first):
        // If an issued/used Ticket already exists for this selected payment, NEVER close/reopen exception,
        // NEVER release Allocation, NEVER alter Ticket/Attendance; retain evidence for manual policy review!
        if (
          reservation?.ticket &&
          (isSelectedConfirmingReceipt ||
            exception.kind === PaymentExceptionKind.ISSUANCE_FAILURE)
        ) {
          const reasonCode = reservation.ticket.attendance?.checkedInAt
            ? 'USED_TICKET_EXTERNAL_REFUND'
            : 'ISSUED_TICKET_EXTERNAL_REFUND';
          const review = await tx.policyReviewRecord.create({
            data: {
              paymentReceiptId: receipt?.id ?? null,
              paymentExceptionId: exception.id,
              reservationId: reservation.id,
              ticketId: reservation.ticket.id,
              recordedById: actor.id,
              policyStatus: 'PENDING',
              reasonCode,
              amountVnd: input.amountVnd,
              transferReference: input.transferReference,
              refundedAt: input.refundedAt,
              reason: input.reason,
              transferEvidence: input.transferEvidence,
              payerNotificationEvidence: input.payerNotificationEvidence,
            },
            select: { id: true },
          });
          return {
            kind: 'POLICY_REVIEW' as const,
            code: 'POLICY_REVIEW_REQUIRED',
            message:
              'Đơn đã phát vé. Chứng từ hoàn tiền ngoài hệ thống đã được lưu ở trạng thái chờ xem xét chính sách (PENDING); vé và suất giữ nguyên.',
            policyReviewId: review.id,
          };
        }

        // DT-F06-03 R4: Already resolved exception cannot be resolved a second time.
        if (exception.status !== PaymentExceptionStatus.OPEN) {
          throw new ConflictException({
            code: 'EXCEPTION_ALREADY_RESOLVED',
            message: 'Hồ sơ ngoại lệ này đã được xử lý trước đó.',
          });
        }

        // Must have an authenticated PaymentReceipt with positive received amount.
        if (
          !receipt ||
          receipt.amountVnd === null ||
          receipt.amountVnd <= 0 ||
          receipt.reconciliationStatus === null
        ) {
          throw new BadRequestException({
            code: 'UNAUTHENTICATED_OR_MISSING_RECEIPT',
            message:
              'Không có biên nhận thanh toán đã xác thực hợp lệ để ghi nhận hoàn tiền.',
          });
        }

        if (input.refundedAt.getTime() < receipt.receivedAt.getTime()) {
          throw new BadRequestException({
            code: 'REFUND_BEFORE_RECEIPT',
            message:
              'Thời điểm hoàn tiền không được sớm hơn thời điểm nhận biên nhận thanh toán.',
            errors: {
              refundedAt:
                'Thời điểm hoàn tiền phải sau thời điểm ghi nhận biên nhận.',
            },
          });
        }

        // Earlier recognised refund guard (TC-F06-15): reject closure, retain evidence for review.
        if (receipt.externalRefund || exception.externalRefund) {
          const review = await tx.policyReviewRecord.create({
            data: {
              paymentReceiptId: receipt.id,
              paymentExceptionId: exception.id,
              reservationId: reservation?.id ?? null,
              ticketId: null,
              recordedById: actor.id,
              policyStatus: 'PENDING',
              reasonCode: 'ALREADY_REFUNDED_RECEIPT',
              amountVnd: input.amountVnd,
              transferReference: input.transferReference,
              refundedAt: input.refundedAt,
              reason: input.reason,
              transferEvidence: input.transferEvidence,
              payerNotificationEvidence: input.payerNotificationEvidence,
            },
            select: { id: true },
          });
          return {
            kind: 'POLICY_REVIEW' as const,
            code: 'RECEIPT_ALREADY_REFUNDED',
            message:
              'Biên nhận này đã có khoản hoàn tiền được ghi nhận trước đó; chứng từ bổ sung được giữ để xem xét thủ công.',
            policyReviewId: review.id,
          };
        }

        // BR-19 amount check: reject excess; route partial or split transfer to manual policy review!
        if (input.amountVnd > receipt.amountVnd) {
          throw new BadRequestException({
            code: 'REFUND_AMOUNT_EXCEEDS_RECEIPT',
            message: `Số tiền hoàn (${input.amountVnd} VND) vượt quá số tiền biên nhận (${receipt.amountVnd} VND).`,
            errors: {
              amountVnd: 'Số tiền hoàn không được vượt quá giá trị biên nhận.',
            },
          });
        }

        if (input.isSplitTransfer || input.amountVnd < receipt.amountVnd) {
          const review = await tx.policyReviewRecord.create({
            data: {
              paymentReceiptId: receipt.id,
              paymentExceptionId: exception.id,
              reservationId: reservation?.id ?? null,
              ticketId: null,
              recordedById: actor.id,
              policyStatus: 'PENDING',
              reasonCode: input.isSplitTransfer
                ? 'SPLIT_TRANSFER_REFUND'
                : 'PARTIAL_REFUND',
              amountVnd: input.amountVnd,
              transferReference: input.transferReference,
              refundedAt: input.refundedAt,
              reason: input.reason,
              transferEvidence: input.transferEvidence,
              payerNotificationEvidence: input.payerNotificationEvidence,
            },
            select: { id: true },
          });
          return {
            kind: 'POLICY_REVIEW' as const,
            code: 'PARTIAL_OR_SPLIT_REFUND_POLICY_REVIEW',
            message:
              'Hoàn tiền một phần hoặc tách nhiều lượt không tự động đóng ngoại lệ; chứng từ đã được lưu chờ xem xét chính sách.',
            policyReviewId: review.id,
          };
        }

        // DT-F06-03 R5 & TC-F06-04 step 6: Duplicate transferReference and duplicate transferEvidence guards.
        const existingRef = await tx.externalRefund.findUnique({
          where: { transferReference: input.transferReference },
          select: { id: true },
        });
        if (existingRef) {
          throw new ConflictException({
            code: 'DUPLICATE_TRANSFER_REFERENCE',
            guard: 'DUPLICATE_TRANSFER_REFERENCE',
            message: 'Mã chuyển khoản hoàn tiền này đã được sử dụng cho một hồ sơ khác.',
          });
        }

        const existingProof = await tx.externalRefund.findUnique({
          where: { transferEvidenceHash: input.transferEvidenceHash },
          select: { id: true },
        });
        if (existingProof) {
          throw new ConflictException({
            code: 'DUPLICATE_TRANSFER_EVIDENCE',
            guard: 'DUPLICATE_TRANSFER_EVIDENCE',
            message:
              'Chứng từ chuyển khoản hoàn tiền này đã được sử dụng cho một hồ sơ khác.',
          });
        }

        const refund = await tx.externalRefund.create({
          data: {
            paymentReceiptId: receipt.id,
            paymentExceptionId: exception.id,
            recordedById: actor.id,
            transferReference: input.transferReference,
            transferEvidenceHash: input.transferEvidenceHash,
            amountVnd: input.amountVnd,
            refundedAt: input.refundedAt,
            reason: input.reason,
            transferEvidence: input.transferEvidence,
            payerNotificationEvidence: input.payerNotificationEvidence,
          },
          select: { id: true },
        });

        // PA3 §5.3 & BR-19: Release retained Allocation ONLY when refunding the selected Confirming Receipt
        // of a CONFIRMED unissued Reservation. Extra receipts, expired orders, and unmatched receipts release 0 Allocations.
        let allocationReleased = false;
        if (
          isSelectedConfirmingReceipt &&
          reservation &&
          reservation.status === ReservationStatus.CONFIRMED &&
          reservation.ticket === null &&
          reservation.allocation !== null
        ) {
          const released = await tx.allocation.updateMany({
            where: {
              id: reservation.allocation.id,
              reservationId: reservation.id,
            },
            data: { reservationId: null },
          });
          allocationReleased = released.count === 1;
        }

        const resolvedAt = this.clock.now();
        await tx.paymentException.update({
          where: { id: exception.id },
          data: {
            status: PaymentExceptionStatus.RESOLVED,
            resolvedAt,
            resolvedById: actor.id,
            resolutionNote: allocationReleased
              ? `Recorded full external refund (${input.transferReference}) and released retained Allocation.`
              : `Recorded full external refund (${input.transferReference}) with zero Allocation release.`,
          },
        });

        const eventId = reservation?.ticketType.eventId ?? null;
        // BR-11 & TC-F06-04 step 7 / TC-F06-15 R9 / TC-F06-20 R10: Audit commits atomically with refund & release.
        const auditEntry = await this.audit.record(tx, {
          actorId: actor.id,
          action: 'PAYMENT_EXCEPTION_RESOLVED',
          targetType: 'PaymentException',
          targetId: exception.id,
          scopeType: eventId ? ScopeType.EVENT : null,
          scopeId: eventId,
          result: 'SUCCESS',
        });

        return {
          kind: 'RESOLVED' as const,
          result: {
            exceptionId: exception.id,
            status: PaymentExceptionStatus.RESOLVED,
            externalRefundId: refund.id,
            paymentReceiptId: receipt.id,
            amountVnd: input.amountVnd,
            transferReference: input.transferReference,
            allocationReleased,
            reservationStatus: reservation?.status ?? null,
            auditId: auditEntry.id,
          },
        };
      });
    } catch (error) {
      if (isUniqueConstraintError(error)) {
        throw new ConflictException({
          code: 'DUPLICATE_REFUND_OR_EVIDENCE',
          message:
            'Khoản hoàn tiền, mã chuyển khoản hoặc chứng từ đã được ghi nhận trước đó.',
        });
      }
      throw error;
    }

    if (txOutcome.kind === 'POLICY_REVIEW') {
      throw new ConflictException({
        code: txOutcome.code,
        policyStatus: 'PENDING',
        policyReviewId: txOutcome.policyReviewId,
        message: txOutcome.message,
      });
    }

    return txOutcome.result;
  }

  /**
   * TC-F06-16 (AC-F06-07.5): Record externally completed transfer evidence referring directly to an
   * issued or checked-in Ticket (even when no OPEN exception exists). Never cancels/modifies the Ticket,
   * AttendanceRecord, Allocation, Confirming Receipt, or Gross Confirmed Revenue.
   */
  async recordIssuedTicketPolicyReview(
    actor: SessionUser,
    ticketId: string,
    rawBody: unknown,
  ) {
    const now = this.clock.now();
    const validated = validateExternalRefundInput(rawBody, now);
    if (!validated.ok) {
      throw new BadRequestException({
        code: 'INVALID_EXTERNAL_REFUND_INPUT',
        message: validated.message,
        errors: validated.fieldErrors,
      });
    }
    const input = validated.value;

    const ticket = await this.prisma.ticket.findUnique({
      where: { id: ticketId },
      include: {
        attendance: true,
        reservation: {
          select: {
            id: true,
            confirmingPaymentReceiptId: true,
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

    const reasonCode = ticket.attendance?.checkedInAt
      ? 'USED_TICKET_EXTERNAL_REFUND'
      : 'ISSUED_TICKET_EXTERNAL_REFUND';

    const review = await this.prisma.policyReviewRecord.create({
      data: {
        paymentReceiptId: ticket.reservation.confirmingPaymentReceiptId,
        paymentExceptionId: null,
        reservationId: ticket.reservation.id,
        ticketId: ticket.id,
        recordedById: actor.id,
        policyStatus: 'PENDING',
        reasonCode,
        amountVnd: input.amountVnd,
        transferReference: input.transferReference,
        refundedAt: input.refundedAt,
        reason: input.reason,
        transferEvidence: input.transferEvidence,
        payerNotificationEvidence: input.payerNotificationEvidence,
      },
    });

    return {
      id: review.id,
      policyStatus: review.policyStatus,
      reasonCode: review.reasonCode,
      ticketId: ticket.id,
      reservationId: ticket.reservation.id,
      paymentReceiptId: ticket.reservation.confirmingPaymentReceiptId,
      createdAt: review.createdAt.toISOString(),
    };
  }

  /**
   * BR-22 & TC-F06-17: Computes Event Gross Confirmed Revenue directly from committed
   * `Reservation.confirmingPaymentReceiptId` links (aligned with F08 contract).
   * Excludes free tickets, late/mismatch/unmatched/extra receipts; never deducts External Refunds.
   */
  async getEventRevenueSnapshot(eventId: string) {
    const event = await this.prisma.event.findUnique({
      where: { id: eventId },
      select: { id: true, title: true },
    });
    if (!event) {
      throw new NotFoundException({
        code: 'EVENT_NOT_FOUND',
        message: 'Không tìm thấy sự kiện.',
      });
    }

    const now = this.clock.now();
    const reservations = await this.prisma.reservation.findMany({
      where: {
        ticketType: { eventId },
        status: { in: [ReservationStatus.CONFIRMED, ReservationStatus.ISSUED] },
      },
      include: {
        confirmingPaymentReceipt: {
          select: { id: true, amountVnd: true, evidence: true },
        },
        ticket: {
          select: {
            id: true,
            attendance: { select: { checkedInAt: true } },
          },
        },
      },
    });

    let grossConfirmedRevenueVnd = 0;
    let confirmingReceiptCount = 0;
    let issuedTicketCount = 0;
    let everCheckedInCount = 0;

    for (const res of reservations) {
      if (
        res.priceVnd > 0 &&
        res.confirmingPaymentReceipt &&
        classifyBr20CommitProof(
          res.confirmingPaymentReceipt.evidence,
          res.expiresAt,
          now,
        ) !== 'UNPROVEN_COMMIT_TIME'
      ) {
        grossConfirmedRevenueVnd += res.confirmingPaymentReceipt.amountVnd ?? 0;
        confirmingReceiptCount += 1;
      }
      if (res.status === ReservationStatus.ISSUED && res.ticket) {
        issuedTicketCount += 1;
        if (res.ticket.attendance?.checkedInAt) {
          everCheckedInCount += 1;
        }
      }
    }

    const checkInRatePercent =
      issuedTicketCount === 0
        ? 0
        : Math.round((everCheckedInCount / issuedTicketCount) * 1000) / 10;

    return {
      eventId: event.id,
      eventTitle: event.title,
      grossConfirmedRevenueVnd,
      confirmingReceiptCount,
      issuedTicketCount,
      everCheckedInCount,
      checkInRatePercent,
    };
  }
}
