import { describe, expect, it, vi } from 'vitest';
import { ReservationStatus } from '../../generated/prisma/client.js';
import type { AuditService } from '../audit.service.js';
import { ClockService } from '../events/clock.service.js';
import type { PrismaService } from '../prisma.service.js';
import type { TicketIssuanceService } from '../tickets/ticket-issuance.service.js';
import {
  classifyConfirmingReceiptCommitEvidence,
  computeConfirmedGrossRevenue,
  hasOpenPendingCommitEvidenceException,
  isConfirmedReservationEligibleForGross,
  isReceiptEligibleForConfirmedGross,
  isReservationPendingCommitEvidence,
  isReservationRefundReleased,
} from './br20-commit-evidence.policy.js';
import { PaymentExceptionsService } from './payment-exceptions.service.js';

describe('BR-20 commit-evidence & shared F06/F08 gross revenue policy', () => {
  it('classifies verified, legacy/seeded, in-flight unverified, and pending-commit-evidence receipts strictly from stored evidence', () => {
    expect(
      classifyConfirmingReceiptCommitEvidence({
        rule: 'R11_CONFIRMING',
        br20Evidence: { verdict: 'BEFORE_EXPIRY' },
      }),
    ).toBe('VERIFIED_BEFORE_EXPIRY');

    expect(classifyConfirmingReceiptCommitEvidence(null)).toBe(
      'LEGACY_PREESTABLISHED',
    );
    expect(classifyConfirmingReceiptCommitEvidence({ seeded: true })).toBe(
      'LEGACY_PREESTABLISHED',
    );

    expect(
      classifyConfirmingReceiptCommitEvidence({
        rule: 'R11_CONFIRMING',
      }),
    ).toBe('IN_FLIGHT_UNVERIFIED');

    expect(
      classifyConfirmingReceiptCommitEvidence({
        rule: 'R11_PENDING_COMMIT_TIME_EVIDENCE',
        br20Evidence: { verdict: 'PENDING_COMMIT_TIME_EVIDENCE' },
      }),
    ).toBe('PENDING_COMMIT_TIME_EVIDENCE');

    expect(
      isReceiptEligibleForConfirmedGross({
        rule: 'R11_CONFIRMING',
        br20Evidence: { verdict: 'BEFORE_EXPIRY' },
      }),
    ).toBe(true);
    expect(isReceiptEligibleForConfirmedGross(null)).toBe(true);
    expect(
      isReceiptEligibleForConfirmedGross({ rule: 'R11_CONFIRMING' }),
    ).toBe(false);
    expect(
      isReceiptEligibleForConfirmedGross({
        rule: 'R11_PENDING_COMMIT_TIME_EVIDENCE',
        br20Evidence: { verdict: 'PENDING_COMMIT_TIME_EVIDENCE' },
      }),
    ).toBe(false);
  });

  it('never counts an in-flight R11_CONFIRMING receipt without verdict when a revenue read straddles expires_at (t-1ms -> t+1ms)', async () => {
    const expiresAt = new Date('2026-12-17T03:15:00.000Z');
    let currentTime = new Date(expiresAt.getTime() - 1);

    const clock = {
      now: () => new Date(currentTime.getTime()),
    } as ClockService;

    const findMany = vi.fn(async () => {
      // Simulate query starting at t-1ms and returning at t+1ms with a newly visible
      // in-flight R11_CONFIRMING receipt that does NOT yet have br20Evidence.verdict.
      currentTime = new Date(expiresAt.getTime() + 1);
      return [
        {
          id: 'res_inflight',
          priceVnd: 50_000,
          status: ReservationStatus.CONFIRMED,
          expiresAt,
          confirmingPaymentReceipt: {
            id: 'rcpt_inflight',
            amountVnd: 50_000,
            evidence: {
              rule: 'R11_CONFIRMING',
              originalExpiresAt: expiresAt.toISOString(),
            },
          },
          ticket: null,
        },
      ];
    });

    const prismaMock = {
      event: {
        findUnique: vi.fn(async () => ({
          id: 'evt_boundary',
          title: 'Boundary Event',
        })),
      },
      reservation: {
        findMany,
      },
    } as unknown as PrismaService;

    const service = new PaymentExceptionsService(
      prismaMock,
      clock,
      {} as AuditService,
      {} as TicketIssuanceService,
    );

    // Read #1 starts at t - 1ms and finishes at t + 1ms -> must return 0 VND (NOT 50,000 VND!)
    const firstRead = await service.getEventRevenueSnapshot('evt_boundary');
    expect(firstRead.grossConfirmedRevenueVnd).toBe(0);
    expect(firstRead.confirmingReceiptCount).toBe(0);

    // Read #2 at t + 1ms with identical persisted data -> still 0 VND (deterministic, zero flicker!)
    const secondRead = await service.getEventRevenueSnapshot('evt_boundary');
    expect(secondRead.grossConfirmedRevenueVnd).toBe(0);
    expect(secondRead.confirmingReceiptCount).toBe(0);
  });

  it('applies one shared F06/F08 gross criterion and flags unverified CONFIRMED orders for the F05 seam', () => {
    const verified = {
      priceVnd: 50_000,
      status: ReservationStatus.CONFIRMED,
      confirmingPaymentReceipt: {
        id: 'rcpt_ok',
        amountVnd: 50_000,
        evidence: {
          rule: 'R11_CONFIRMING',
          br20Evidence: { verdict: 'BEFORE_EXPIRY' },
        },
      },
    };
    const legacySeed = {
      priceVnd: 50_000,
      status: ReservationStatus.ISSUED,
      confirmingPaymentReceipt: {
        id: 'rcpt_seed',
        amountVnd: 50_000,
        evidence: null,
      },
    };
    const pendingStall = {
      priceVnd: 50_000,
      status: ReservationStatus.CONFIRMED,
      confirmingPaymentReceipt: {
        id: 'rcpt_pending',
        amountVnd: 50_000,
        evidence: {
          rule: 'R11_PENDING_COMMIT_TIME_EVIDENCE',
          br20Evidence: { verdict: 'PENDING_COMMIT_TIME_EVIDENCE' },
        },
      },
    };
    const inFlight = {
      priceVnd: 50_000,
      status: ReservationStatus.CONFIRMED,
      confirmingPaymentReceipt: {
        id: 'rcpt_inflight',
        amountVnd: 50_000,
        evidence: { rule: 'R11_CONFIRMING' },
      },
    };

    expect(isConfirmedReservationEligibleForGross(verified)).toBe(true);
    expect(isConfirmedReservationEligibleForGross(legacySeed)).toBe(true);
    expect(isConfirmedReservationEligibleForGross(pendingStall)).toBe(false);
    expect(isConfirmedReservationEligibleForGross(inFlight)).toBe(false);

    expect(
      computeConfirmedGrossRevenue([
        verified,
        legacySeed,
        pendingStall,
        inFlight,
      ]),
    ).toEqual({
      grossConfirmedRevenueVnd: 100_000,
      confirmingReceiptCount: 2,
    });

    expect(isReservationPendingCommitEvidence(verified)).toBe(false);
    expect(isReservationPendingCommitEvidence(legacySeed)).toBe(false);
    expect(isReservationPendingCommitEvidence(pendingStall)).toBe(true);
    expect(isReservationPendingCommitEvidence(inFlight)).toBe(true);

    // Pre-commit rollback keeps HOLDING + confirmingPaymentReceipt=null while OPEN br20-pending exception exists
    const holdingPending = {
      status: ReservationStatus.HOLDING,
      priceVnd: 50_000,
      hasAllocation: true,
      hasTicket: false,
      confirmingPaymentReceipt: null,
      paymentExceptions: [
        {
          dedupKey: 'br20-pending:ref-1',
          evidence: { rule: 'R11_PENDING_COMMIT_TIME_EVIDENCE' },
        },
      ],
    };
    expect(
      hasOpenPendingCommitEvidenceException(holdingPending.paymentExceptions),
    ).toBe(true);
    expect(isReservationPendingCommitEvidence(holdingPending)).toBe(true);

    // After External Refund resolves a post-commit stall order, refund state takes precedence over pending
    // while BR-20 gross eligibility remains false (0 VND).
    const refundedPendingStall = {
      status: ReservationStatus.CONFIRMED,
      priceVnd: 50_000,
      hasAllocation: false,
      hasTicket: false,
      confirmingPaymentReceipt: {
        id: 'rcpt_pending_refunded',
        amountVnd: 50_000,
        evidence: {
          rule: 'R11_PENDING_COMMIT_TIME_EVIDENCE',
          br20Evidence: { verdict: 'PENDING_COMMIT_TIME_EVIDENCE' },
        },
        externalRefund: { id: 'ref_1' },
      },
      paymentExceptions: [],
    };
    expect(isReservationRefundReleased(refundedPendingStall)).toBe(true);
    expect(isReservationPendingCommitEvidence(refundedPendingStall)).toBe(false);
    expect(isConfirmedReservationEligibleForGross(refundedPendingStall)).toBe(
      false,
    );
  });
});
