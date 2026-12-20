import { createHmac, timingSafeEqual } from 'node:crypto';

export type AttendanceOperation = 'CHECK_IN' | 'CHECK_OUT';
export type AttendanceState = 'NOT_CHECKED_IN' | 'CHECKED_IN' | 'CHECKED_OUT';
export type ScanOutcome = 'VALID' | 'ALREADY_USED' | 'INVALID';

export type ScanReason =
  | 'CHECKED_IN_OK'
  | 'CHECKED_OUT_OK'
  | 'ALREADY_CHECKED_IN'
  | 'ALREADY_CHECKED_OUT'
  | 'REENTRY_NOT_ALLOWED'
  | 'NOT_CHECKED_IN_YET'
  | 'INVALID_QR_SIGNATURE'
  | 'TICKET_NOT_FOUND'
  | 'WRONG_EVENT';

export interface SignedTicketQrClaims {
  v: 1;
  ticketId: string;
  eventId: string;
}

export interface ScanInput {
  operation: AttendanceOperation;
  qrPayload: string;
  scanId?: string;
}

export type ScanInputValidationResult =
  | { ok: true; value: ScanInput }
  | {
      ok: false;
      code: 'INVALID_SCAN_INPUT';
      message: string;
      fieldErrors: Record<string, string>;
    };

export function validateScanInput(raw: unknown): ScanInputValidationResult {
  const fieldErrors: Record<string, string> = {};
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return {
      ok: false,
      code: 'INVALID_SCAN_INPUT',
      message: 'Dữ liệu quét QR không hợp lệ.',
      fieldErrors: {
        operation: 'Vui lòng chọn thao tác Check-in hoặc Check-out.',
        qrPayload: 'Vui lòng cung cấp dữ liệu QR.',
      },
    };
  }

  const record = raw as Record<string, unknown>;
  const operation = record.operation;
  if (operation !== 'CHECK_IN' && operation !== 'CHECK_OUT') {
    fieldErrors.operation =
      'Thao tác phải là CHECK_IN hoặc CHECK_OUT.';
  }

  const qrPayload =
    typeof record.qrPayload === 'string' ? record.qrPayload.trim() : '';
  if (!qrPayload || qrPayload.length > 4096) {
    fieldErrors.qrPayload = 'Nội dung QR không được trống (tối đa 4096 ký tự).';
  }

  let scanId: string | undefined;
  if (record.scanId !== undefined && record.scanId !== null) {
    if (typeof record.scanId !== 'string' || record.scanId.trim().length > 128) {
      fieldErrors.scanId = 'scanId không hợp lệ (tối đa 128 ký tự).';
    } else if (record.scanId.trim().length > 0) {
      scanId = record.scanId.trim();
    }
  }

  if (Object.keys(fieldErrors).length > 0) {
    return {
      ok: false,
      code: 'INVALID_SCAN_INPUT',
      message: 'Dữ liệu quét QR không hợp lệ.',
      fieldErrors,
    };
  }

  return {
    ok: true,
    value: {
      operation: operation as AttendanceOperation,
      qrPayload,
      scanId,
    },
  };
}

/**
 * Shared F05/F06/F07 HMAC-SHA256 QR token signer & verifier (`UE1.<ticketId>.<eventId>.<sig>`).
 * Contains zero PII (NFR-09).
 */
export function signF07TicketQrToken(
  ticketId: string,
  eventId: string,
  secret: string,
): string {
  const payload = `UE1.${ticketId}.${eventId}`;
  const sig = createHmac('sha256', secret).update(payload).digest('base64url');
  return `${payload}.${sig}`;
}

export function verifyF07TicketQrToken(
  token: string,
  secret: string,
): SignedTicketQrClaims | null {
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

export interface StoredAttendanceTimestamps {
  checkedInAt: Date | null;
  checkedOutAt: Date | null;
}

/**
 * Contracts & F07 §1: Both an absent row (`null`, e.g. `tkt_issued_unchecked`) and an empty
 * compatibility row (`{ checkedInAt: null, checkedOutAt: null }`, e.g. `tkt_issued_free`)
 * represent `NOT_CHECKED_IN`.
 */
export function deriveAttendanceState(
  record: StoredAttendanceTimestamps | null,
): AttendanceState {
  if (!record || record.checkedInAt === null) {
    return 'NOT_CHECKED_IN';
  }
  if (record.checkedOutAt !== null) {
    return 'CHECKED_OUT';
  }
  return 'CHECKED_IN';
}

export interface AttendanceTransitionDecision {
  outcome: ScanOutcome;
  reason: ScanReason;
  shouldPersist: boolean;
  nextState: AttendanceState;
  nextCheckedInAt: Date | null;
  nextCheckedOutAt: Date | null;
  recordedAt: Date | null;
}

/**
 * DT-F07-02 R1–R6 · One-way attendance lifecycle (BR-21):
 * NOT_CHECKED_IN -> CHECKED_IN -> CHECKED_OUT (no re-entry in MVP).
 */
export function evaluateAttendanceTransition(
  operation: AttendanceOperation,
  current: StoredAttendanceTimestamps | null,
  now: Date,
): AttendanceTransitionDecision {
  const state = deriveAttendanceState(current);
  const existingCheckIn = current?.checkedInAt ?? null;
  const existingCheckOut = current?.checkedOutAt ?? null;

  if (operation === 'CHECK_IN') {
    if (state === 'NOT_CHECKED_IN') {
      // DT-F07-02 R1
      return {
        outcome: 'VALID',
        reason: 'CHECKED_IN_OK',
        shouldPersist: true,
        nextState: 'CHECKED_IN',
        nextCheckedInAt: now,
        nextCheckedOutAt: null,
        recordedAt: now,
      };
    }
    if (state === 'CHECKED_IN') {
      // DT-F07-02 R2
      return {
        outcome: 'ALREADY_USED',
        reason: 'ALREADY_CHECKED_IN',
        shouldPersist: false,
        nextState: 'CHECKED_IN',
        nextCheckedInAt: existingCheckIn,
        nextCheckedOutAt: existingCheckOut,
        recordedAt: existingCheckIn,
      };
    }
    // DT-F07-02 R3: CHECKED_OUT -> no re-entry, show existing check-in time when available
    return {
      outcome: 'ALREADY_USED',
      reason: 'REENTRY_NOT_ALLOWED',
      shouldPersist: false,
      nextState: 'CHECKED_OUT',
      nextCheckedInAt: existingCheckIn,
      nextCheckedOutAt: existingCheckOut,
      recordedAt: existingCheckIn,
    };
  }

  // operation === 'CHECK_OUT'
  if (state === 'NOT_CHECKED_IN') {
    // DT-F07-02 R4
    return {
      outcome: 'INVALID',
      reason: 'NOT_CHECKED_IN_YET',
      shouldPersist: false,
      nextState: 'NOT_CHECKED_IN',
      nextCheckedInAt: null,
      nextCheckedOutAt: null,
      recordedAt: null,
    };
  }
  if (state === 'CHECKED_IN') {
    // DT-F07-02 R5: preserve original check-in timestamp, write check-out once
    const effectiveCheckOut =
      existingCheckIn && now.getTime() < existingCheckIn.getTime()
        ? existingCheckIn
        : now;
    return {
      outcome: 'VALID',
      reason: 'CHECKED_OUT_OK',
      shouldPersist: true,
      nextState: 'CHECKED_OUT',
      nextCheckedInAt: existingCheckIn,
      nextCheckedOutAt: effectiveCheckOut,
      recordedAt: effectiveCheckOut,
    };
  }
  // DT-F07-02 R6: already CHECKED_OUT
  return {
    outcome: 'ALREADY_USED',
    reason: 'ALREADY_CHECKED_OUT',
    shouldPersist: false,
    nextState: 'CHECKED_OUT',
    nextCheckedInAt: existingCheckIn,
    nextCheckedOutAt: existingCheckOut,
    recordedAt: existingCheckOut,
  };
}
