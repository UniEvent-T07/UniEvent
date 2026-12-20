import type { ConfigService } from '@nestjs/config';
import { ServiceUnavailableException } from '@nestjs/common';
import { databaseContext } from './database-context.js';

export function paymentSetting<T>(
  config: ConfigService,
  name: string,
  fallback: T,
): T;
export function paymentSetting<T>(
  config: ConfigService,
  name: string,
): T | undefined;
export function paymentSetting<T>(
  config: ConfigService,
  name: string,
  fallback?: T,
): T | undefined {
  const demo = Boolean(databaseContext.getStore()?.runId);
  const key =
    demo && (name.startsWith('SEPAY_') || name === 'PAYMENT_PROVIDER_MODE')
      ? `DEMO_${name}`
      : name;
  const value =
    fallback === undefined ? config.get<T>(key) : config.get<T>(key, fallback);
  if (
    demo &&
    (name === 'SEPAY_SECRET_KEY' || name === 'SEPAY_IPN_SECRET_KEY') &&
    typeof value === 'string' &&
    value.trim() &&
    [
      config.get<string>('SEPAY_SECRET_KEY')?.trim(),
      config.get<string>('SEPAY_IPN_SECRET_KEY')?.trim(),
    ].includes(value.trim())
  )
    throw new ServiceUnavailableException(
      'Demo and regular payment secrets must be different.',
    );
  if (
    demo &&
    name === 'SEPAY_CHECKOUT_URL' &&
    typeof value === 'string' &&
    value !== 'https://pay-sandbox.sepay.vn/v1/checkout/init'
  )
    throw new ServiceUnavailableException(
      'Demo checkout is restricted to SePay sandbox.',
    );
  return value;
}
