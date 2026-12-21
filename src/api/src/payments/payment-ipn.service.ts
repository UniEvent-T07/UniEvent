import { paymentSetting } from '../demo/payment-settings.js';
import { randomUUID } from 'node:crypto';
import {
  Inject,
  Injectable,
  Optional,
  ServiceUnavailableException,
  UnauthorizedException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
  PaymentExceptionKind,
  PaymentExceptionStatus,
  PaymentReconciliationStatus,
  Prisma,
  ReservationStatus,
} from '../../generated/prisma/client.js';
import { ClockService } from '../events/clock.service.js';
import { TX_HOOK, type TxHook } from '../events/tx-hook.js';
import { PrismaService } from '../prisma.service.js';
import {
  TicketIssuanceService,
  type PaidIssuanceOutcome,
} from '../tickets/ticket-issuance.service.js';
import { hasOpenPendingCommitEvidenceException } from './br20-commit-evidence.policy.js';
import {
  classifyDtF0601Rule,
  evaluateBr17Checks,
  evaluateBr20CommitVerdict,
  normalizeSePayIpnPayload,
  verifySePayIpnAuth,
  type Br20CommitVerdict,
  type DtF0601Rule,
  type NormalizedImmutableIpnFields,
  type NormalizedSePayIpn,
} from './sepay-ipn.rules.js';

class Br20DeadlineCrossedRollbackError extends Error {
  constructor(
    public readonly details: {
      reservationId: string;
      originalExpiresAt: string;
      lastEligibilityCheckAt: string;
      preCommitCheckAt: string;
      dbClockAtPreCommit: string;
    },
  ) {
    super('BR-20 pre-commit deadline crossed; rolling back TX-A.');
  }
}

class Br20PendingCommitEvidenceRollbackError extends Error {
  constructor(
    public readonly details: {
      reservationId: string;
      originalExpiresAt: string;
      lastEligibilityCheckAt: string;
      commitLowerBoundAt: string;
      commitUpperBoundAt: string;
      dbClockAtPreCommit: string;
    },
  ) {
    super(
      'BR-20 pre-commit probe straddled original expires_at; rolling back TX-A before write-once confirmation.',
    );
  }
}

function isUniqueConstraintError(error: unknown): boolean {
  return (
    error instanceof Prisma.PrismaClientKnownRequestError &&
    error.code === 'P2002'
  );
}

function extractStoredImmutableFields(
  evidence: Prisma.JsonValue | null,
): NormalizedImmutableIpnFields | null {
  if (!evidence || typeof evidence !== 'object' || Array.isArray(evidence)) {
    return null;
  }
  const obj = evidence as Record<string, unknown>;
  const immutable = obj.immutableFields;
  if (
    !immutable ||
    typeof immutable !== 'object' ||
    Array.isArray(immutable)
  ) {
    return null;
  }
  return immutable as unknown as NormalizedImmutableIpnFields;
}

/**
 * Fallback immutable comparison for legacy/seeded PaymentReceipt rows that predate `evidence.immutableFields`.
 */
function hasLegacyFieldConflict(
  existing: {
    invoiceCode: string | null;
    amountVnd: number | null;
    currency: string | null;
    evidence: Prisma.JsonValue | null;
  },
  incoming: NormalizedImmutableIpnFields,
): boolean {
  if (existing.invoiceCode !== null) {
    if (
      incoming.orderInvoiceNumber.state !== 'VALID' ||
      incoming.orderInvoiceNumber.value !== existing.invoiceCode
    ) {
      return true;
    }
  }
  if (existing.amountVnd !== null) {
    if (
      incoming.orderAmount.state !== 'VALID' ||
      incoming.orderAmount.value !== existing.amountVnd ||
      incoming.transactionAmount.state !== 'VALID' ||
      incoming.transactionAmount.value !== existing.amountVnd
    ) {
      return true;
    }
  }
  if (existing.currency !== null) {
    if (
      incoming.orderCurrency.state !== 'VALID' ||
      incoming.orderCurrency.value !== existing.currency ||
      incoming.transactionCurrency.state !== 'VALID' ||
      incoming.transactionCurrency.value !== existing.currency
    ) {
      return true;
    }
  }
  if (
    existing.evidence &&
    typeof existing.evidence === 'object' &&
    !Array.isArray(existing.evidence)
  ) {
    const ev = existing.evidence as Record<string, unknown>;
    const pairs: [string, NormalizedImmutableIpnFields[keyof NormalizedImmutableIpnFields]][] = [
      ['notificationType', incoming.notificationType],
      ['orderStatus', incoming.orderStatus],
      ['transactionStatus', incoming.transactionStatus],
      ['transactionType', incoming.transactionType],
      ['paymentMethod', incoming.paymentMethod],
    ];
    for (const [key, field] of pairs) {
      if (typeof ev[key] === 'string') {
        if (field.state !== 'VALID' || field.value !== ev[key]) {
          return true;
        }
      }
    }
  }
  return false;
}

export interface SePayIpnProcessResult {
  received: true;
  traceId: string;
  rule: DtF0601Rule;
  outcome:
    | 'CONFIRMED_AND_ISSUED'
    | 'CONFIRMED_ISSUANCE_FAILED'
    | 'PENDING_COMMIT_TIME_EVIDENCE'
    | 'IDEMPOTENT_REPLAY'
    | 'CONFLICT_EVIDENCE_RETAINED'
    | 'MISSING_IDENTITY_EVIDENCE_RETAINED'
    | 'REJECTED_INSUFFICIENT_EVIDENCE'
    | 'UNMATCHED_EVIDENCE_RETAINED'
    | 'REJECTED_UNKNOWN_INVOICE'
    | 'MISMATCH_EVIDENCE_RETAINED'
    | 'REJECTED_MISMATCH'
    | 'EXTRA_TRANSFER_RECORDED'
    | 'LATE_PAYMENT_RECORDED';
  receiptId: string | null;
  reservationId: string | null;
  exceptionId: string | null;
  anomalyEvidenceId: string | null;
  ticketId: string | null;
  br20Evidence?: {
    ipnReceivedAt: string;
    txAStartAt: string;
    lastEligibilityCheckAt: string;
    commitLowerBoundAt: string;
    commitUpperBoundAt: string;
    originalExpiresAt: string;
    dbClockAtCheck: string | null;
    clockSource: string;
    clockPrecisionMs: number;
    verdict: Br20CommitVerdict;
    rolledBack: boolean;
  };
  issuance?: PaidIssuanceOutcome;
}

@Injectable()
export class PaymentIpnService {
  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(ConfigService) private readonly config: ConfigService,
    @Inject(ClockService) private readonly clock: ClockService,
    @Inject(TicketIssuanceService)
    private readonly ticketIssuance: TicketIssuanceService,
    @Optional() @Inject(TX_HOOK) private readonly txHook?: TxHook,
  ) {}

  private getAuthConfig() {
    const authorisedChannel =
      paymentSetting<string>(this.config, 'SEPAY_MERCHANT_ID')?.trim() ||
      'UNIEVENT_MOCK_MERCHANT';
    const secretKey =
      paymentSetting<string>(this.config, 'SEPAY_IPN_SECRET_KEY')?.trim() ||
      paymentSetting<string>(this.config, 'SEPAY_SECRET_KEY')?.trim() ||
      '';
    return {
      nodeEnv: process.env.NODE_ENV ?? 'development',
      mode: paymentSetting<string>(this.config, 'SEPAY_IPN_MODE', 'mock'),
      secretKey,
      authorisedChannel,
    };
  }

  async processSePayIpn(
    headers: Record<string, string | string[] | undefined>,
    rawBody: unknown,
    progress?: (stage: string) => void,
  ): Promise<SePayIpnProcessResult> {
    progress?.('authenticating');
    const traceId = randomUUID();
    const ipnReceivedAt = this.clock.now();
    const authConfig = this.getAuthConfig();

    // DT-F06-01 R1: Independent server-side IPN authentication.
    const auth = verifySePayIpnAuth(headers, authConfig);
    if (!auth.authenticated) {
      if (auth.misconfiguredProduction) {
        throw new ServiceUnavailableException({
          code: auth.reason,
          message: 'SePay IPN authentication is not safely configured.',
        });
      }
      throw new UnauthorizedException({
        code: auth.reason,
        message: 'SePay IPN authentication failed.',
      });
    }

    progress?.('authenticated');
    const normalized = normalizeSePayIpnPayload(
      rawBody,
      authConfig.authorisedChannel,
    );

    // DT-F06-01 R4 / R5: Missing provider transaction reference.
    if (!normalized.providerReference) {
      if (!normalized.credibleReceivedMoney) {
        return {
          received: true,
          traceId,
          rule: 'R5',
          outcome: 'REJECTED_INSUFFICIENT_EVIDENCE',
          receiptId: null,
          reservationId: null,
          exceptionId: null,
          anomalyEvidenceId: null,
          ticketId: null,
        };
      }
      const anomaly = await this.upsertAnomalyEvidence({
        kind: 'MISSING_PROVIDER_IDENTITY',
        dedupKey: `r4:${normalized.evidenceDedupKey}`,
        providerReference: null,
        invoiceCode:
          normalized.immutable.orderInvoiceNumber.state === 'VALID'
            ? normalized.immutable.orderInvoiceNumber.value
            : null,
        reservationId: null,
        existingReceiptId: null,
        reason:
          'Authenticated IPN reported credible received money without a unique provider transaction reference (DT-F06-01 R4).',
        evidence: {
          rule: 'R4',
          traceId,
          ipnReceivedAt: ipnReceivedAt.toISOString(),
          credibleReason: normalized.credibleReason,
          immutableFields: normalized.immutable,
        },
      });
      return {
        received: true,
        traceId,
        rule: 'R4',
        outcome: 'MISSING_IDENTITY_EVIDENCE_RETAINED',
        receiptId: null,
        reservationId: null,
        exceptionId: null,
        anomalyEvidenceId: anomaly.id,
        ticketId: null,
      };
    }

    const providerReference = normalized.providerReference;

    // Fast-path check for already-recorded providerReference (R2 / R3).
    progress?.('looking_up_receipt');
    const preExisting = await this.prisma.paymentReceipt.findUnique({
      where: { providerReference },
      include: {
        reservation: {
          select: {
            id: true,
            confirmingPaymentReceiptId: true,
            ticket: { select: { id: true } },
          },
        },
        paymentExceptions: {
          orderBy: { createdAt: 'asc' },
          take: 1,
          select: { id: true },
        },
      },
    });
    if (preExisting) {
      return this.handleRecordedIdentity(
        traceId,
        ipnReceivedAt,
        normalized,
        preExisting,
      );
    }

    // Lookup candidate Reservation by invoiceCode (if valid string present).
    const invoiceCode =
      normalized.immutable.orderInvoiceNumber.state === 'VALID'
        ? normalized.immutable.orderInvoiceNumber.value
        : null;
    progress?.('looking_up_reservation');
    const candidateReservation = invoiceCode
      ? await this.prisma.reservation.findUnique({
          where: { invoiceCode },
          select: { id: true },
        })
      : null;

    if (!candidateReservation) {
      // DT-F06-01 R6 / R7: Unknown or missing invoice.
      if (!normalized.credibleReceivedMoney) {
        return {
          received: true,
          traceId,
          rule: 'R7',
          outcome: 'REJECTED_UNKNOWN_INVOICE',
          receiptId: null,
          reservationId: null,
          exceptionId: null,
          anomalyEvidenceId: null,
          ticketId: null,
        };
      }

      try {
        const unmatched = await this.prisma.$transaction(async (tx) => {
          const receipt = await tx.paymentReceipt.create({
            data: {
              reservationId: null,
              providerReference,
              invoiceCode,
              amountVnd: this.bestPositiveAmount(normalized),
              currency:
                normalized.immutable.orderCurrency.state === 'VALID'
                  ? normalized.immutable.orderCurrency.value
                  : normalized.immutable.transactionCurrency.state === 'VALID'
                    ? normalized.immutable.transactionCurrency.value
                    : null,
              reconciliationStatus: PaymentReconciliationStatus.UNMATCHED,
              receivedAt: ipnReceivedAt,
              evidence: {
                rule: 'R6',
                traceId,
                ipnReceivedAt: ipnReceivedAt.toISOString(),
                authMode: auth.mode,
                credibleReason: normalized.credibleReason,
                immutableFields: normalized.immutable,
              } as unknown as Prisma.InputJsonValue,
            },
            select: { id: true },
          });

          const exception = await tx.paymentException.create({
            data: {
              reservationId: null,
              paymentReceiptId: receipt.id,
              kind: PaymentExceptionKind.MISMATCH,
              status: PaymentExceptionStatus.OPEN,
              dedupKey: `r6:${providerReference}`,
              reason: 'UNMATCHED_INVOICE',
              evidence: {
                rule: 'R6',
                traceId,
                failedChecks: ['UNKNOWN_INVOICE'],
                invoiceCode,
                providerReference,
              },
            },
            select: { id: true },
          });
          return { receiptId: receipt.id, exceptionId: exception.id };
        });

        return {
          received: true,
          traceId,
          rule: 'R6',
          outcome: 'UNMATCHED_EVIDENCE_RETAINED',
          receiptId: unmatched.receiptId,
          reservationId: null,
          exceptionId: unmatched.exceptionId,
          anomalyEvidenceId: null,
          ticketId: null,
        };
      } catch (error) {
        if (isUniqueConstraintError(error)) {
          return this.resolveConcurrentRecordedIdentity(
            traceId,
            ipnReceivedAt,
            normalized,
            providerReference,
          );
        }
        throw error;
      }
    }

    // Known Reservation -> run TX-A serialized on `reservations FOR UPDATE` (shared lock order with F05/TX-B/BR-19).
    const txAStartAt = this.clock.now();
    try {
      progress?.('payment_transaction_started');
      const txA = await this.prisma.$transaction(async (tx) => {
        await tx.$queryRaw<{ id: string }[]>`
          SELECT id FROM reservations WHERE id = ${candidateReservation.id} FOR UPDATE
        `;
        await this.txHook?.onAfterLock?.(
          'txAAfterReservationLock',
          candidateReservation.id,
          tx,
        );

        // Re-check providerReference inside lock for concurrent duplicate deliveries (TC-F06-01).
        const existingInLock = await tx.paymentReceipt.findUnique({
          where: { providerReference },
          include: {
            reservation: {
              select: {
                id: true,
                confirmingPaymentReceiptId: true,
                ticket: { select: { id: true } },
              },
            },
            paymentExceptions: {
              orderBy: { createdAt: 'asc' },
              take: 1,
              select: { id: true },
            },
          },
        });
        if (existingInLock) {
          return {
            branch: 'RECORDED_IDENTITY' as const,
            existing: existingInLock,
          };
        }

        const reservation = await tx.reservation.findUniqueOrThrow({
          where: { id: candidateReservation.id },
          include: {
            allocation: { select: { id: true } },
            ticket: { select: { id: true } },
            paymentExceptions: {
              where: { status: PaymentExceptionStatus.OPEN },
              select: { id: true, dedupKey: true, evidence: true },
            },
          },
        });

        const br17 = evaluateBr17Checks(normalized, {
          invoiceCode: reservation.invoiceCode ?? '',
          priceVnd: reservation.priceVnd,
          authorisedChannel: authConfig.authorisedChannel,
        });

        const rule = classifyDtF0601Rule({
          authenticated: true,
          hasProviderReference: true,
          existingImmutableFields: null,
          incomingImmutableFields: normalized.immutable,
          credibleReceivedMoney: normalized.credibleReceivedMoney,
          reservationFound: true,
          br17Matched: br17.matched,
          confirmingReceiptExists: reservation.confirmingPaymentReceiptId !== null,
        });

        if (rule === 'R9') {
          return {
            branch: 'REJECTED_MISMATCH' as const,
            reservationId: reservation.id,
          };
        }

        if (rule === 'R8') {
          const receipt = await tx.paymentReceipt.create({
            data: {
              reservationId: reservation.id,
              providerReference,
              invoiceCode,
              amountVnd: this.bestPositiveAmount(normalized),
              currency:
                normalized.immutable.orderCurrency.state === 'VALID'
                  ? normalized.immutable.orderCurrency.value
                  : normalized.immutable.transactionCurrency.state === 'VALID'
                    ? normalized.immutable.transactionCurrency.value
                    : null,
              reconciliationStatus: PaymentReconciliationStatus.UNMATCHED,
              receivedAt: ipnReceivedAt,
              evidence: {
                rule: 'R8',
                traceId,
                ipnReceivedAt: ipnReceivedAt.toISOString(),
                authMode: auth.mode,
                failedChecks: br17.failedChecks,
                credibleReason: normalized.credibleReason,
                immutableFields: normalized.immutable,
              } as unknown as Prisma.InputJsonValue,
            },
            select: { id: true },
          });

          const exception = await tx.paymentException.create({
            data: {
              reservationId: reservation.id,
              paymentReceiptId: receipt.id,
              kind: PaymentExceptionKind.MISMATCH,
              status: PaymentExceptionStatus.OPEN,
              dedupKey: `r8:${providerReference}`,
              reason: `BR-17 mismatch: ${br17.failedChecks.join(', ')}`,
              evidence: {
                rule: 'R8',
                traceId,
                failedChecks: br17.failedChecks,
                expectedPriceVnd: reservation.priceVnd,
                expectedInvoiceCode: reservation.invoiceCode,
              },
            },
            select: { id: true },
          });

          return {
            branch: 'MISMATCH' as const,
            reservationId: reservation.id,
            receiptId: receipt.id,
            exceptionId: exception.id,
          };
        }

        if (rule === 'R10') {
          const receipt = await tx.paymentReceipt.create({
            data: {
              reservationId: reservation.id,
              providerReference,
              invoiceCode,
              amountVnd: reservation.priceVnd,
              currency: 'VND',
              reconciliationStatus: PaymentReconciliationStatus.MATCHED,
              receivedAt: ipnReceivedAt,
              evidence: {
                rule: 'R10',
                traceId,
                ipnReceivedAt: ipnReceivedAt.toISOString(),
                authMode: auth.mode,
                immutableFields: normalized.immutable,
              } as unknown as Prisma.InputJsonValue,
            },
            select: { id: true },
          });

          const exception = await tx.paymentException.create({
            data: {
              reservationId: reservation.id,
              paymentReceiptId: receipt.id,
              kind: PaymentExceptionKind.EXTRA_TRANSFER,
              status: PaymentExceptionStatus.OPEN,
              dedupKey: `r10:${providerReference}`,
              reason:
                'Additional authenticated transfer received for an already-confirmed Reservation.',
              evidence: {
                rule: 'R10',
                traceId,
                existingConfirmingReceiptId:
                  reservation.confirmingPaymentReceiptId,
                providerReference,
              },
            },
            select: { id: true },
          });

          return {
            branch: 'EXTRA_TRANSFER' as const,
            reservationId: reservation.id,
            receiptId: receipt.id,
            exceptionId: exception.id,
          };
        }

        // BR-20 safeguard: if a pre-commit rollback already recorded an authenticated payment awaiting
        // BR-20 commit-time reconciliation while `now < expires_at`, do NOT let a second IPN overwrite
        // or confirm the HOLDING Reservation; retain it as EXTRA_TRANSFER for reconciliation.
        if (
          hasOpenPendingCommitEvidenceException(reservation.paymentExceptions)
        ) {
          const receipt = await tx.paymentReceipt.create({
            data: {
              reservationId: reservation.id,
              providerReference,
              invoiceCode,
              amountVnd: reservation.priceVnd,
              currency: 'VND',
              reconciliationStatus: PaymentReconciliationStatus.MATCHED,
              receivedAt: ipnReceivedAt,
              evidence: {
                rule: 'R10_AFTER_PENDING_BR20',
                traceId,
                ipnReceivedAt: ipnReceivedAt.toISOString(),
                authMode: auth.mode,
                immutableFields: normalized.immutable,
              } as unknown as Prisma.InputJsonValue,
            },
            select: { id: true },
          });

          const exception = await tx.paymentException.create({
            data: {
              reservationId: reservation.id,
              paymentReceiptId: receipt.id,
              kind: PaymentExceptionKind.EXTRA_TRANSFER,
              status: PaymentExceptionStatus.OPEN,
              dedupKey: `r10:${providerReference}`,
              reason:
                'Additional authenticated transfer received while an earlier payment for this Reservation is awaiting BR-20 commit-time reconciliation.',
              evidence: {
                rule: 'R10_AFTER_PENDING_BR20',
                traceId,
                providerReference,
              },
            },
            select: { id: true },
          });

          return {
            branch: 'EXTRA_TRANSFER' as const,
            reservationId: reservation.id,
            receiptId: receipt.id,
            exceptionId: exception.id,
          };
        }

        // R11: First matched confirmation -> evaluate BR-20 under lock.
        const lastEligibilityCheckAt = this.clock.now();
        const dbClockRows = await tx.$queryRaw<{ db_now: Date }[]>`
          SELECT clock_timestamp() AS db_now
        `;
        const dbClockAtCheck = dbClockRows[0]?.db_now?.toISOString() ?? null;

        const originalExpiresAt = reservation.expiresAt;
        const canConfirmAtLockCheck =
          reservation.status === ReservationStatus.HOLDING &&
          reservation.allocation !== null &&
          originalExpiresAt !== null &&
          lastEligibilityCheckAt.getTime() < originalExpiresAt.getTime();

        if (!canConfirmAtLockCheck) {
          const receipt = await tx.paymentReceipt.create({
            data: {
              reservationId: reservation.id,
              providerReference,
              invoiceCode,
              amountVnd: reservation.priceVnd,
              currency: 'VND',
              reconciliationStatus: PaymentReconciliationStatus.MATCHED,
              receivedAt: ipnReceivedAt,
              evidence: {
                rule: 'R11_LATE',
                traceId,
                ipnReceivedAt: ipnReceivedAt.toISOString(),
                txAStartAt: txAStartAt.toISOString(),
                lastEligibilityCheckAt: lastEligibilityCheckAt.toISOString(),
                dbClockAtCheck,
                originalExpiresAt: originalExpiresAt?.toISOString() ?? null,
                reservationStatusAtCheck: reservation.status,
                allocationRetainedAtCheck: reservation.allocation !== null,
                authMode: auth.mode,
                immutableFields: normalized.immutable,
              } as unknown as Prisma.InputJsonValue,
            },
            select: { id: true },
          });

          const exception = await tx.paymentException.create({
            data: {
              reservationId: reservation.id,
              paymentReceiptId: receipt.id,
              kind: PaymentExceptionKind.LATE_PAYMENT,
              status: PaymentExceptionStatus.OPEN,
              dedupKey: `late:${providerReference}`,
              reason:
                reservation.status === ReservationStatus.EXPIRED ||
                reservation.allocation === null
                  ? 'Authenticated payment arrived after Reservation expired or Allocation was released.'
                  : 'First eligible payment confirmation reached or passed original expires_at (BR-20).',
              evidence: {
                rule: 'R11_LATE',
                traceId,
                ipnReceivedAt: ipnReceivedAt.toISOString(),
                txAStartAt: txAStartAt.toISOString(),
                lastEligibilityCheckAt: lastEligibilityCheckAt.toISOString(),
                dbClockAtCheck,
                originalExpiresAt: originalExpiresAt?.toISOString() ?? null,
                verdict: 'LATE',
                rolledBack: false,
              },
            },
            select: { id: true },
          });

          return {
            branch: 'LATE' as const,
            reservationId: reservation.id,
            receiptId: receipt.id,
            exceptionId: exception.id,
            lastEligibilityCheckAt,
            dbClockAtCheck,
            originalExpiresAt: originalExpiresAt ?? lastEligibilityCheckAt,
          };
        }

        // Eligible before deadline under lock -> write Confirming Receipt + CONFIRMED atomically.
        const receipt = await tx.paymentReceipt.create({
          data: {
            reservationId: reservation.id,
            providerReference,
            invoiceCode,
            amountVnd: reservation.priceVnd,
            currency: 'VND',
            reconciliationStatus: PaymentReconciliationStatus.MATCHED,
            receivedAt: ipnReceivedAt,
            evidence: {
              rule: 'R11_CONFIRMING',
              traceId,
              ipnReceivedAt: ipnReceivedAt.toISOString(),
              txAStartAt: txAStartAt.toISOString(),
              lastEligibilityCheckAt: lastEligibilityCheckAt.toISOString(),
              dbClockAtCheck,
              originalExpiresAt: originalExpiresAt.toISOString(),
              authMode: auth.mode,
              immutableFields: normalized.immutable,
            } as unknown as Prisma.InputJsonValue,
          },
          select: { id: true },
        });

        await tx.reservation.update({
          where: { id: reservation.id },
          data: {
            status: ReservationStatus.CONFIRMED,
            confirmingPaymentReceiptId: receipt.id,
          },
        });

        // Hook before commit allows controlled delay/rollback verification (TC-F06-06/07/19).
        await this.txHook?.onAfterLock?.(
          'txABeforeCommit',
          reservation.id,
          tx,
        );

        // Final pre-commit BR-20 check: if delay pushed completion to/past expires_at, roll back TX-A!
        const commitLowerBoundAt = this.clock.now();
        const preCommitDbRows = await tx.$queryRaw<{ db_now: Date }[]>`
          SELECT clock_timestamp() AS db_now
        `;
        await this.txHook?.onAfterLock?.(
          'txADuringPreCommitCheck',
          reservation.id,
          tx,
        );
        const preCommitProbeEndAt = this.clock.now();
        const dbClockAtPreCommit =
          preCommitDbRows[0]?.db_now?.toISOString() ??
          commitLowerBoundAt.toISOString();

        if (commitLowerBoundAt.getTime() >= originalExpiresAt.getTime()) {
          throw new Br20DeadlineCrossedRollbackError({
            reservationId: reservation.id,
            originalExpiresAt: originalExpiresAt.toISOString(),
            lastEligibilityCheckAt: lastEligibilityCheckAt.toISOString(),
            preCommitCheckAt: commitLowerBoundAt.toISOString(),
            dbClockAtPreCommit,
          });
        }

        // BR-20 commit-window safety: if the pre-commit probe straddles `expires_at` (or remaining
        // headroom cannot cover the measured probe latency), roll back BEFORE committing CONFIRMED
        // and write-once `confirming_payment_receipt_id` so neither link nor gross is recorded without proof.
        const measuredProbeMs = Math.max(
          0,
          preCommitProbeEndAt.getTime() - commitLowerBoundAt.getTime(),
        );
        if (
          preCommitProbeEndAt.getTime() + measuredProbeMs >=
          originalExpiresAt.getTime()
        ) {
          throw new Br20PendingCommitEvidenceRollbackError({
            reservationId: reservation.id,
            originalExpiresAt: originalExpiresAt.toISOString(),
            lastEligibilityCheckAt: lastEligibilityCheckAt.toISOString(),
            commitLowerBoundAt: commitLowerBoundAt.toISOString(),
            commitUpperBoundAt: preCommitProbeEndAt.toISOString(),
            dbClockAtPreCommit,
          });
        }

        return {
          branch: 'CONFIRMED' as const,
          reservationId: reservation.id,
          receiptId: receipt.id,
          lastEligibilityCheckAt,
          commitLowerBoundAt,
          dbClockAtCheck,
          originalExpiresAt,
        };
      });

      progress?.('payment_transaction_committed');
      if (txA.branch === 'RECORDED_IDENTITY') {
        return this.handleRecordedIdentity(
          traceId,
          ipnReceivedAt,
          normalized,
          txA.existing,
        );
      }
      if (txA.branch === 'REJECTED_MISMATCH') {
        return {
          received: true,
          traceId,
          rule: 'R9',
          outcome: 'REJECTED_MISMATCH',
          receiptId: null,
          reservationId: txA.reservationId,
          exceptionId: null,
          anomalyEvidenceId: null,
          ticketId: null,
        };
      }
      if (txA.branch === 'MISMATCH') {
        return {
          received: true,
          traceId,
          rule: 'R8',
          outcome: 'MISMATCH_EVIDENCE_RETAINED',
          receiptId: txA.receiptId,
          reservationId: txA.reservationId,
          exceptionId: txA.exceptionId,
          anomalyEvidenceId: null,
          ticketId: null,
        };
      }
      if (txA.branch === 'EXTRA_TRANSFER') {
        return {
          received: true,
          traceId,
          rule: 'R10',
          outcome: 'EXTRA_TRANSFER_RECORDED',
          receiptId: txA.receiptId,
          reservationId: txA.reservationId,
          exceptionId: txA.exceptionId,
          anomalyEvidenceId: null,
          ticketId: null,
        };
      }
      if (txA.branch === 'LATE') {
        const nowAfter = this.clock.now();
        return {
          received: true,
          traceId,
          rule: 'R11',
          outcome: 'LATE_PAYMENT_RECORDED',
          receiptId: txA.receiptId,
          reservationId: txA.reservationId,
          exceptionId: txA.exceptionId,
          anomalyEvidenceId: null,
          ticketId: null,
          br20Evidence: {
            ipnReceivedAt: ipnReceivedAt.toISOString(),
            txAStartAt: txAStartAt.toISOString(),
            lastEligibilityCheckAt: txA.lastEligibilityCheckAt.toISOString(),
            commitLowerBoundAt: txA.lastEligibilityCheckAt.toISOString(),
            commitUpperBoundAt: nowAfter.toISOString(),
            originalExpiresAt: txA.originalExpiresAt.toISOString(),
            dbClockAtCheck: txA.dbClockAtCheck,
            clockSource: 'ClockService+PostgreSQL clock_timestamp()',
            clockPrecisionMs: 1,
            verdict: 'LATE',
            rolledBack: false,
          },
        };
      }

      // TX-A committed! Measure commit acknowledgement upper bound and evaluate BR-20 verdict.
      await this.txHook?.onAfterLock?.('txAAfterCommitBeforeUpperBound', txA.reservationId);
      const commitUpperBoundAt = this.clock.now();
      const verdict = evaluateBr20CommitVerdict(
        txA.commitLowerBoundAt.getTime(),
        commitUpperBoundAt.getTime(),
        txA.originalExpiresAt.getTime(),
      );

      const br20Evidence = {
        ipnReceivedAt: ipnReceivedAt.toISOString(),
        txAStartAt: txAStartAt.toISOString(),
        lastEligibilityCheckAt: txA.lastEligibilityCheckAt.toISOString(),
        commitLowerBoundAt: txA.commitLowerBoundAt.toISOString(),
        commitUpperBoundAt: commitUpperBoundAt.toISOString(),
        originalExpiresAt: txA.originalExpiresAt.toISOString(),
        dbClockAtCheck: txA.dbClockAtCheck,
        clockSource: 'ClockService+PostgreSQL clock_timestamp()',
        clockPrecisionMs: 1,
        verdict,
        rolledBack: false,
      };

      // BR-20 safety fallback: if an unexpected post-commit stall straddled `expires_at` AFTER
      // TX-A committed (where Setup v0's write-once trigger prevents clearing confirmingPaymentReceiptId),
      // mark the receipt as Pending commit-time evidence, withhold Ticket issuance, exclude from
      // confirmed gross revenue, and record an OPEN LATE_PAYMENT exception for reconciliation.
      if (verdict !== 'BEFORE_EXPIRY') {
        const pendingException = await this.prisma.$transaction(async (tx) => {
          await tx.$queryRaw<{ id: string }[]>`
            SELECT id FROM reservations WHERE id = ${txA.reservationId} FOR UPDATE
          `;

          await tx.paymentReceipt.update({
            where: { id: txA.receiptId },
            data: {
              evidence: {
                rule: 'R11_PENDING_COMMIT_TIME_EVIDENCE',
                traceId,
                authMode: auth.mode,
                immutableFields: normalized.immutable,
                br20Evidence,
              } as unknown as Prisma.InputJsonValue,
            },
          });

          return tx.paymentException.create({
            data: {
              reservationId: txA.reservationId,
              paymentReceiptId: txA.receiptId,
              kind: PaymentExceptionKind.LATE_PAYMENT,
              status: PaymentExceptionStatus.OPEN,
              dedupKey: `br20-pending:${providerReference}`,
              reason:
                'Pending commit-time evidence: TX-A commit acknowledgement interval straddled original expires_at; gross revenue recognition and automatic Ticket issuance withheld pending reconciliation.',
              evidence: {
                rule: 'R11_PENDING_COMMIT_TIME_EVIDENCE',
                traceId,
                br20Evidence,
              },
            },
            select: { id: true },
          });
        });

        return {
          received: true,
          traceId,
          rule: 'R11',
          outcome: 'PENDING_COMMIT_TIME_EVIDENCE',
          receiptId: txA.receiptId,
          reservationId: txA.reservationId,
          exceptionId: pendingException.id,
          anomalyEvidenceId: null,
          ticketId: null,
          br20Evidence,
        };
      }

      // Persist verified BEFORE_EXPIRY commit-bound evidence on receipt for reconciliation & recovery.
      await this.prisma.paymentReceipt.update({
        where: { id: txA.receiptId },
        data: {
          evidence: {
            rule: 'R11_CONFIRMING',
            traceId,
            authMode: auth.mode,
            immutableFields: normalized.immutable,
            br20Evidence,
          } as unknown as Prisma.InputJsonValue,
        },
      });

      // Hook allows simulating lost processing response AFTER a durable timely TX-A commit (TC-F06-19).
      await this.txHook?.onAfterLock?.('txAAfterCommit', txA.reservationId);

      // TX-A strictly proven before expiry -> invoke TX-B for Ticket issuance & post-commit email.
      progress?.('ticket_issuance_started');
      const issuance = await this.ticketIssuance.issuePaidTicket(
        txA.reservationId,
      );

      if (issuance.status === 'ISSUANCE_FAILED') {
        return {
          received: true,
          traceId,
          rule: 'R11',
          outcome: 'CONFIRMED_ISSUANCE_FAILED',
          receiptId: txA.receiptId,
          reservationId: txA.reservationId,
          exceptionId: issuance.exceptionId ?? null,
          anomalyEvidenceId: null,
          ticketId: null,
          br20Evidence,
          issuance,
        };
      }

      return {
        received: true,
        traceId,
        rule: 'R11',
        outcome: 'CONFIRMED_AND_ISSUED',
        receiptId: txA.receiptId,
        reservationId: txA.reservationId,
        exceptionId: null,
        anomalyEvidenceId: null,
        ticketId: issuance.ticket?.id ?? null,
        br20Evidence,
        issuance,
      };
    } catch (error) {
      if (error instanceof Br20PendingCommitEvidenceRollbackError) {
        const pending = await this.recordPendingCommitEvidenceAfterTxARollback({
          reservationId: error.details.reservationId,
          providerReference,
          invoiceCode,
          normalized,
          ipnReceivedAt,
          txAStartAt,
          traceId,
          authMode: auth.mode,
          details: error.details,
        });
        return {
          received: true,
          traceId,
          rule: 'R11',
          outcome: 'PENDING_COMMIT_TIME_EVIDENCE',
          receiptId: pending.receiptId,
          reservationId: error.details.reservationId,
          exceptionId: pending.exceptionId,
          anomalyEvidenceId: null,
          ticketId: null,
          br20Evidence: {
            ipnReceivedAt: ipnReceivedAt.toISOString(),
            txAStartAt: txAStartAt.toISOString(),
            lastEligibilityCheckAt: error.details.lastEligibilityCheckAt,
            commitLowerBoundAt: error.details.commitLowerBoundAt,
            commitUpperBoundAt: error.details.commitUpperBoundAt,
            originalExpiresAt: error.details.originalExpiresAt,
            dbClockAtCheck: error.details.dbClockAtPreCommit,
            clockSource: 'ClockService+PostgreSQL clock_timestamp()',
            clockPrecisionMs: 1,
            verdict: 'PENDING_COMMIT_TIME_EVIDENCE',
            rolledBack: true,
          },
        };
      }

      if (error instanceof Br20DeadlineCrossedRollbackError) {
        // TX-A rolled back cleanly before commit -> durably record separate late PaymentReceipt & PaymentException.
        const late = await this.recordLateAfterTxARollback({
          reservationId: error.details.reservationId,
          providerReference,
          invoiceCode,
          normalized,
          ipnReceivedAt,
          txAStartAt,
          traceId,
          authMode: auth.mode,
          details: error.details,
        });
        return {
          received: true,
          traceId,
          rule: 'R11',
          outcome: 'LATE_PAYMENT_RECORDED',
          receiptId: late.receiptId,
          reservationId: error.details.reservationId,
          exceptionId: late.exceptionId,
          anomalyEvidenceId: null,
          ticketId: null,
          br20Evidence: {
            ipnReceivedAt: ipnReceivedAt.toISOString(),
            txAStartAt: txAStartAt.toISOString(),
            lastEligibilityCheckAt: error.details.lastEligibilityCheckAt,
            commitLowerBoundAt: error.details.preCommitCheckAt,
            commitUpperBoundAt: this.clock.now().toISOString(),
            originalExpiresAt: error.details.originalExpiresAt,
            dbClockAtCheck: error.details.dbClockAtPreCommit,
            clockSource: 'ClockService+PostgreSQL clock_timestamp()',
            clockPrecisionMs: 1,
            verdict: 'LATE',
            rolledBack: true,
          },
        };
      }

      if (isUniqueConstraintError(error)) {
        return this.resolveConcurrentRecordedIdentity(
          traceId,
          ipnReceivedAt,
          normalized,
          providerReference,
        );
      }

      throw error;
    }
  }

  private async handleRecordedIdentity(
    traceId: string,
    ipnReceivedAt: Date,
    normalized: NormalizedSePayIpn,
    existing: {
      id: string;
      reservationId: string | null;
      providerReference: string;
      invoiceCode: string | null;
      amountVnd: number | null;
      currency: string | null;
      evidence: Prisma.JsonValue | null;
      reservation: {
        id: string;
        confirmingPaymentReceiptId: string | null;
        ticket: { id: string } | null;
      } | null;
      paymentExceptions: { id: string }[];
    },
  ): Promise<SePayIpnProcessResult> {
    const storedImmutable = extractStoredImmutableFields(existing.evidence);
    const rule = storedImmutable
      ? classifyDtF0601Rule({
          authenticated: true,
          hasProviderReference: true,
          existingImmutableFields: storedImmutable,
          incomingImmutableFields: normalized.immutable,
          credibleReceivedMoney: normalized.credibleReceivedMoney,
          reservationFound: existing.reservationId !== null,
          br17Matched: true,
          confirmingReceiptExists:
            existing.reservation?.confirmingPaymentReceiptId !== null,
        })
      : hasLegacyFieldConflict(existing, normalized.immutable)
        ? 'R3'
        : 'R2';

    if (rule === 'R3') {
      const anomaly = await this.upsertAnomalyEvidence({
        kind: 'CONFLICTING_REDELIVERY',
        dedupKey: `r3:${existing.providerReference}:${normalized.evidenceDedupKey}`,
        providerReference: existing.providerReference,
        invoiceCode:
          normalized.immutable.orderInvoiceNumber.state === 'VALID'
            ? normalized.immutable.orderInvoiceNumber.value
            : existing.invoiceCode,
        reservationId: existing.reservationId,
        existingReceiptId: existing.id,
        reason:
          'Recorded providerReference redelivered with conflicting immutable business fields (DT-F06-01 R3); original receipt preserved.',
        evidence: {
          rule: 'R3',
          traceId,
          ipnReceivedAt: ipnReceivedAt.toISOString(),
          originalImmutableFields: storedImmutable,
          conflictingImmutableFields: normalized.immutable,
        },
      });
      return {
        received: true,
        traceId,
        rule: 'R3',
        outcome: 'CONFLICT_EVIDENCE_RETAINED',
        receiptId: existing.id,
        reservationId: existing.reservationId,
        exceptionId: existing.paymentExceptions[0]?.id ?? null,
        anomalyEvidenceId: anomaly.id,
        ticketId: existing.reservation?.ticket?.id ?? null,
      };
    }

    // D1 (PR #133): Redelivery of a durably processed transaction NEVER restarts TX-B!
    // Preserves existing receipt, confirming link, allocation, exception, Ticket, and gross.
    return {
      received: true,
      traceId,
      rule: 'R2',
      outcome: 'IDEMPOTENT_REPLAY',
      receiptId: existing.id,
      reservationId: existing.reservationId,
      exceptionId: existing.paymentExceptions[0]?.id ?? null,
      anomalyEvidenceId: null,
      ticketId: existing.reservation?.ticket?.id ?? null,
    };
  }

  private async resolveConcurrentRecordedIdentity(
    traceId: string,
    ipnReceivedAt: Date,
    normalized: NormalizedSePayIpn,
    providerReference: string,
  ): Promise<SePayIpnProcessResult> {
    const existing = await this.prisma.paymentReceipt.findUniqueOrThrow({
      where: { providerReference },
      include: {
        reservation: {
          select: {
            id: true,
            confirmingPaymentReceiptId: true,
            ticket: { select: { id: true } },
          },
        },
        paymentExceptions: {
          orderBy: { createdAt: 'asc' },
          take: 1,
          select: { id: true },
        },
      },
    });
    return this.handleRecordedIdentity(
      traceId,
      ipnReceivedAt,
      normalized,
      existing,
    );
  }

  private async recordPendingCommitEvidenceAfterTxARollback(input: {
    reservationId: string;
    providerReference: string;
    invoiceCode: string | null;
    normalized: NormalizedSePayIpn;
    ipnReceivedAt: Date;
    txAStartAt: Date;
    traceId: string;
    authMode: 'LIVE' | 'MOCK';
    details: {
      reservationId: string;
      originalExpiresAt: string;
      lastEligibilityCheckAt: string;
      commitLowerBoundAt: string;
      commitUpperBoundAt: string;
      dbClockAtPreCommit: string;
    };
  }): Promise<{ receiptId: string; exceptionId: string }> {
    const br20Evidence = {
      ipnReceivedAt: input.ipnReceivedAt.toISOString(),
      txAStartAt: input.txAStartAt.toISOString(),
      lastEligibilityCheckAt: input.details.lastEligibilityCheckAt,
      commitLowerBoundAt: input.details.commitLowerBoundAt,
      commitUpperBoundAt: input.details.commitUpperBoundAt,
      originalExpiresAt: input.details.originalExpiresAt,
      dbClockAtCheck: input.details.dbClockAtPreCommit,
      clockSource: 'ClockService+PostgreSQL clock_timestamp()',
      clockPrecisionMs: 1,
      verdict: 'PENDING_COMMIT_TIME_EVIDENCE' as const,
      rolledBack: true,
    };

    try {
      return await this.prisma.$transaction(async (tx) => {
        const receipt = await tx.paymentReceipt.create({
          data: {
            reservationId: input.reservationId,
            providerReference: input.providerReference,
            invoiceCode: input.invoiceCode,
            amountVnd: this.bestPositiveAmount(input.normalized),
            currency: 'VND',
            reconciliationStatus: PaymentReconciliationStatus.MATCHED,
            receivedAt: input.ipnReceivedAt,
            evidence: {
              rule: 'R11_PENDING_COMMIT_TIME_EVIDENCE',
              traceId: input.traceId,
              authMode: input.authMode,
              br20Evidence,
              immutableFields: input.normalized.immutable,
            } as unknown as Prisma.InputJsonValue,
          },
          select: { id: true },
        });

        const exception = await tx.paymentException.create({
          data: {
            reservationId: input.reservationId,
            paymentReceiptId: receipt.id,
            kind: PaymentExceptionKind.LATE_PAYMENT,
            status: PaymentExceptionStatus.OPEN,
            dedupKey: `br20-pending:${input.providerReference}`,
            reason:
              'Pending commit-time evidence: TX-A rolled back before write-once confirmation because commit window straddled original expires_at (BR-20); receipt retained for reconciliation without confirming link, gross revenue, or Ticket.',
            evidence: {
              rule: 'R11_PENDING_COMMIT_TIME_EVIDENCE',
              traceId: input.traceId,
              br20Evidence,
            },
          },
          select: { id: true },
        });

        return { receiptId: receipt.id, exceptionId: exception.id };
      });
    } catch (error) {
      if (isUniqueConstraintError(error)) {
        const existing = await this.prisma.paymentReceipt.findUniqueOrThrow({
          where: { providerReference: input.providerReference },
          include: {
            paymentExceptions: {
              orderBy: { createdAt: 'asc' },
              take: 1,
              select: { id: true },
            },
          },
        });
        return {
          receiptId: existing.id,
          exceptionId: existing.paymentExceptions[0]?.id ?? '',
        };
      }
      throw error;
    }
  }

  private async recordLateAfterTxARollback(input: {
    reservationId: string;
    providerReference: string;
    invoiceCode: string | null;
    normalized: NormalizedSePayIpn;
    ipnReceivedAt: Date;
    txAStartAt: Date;
    traceId: string;
    authMode: 'LIVE' | 'MOCK';
    details: {
      reservationId: string;
      originalExpiresAt: string;
      lastEligibilityCheckAt: string;
      preCommitCheckAt: string;
      dbClockAtPreCommit: string;
    };
  }): Promise<{ receiptId: string; exceptionId: string }> {
    try {
      return await this.prisma.$transaction(async (tx) => {
        const receipt = await tx.paymentReceipt.create({
          data: {
            reservationId: input.reservationId,
            providerReference: input.providerReference,
            invoiceCode: input.invoiceCode,
            amountVnd: this.bestPositiveAmount(input.normalized),
            currency: 'VND',
            reconciliationStatus: PaymentReconciliationStatus.MATCHED,
            receivedAt: input.ipnReceivedAt,
            evidence: {
              rule: 'R11_LATE_AFTER_ROLLBACK',
              traceId: input.traceId,
              authMode: input.authMode,
              txAStartAt: input.txAStartAt.toISOString(),
              rollbackDetails: input.details,
              immutableFields: input.normalized.immutable,
            } as unknown as Prisma.InputJsonValue,
          },
          select: { id: true },
        });

        const exception = await tx.paymentException.create({
          data: {
            reservationId: input.reservationId,
            paymentReceiptId: receipt.id,
            kind: PaymentExceptionKind.LATE_PAYMENT,
            status: PaymentExceptionStatus.OPEN,
            dedupKey: `late-rb:${input.providerReference}`,
            reason:
              'TX-A rolled back before commit because pre-commit timestamp reached or crossed original expires_at (BR-20).',
            evidence: {
              rule: 'R11_LATE_AFTER_ROLLBACK',
              traceId: input.traceId,
              rolledBack: true,
              rollbackDetails: input.details,
            },
          },
          select: { id: true },
        });

        return { receiptId: receipt.id, exceptionId: exception.id };
      });
    } catch (error) {
      if (isUniqueConstraintError(error)) {
        const existing = await this.prisma.paymentReceipt.findUniqueOrThrow({
          where: { providerReference: input.providerReference },
          include: {
            paymentExceptions: {
              orderBy: { createdAt: 'asc' },
              take: 1,
              select: { id: true },
            },
          },
        });
        return {
          receiptId: existing.id,
          exceptionId: existing.paymentExceptions[0]?.id ?? '',
        };
      }
      throw error;
    }
  }

  private async upsertAnomalyEvidence(input: {
    kind: string;
    dedupKey: string;
    providerReference: string | null;
    invoiceCode: string | null;
    reservationId: string | null;
    existingReceiptId: string | null;
    reason: string;
    evidence: Record<string, unknown>;
  }): Promise<{ id: string }> {
    const existing = await this.prisma.paymentAnomalyEvidence.findUnique({
      where: { dedupKey: input.dedupKey },
      select: { id: true },
    });
    if (existing) return existing;

    try {
      return await this.prisma.paymentAnomalyEvidence.create({
        data: {
          kind: input.kind,
          dedupKey: input.dedupKey,
          providerReference: input.providerReference,
          invoiceCode: input.invoiceCode,
          reservationId: input.reservationId,
          existingReceiptId: input.existingReceiptId,
          reason: input.reason,
          evidence: input.evidence as Prisma.InputJsonValue,
        },
        select: { id: true },
      });
    } catch (error) {
      if (isUniqueConstraintError(error)) {
        return this.prisma.paymentAnomalyEvidence.findUniqueOrThrow({
          where: { dedupKey: input.dedupKey },
          select: { id: true },
        });
      }
      throw error;
    }
  }

  private bestPositiveAmount(normalized: NormalizedSePayIpn): number | null {
    if (
      normalized.immutable.orderAmount.state === 'VALID' &&
      normalized.immutable.orderAmount.value > 0
    ) {
      return normalized.immutable.orderAmount.value;
    }
    if (
      normalized.immutable.transactionAmount.state === 'VALID' &&
      normalized.immutable.transactionAmount.value > 0
    ) {
      return normalized.immutable.transactionAmount.value;
    }
    return null;
  }
}
