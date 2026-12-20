import { createHmac } from 'node:crypto';
import { ServiceUnavailableException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  ConfiguredPaymentProvider,
  MockPaymentAdapter,
  SePayGatewayAdapter,
  buildSePaySigningString,
} from './payment-provider.port.js';
import { DefaultFreeTicketIssuanceService } from './ticket-issuance.port.js';

function createConfig(values: Record<string, string | undefined>): ConfigService {
  return {
    get: (key: string, defaultValue?: unknown) =>
      values[key] !== undefined ? values[key] : defaultValue,
    getOrThrow: (key: string) => {
      const value = values[key];
      if (!value) throw new Error(`Missing config ${key}`);
      return value;
    },
  } as unknown as ConfigService;
}

describe('PaymentProviderPort (SePay & Mock adapters) and QR secret policy', () => {
  const sampleInput = {
    reservationId: 'res_test_01',
    invoiceCode: 'UEINV-20261214-ABCD1234',
    amountVnd: 50_000,
    eventTitle: 'Tech Day',
    ticketTypeName: 'Standard',
    expiresAt: new Date('2026-12-14T12:15:00.000Z'),
    returnBaseUrl: 'http://localhost:3000',
  };

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it('builds comma-delimited SePay signing string in submitted field order skipping empty/0 values', () => {
    const signing = buildSePaySigningString({
      order_amount: '50000',
      merchant: 'SP-TEST-001',
      currency: 'VND',
      operation: 'PURCHASE',
      order_description: 'UniEvent INV1',
      order_invoice_number: 'INV1',
      customer_id: '',
      payment_method: 'BANK_TRANSFER',
      ignored_extra: 'should_not_sign',
      success_url: 'https://app.example/orders/1?return=success',
      error_url: '0',
      cancel_url: 'https://app.example/orders/1?return=cancel',
    });

    expect(signing).toBe(
      'order_amount=50000,merchant=SP-TEST-001,currency=VND,operation=PURCHASE,order_description=UniEvent INV1,order_invoice_number=INV1,payment_method=BANK_TRANSFER,success_url=https://app.example/orders/1?return=success,cancel_url=https://app.example/orders/1?return=cancel',
    );
    expect(signing).not.toContain('&');
    expect(signing).not.toContain('ignored_extra');
    expect(signing).not.toContain('customer_id');
    expect(signing).not.toContain('error_url');
  });

  it('signs BANK_TRANSFER VND checkout via MockPaymentAdapter without leaking secrets (NFR-09)', () => {
    const secret = 'super-secret-mock-sepay-key-xyz';
    const config = createConfig({
      SEPAY_SECRET_KEY: secret,
      SEPAY_MERCHANT_ID: 'MERCHANT_TEST',
      PAYMENT_PROVIDER_MODE: 'mock',
    });
    const mock = new MockPaymentAdapter(config);
    const live = new SePayGatewayAdapter(config);
    const provider = new ConfiguredPaymentProvider(config, mock, live);

    const payload = provider.prepareCheckout(sampleInput);
    expect(payload.provider).toBe('SEPAY');
    expect(payload.mode).toBe('MOCK');
    expect(payload.paymentMethod).toBe('BANK_TRANSFER');
    expect(payload.currency).toBe('VND');
    expect(payload.invoiceCode).toBe(sampleInput.invoiceCode);
    expect(payload.amountVnd).toBe(50_000);
    expect(payload.signedFields.order_invoice_number).toBe(
      sampleInput.invoiceCode,
    );
    expect(payload.signedFields.order_amount).toBe('50000');

    const expectedSigningString = [
      'order_amount=50000',
      'merchant=MERCHANT_TEST',
      'currency=VND',
      'operation=PURCHASE',
      `order_description=UniEvent ${sampleInput.invoiceCode}`,
      `order_invoice_number=${sampleInput.invoiceCode}`,
      'payment_method=BANK_TRANSFER',
      'success_url=http://localhost:3000/orders/res_test_01?return=success',
      'error_url=http://localhost:3000/orders/res_test_01?return=error',
      'cancel_url=http://localhost:3000/orders/res_test_01?return=cancel',
    ].join(',');
    const expectedSig = createHmac('sha256', secret)
      .update(expectedSigningString)
      .digest('base64');
    expect(payload.signedFields.signature).toBe(expectedSig);
    expect(JSON.stringify(payload)).not.toContain(secret);
    expect(mock.invocationCount).toBe(1);
  });

  it('selects SePayGatewayAdapter with valid comma-delimited HMAC-SHA256 when live credentials are configured', () => {
    const secret = 'live-sandbox-secret-987654';
    const config = createConfig({
      SEPAY_MERCHANT_ID: 'SP-TEST-001',
      SEPAY_SECRET_KEY: secret,
      SEPAY_CHECKOUT_URL: 'https://pay-sandbox.sepay.vn/v1/checkout/init',
    });
    const mock = new MockPaymentAdapter(config);
    const live = new SePayGatewayAdapter(config);
    const provider = new ConfiguredPaymentProvider(config, mock, live);

    const payload = provider.prepareCheckout(sampleInput);
    expect(payload.mode).toBe('LIVE');
    expect(payload.checkoutUrl).toBe(
      'https://pay-sandbox.sepay.vn/v1/checkout/init',
    );
    expect(payload.qrPayload).toBeNull();
    expect(payload.signedFields.merchant).toBe('SP-TEST-001');
    expect(payload.signedFields.signature).toBeTruthy();
    expect(JSON.stringify(payload)).not.toContain(secret);
    expect(mock.invocationCount).toBe(0);
  });

  it('defaults blank SEPAY_CHECKOUT_URL to sandbox and refuses silent mock fallback when PAYMENT_PROVIDER_MODE=live', () => {
    const blankUrlConfig = createConfig({
      PAYMENT_PROVIDER_MODE: 'live',
      SEPAY_MERCHANT_ID: 'SP-TEST-001',
      SEPAY_SECRET_KEY: 'live-sandbox-secret-987654',
      SEPAY_CHECKOUT_URL: '   ',
    });
    const livePayload = new ConfiguredPaymentProvider(
      blankUrlConfig,
      new MockPaymentAdapter(blankUrlConfig),
      new SePayGatewayAdapter(blankUrlConfig),
    ).prepareCheckout(sampleInput);
    expect(livePayload.mode).toBe('LIVE');
    expect(livePayload.checkoutUrl).toBe(
      'https://pay-sandbox.sepay.vn/v1/checkout/init',
    );
    expect(livePayload.qrPayload).toBeNull();

    const missingCredsLiveConfig = createConfig({
      PAYMENT_PROVIDER_MODE: 'live',
    });
    const providerLiveNoCreds = new ConfiguredPaymentProvider(
      missingCredsLiveConfig,
      new MockPaymentAdapter(missingCredsLiveConfig),
      new SePayGatewayAdapter(missingCredsLiveConfig),
    );
    expect(() => providerLiveNoCreds.prepareCheckout(sampleInput)).toThrow(
      ServiceUnavailableException,
    );
  });

  it('fails closed in production when SePay credentials are missing or mock mode is requested', () => {
    vi.stubEnv('NODE_ENV', 'production');

    const missingCreds = createConfig({ SESSION_SECRET: 'should-not-be-used' });
    const providerMissing = new ConfiguredPaymentProvider(
      missingCreds,
      new MockPaymentAdapter(missingCreds),
      new SePayGatewayAdapter(missingCreds),
    );
    expect(() => providerMissing.prepareCheckout(sampleInput)).toThrow(
      ServiceUnavailableException,
    );

    const forcedMock = createConfig({
      PAYMENT_PROVIDER_MODE: 'mock',
      SEPAY_MERCHANT_ID: 'SP-PROD',
      SEPAY_SECRET_KEY: 'prod-secret',
    });
    const providerForcedMock = new ConfiguredPaymentProvider(
      forcedMock,
      new MockPaymentAdapter(forcedMock),
      new SePayGatewayAdapter(forcedMock),
    );
    expect(() => providerForcedMock.prepareCheckout(sampleInput)).toThrow(
      ServiceUnavailableException,
    );
  });

  it('fails closed in production when TICKET_QR_SECRET is missing', () => {
    vi.stubEnv('NODE_ENV', 'production');
    const config = createConfig({ SESSION_SECRET: 'session-secret-only' });
    const issuance = new DefaultFreeTicketIssuanceService(config);
    expect(() =>
      issuance.buildSignedQrToken('tkt_1', 'evt_published_free'),
    ).toThrow(ServiceUnavailableException);
  });
});
