import { describe, expect, it } from 'vitest';
import {
  areImmutableFieldsEqual,
  classifyDtF0601Rule,
  computeTransferEvidenceHash,
  evaluateBr17Checks,
  evaluateBr20CommitVerdict,
  normalizeSePayIpnPayload,
  parseExactIntegerVnd,
  validateExternalRefundInput,
  verifySePayIpnAuth,
} from './sepay-ipn.rules.js';

function makeValidPayload(overrides: Record<string, unknown> = {}) {
  return {
    notification_type: 'ORDER_PAID',
    channel: 'UNIEVENT_MOCK_MERCHANT',
    order: {
      order_invoice_number: 'inv-06-01',
      order_status: 'CAPTURED',
      order_currency: 'VND',
      order_amount: '50000.00',
    },
    transaction: {
      transaction_id: 'txn-06-01',
      transaction_status: 'APPROVED',
      transaction_type: 'PAYMENT',
      payment_method: 'BANK_TRANSFER',
      transaction_currency: 'VND',
      transaction_amount: '50000',
      transaction_date: '2026-12-17 10:00:00',
    },
    ...overrides,
  };
}

describe('F06 SePay IPN rules & decision tables (DT-F06-01, BR-17, BR-19, BR-20)', () => {
  it('enforces independent X-Secret-Key auth and fails closed in production', () => {
    const devConfig = {
      nodeEnv: 'test',
      mode: 'mock',
      secretKey: 'test-ipn-secret',
      authorisedChannel: 'UNIEVENT_MOCK_MERCHANT',
    };

    expect(
      verifySePayIpnAuth({ 'x-secret-key': 'test-ipn-secret' }, devConfig),
    ).toMatchObject({ authenticated: true, mode: 'MOCK' });

    expect(verifySePayIpnAuth({}, devConfig)).toMatchObject({
      authenticated: false,
      reason: 'MISSING_X_SECRET_KEY_HEADER',
    });

    expect(
      verifySePayIpnAuth({ 'x-secret-key': 'wrong-key' }, devConfig),
    ).toMatchObject({
      authenticated: false,
      reason: 'INVALID_X_SECRET_KEY_HEADER',
    });

    // Production must reject missing secret and forbid mock mode
    expect(
      verifySePayIpnAuth(
        { 'x-secret-key': 'local-mock-sepay-ipn-secret-key' },
        {
          nodeEnv: 'production',
          mode: 'mock',
          secretKey: 'local-mock-sepay-ipn-secret-key',
          authorisedChannel: 'LIVE_MERCHANT',
        },
      ),
    ).toMatchObject({
      authenticated: false,
      misconfiguredProduction: true,
      reason: 'MOCK_MODE_FORBIDDEN_IN_PRODUCTION',
    });

    expect(
      verifySePayIpnAuth(
        { 'x-secret-key': 'anything' },
        {
          nodeEnv: 'production',
          mode: 'live',
          secretKey: '',
          authorisedChannel: 'LIVE_MERCHANT',
        },
      ),
    ).toMatchObject({
      authenticated: false,
      misconfiguredProduction: true,
      reason: 'MISSING_PRODUCTION_IPN_SECRET',
    });
  });

  it('parses exact integer VND without rounding and distinguishes MISSING from INVALID', () => {
    expect(parseExactIntegerVnd({ amount: 50_000 }, 'amount')).toEqual({
      state: 'VALID',
      value: 50_000,
    });
    expect(parseExactIntegerVnd({ amount: '50000' }, 'amount')).toEqual({
      state: 'VALID',
      value: 50_000,
    });
    expect(parseExactIntegerVnd({ amount: '50000.00' }, 'amount')).toEqual({
      state: 'VALID',
      value: 50_000,
    });
    expect(parseExactIntegerVnd({ amount: '50000.50' }, 'amount')).toEqual({
      state: 'INVALID',
      raw: '50000.50',
    });
    expect(parseExactIntegerVnd({ amount: '' }, 'amount')).toEqual({
      state: 'INVALID',
      raw: '',
    });
    expect(parseExactIntegerVnd({ amount: 'abc' }, 'amount')).toEqual({
      state: 'INVALID',
      raw: 'abc',
    });
    expect(parseExactIntegerVnd({}, 'amount')).toEqual({ state: 'MISSING' });
  });

  it('ignores delivery metadata and detects immutable business field differences (DT-F06-01 R2 vs R3)', () => {
    const first = normalizeSePayIpnPayload(
      {
        ...makeValidPayload(),
        delivery_attempt: 1,
        request_id: 'req-1',
      },
      'UNIEVENT_MOCK_MERCHANT',
    );
    const replayDifferentMeta = normalizeSePayIpnPayload(
      {
        ...makeValidPayload(),
        delivery_attempt: 4,
        request_id: 'req-4',
        transaction: {
          ...makeValidPayload().transaction,
          transaction_date: '2026-12-17T03:00:00.000Z', // Same instant as 2026-12-17 10:00:00 +07:00
        },
      },
      'UNIEVENT_MOCK_MERCHANT',
    );
    expect(
      areImmutableFieldsEqual(first.immutable, replayDifferentMeta.immutable),
    ).toBe(true);
    expect(first.evidenceDedupKey).toBe(replayDifferentMeta.evidenceDedupKey);

    const conflictingAmount = normalizeSePayIpnPayload(
      {
        ...makeValidPayload(),
        order: {
          ...makeValidPayload().order,
          order_amount: '50001',
        },
      },
      'UNIEVENT_MOCK_MERCHANT',
    );
    expect(
      areImmutableFieldsEqual(first.immutable, conflictingAmount.immutable),
    ).toBe(false);

    const missingVsMalformed = normalizeSePayIpnPayload(
      {
        ...makeValidPayload(),
        order: {
          ...makeValidPayload().order,
          order_amount: undefined,
        },
      },
      'UNIEVENT_MOCK_MERCHANT',
    );
    const malformedAmount = normalizeSePayIpnPayload(
      {
        ...makeValidPayload(),
        order: {
          ...makeValidPayload().order,
          order_amount: '50000.25',
        },
      },
      'UNIEVENT_MOCK_MERCHANT',
    );
    expect(
      areImmutableFieldsEqual(
        missingVsMalformed.immutable,
        malformedAmount.immutable,
      ),
    ).toBe(false);
  });

  it('classifies all ordered DT-F06-01 rules R1 through R11', () => {
    const base = normalizeSePayIpnPayload(
      makeValidPayload(),
      'UNIEVENT_MOCK_MERCHANT',
    );
    const conflict = normalizeSePayIpnPayload(
      {
        ...makeValidPayload(),
        order: { ...makeValidPayload().order, order_amount: '49999' },
      },
      'UNIEVENT_MOCK_MERCHANT',
    );

    expect(
      classifyDtF0601Rule({
        authenticated: false,
        hasProviderReference: true,
        existingImmutableFields: null,
        incomingImmutableFields: base.immutable,
        credibleReceivedMoney: true,
        reservationFound: true,
        br17Matched: true,
        confirmingReceiptExists: false,
      }),
    ).toBe('R1');

    expect(
      classifyDtF0601Rule({
        authenticated: true,
        hasProviderReference: true,
        existingImmutableFields: base.immutable,
        incomingImmutableFields: base.immutable,
        credibleReceivedMoney: true,
        reservationFound: true,
        br17Matched: true,
        confirmingReceiptExists: true,
      }),
    ).toBe('R2');

    expect(
      classifyDtF0601Rule({
        authenticated: true,
        hasProviderReference: true,
        existingImmutableFields: base.immutable,
        incomingImmutableFields: conflict.immutable,
        credibleReceivedMoney: true,
        reservationFound: true,
        br17Matched: false,
        confirmingReceiptExists: true,
      }),
    ).toBe('R3');

    expect(
      classifyDtF0601Rule({
        authenticated: true,
        hasProviderReference: false,
        existingImmutableFields: null,
        incomingImmutableFields: base.immutable,
        credibleReceivedMoney: true,
        reservationFound: true,
        br17Matched: true,
        confirmingReceiptExists: false,
      }),
    ).toBe('R4');

    expect(
      classifyDtF0601Rule({
        authenticated: true,
        hasProviderReference: false,
        existingImmutableFields: null,
        incomingImmutableFields: base.immutable,
        credibleReceivedMoney: false,
        reservationFound: true,
        br17Matched: true,
        confirmingReceiptExists: false,
      }),
    ).toBe('R5');

    expect(
      classifyDtF0601Rule({
        authenticated: true,
        hasProviderReference: true,
        existingImmutableFields: null,
        incomingImmutableFields: base.immutable,
        credibleReceivedMoney: true,
        reservationFound: false,
        br17Matched: false,
        confirmingReceiptExists: false,
      }),
    ).toBe('R6');

    expect(
      classifyDtF0601Rule({
        authenticated: true,
        hasProviderReference: true,
        existingImmutableFields: null,
        incomingImmutableFields: base.immutable,
        credibleReceivedMoney: false,
        reservationFound: false,
        br17Matched: false,
        confirmingReceiptExists: false,
      }),
    ).toBe('R7');

    expect(
      classifyDtF0601Rule({
        authenticated: true,
        hasProviderReference: true,
        existingImmutableFields: null,
        incomingImmutableFields: base.immutable,
        credibleReceivedMoney: true,
        reservationFound: true,
        br17Matched: false,
        confirmingReceiptExists: false,
      }),
    ).toBe('R8');

    expect(
      classifyDtF0601Rule({
        authenticated: true,
        hasProviderReference: true,
        existingImmutableFields: null,
        incomingImmutableFields: base.immutable,
        credibleReceivedMoney: false,
        reservationFound: true,
        br17Matched: false,
        confirmingReceiptExists: false,
      }),
    ).toBe('R9');

    expect(
      classifyDtF0601Rule({
        authenticated: true,
        hasProviderReference: true,
        existingImmutableFields: null,
        incomingImmutableFields: base.immutable,
        credibleReceivedMoney: true,
        reservationFound: true,
        br17Matched: true,
        confirmingReceiptExists: true,
      }),
    ).toBe('R10');

    expect(
      classifyDtF0601Rule({
        authenticated: true,
        hasProviderReference: true,
        existingImmutableFields: null,
        incomingImmutableFields: base.immutable,
        credibleReceivedMoney: true,
        reservationFound: true,
        br17Matched: true,
        confirmingReceiptExists: false,
      }),
    ).toBe('R11');
  });

  it('collects all failed BR-17 checks for overlapping anomalies', () => {
    const bad = normalizeSePayIpnPayload(
      {
        notification_type: 'ORDER_PAID',
        channel: 'WRONG_CHANNEL',
        order: {
          order_invoice_number: 'inv-06-01',
          order_status: 'CAPTURED',
          order_currency: 'USD',
          order_amount: '49999',
        },
        transaction: {
          transaction_id: 'txn-bad',
          transaction_status: 'APPROVED',
          transaction_type: 'PAYMENT',
          payment_method: 'CARD',
          transaction_currency: 'VND',
          transaction_amount: '50001',
        },
      },
      'UNIEVENT_MOCK_MERCHANT',
    );
    const result = evaluateBr17Checks(bad, {
      invoiceCode: 'inv-06-01',
      priceVnd: 50_000,
      authorisedChannel: 'UNIEVENT_MOCK_MERCHANT',
    });
    expect(result.matched).toBe(false);
    expect(result.failedChecks).toEqual(
      expect.arrayContaining([
        'CHANNEL_MISMATCH',
        'PAYMENT_METHOD_NOT_BANK_TRANSFER',
        'ORDER_CURRENCY_NOT_VND',
        'ORDER_AMOUNT_MISMATCH',
        'TRANSACTION_AMOUNT_MISMATCH',
      ]),
    );
    // Credible received money is still true because notification/order/txn statuses + positive amount hold
    expect(bad.credibleReceivedMoney).toBe(true);
  });

  it('evaluates BR-20 commit interval strictly around expires_at', () => {
    const t = 1_700_000_000_000;
    expect(evaluateBr20CommitVerdict(t - 10, t - 1, t)).toBe('BEFORE_EXPIRY');
    expect(evaluateBr20CommitVerdict(t - 10, t, t)).toBe(
      'PENDING_COMMIT_TIME_EVIDENCE',
    );
    expect(evaluateBr20CommitVerdict(t - 10, t + 5, t)).toBe(
      'PENDING_COMMIT_TIME_EVIDENCE',
    );
    expect(evaluateBr20CommitVerdict(t, t + 1, t)).toBe('LATE');
    expect(evaluateBr20CommitVerdict(t + 1, t + 2, t)).toBe('LATE');
  });

  it('validates external refund evidence independently and normalises duplicate-proof hash', () => {
    const now = new Date('2026-12-17T10:00:00.000Z');
    const missingTransfer = validateExternalRefundInput(
      {
        amountVnd: 100_000,
        transferReference: 'REF-01',
        refundedAt: '2026-12-17T09:50:00.000Z',
        reason: 'Issuance failure',
        transferEvidence: '',
        payerNotificationEvidence: 'notice://1',
      },
      now,
    );
    expect(missingTransfer.ok).toBe(false);
    if (!missingTransfer.ok) {
      expect(missingTransfer.fieldErrors.transferEvidence).toBeTruthy();
      expect(missingTransfer.fieldErrors.payerNotificationEvidence).toBeUndefined();
    }

    const missingNotice = validateExternalRefundInput(
      {
        amountVnd: 100_000,
        transferReference: 'REF-01',
        refundedAt: '2026-12-17T09:50:00.000Z',
        reason: 'Issuance failure',
        transferEvidence: 'bank://receipt/01',
        payerNotificationEvidence: '   ',
      },
      now,
    );
    expect(missingNotice.ok).toBe(false);
    if (!missingNotice.ok) {
      expect(missingNotice.fieldErrors.payerNotificationEvidence).toBeTruthy();
      expect(missingNotice.fieldErrors.transferEvidence).toBeUndefined();
    }

    expect(computeTransferEvidenceHash('  Bank://Slip/01  ')).toBe(
      computeTransferEvidenceHash('bank://slip/01'),
    );
  });
});
