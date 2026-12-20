import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { ReservationStatus } from '../../generated/prisma/client.js';
import { demoInvoicePrefix } from '../demo/database-context.js';

export const HOLD_DURATION_MS = 15 * 60 * 1_000;
export const MAX_REQUEST_CODE_LENGTH = 128;

export interface CreateReservationInput {
  ticketTypeId: string;
  quantity: number;
  requestCode: string;
}

export interface ValidationFailure {
  ok: false;
  code: 'INVALID_RESERVATION_INPUT';
  message: string;
  fieldErrors: Record<string, string>;
}

export interface ValidationSuccess<T> {
  ok: true;
  value: T;
}

export type ValidationResult<T> = ValidationSuccess<T> | ValidationFailure;

export function validateCreateReservationInput(
  raw: unknown,
): ValidationResult<CreateReservationInput> {
  const fieldErrors: Record<string, string> = {};
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return {
      ok: false,
      code: 'INVALID_RESERVATION_INPUT',
      message: 'Dữ liệu đặt vé không hợp lệ.',
      fieldErrors: {
        ticketTypeId: 'Vui lòng chọn loại vé.',
        quantity: 'Mỗi đơn chỉ được đặt đúng 1 vé.',
        requestCode: 'Thiếu mã yêu cầu đặt vé.',
      },
    };
  }

  const record = raw as Record<string, unknown>;
  const rawTicketTypeId =
    typeof record.ticketTypeId === 'string' ? record.ticketTypeId.trim() : '';
  if (!rawTicketTypeId) {
    fieldErrors.ticketTypeId = 'Vui lòng chọn loại vé hợp lệ.';
  }

  // BR-18: strictly integer 1 ticket per Reservation.
  const rawQuantity = record.quantity;
  if (
    typeof rawQuantity !== 'number' ||
    !Number.isInteger(rawQuantity) ||
    rawQuantity !== 1
  ) {
    fieldErrors.quantity = 'Theo quy định, mỗi đơn chỉ được đặt đúng 1 vé.';
  }

  const rawRequestCode =
    typeof record.requestCode === 'string' ? record.requestCode.trim() : '';
  if (
    rawRequestCode.length === 0 ||
    rawRequestCode.length > MAX_REQUEST_CODE_LENGTH
  ) {
    fieldErrors.requestCode =
      'Mã yêu cầu (requestCode) phải có từ 1 đến 128 ký tự.';
  }

  if (Object.keys(fieldErrors).length > 0) {
    return {
      ok: false,
      code: 'INVALID_RESERVATION_INPUT',
      message: 'Thông tin đặt vé không hợp lệ.',
      fieldErrors,
    };
  }

  return {
    ok: true,
    value: {
      ticketTypeId: rawTicketTypeId,
      quantity: 1,
      requestCode: rawRequestCode,
    },
  };
}

/**
 * BR-13: Half-open Sales Window [sales_start, sales_end).
 */
export function getSalesWindowState(
  salesStart: Date,
  salesEnd: Date,
  now: Date,
): 'BEFORE_START' | 'OPEN' | 'ENDED' {
  const nowMs = now.getTime();
  if (nowMs < salesStart.getTime()) return 'BEFORE_START';
  if (nowMs >= salesEnd.getTime()) return 'ENDED';
  return 'OPEN';
}

export function isInsideSalesWindow(
  salesStart: Date,
  salesEnd: Date,
  now: Date,
): boolean {
  return getSalesWindowState(salesStart, salesEnd, now) === 'OPEN';
}

export interface CountableReservation {
  status: ReservationStatus;
  expiresAt: Date | null;
  hasAllocation: boolean;
}

/**
 * BR-15 & ADR-002: A Reservation counts toward per-account limit and occupied stock
 * when it is:
 * - ISSUED
 * - CONFIRMED with its Allocation still retained (not released by a BR-19 refund)
 * - HOLDING strictly before its original expires_at
 */
export function isReservationActiveForLimits(
  reservation: CountableReservation,
  now: Date,
): boolean {
  if (reservation.status === ReservationStatus.ISSUED) {
    return true;
  }
  if (reservation.status === ReservationStatus.CONFIRMED) {
    return reservation.hasAllocation;
  }
  if (reservation.status === ReservationStatus.HOLDING) {
    return (
      reservation.expiresAt !== null &&
      reservation.expiresAt.getTime() > now.getTime()
    );
  }
  return false;
}

/**
 * BR-13 & FR-F05-02: Paid hold expires at exact server timestamp t = expires_at (created_at + 15 min).
 */
export function isUnpaidHoldExpired(
  status: ReservationStatus,
  expiresAt: Date | null,
  now: Date,
): boolean {
  return (
    status === ReservationStatus.HOLDING &&
    expiresAt !== null &&
    expiresAt.getTime() <= now.getTime()
  );
}

export function computeHoldExpiresAt(createdAt: Date): Date {
  return new Date(createdAt.getTime() + HOLD_DURATION_MS);
}

export function computeAuthoritativeReservationView(
  reservation: {
    status: ReservationStatus;
    priceVnd: number;
    expiresAt: Date | null;
    hasAllocation: boolean;
  },
  now: Date,
): {
  effectiveStatus: ReservationStatus;
  canCheckout: boolean;
  isRefundReleased: boolean;
  remainingSeconds: number;
} {
  const expiredNow = isUnpaidHoldExpired(
    reservation.status,
    reservation.expiresAt,
    now,
  );
  const effectiveStatus = expiredNow
    ? ReservationStatus.EXPIRED
    : reservation.status;
  const isRefundReleased =
    effectiveStatus === ReservationStatus.CONFIRMED &&
    !reservation.hasAllocation;
  const canCheckout =
    effectiveStatus === ReservationStatus.HOLDING &&
    reservation.priceVnd > 0 &&
    reservation.expiresAt !== null &&
    reservation.expiresAt.getTime() > now.getTime();
  const remainingSeconds =
    canCheckout && reservation.expiresAt
      ? Math.max(
          0,
          Math.ceil((reservation.expiresAt.getTime() - now.getTime()) / 1_000),
        )
      : 0;

  return {
    effectiveStatus,
    canCheckout,
    isRefundReleased,
    remainingSeconds,
  };
}

export function generateInvoiceCode(now: Date): string {
  const stamp = now
    .toISOString()
    .replaceAll('-', '')
    .replaceAll(':', '')
    .replaceAll('.', '')
    .slice(0, 15);
  const suffix = randomBytes(4).toString('hex').toUpperCase();
  return `${demoInvoicePrefix()}UEINV-${stamp}-${suffix}`;
}

export interface SignedTicketQrPayload {
  v: 1;
  ticketId: string;
  eventId: string;
}

/**
 * NFR-08 / NFR-09 / BR-21: Compact HMAC-SHA256-signed QR token containing ONLY
 * version, ticketId and eventId (never attendee name, email, student ID or payment secrets).
 */
export function signTicketQrToken(
  ticketId: string,
  eventId: string,
  secret: string,
): string {
  const payload = `UE1.${ticketId}.${eventId}`;
  const sig = createHmac('sha256', secret).update(payload).digest('base64url');
  return `${payload}.${sig}`;
}

export function verifyTicketQrToken(
  token: string,
  secret: string,
): SignedTicketQrPayload | null {
  const parts = token.trim().split('.');
  if (parts.length !== 4 || parts[0] !== 'UE1') {
    return null;
  }
  const [, ticketId, eventId, providedSig] = parts;
  if (!ticketId || !eventId || !providedSig) {
    return null;
  }
  const expectedSig = createHmac('sha256', secret)
    .update(`UE1.${ticketId}.${eventId}`)
    .digest('base64url');
  const providedBuf = Buffer.from(providedSig, 'utf8');
  const expectedBuf = Buffer.from(expectedSig, 'utf8');
  if (
    providedBuf.length !== expectedBuf.length ||
    !timingSafeEqual(providedBuf, expectedBuf)
  ) {
    return null;
  }
  return { v: 1, ticketId, eventId };
}
