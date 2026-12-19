import {
  type Prisma,
  ReservationStatus,
} from '../../generated/prisma/client.js';

export type ReceiptBr20CommitState =
  | 'VERIFIED_BEFORE_EXPIRY'
  | 'LEGACY_PREESTABLISHED'
  | 'IN_FLIGHT_UNVERIFIED'
  | 'PENDING_COMMIT_TIME_EVIDENCE';

export interface PendingCommitEvidenceExceptionLike {
  dedupKey?: string | null;
  evidence?: Prisma.JsonValue | null;
}

/**
 * Classifies a confirming PaymentReceipt's stored BR-20 evidence strictly from persisted data
 * (never from a wall-clock read taken before a query):
 * - `VERIFIED_BEFORE_EXPIRY`: live IPN receipt with durable `br20Evidence.verdict === 'BEFORE_EXPIRY'`.
 * - `PENDING_COMMIT_TIME_EVIDENCE`: explicitly marked `R11_PENDING_COMMIT_TIME_EVIDENCE` or non-timely verdict.
 * - `IN_FLIGHT_UNVERIFIED`: live IPN receipt (`rule === 'R11_CONFIRMING'`) that has NOT yet persisted
 *   a durable `BEFORE_EXPIRY` verdict (e.g. concurrent read during TX-A post-commit or crash before upper bound).
 * - `LEGACY_PREESTABLISHED`: seeded/legacy fixtures with no live IPN `rule` and no `br20Evidence`
 *   (e.g. Setup v0 seed fixtures `rcpt_confirming`, `rcpt_confirming_paid`, `rcpt_confirming_refunded`, `rcpt_check_in`, `rcpt_check_out`).
 */
export function classifyConfirmingReceiptCommitEvidence(
  evidence: Prisma.JsonValue | null | undefined,
): ReceiptBr20CommitState {
  if (!evidence || typeof evidence !== 'object' || Array.isArray(evidence)) {
    return 'LEGACY_PREESTABLISHED';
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
    return 'PENDING_COMMIT_TIME_EVIDENCE';
  }
  if (verdict === 'BEFORE_EXPIRY') {
    return 'VERIFIED_BEFORE_EXPIRY';
  }
  if (rule === 'R11_CONFIRMING') {
    return 'IN_FLIGHT_UNVERIFIED';
  }
  return 'LEGACY_PREESTABLISHED';
}

/**
 * Shared F06 / F08 BR-20 + BR-22 criterion for Gross Confirmed Revenue:
 * Only confirming receipts with durable `BEFORE_EXPIRY` proof (or explicit legacy/seed fixtures
 * without live IPN `rule`/`br20Evidence`) count toward Gross Confirmed Revenue.
 * Both `IN_FLIGHT_UNVERIFIED` and `PENDING_COMMIT_TIME_EVIDENCE` are ALWAYS excluded (0 VND),
 * independent of query timing across `expires_at` or subsequent External Refund resolution.
 */
export function isReceiptEligibleForConfirmedGross(
  evidence: Prisma.JsonValue | null | undefined,
): boolean {
  const state = classifyConfirmingReceiptCommitEvidence(evidence);
  return (
    state === 'VERIFIED_BEFORE_EXPIRY' || state === 'LEGACY_PREESTABLISHED'
  );
}

/**
 * Returns true if any OPEN PaymentException on a Reservation represents a BR-20
 * `R11_PENDING_COMMIT_TIME_EVIDENCE` reconciliation hold (including pre-commit TX-A rollbacks
 * that kept `Reservation.status = HOLDING` while `now < expires_at`).
 */
export function hasOpenPendingCommitEvidenceException(
  openExceptions: readonly PendingCommitEvidenceExceptionLike[] | undefined,
): boolean {
  if (!openExceptions || openExceptions.length === 0) return false;
  return openExceptions.some((ex) => {
    if (typeof ex.dedupKey === 'string' && ex.dedupKey.startsWith('br20-pending:')) {
      return true;
    }
    if (ex.evidence && typeof ex.evidence === 'object' && !Array.isArray(ex.evidence)) {
      const ev = ex.evidence as Record<string, unknown>;
      if (ev.rule === 'R11_PENDING_COMMIT_TIME_EVIDENCE') {
        return true;
      }
    }
    return false;
  });
}

/**
 * Shared F05 / F06 refund-released predicate:
 * True when an unissued paid `CONFIRMED` Reservation has had its selected Confirming Receipt
 * externally refunded and/or its Allocation released (covers both verified `res_confirmed_refunded`
 * and post-commit BR-20 stall orders resolved via full External Refund).
 */
export function isReservationRefundReleased(reservation: {
  status: ReservationStatus;
  priceVnd: number;
  hasAllocation: boolean;
  hasTicket?: boolean;
  confirmingPaymentReceipt?: {
    externalRefund?: { id: string } | null;
  } | null;
}): boolean {
  if (reservation.hasTicket) return false;
  if (reservation.status !== ReservationStatus.CONFIRMED || reservation.priceVnd <= 0) {
    return false;
  }
  return (
    !reservation.hasAllocation ||
    Boolean(reservation.confirmingPaymentReceipt?.externalRefund)
  );
}

/**
 * Shared F05 / F06 seam predicate:
 * True when a paid Reservation is actively awaiting BR-20 commit-time reconciliation and has NOT
 * already been resolved by a committed External Refund:
 * 1. Post-commit stall: persisted `CONFIRMED` with an unverified / `PENDING_COMMIT_TIME_EVIDENCE`
 *    confirming receipt (and not yet refunded/released).
 * 2. Pre-commit rollback: persisted `HOLDING` (even while `now < expires_at`) that already has an
 *    OPEN `R11_PENDING_COMMIT_TIME_EVIDENCE` PaymentException.
 */
export function isReservationPendingCommitEvidence(reservation: {
  status: ReservationStatus;
  priceVnd: number;
  hasAllocation?: boolean;
  hasTicket?: boolean;
  confirmingPaymentReceipt: {
    evidence: Prisma.JsonValue | null;
    externalRefund?: { id: string } | null;
  } | null;
  paymentExceptions?: readonly PendingCommitEvidenceExceptionLike[];
}): boolean {
  if (reservation.priceVnd <= 0 || reservation.hasTicket) {
    return false;
  }
  const hasAllocation = reservation.hasAllocation ?? true;
  if (
    isReservationRefundReleased({
      status: reservation.status,
      priceVnd: reservation.priceVnd,
      hasAllocation,
      hasTicket: reservation.hasTicket,
      confirmingPaymentReceipt: reservation.confirmingPaymentReceipt,
    })
  ) {
    return false;
  }

  if (
    reservation.status === ReservationStatus.CONFIRMED &&
    reservation.confirmingPaymentReceipt !== null &&
    !isReceiptEligibleForConfirmedGross(
      reservation.confirmingPaymentReceipt.evidence,
    )
  ) {
    return true;
  }

  if (
    reservation.status === ReservationStatus.HOLDING &&
    hasOpenPendingCommitEvidenceException(reservation.paymentExceptions)
  ) {
    return true;
  }

  return false;
}

export interface GrossRevenueSourceReservation {
  priceVnd: number;
  status: ReservationStatus;
  confirmingPaymentReceipt: {
    id?: string;
    amountVnd: number | null;
    evidence: Prisma.JsonValue | null;
  } | null;
}

/**
 * Shared F06 / F08 source-data predicate for Gross Confirmed Revenue (BR-20 & BR-22).
 */
export function isConfirmedReservationEligibleForGross(
  reservation: GrossRevenueSourceReservation,
): boolean {
  return (
    reservation.priceVnd > 0 &&
    (reservation.status === ReservationStatus.CONFIRMED ||
      reservation.status === ReservationStatus.ISSUED) &&
    reservation.confirmingPaymentReceipt !== null &&
    isReceiptEligibleForConfirmedGross(
      reservation.confirmingPaymentReceipt.evidence,
    )
  );
}

/**
 * Shared F06 / F08 Gross Confirmed Revenue aggregator over committed Reservation source rows.
 */
export function computeConfirmedGrossRevenue(
  reservations: readonly GrossRevenueSourceReservation[],
): { grossConfirmedRevenueVnd: number; confirmingReceiptCount: number } {
  let grossConfirmedRevenueVnd = 0;
  let confirmingReceiptCount = 0;
  for (const res of reservations) {
    if (isConfirmedReservationEligibleForGross(res)) {
      grossConfirmedRevenueVnd += res.confirmingPaymentReceipt?.amountVnd ?? 0;
      confirmingReceiptCount += 1;
    }
  }
  return { grossConfirmedRevenueVnd, confirmingReceiptCount };
}
