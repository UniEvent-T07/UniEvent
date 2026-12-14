import { ConfigService } from '@nestjs/config';
import { describe, expect, it } from 'vitest';
import {
  ConfiguredPaymentProvider,
  MockPaymentAdapter,
  SePayGatewayAdapter,
} from './payment-provider.port.js';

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

describe('PaymentProviderPort (SePay & Mock adapters)', () => {
  const sampleInput = {
    reservationId: 'res_test_01',
    invoiceCode: 'UEINV-20261214-ABCD1234',
    amountVnd: 50_000,
    eventTitle: 'Tech Day',
    ticketTypeName: 'Standard',
    expiresAt: new Date('2026-12-14T12:15:00.000Z'),
    returnBaseUrl: 'http://localhost:3000',
  };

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
    expect(payload.signedFields.order_invoice_number).toBe(sampleInput.invoiceCode);
    expect(payload.signedFields.order_amount).toBe('50000');
    expect(payload.signedFields.signature).toBeTruthy();
    expect(payload.returnUrls).toEqual({
      success: 'http://localhost:3000/orders/res_test_01?return=success',
      cancel: 'http://localhost:3000/orders/res_test_01?return=cancel',
      error: 'http://localhost:3000/orders/res_test_01?return=error',
    });
    expect(JSON.stringify(payload)).not.toContain(secret);
    expect(mock.invocationCount).toBe(1);
  });

  it('selects SePayGatewayAdapter when live merchant and secret are configured', () => {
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
    expect(payload.checkoutUrl).toBe('https://pay-sandbox.sepay.vn/v1/checkout/init');
    expect(payload.signedFields.merchant).toBe('SP-TEST-001');
    expect(payload.signedFields.signature).toBeTruthy();
    expect(JSON.stringify(payload)).not.toContain(secret);
    expect(mock.invocationCount).toBe(0);
  });
});
