import { describe, expect, it } from 'vitest';
import { ReservationStatus } from '../../generated/prisma/client.js';
import {
  HOLD_DURATION_MS,
  computeAuthoritativeReservationView,
  computeHoldExpiresAt,
  generateInvoiceCode,
  getSalesWindowState,
  isInsideSalesWindow,
  isReservationActiveForLimits,
  isUnpaidHoldExpired,
  signTicketQrToken,
  validateCreateReservationInput,
  verifyTicketQrToken,
} from './reservation.rules.js';

describe('F05 Reservation domain rules', () => {
  describe('validateCreateReservationInput (BR-18)', () => {
    it('accepts valid quantity = 1 with trimmed ticketTypeId and requestCode', () => {
      const result = validateCreateReservationInput({
        ticketTypeId: '  tt_locked  ',
        quantity: 1,
        requestCode: '  req-001  ',
      });
      expect(result).toEqual({
        ok: true,
        value: {
          ticketTypeId: 'tt_locked',
          quantity: 1,
          requestCode: 'req-001',
        },
      });
    });

    it.each([0, -1, 2, 1.5, '1', null, undefined])(
      'rejects invalid quantity %s (TC-F05-07g)',
      (badQty) => {
        const result = validateCreateReservationInput({
          ticketTypeId: 'tt_locked',
          quantity: badQty,
          requestCode: 'req-bad-qty',
        });
        expect(result.ok).toBe(false);
        if (!result.ok) {
          expect(result.fieldErrors.quantity).toBeDefined();
        }
      },
    );

    it('rejects empty ticketTypeId and empty or oversized requestCode', () => {
      const empty = validateCreateReservationInput({
        ticketTypeId: '   ',
        quantity: 1,
        requestCode: '',
      });
      expect(empty.ok).toBe(false);
      if (!empty.ok) {
        expect(empty.fieldErrors.ticketTypeId).toBeDefined();
        expect(empty.fieldErrors.requestCode).toBeDefined();
      }

      const tooLong = validateCreateReservationInput({
        ticketTypeId: 'tt_locked',
        quantity: 1,
        requestCode: 'a'.repeat(129),
      });
      expect(tooLong.ok).toBe(false);
    });
  });

  describe('Sales Window half-open interval [sales_start, sales_end) (BR-13)', () => {
    const start = new Date('2026-12-20T09:00:00.000+07:00');
    const end = new Date('2026-12-21T09:00:00.000+07:00');

    it('treats sales_start - 1s as BEFORE_START and exact sales_start as OPEN', () => {
      const before = new Date(start.getTime() - 1_000);
      expect(getSalesWindowState(start, end, before)).toBe('BEFORE_START');
      expect(isInsideSalesWindow(start, end, before)).toBe(false);

      expect(getSalesWindowState(start, end, start)).toBe('OPEN');
      expect(isInsideSalesWindow(start, end, start)).toBe(true);
    });

    it('treats sales_end - 1s as OPEN and exact sales_end as ENDED', () => {
      const justBeforeEnd = new Date(end.getTime() - 1_000);
      expect(getSalesWindowState(start, end, justBeforeEnd)).toBe('OPEN');
      expect(isInsideSalesWindow(start, end, justBeforeEnd)).toBe(true);

      expect(getSalesWindowState(start, end, end)).toBe('ENDED');
      expect(isInsideSalesWindow(start, end, end)).toBe(false);
    });
  });

  describe('Per-account limit counting & expiry cutoff (BR-13, BR-15, ADR-002)', () => {
    const now = new Date('2026-12-20T10:00:00.000Z');
    const before = new Date(now.getTime() - 1_000);
    const after = new Date(now.getTime() + 1_000);

    it('counts ISSUED, CONFIRMED with allocation, and unexpired HOLDING only', () => {
      expect(
        isReservationActiveForLimits(
          { status: ReservationStatus.ISSUED, expiresAt: null, hasAllocation: true },
          now,
        ),
      ).toBe(true);
      expect(
        isReservationActiveForLimits(
          { status: ReservationStatus.CONFIRMED, expiresAt: before, hasAllocation: true },
          now,
        ),
      ).toBe(true);
      expect(
        isReservationActiveForLimits(
          { status: ReservationStatus.CONFIRMED, expiresAt: before, hasAllocation: false },
          now,
        ),
      ).toBe(false);
      expect(
        isReservationActiveForLimits(
          { status: ReservationStatus.HOLDING, expiresAt: after, hasAllocation: true },
          now,
        ),
      ).toBe(true);
      expect(
        isReservationActiveForLimits(
          { status: ReservationStatus.HOLDING, expiresAt: now, hasAllocation: true },
          now,
        ),
      ).toBe(false);
      expect(
        isReservationActiveForLimits(
          { status: ReservationStatus.EXPIRED, expiresAt: before, hasAllocation: false },
          now,
        ),
      ).toBe(false);
    });

    it('evaluates exact 15-minute expiry boundary t - δ, t, t + δ (TC-F05-02)', () => {
      const createdAt = new Date('2026-12-20T10:00:00.000Z');
      const expiresAt = computeHoldExpiresAt(createdAt);
      expect(expiresAt.getTime() - createdAt.getTime()).toBe(HOLD_DURATION_MS);

      expect(
        isUnpaidHoldExpired(
          ReservationStatus.HOLDING,
          expiresAt,
          new Date(expiresAt.getTime() - 1_000),
        ),
      ).toBe(false);
      expect(
        isUnpaidHoldExpired(ReservationStatus.HOLDING, expiresAt, expiresAt),
      ).toBe(true);
      expect(
        isUnpaidHoldExpired(
          ReservationStatus.HOLDING,
          expiresAt,
          new Date(expiresAt.getTime() + 1_000),
        ),
      ).toBe(true);
      expect(
        isUnpaidHoldExpired(ReservationStatus.CONFIRMED, expiresAt, expiresAt),
      ).toBe(false);
    });

    it('computes authoritative view state and checkout eligibility accurately', () => {
      const createdAt = new Date('2026-12-20T10:00:00.000Z');
      const expiresAt = computeHoldExpiresAt(createdAt);

      const activeHold = computeAuthoritativeReservationView(
        {
          status: ReservationStatus.HOLDING,
          priceVnd: 50_000,
          expiresAt,
          hasAllocation: true,
        },
        new Date(expiresAt.getTime() - 45_000),
      );
      expect(activeHold).toEqual({
        effectiveStatus: ReservationStatus.HOLDING,
        canCheckout: true,
        isRefundReleased: false,
        remainingSeconds: 45,
      });

      const expiredHold = computeAuthoritativeReservationView(
        {
          status: ReservationStatus.HOLDING,
          priceVnd: 50_000,
          expiresAt,
          hasAllocation: true,
        },
        expiresAt,
      );
      expect(expiredHold).toEqual({
        effectiveStatus: ReservationStatus.EXPIRED,
        canCheckout: false,
        isRefundReleased: false,
        remainingSeconds: 0,
      });

      const refundedConfirmed = computeAuthoritativeReservationView(
        {
          status: ReservationStatus.CONFIRMED,
          priceVnd: 50_000,
          expiresAt,
          hasAllocation: false,
        },
        expiresAt,
      );
      expect(refundedConfirmed.effectiveStatus).toBe(ReservationStatus.CONFIRMED);
      expect(refundedConfirmed.canCheckout).toBe(false);
      expect(refundedConfirmed.isRefundReleased).toBe(true);
    });
  });

  describe('Invoice codes & privacy-safe HMAC-SHA256 QR tokens (NFR-08/NFR-09)', () => {
    it('generates non-empty unique invoice codes', () => {
      const now = new Date('2026-12-20T10:00:00.000Z');
      const a = generateInvoiceCode(now);
      const b = generateInvoiceCode(now);
      expect(a).toMatch(/^UEINV-/);
      expect(a).not.toBe(b);
    });

    it('signs and verifies compact QR tokens containing zero PII', () => {
      const secret = 'test-signing-secret-do-not-expose';
      const token = signTicketQrToken('tkt_123', 'evt_published_free', secret);
      expect(token).not.toContain('@');
      expect(token).not.toContain(secret);
      expect(verifyTicketQrToken(token, secret)).toEqual({
        v: 1,
        ticketId: 'tkt_123',
        eventId: 'evt_published_free',
      });
      expect(verifyTicketQrToken(`${token}tampered`, secret)).toBeNull();
      expect(verifyTicketQrToken(token, 'wrong-secret')).toBeNull();
    });
  });
});
