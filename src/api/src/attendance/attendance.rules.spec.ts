import { describe, expect, it } from 'vitest';
import {
  deriveAttendanceState,
  evaluateAttendanceTransition,
  signF07TicketQrToken,
  validateScanInput,
  verifyF07TicketQrToken,
} from './attendance.rules.js';

describe('F07 Attendance rules & DT-F07-02 state machine', () => {
  const t1 = new Date('2026-12-20T09:00:00.000Z');
  const t2 = new Date('2026-12-20T10:00:00.000Z');
  const t3 = new Date('2026-12-20T11:00:00.000Z');

  describe('validateScanInput', () => {
    it('accepts valid CHECK_IN and CHECK_OUT payloads with optional scanId', () => {
      const ok = validateScanInput({
        operation: 'CHECK_IN',
        qrPayload: '  UE1.tkt_1.evt_1.sig  ',
        scanId: 'scan-001',
      });
      expect(ok).toEqual({
        ok: true,
        value: {
          operation: 'CHECK_IN',
          qrPayload: 'UE1.tkt_1.evt_1.sig',
          scanId: 'scan-001',
        },
      });
    });

    it('rejects unknown operation or blank qrPayload', () => {
      const bad = validateScanInput({ operation: 'REENTER', qrPayload: '   ' });
      expect(bad.ok).toBe(false);
      if (!bad.ok) {
        expect(bad.fieldErrors.operation).toBeDefined();
        expect(bad.fieldErrors.qrPayload).toBeDefined();
      }
    });

    it('accepts external QR payloads up to 4096 chars so scanner returns 200 INVALID, and rejects > 4096', () => {
      const longExternal = 'https://example.com/' + 'a'.repeat(4076);
      expect(longExternal.length).toBe(4096);
      const ok = validateScanInput({
        operation: 'CHECK_IN',
        qrPayload: longExternal,
      });
      expect(ok.ok).toBe(true);

      const tooLong = validateScanInput({
        operation: 'CHECK_IN',
        qrPayload: 'x'.repeat(4097),
      });
      expect(tooLong.ok).toBe(false);
    });
  });

  describe('QR signature verification (UE1 format)', () => {
    const secret = 'test-f07-qr-secret';

    it('verifies intact signed tokens and rejects tampered or unsigned tokens (TC-F07-07)', () => {
      const token = signF07TicketQrToken('tkt_issued_unchecked', 'evt_published_paid', secret);
      expect(verifyF07TicketQrToken(token, secret)).toEqual({
        v: 1,
        ticketId: 'tkt_issued_unchecked',
        eventId: 'evt_published_paid',
      });
      expect(verifyF07TicketQrToken(`${token.slice(0, -4)}XXXX`, secret)).toBeNull();
      expect(verifyF07TicketQrToken('UE1.tkt_issued_unchecked.evt_published_paid', secret)).toBeNull();
      expect(verifyF07TicketQrToken(token, 'other-secret')).toBeNull();
    });
  });

  describe('deriveAttendanceState (absent row & empty compatibility row)', () => {
    it('maps null and empty compatibility row to NOT_CHECKED_IN', () => {
      expect(deriveAttendanceState(null)).toBe('NOT_CHECKED_IN');
      expect(deriveAttendanceState({ checkedInAt: null, checkedOutAt: null })).toBe(
        'NOT_CHECKED_IN',
      );
      expect(deriveAttendanceState({ checkedInAt: t1, checkedOutAt: null })).toBe(
        'CHECKED_IN',
      );
      expect(deriveAttendanceState({ checkedInAt: t1, checkedOutAt: t2 })).toBe(
        'CHECKED_OUT',
      );
    });
  });

  describe('DT-F07-02 R1–R6 transitions (BR-21)', () => {
    it('R1: CHECK_IN on NOT_CHECKED_IN (null or empty row) -> VALID', () => {
      for (const initial of [null, { checkedInAt: null, checkedOutAt: null }]) {
        const res = evaluateAttendanceTransition('CHECK_IN', initial, t1);
        expect(res).toEqual({
          outcome: 'VALID',
          reason: 'CHECKED_IN_OK',
          shouldPersist: true,
          nextState: 'CHECKED_IN',
          nextCheckedInAt: t1,
          nextCheckedOutAt: null,
          recordedAt: t1,
        });
      }
    });

    it('R2: CHECK_IN on CHECKED_IN -> ALREADY_USED preserving checkedInAt', () => {
      const res = evaluateAttendanceTransition(
        'CHECK_IN',
        { checkedInAt: t1, checkedOutAt: null },
        t2,
      );
      expect(res.outcome).toBe('ALREADY_USED');
      expect(res.shouldPersist).toBe(false);
      expect(res.recordedAt).toEqual(t1);
      expect(res.nextCheckedInAt).toEqual(t1);
    });

    it('R3: CHECK_IN on CHECKED_OUT -> ALREADY_USED (no re-entry), returns original checkedInAt', () => {
      const res = evaluateAttendanceTransition(
        'CHECK_IN',
        { checkedInAt: t1, checkedOutAt: t2 },
        t3,
      );
      expect(res.outcome).toBe('ALREADY_USED');
      expect(res.reason).toBe('REENTRY_NOT_ALLOWED');
      expect(res.shouldPersist).toBe(false);
      expect(res.recordedAt).toEqual(t1);
    });

    it('R4: CHECK_OUT on NOT_CHECKED_IN -> INVALID with no write (TC-F07-06)', () => {
      const res = evaluateAttendanceTransition('CHECK_OUT', null, t1);
      expect(res.outcome).toBe('INVALID');
      expect(res.reason).toBe('NOT_CHECKED_IN_YET');
      expect(res.shouldPersist).toBe(false);
      expect(res.recordedAt).toBeNull();
    });

    it('R5: CHECK_OUT on CHECKED_IN -> VALID preserving original checkedInAt', () => {
      const res = evaluateAttendanceTransition(
        'CHECK_OUT',
        { checkedInAt: t1, checkedOutAt: null },
        t2,
      );
      expect(res).toEqual({
        outcome: 'VALID',
        reason: 'CHECKED_OUT_OK',
        shouldPersist: true,
        nextState: 'CHECKED_OUT',
        nextCheckedInAt: t1,
        nextCheckedOutAt: t2,
        recordedAt: t2,
      });
    });

    it('R6: CHECK_OUT on CHECKED_OUT -> ALREADY_USED preserving original checkedOutAt', () => {
      const res = evaluateAttendanceTransition(
        'CHECK_OUT',
        { checkedInAt: t1, checkedOutAt: t2 },
        t3,
      );
      expect(res.outcome).toBe('ALREADY_USED');
      expect(res.reason).toBe('ALREADY_CHECKED_OUT');
      expect(res.shouldPersist).toBe(false);
      expect(res.recordedAt).toEqual(t2);
    });
  });
});
