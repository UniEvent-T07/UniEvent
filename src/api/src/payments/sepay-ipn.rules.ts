import { createHash, timingSafeEqual } from 'node:crypto';

export type FieldState<T> =
  | { state: 'MISSING' }
  | { state: 'INVALID'; raw: string }
  | { state: 'VALID'; value: T };

export interface NormalizedImmutableIpnFields {
  orderInvoiceNumber: FieldState<string>;
  merchantChannel: FieldState<string>;
  notificationType: FieldState<string>;
  orderStatus: FieldState<string>;
  transactionStatus: FieldState<string>;
  transactionType: FieldState<string>;
  paymentMethod: FieldState<string>;
  orderCurrency: FieldState<string>;
  transactionCurrency: FieldState<string>;
  orderAmount: FieldState<number>;
  transactionAmount: FieldState<number>;
  providerTransactionTime: FieldState<string>;
}

export interface NormalizedSePayIpn {
  providerReference: string | null;
  providerReferenceState: FieldState<string>;
  immutable: NormalizedImmutableIpnFields;
  evidenceDedupKey: string;
  credibleReceivedMoney: boolean;
  credibleReason: string | null;
  hasIndependentProviderEvidence: boolean;
}

export interface Br17CheckResult {
  matched: boolean;
  failedChecks: string[];
}

export type DtF0601Rule =
  | 'R1'
  | 'R2'
  | 'R3'
  | 'R4'
  | 'R5'
  | 'R6'
  | 'R7'
  | 'R8'
  | 'R9'
  | 'R10'
  | 'R11';

export type Br20CommitVerdict =
  | 'BEFORE_EXPIRY'
  | 'PENDING_COMMIT_TIME_EVIDENCE'
  | 'LATE';

export interface SePayIpnAuthConfig {
  nodeEnv: string;
  mode: string;
  secretKey: string;
  authorisedChannel: string;
}

export interface SePayIpnAuthResult {
  authenticated: boolean;
  mode: 'LIVE' | 'MOCK';
  reason: string;
  misconfiguredProduction?: boolean;
}

/**
 * Independent server-side SePay Payment Gateway IPN authentication (FR-F06-01, BR-17).
 * Uses `X-Secret-Key` header with timing-safe comparison. Never accepts checkout signatures,
 * client mode headers, redirect parameters, or screenshots as authentication.
 */
export function verifySePayIpnAuth(
  headers: Record<string, string | string[] | undefined>,
  config: SePayIpnAuthConfig,
): SePayIpnAuthResult {
  const isProd = config.nodeEnv === 'production';
  const configuredMode = config.mode.trim().toLowerCase();
  const configuredSecret = config.secretKey.trim();

  if (isProd) {
    if (configuredMode === 'mock') {
      return {
        authenticated: false,
        mode: 'LIVE',
        reason: 'MOCK_MODE_FORBIDDEN_IN_PRODUCTION',
        misconfiguredProduction: true,
      };
    }
    if (!configuredSecret) {
      return {
        authenticated: false,
        mode: 'LIVE',
        reason: 'MISSING_PRODUCTION_IPN_SECRET',
        misconfiguredProduction: true,
      };
    }
  }

  const effectiveMode: 'LIVE' | 'MOCK' =
    !isProd && (configuredMode === 'mock' || !configuredSecret)
      ? 'MOCK'
      : 'LIVE';
  const expectedSecret =
    configuredSecret ||
    (effectiveMode === 'MOCK' ? 'local-mock-sepay-ipn-secret-key' : '');

  if (!expectedSecret) {
    return {
      authenticated: false,
      mode: effectiveMode,
      reason: 'MISSING_IPN_SECRET_CONFIG',
    };
  }

  const rawHeader = headers['x-secret-key'];
  const provided = Array.isArray(rawHeader) ? rawHeader[0] : rawHeader;
  if (typeof provided !== 'string' || provided.length === 0) {
    return {
      authenticated: false,
      mode: effectiveMode,
      reason: 'MISSING_X_SECRET_KEY_HEADER',
    };
  }

  const providedBuf = Buffer.from(provided, 'utf8');
  const expectedBuf = Buffer.from(expectedSecret, 'utf8');
  if (
    providedBuf.length !== expectedBuf.length ||
    !timingSafeEqual(providedBuf, expectedBuf)
  ) {
    return {
      authenticated: false,
      mode: effectiveMode,
      reason: 'INVALID_X_SECRET_KEY_HEADER',
    };
  }

  return {
    authenticated: true,
    mode: effectiveMode,
    reason: 'AUTHENTICATED',
  };
}

function asRecord(value: unknown): Record<string, unknown> | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    return null;
  }
  return value as Record<string, unknown>;
}

function stringifyInvalidRaw(value: unknown): string {
  if (
    typeof value === 'string' ||
    typeof value === 'number' ||
    typeof value === 'boolean' ||
    typeof value === 'bigint'
  ) {
    return `${value}`;
  }
  try {
    return JSON.stringify(value) ?? '';
  } catch {
    return 'UNSERIALIZABLE';
  }
}

function parseExactStringField(
  obj: Record<string, unknown> | null,
  key: string,
): FieldState<string> {
  if (!obj || !(key in obj) || obj[key] === undefined || obj[key] === null) {
    return { state: 'MISSING' };
  }
  const value = obj[key];
  if (typeof value !== 'string') {
    return { state: 'INVALID', raw: stringifyInvalidRaw(value) };
  }
  const trimmed = value.trim();
  if (trimmed.length === 0) {
    return { state: 'INVALID', raw: '' };
  }
  return { state: 'VALID', value: trimmed };
}

/**
 * Exact integer VND parser per DT-F06-01:
 * Accepts integer numbers (e.g. 50000), integer strings ("50000"), or SePay zero-fraction
 * decimal strings ("50000.00"). Rejects non-integer decimals ("50000.50"), empty, NaN, or
 * non-numeric values without rounding or truncation. Keeps MISSING distinct from INVALID.
 */
export function parseExactIntegerVnd(
  obj: Record<string, unknown> | null,
  key: string,
): FieldState<number> {
  if (!obj || !(key in obj) || obj[key] === undefined || obj[key] === null) {
    return { state: 'MISSING' };
  }
  const value = obj[key];
  if (typeof value === 'number') {
    if (!Number.isSafeInteger(value) || value < 0) {
      return { state: 'INVALID', raw: String(value) };
    }
    return { state: 'VALID', value };
  }
  if (typeof value === 'string') {
    const trimmed = value.trim();
    if (!trimmed) {
      return { state: 'INVALID', raw: '' };
    }
    const match = /^(\d+)(?:\.(0+))?$/.exec(trimmed);
    if (!match) {
      return { state: 'INVALID', raw: trimmed };
    }
    const parsed = Number(match[1]);
    if (!Number.isSafeInteger(parsed)) {
      return { state: 'INVALID', raw: trimmed };
    }
    return { state: 'VALID', value: parsed };
  }
  return { state: 'INVALID', raw: stringifyInvalidRaw(value) };
}

/**
 * Normalises provider transaction time to UTC ISO-8601 (millisecond precision) for DT-F06-01 R2/R3 comparison.
 * Supports ISO-8601 timestamps with offset/Z and SePay local format `YYYY-MM-DD HH:mm:ss` (+07:00).
 */
export function parseProviderTransactionTime(
  obj: Record<string, unknown> | null,
  key: string,
): FieldState<string> {
  if (!obj || !(key in obj) || obj[key] === undefined || obj[key] === null) {
    return { state: 'MISSING' };
  }
  const value = obj[key];
  if (typeof value === 'number' && Number.isFinite(value)) {
    // Unix timestamp in seconds or milliseconds
    const ms = value < 10_000_000_000 ? value * 1_000 : value;
    const d = new Date(ms);
    if (Number.isNaN(d.getTime())) {
      return { state: 'INVALID', raw: stringifyInvalidRaw(value) };
    }
    return { state: 'VALID', value: d.toISOString() };
  }
  if (typeof value !== 'string') {
    return { state: 'INVALID', raw: stringifyInvalidRaw(value) };
  }
  const trimmed = value.trim();
  if (!trimmed) {
    return { state: 'INVALID', raw: '' };
  }

  // SePay format: "2025-09-29 15:31:22" (GMT+7)
  const sepayMatch =
    /^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2}):(\d{2})(?:\.(\d{1,3}))?$/.exec(
      trimmed,
    );
  if (sepayMatch) {
    const isoGmt7 = `${sepayMatch[1]}-${sepayMatch[2]}-${sepayMatch[3]}T${sepayMatch[4]}:${sepayMatch[5]}:${sepayMatch[6]}${sepayMatch[7] ? `.${sepayMatch[7].padEnd(3, '0')}` : ''}+07:00`;
    const parsed = new Date(isoGmt7);
    if (Number.isNaN(parsed.getTime())) {
      return { state: 'INVALID', raw: trimmed };
    }
    return { state: 'VALID', value: parsed.toISOString() };
  }

  // ISO-8601 with explicit offset or Z
  if (/(?:Z|[+-]\d{2}:\d{2})$/i.test(trimmed)) {
    const parsed = new Date(trimmed);
    if (Number.isNaN(parsed.getTime())) {
      return { state: 'INVALID', raw: trimmed };
    }
    return { state: 'VALID', value: parsed.toISOString() };
  }

  return { state: 'INVALID', raw: trimmed };
}

export function normalizeSePayIpnPayload(
  rawBody: unknown,
  defaultChannel: string,
): NormalizedSePayIpn {
  const root = asRecord(rawBody);
  const order = asRecord(root?.order);
  const transaction = asRecord(root?.transaction);

  // Provider unique transaction reference: prefer transaction.transaction_id, else transaction.id
  let providerReferenceState: FieldState<string> = { state: 'MISSING' };
  if (transaction && 'transaction_id' in transaction) {
    providerReferenceState = parseExactStringField(transaction, 'transaction_id');
  } else if (transaction && 'id' in transaction) {
    providerReferenceState = parseExactStringField(transaction, 'id');
  } else if (root && 'provider_reference' in root) {
    providerReferenceState = parseExactStringField(root, 'provider_reference');
  }

  // Authorised merchant channel: explicit payload channel/merchant_id if supplied, else server's configured channel
  let merchantChannel: FieldState<string>;
  if (root && 'channel' in root) {
    merchantChannel = parseExactStringField(root, 'channel');
  } else if (root && 'merchant_id' in root) {
    merchantChannel = parseExactStringField(root, 'merchant_id');
  } else if (order && 'merchant' in order) {
    merchantChannel = parseExactStringField(order, 'merchant');
  } else {
    merchantChannel = { state: 'VALID', value: defaultChannel };
  }

  const providerTransactionTime =
    transaction && 'transaction_date' in transaction
      ? parseProviderTransactionTime(transaction, 'transaction_date')
      : root && 'timestamp' in root
        ? parseProviderTransactionTime(root, 'timestamp')
        : { state: 'MISSING' as const };

  const immutable: NormalizedImmutableIpnFields = {
    orderInvoiceNumber: parseExactStringField(order, 'order_invoice_number'),
    merchantChannel,
    notificationType: parseExactStringField(root, 'notification_type'),
    orderStatus: parseExactStringField(order, 'order_status'),
    transactionStatus: parseExactStringField(transaction, 'transaction_status'),
    transactionType: parseExactStringField(transaction, 'transaction_type'),
    paymentMethod: parseExactStringField(transaction, 'payment_method'),
    orderCurrency: parseExactStringField(order, 'order_currency'),
    transactionCurrency: parseExactStringField(
      transaction,
      'transaction_currency',
    ),
    orderAmount: parseExactIntegerVnd(order, 'order_amount'),
    transactionAmount: parseExactIntegerVnd(transaction, 'transaction_amount'),
    providerTransactionTime,
  };

  // Independent authenticated provider lookup evidence (DT-F06-01 criteria (b), e.g., test adapter verification)
  const providerEvidence = asRecord(root?.independent_provider_evidence);
  const hasIndependentProviderEvidence = Boolean(
    providerEvidence &&
      providerEvidence.authenticated === true &&
      providerEvidence.completed_incoming_transfer === true,
  );

  // Credible received-money evidence (DT-F06-01):
  // (a) notification_type=ORDER_PAID, order_status=CAPTURED, transaction_status=APPROVED, transaction_type=PAYMENT
  //     with a positive amount (regardless of invoice/channel/method/currency/amount match)
  // OR (b) independent authenticated provider evidence showing completed incoming transfer
  const hasPositiveAmount =
    (immutable.orderAmount.state === 'VALID' && immutable.orderAmount.value > 0) ||
    (immutable.transactionAmount.state === 'VALID' &&
      immutable.transactionAmount.value > 0);
  const completedSuccessStatuses =
    immutable.notificationType.state === 'VALID' &&
    immutable.notificationType.value === 'ORDER_PAID' &&
    immutable.orderStatus.state === 'VALID' &&
    immutable.orderStatus.value === 'CAPTURED' &&
    immutable.transactionStatus.state === 'VALID' &&
    immutable.transactionStatus.value === 'APPROVED' &&
    immutable.transactionType.state === 'VALID' &&
    immutable.transactionType.value === 'PAYMENT' &&
    hasPositiveAmount;

  const credibleReceivedMoney =
    completedSuccessStatuses || hasIndependentProviderEvidence;
  const credibleReason = completedSuccessStatuses
    ? 'COMPLETED_INCOMING_PAYMENT_STATUSES'
    : hasIndependentProviderEvidence
      ? 'INDEPENDENT_AUTHENTICATED_PROVIDER_EVIDENCE'
      : null;

  const providerReference =
    providerReferenceState.state === 'VALID'
      ? providerReferenceState.value
      : null;

  // Deterministic deduplication fingerprint for R3/R4 anomalies (excludes delivery metadata!)
  const evidenceDedupKey = createHash('sha256')
    .update(
      JSON.stringify({
        providerReferenceState,
        immutable,
        hasIndependentProviderEvidence,
      }),
    )
    .digest('hex');

  return {
    providerReference,
    providerReferenceState,
    immutable,
    evidenceDedupKey,
    credibleReceivedMoney,
    credibleReason,
    hasIndependentProviderEvidence,
  };
}

export function areImmutableFieldsEqual(
  a: NormalizedImmutableIpnFields,
  b: NormalizedImmutableIpnFields,
): boolean {
  const keys: (keyof NormalizedImmutableIpnFields)[] = [
    'orderInvoiceNumber',
    'merchantChannel',
    'notificationType',
    'orderStatus',
    'transactionStatus',
    'transactionType',
    'paymentMethod',
    'orderCurrency',
    'transactionCurrency',
    'orderAmount',
    'transactionAmount',
    'providerTransactionTime',
  ];
  for (const key of keys) {
    const left = a[key];
    const right = b[key];
    if (left.state !== right.state) return false;
    if (left.state === 'VALID' && right.state === 'VALID') {
      if (left.value !== right.value) return false;
    } else if (left.state === 'INVALID' && right.state === 'INVALID') {
      if (left.raw !== right.raw) return false;
    }
  }
  return true;
}

export function evaluateBr17Checks(
  normalized: NormalizedSePayIpn,
  expected: {
    invoiceCode: string;
    priceVnd: number;
    authorisedChannel: string;
  },
): Br17CheckResult {
  const failedChecks: string[] = [];
  const f = normalized.immutable;

  if (
    f.orderInvoiceNumber.state !== 'VALID' ||
    f.orderInvoiceNumber.value !== expected.invoiceCode
  ) {
    failedChecks.push('INVOICE_MISMATCH');
  }
  if (
    f.merchantChannel.state !== 'VALID' ||
    f.merchantChannel.value !== expected.authorisedChannel
  ) {
    failedChecks.push('CHANNEL_MISMATCH');
  }
  if (
    f.notificationType.state !== 'VALID' ||
    f.notificationType.value !== 'ORDER_PAID'
  ) {
    failedChecks.push('NOTIFICATION_TYPE_NOT_ORDER_PAID');
  }
  if (
    f.orderStatus.state !== 'VALID' ||
    f.orderStatus.value !== 'CAPTURED'
  ) {
    failedChecks.push('ORDER_STATUS_NOT_CAPTURED');
  }
  if (
    f.transactionStatus.state !== 'VALID' ||
    f.transactionStatus.value !== 'APPROVED'
  ) {
    failedChecks.push('TRANSACTION_STATUS_NOT_APPROVED');
  }
  if (
    f.transactionType.state !== 'VALID' ||
    f.transactionType.value !== 'PAYMENT'
  ) {
    failedChecks.push('TRANSACTION_TYPE_NOT_PAYMENT');
  }
  if (
    f.paymentMethod.state !== 'VALID' ||
    f.paymentMethod.value !== 'BANK_TRANSFER'
  ) {
    failedChecks.push('PAYMENT_METHOD_NOT_BANK_TRANSFER');
  }
  if (
    f.orderCurrency.state !== 'VALID' ||
    f.orderCurrency.value !== 'VND'
  ) {
    failedChecks.push('ORDER_CURRENCY_NOT_VND');
  }
  if (
    f.transactionCurrency.state !== 'VALID' ||
    f.transactionCurrency.value !== 'VND'
  ) {
    failedChecks.push('TRANSACTION_CURRENCY_NOT_VND');
  }
  if (
    f.orderAmount.state !== 'VALID' ||
    f.orderAmount.value !== expected.priceVnd
  ) {
    failedChecks.push('ORDER_AMOUNT_MISMATCH');
  }
  if (
    f.transactionAmount.state !== 'VALID' ||
    f.transactionAmount.value !== expected.priceVnd
  ) {
    failedChecks.push('TRANSACTION_AMOUNT_MISMATCH');
  }

  return {
    matched: failedChecks.length === 0,
    failedChecks,
  };
}

/**
 * Ordered DT-F06-01 decision table classifier (R1 -> R11).
 */
export function classifyDtF0601Rule(input: {
  authenticated: boolean;
  hasProviderReference: boolean;
  existingImmutableFields: NormalizedImmutableIpnFields | null;
  incomingImmutableFields: NormalizedImmutableIpnFields;
  credibleReceivedMoney: boolean;
  reservationFound: boolean;
  br17Matched: boolean;
  confirmingReceiptExists: boolean;
}): DtF0601Rule {
  if (!input.authenticated) return 'R1';

  if (input.hasProviderReference && input.existingImmutableFields) {
    return areImmutableFieldsEqual(
      input.existingImmutableFields,
      input.incomingImmutableFields,
    )
      ? 'R2'
      : 'R3';
  }

  if (!input.hasProviderReference) {
    return input.credibleReceivedMoney ? 'R4' : 'R5';
  }

  if (!input.reservationFound) {
    return input.credibleReceivedMoney ? 'R6' : 'R7';
  }

  if (!input.br17Matched) {
    return input.credibleReceivedMoney ? 'R8' : 'R9';
  }

  if (input.confirmingReceiptExists) {
    return 'R10';
  }

  return 'R11';
}

/**
 * BR-20 commit-time verdict (F06.md Section 2):
 * - BEFORE_EXPIRY: commit upper bound is strictly earlier than original `expires_at` (`t`).
 * - LATE: commit lower bound is at or after `t`.
 * - PENDING_COMMIT_TIME_EVIDENCE: interval `[lower, upper]` straddles `t`.
 */
export function evaluateBr20CommitVerdict(
  commitLowerBoundMs: number,
  commitUpperBoundMs: number,
  originalExpiresAtMs: number,
): Br20CommitVerdict {
  if (commitUpperBoundMs < originalExpiresAtMs) {
    return 'BEFORE_EXPIRY';
  }
  if (commitLowerBoundMs >= originalExpiresAtMs) {
    return 'LATE';
  }
  return 'PENDING_COMMIT_TIME_EVIDENCE';
}

/**
 * Normalises transfer evidence text and produces a deterministic SHA-256 hash
 * to prevent reusing the same transfer proof under a different transfer reference (TC-F06-04 step 6).
 */
export function computeTransferEvidenceHash(transferEvidence: string): string {
  const canonical = transferEvidence.trim().replace(/\s+/g, ' ').toLowerCase();
  return createHash('sha256').update(canonical).digest('hex');
}

export interface ExternalRefundValidatedInput {
  amountVnd: number;
  transferReference: string;
  refundedAt: Date;
  reason: string;
  transferEvidence: string;
  payerNotificationEvidence: string;
  transferEvidenceHash: string;
  isSplitTransfer: boolean;
}

export function validateExternalRefundInput(
  rawBody: unknown,
  now: Date,
):
  | { ok: true; value: ExternalRefundValidatedInput }
  | { ok: false; message: string; fieldErrors: Record<string, string> } {
  const fieldErrors: Record<string, string> = {};
  const body = asRecord(rawBody);
  if (!body) {
    return {
      ok: false,
      message: 'Dữ liệu ghi nhận hoàn tiền không hợp lệ.',
      fieldErrors: {
        amountVnd: 'Vui lòng nhập số tiền đã hoàn (VND).',
        transferReference: 'Vui lòng nhập mã chuyển khoản hoàn tiền.',
        refundedAt: 'Vui lòng nhập thời điểm đã hoàn tiền.',
        reason: 'Vui lòng nhập lý do hoàn tiền.',
        transferEvidence: 'Vui lòng cung cấp chứng từ chuyển khoản hoàn tiền.',
        payerNotificationEvidence:
          'Vui lòng cung cấp bằng chứng đã thông báo cho người thanh toán.',
      },
    };
  }

  const rawAmount = body.amountVnd;
  let amountVnd = 0;
  if (
    typeof rawAmount !== 'number' ||
    !Number.isSafeInteger(rawAmount) ||
    rawAmount <= 0
  ) {
    fieldErrors.amountVnd = 'Số tiền hoàn phải là số nguyên dương (VND).';
  } else {
    amountVnd = rawAmount;
  }

  const transferReference =
    typeof body.transferReference === 'string'
      ? body.transferReference.trim()
      : '';
  if (!transferReference) {
    fieldErrors.transferReference = 'Thiếu mã chuyển khoản hoàn tiền duy nhất.';
  }

  const rawRefundedAt =
    typeof body.refundedAt === 'string' ? body.refundedAt.trim() : '';
  const refundedAt = rawRefundedAt ? new Date(rawRefundedAt) : new Date(NaN);
  if (!rawRefundedAt || Number.isNaN(refundedAt.getTime())) {
    fieldErrors.refundedAt = 'Thời điểm hoàn tiền không hợp lệ (ISO-8601).';
  } else if (refundedAt.getTime() > now.getTime()) {
    fieldErrors.refundedAt =
      'Thời điểm hoàn tiền phải là giao dịch đã thực hiện trước hiện tại.';
  }

  const reason = typeof body.reason === 'string' ? body.reason.trim() : '';
  if (!reason) {
    fieldErrors.reason = 'Thiếu lý do ghi nhận hoàn tiền.';
  }

  const transferEvidence =
    typeof body.transferEvidence === 'string'
      ? body.transferEvidence.trim()
      : '';
  if (!transferEvidence) {
    fieldErrors.transferEvidence =
      'Thiếu chứng từ chuyển khoản hoàn tiền ngoài hệ thống.';
  }

  const payerNotificationEvidence =
    typeof body.payerNotificationEvidence === 'string'
      ? body.payerNotificationEvidence.trim()
      : '';
  if (!payerNotificationEvidence) {
    fieldErrors.payerNotificationEvidence =
      'Thiếu bằng chứng đã thông báo cho người thanh toán.';
  }

  if (Object.keys(fieldErrors).length > 0) {
    return {
      ok: false,
      message: 'Thiếu hoặc sai thông tin bắt buộc cho hồ sơ hoàn tiền ngoài hệ thống.',
      fieldErrors,
    };
  }

  return {
    ok: true,
    value: {
      amountVnd,
      transferReference,
      refundedAt,
      reason,
      transferEvidence,
      payerNotificationEvidence,
      transferEvidenceHash: computeTransferEvidenceHash(transferEvidence),
      isSplitTransfer: body.isSplitTransfer === true,
    },
  };
}
