import { createHmac } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';

export const PAYMENT_PROVIDER_PORT = Symbol('UNIEVENT_PAYMENT_PROVIDER_PORT');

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
  qrPayload: string;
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
 * Computes canonical HMAC-SHA256 signature for SePay BANK_TRANSFER checkout fields.
 * Never returns or logs the secret key (NFR-09).
 */
function signCheckoutFields(
  fields: Record<string, string>,
  secretKey: string,
): string {
  const canonical = Object.keys(fields)
    .sort((a, b) => a.localeCompare(b))
    .map((key) => `${key}=${fields[key]}`)
    .join('&');
  return createHmac('sha256', secretKey).update(canonical).digest('base64');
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
    this.invocationCount += 1;
    const returnUrls = buildReturnUrls(input.returnBaseUrl, input.reservationId);
    const secret = this.config.get<string>(
      'SEPAY_SECRET_KEY',
      this.config.get<string>('SESSION_SECRET', 'local-mock-sepay-key'),
    );
    const merchant = this.config.get<string>(
      'SEPAY_MERCHANT_ID',
      'UNIEVENT_MOCK_MERCHANT',
    );
    const unsignedFields: Record<string, string> = {
      merchant,
      operation: 'PURCHASE',
      payment_method: 'BANK_TRANSFER',
      order_amount: String(input.amountVnd),
      currency: 'VND',
      order_invoice_number: input.invoiceCode,
      order_description: `UniEvent ${input.invoiceCode}`,
      success_url: returnUrls.success,
      cancel_url: returnUrls.cancel,
      error_url: returnUrls.error,
    };
    const signature = signCheckoutFields(unsignedFields, secret);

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
    const merchant = this.config.getOrThrow<string>('SEPAY_MERCHANT_ID');
    const secretKey = this.config.getOrThrow<string>('SEPAY_SECRET_KEY');
    const checkoutUrl = this.config.get<string>(
      'SEPAY_CHECKOUT_URL',
      'https://pay-sandbox.sepay.vn/v1/checkout/init',
    );
    const returnUrls = buildReturnUrls(input.returnBaseUrl, input.reservationId);

    const unsignedFields: Record<string, string> = {
      merchant,
      operation: 'PURCHASE',
      payment_method: 'BANK_TRANSFER',
      order_amount: String(input.amountVnd),
      currency: 'VND',
      order_invoice_number: input.invoiceCode,
      order_description: `UniEvent ${input.invoiceCode}`,
      success_url: returnUrls.success,
      cancel_url: returnUrls.cancel,
      error_url: returnUrls.error,
    };
    const signature = signCheckoutFields(unsignedFields, secretKey);

    return {
      provider: 'SEPAY',
      mode: 'LIVE',
      paymentMethod: 'BANK_TRANSFER',
      currency: 'VND',
      invoiceCode: input.invoiceCode,
      amountVnd: input.amountVnd,
      checkoutUrl,
      qrPayload: `SEPAY|BANK_TRANSFER|${merchant}|${input.invoiceCode}|${input.amountVnd}|VND`,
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

  private isLiveConfigured(): boolean {
    const mode = this.config.get<string>('PAYMENT_PROVIDER_MODE', '').toLowerCase();
    if (mode === 'mock') return false;
    const merchant = this.config.get<string>('SEPAY_MERCHANT_ID', '').trim();
    const secret = this.config.get<string>('SEPAY_SECRET_KEY', '').trim();
    return Boolean(merchant && secret);
  }

  prepareCheckout(input: PrepareCheckoutInput): PreparedCheckoutPayload {
    return this.isLiveConfigured()
      ? this.live.prepareCheckout(input)
      : this.mock.prepareCheckout(input);
  }
}
