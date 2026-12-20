import { ConfigService } from '@nestjs/config';
import { databaseContext } from './database-context.js';
import { paymentSetting } from './payment-settings.js';

describe('demo payment configuration boundary', () => {
  const config = new ConfigService({
    SEPAY_SECRET_KEY: 'regular-key',
    DEMO_SEPAY_SECRET_KEY: 'separate-demo-key',
    DEMO_SEPAY_CHECKOUT_URL: 'https://pay-sandbox.sepay.vn/v1/checkout/init',
  });
  it('keeps regular configuration outside a demo request', () => {
    expect(paymentSetting(config, 'SEPAY_SECRET_KEY')).toBe('regular-key');
  });
  it('uses separate secrets and the sandbox endpoint inside a demo request', () => {
    databaseContext.run({ runId: 'fixture' }, () => {
      expect(paymentSetting(config, 'SEPAY_SECRET_KEY')).toBe(
        'separate-demo-key',
      );
      expect(paymentSetting(config, 'SEPAY_CHECKOUT_URL')).toContain(
        'pay-sandbox.sepay.vn',
      );
    });
  });
  it('rejects regular secrets and production checkout in a demo request', () => {
    databaseContext.run({ runId: 'fixture' }, () => {
      expect(() =>
        paymentSetting(
          new ConfigService({
            SEPAY_IPN_SECRET_KEY: 'shared',
            DEMO_SEPAY_SECRET_KEY: 'shared',
          }),
          'SEPAY_SECRET_KEY',
        ),
      ).toThrow('must be different');
      expect(() =>
        paymentSetting(
          new ConfigService({
            DEMO_SEPAY_CHECKOUT_URL: 'https://pay.sepay.vn/v1/checkout/init',
          }),
          'SEPAY_CHECKOUT_URL',
        ),
      ).toThrow('restricted to SePay sandbox');
    });
  });
});
