import { paymentSetting } from '../demo/payment-settings.js';
import { createHmac } from 'node:crypto';
import {
  Inject,
  Injectable,
  ServiceUnavailableException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';

export const PAYMENT_PROVIDER_PORT = Symbol('UNIEVENT_PAYMENT_PROVIDER_PORT');

/**
 * SePay Payment Gateway `/v1/checkout/init` allowed signed fields in exact submission order.
 * Empty values and "0" are skipped before joining `key=value` pairs with `,` (comma).
 */
export const SEPAY_SIGNED_FIELD_ORDER = [
  'order_amount',
  'merchant',
  'currency',
  'operation',
  'order_description',
  'order_invoice_number',
  'customer_id',
  'payment_method',
  'success_url',
  'error_url',
  'cancel_url',
] as const;

export interface PrepareCheckoutInput {
  reservationId: string;
  invoiceCode: string;
  amountVnd: number;
  eventTitle: string;
  ticketTypeName: string;
  expiresAt: Date;
  returnBaseUrl: string;
}

export interface PreparedCheckoutPayload {
  provider: 'SEPAY';
  mode: 'LIVE' | 'MOCK';
  paymentMethod: 'BANK_TRANSFER';
  currency: 'VND';
  invoiceCode: string;
  amountVnd: number;
  checkoutUrl: string;
  qrPayload: string | null;
  bankTransferNote: string;
  signedFields: Record<string, string>;
  returnUrls: {
    success: string;
    cancel: string;
    error: string;
  };
  preparedAt: string;
}

export interface PaymentProviderPort {
  readonly channel: 'SEPAY';
  readonly paymentMethod: 'BANK_TRANSFER';
  prepareCheckout(input: PrepareCheckoutInput): PreparedCheckoutPayload;
}

function buildReturnUrls(returnBaseUrl: string, reservationId: string) {
  const base = `${returnBaseUrl.replace(/\/$/, '')}/orders/${encodeURIComponent(reservationId)}`;
  return {
    success: `${base}?return=success`,
    cancel: `${base}?return=cancel`,
    error: `${base}?return=error`,
  };
}

/**
 * Computes HMAC-SHA256 Base64 signature per SePay Payment Gateway `/v1/checkout/init`:
 * - Uses fields in exact submitted form order (matching SEPAY_SIGNED_FIELD_ORDER).
 * - Excludes empty strings and `"0"` values.
 * - Joins `key=value` pairs with commas (`,`), never `&`.
 * Never returns or logs the secret key (NFR-09).
 */
export function buildSePaySigningString(
  fields: Record<string, string>,
): string {
  const allowedSet = new Set<string>(SEPAY_SIGNED_FIELD_ORDER);
  const parts: string[] = [];
  for (const [key, rawValue] of Object.entries(fields)) {
    if (!allowedSet.has(key)) continue;
    if (!rawValue || rawValue === '0') continue;
    parts.push(`${key}=${rawValue}`);
  }
  return parts.join(',');
}

export function signSePayCheckoutFields(
  fields: Record<string, string>,
  secretKey: string,
): string {
  const signingString = buildSePaySigningString(fields);
  return createHmac('sha256', secretKey)
    .update(signingString)
    .digest('base64');
}

function buildOrderedCheckoutFields(
  merchant: string,
  input: PrepareCheckoutInput,
  returnUrls: { success: string; cancel: string; error: string },
): Record<string, string> {
  return {
    order_amount: String(input.amountVnd),
    merchant,
    currency: 'VND',
    operation: 'PURCHASE',
    order_description: `UniEvent ${input.invoiceCode}`,
    order_invoice_number: input.invoiceCode,
    payment_method: 'BANK_TRANSFER',
    success_url: returnUrls.success,
    error_url: returnUrls.error,
    cancel_url: returnUrls.cancel,
  };
}

@Injectable()
export class MockPaymentAdapter implements PaymentProviderPort {
  readonly channel = 'SEPAY' as const;
  readonly paymentMethod = 'BANK_TRANSFER' as const;
  invocationCount = 0;

  constructor(
    @Inject(ConfigService) private readonly config: ConfigService,
  ) {}

  resetInvocationCount() {
    this.invocationCount = 0;
  }

  prepareCheckout(input: PrepareCheckoutInput): PreparedCheckoutPayload {
    if (process.env.NODE_ENV === 'production') {
      throw new ServiceUnavailableException(
        'Mock payment adapter is not allowed in production.',
      );
    }
    this.invocationCount += 1;
    const returnUrls = buildReturnUrls(input.returnBaseUrl, input.reservationId);
    const secret =
      paymentSetting<string>(this.config, 'SEPAY_SECRET_KEY')?.trim() ||
      this.config.get<string>('SESSION_SECRET')?.trim() ||
      'local-mock-sepay-key';
    const merchant =
      paymentSetting<string>(this.config, 'SEPAY_MERCHANT_ID')?.trim() ||
      'UNIEVENT_MOCK_MERCHANT';
    const unsignedFields = buildOrderedCheckoutFields(
      merchant,
      input,
      returnUrls,
    );
    const signature = signSePayCheckoutFields(unsignedFields, secret);

    return {
      provider: 'SEPAY',
      mode: 'MOCK',
      paymentMethod: 'BANK_TRANSFER',
      currency: 'VND',
      invoiceCode: input.invoiceCode,
      amountVnd: input.amountVnd,
      checkoutUrl: `${returnUrls.success.split('?')[0]}?provider=sepay-mock`,
      qrPayload: `VIETQR|SEPAY|MOCK|${input.invoiceCode}|${input.amountVnd}|VND`,
      bankTransferNote: input.invoiceCode,
      signedFields: {
        ...unsignedFields,
        signature,
      },
      returnUrls,
      preparedAt: new Date().toISOString(),
    };
  }
}

@Injectable()
export class SePayGatewayAdapter implements PaymentProviderPort {
  readonly channel = 'SEPAY' as const;
  readonly paymentMethod = 'BANK_TRANSFER' as const;

  constructor(
    @Inject(ConfigService) private readonly config: ConfigService,
  ) {}

  prepareCheckout(input: PrepareCheckoutInput): PreparedCheckoutPayload {
    const merchant = paymentSetting<string>(this.config, 'SEPAY_MERCHANT_ID')?.trim();
    const secretKey = paymentSetting<string>(this.config, 'SEPAY_SECRET_KEY')?.trim();
    if (!merchant || !secretKey) {
      throw new ServiceUnavailableException(
        'SePay checkout credentials are not configured.',
      );
    }
    const rawCheckoutUrl = paymentSetting<string>(
      this.config,
      'SEPAY_CHECKOUT_URL',
    )?.trim();
    const checkoutUrl =
      rawCheckoutUrl || 'https://pay-sandbox.sepay.vn/v1/checkout/init';
    const returnUrls = buildReturnUrls(input.returnBaseUrl, input.reservationId);

    const unsignedFields = buildOrderedCheckoutFields(
      merchant,
      input,
      returnUrls,
    );
    const signature = signSePayCheckoutFields(unsignedFields, secretKey);

    return {
      provider: 'SEPAY',
      mode: 'LIVE',
      paymentMethod: 'BANK_TRANSFER',
      currency: 'VND',
      invoiceCode: input.invoiceCode,
      amountVnd: input.amountVnd,
      checkoutUrl,
      // SePay /v1/checkout/init is a hosted checkout redirect; never synthesize
      // a non-EMVCo VietQR string under LIVE mode.
      qrPayload: null,
      bankTransferNote: input.invoiceCode,
      signedFields: {
        ...unsignedFields,
        signature,
      },
      returnUrls,
      preparedAt: new Date().toISOString(),
    };
  }
}

@Injectable()
export class ConfiguredPaymentProvider implements PaymentProviderPort {
  readonly channel = 'SEPAY' as const;
  readonly paymentMethod = 'BANK_TRANSFER' as const;

  constructor(
    @Inject(ConfigService) private readonly config: ConfigService,
    @Inject(MockPaymentAdapter) private readonly mock: MockPaymentAdapter,
    @Inject(SePayGatewayAdapter) private readonly live: SePayGatewayAdapter,
  ) {}

  prepareCheckout(input: PrepareCheckoutInput): PreparedCheckoutPayload {
    const mode = paymentSetting<string>(this.config, 'PAYMENT_PROVIDER_MODE', '')
      .trim()
      .toLowerCase();
    const merchant = paymentSetting<string>(this.config, 'SEPAY_MERCHANT_ID', '').trim();
    const secret = paymentSetting<string>(this.config, 'SEPAY_SECRET_KEY', '').trim();

    if (process.env.NODE_ENV === 'production') {
      if (mode === 'mock') {
        throw new ServiceUnavailableException(
          'Mock payment provider mode is disabled in production.',
        );
      }
      if (!merchant || !secret) {
        throw new ServiceUnavailableException(
          'SePay checkout credentials are required in production.',
        );
      }
      return this.live.prepareCheckout(input);
    }

    if (mode === 'mock') {
      return this.mock.prepareCheckout(input);
    }
    if (mode === 'live') {
      return this.live.prepareCheckout(input);
    }
    return merchant && secret
      ? this.live.prepareCheckout(input)
      : this.mock.prepareCheckout(input);
  }
}
