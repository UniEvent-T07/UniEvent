import { ConfigService } from '@nestjs/config';
import { afterEach, describe, expect, it } from 'vitest';
import {
  TicketQrService,
  signTicketQrToken,
  verifyTicketQrToken,
} from './ticket-qr.service.js';

function createConfig(values: Record<string, string | undefined>): ConfigService {
  return {
    get: (key: string, defaultValue?: unknown) =>
      values[key] !== undefined ? values[key] : defaultValue,
  } as unknown as ConfigService;
}

describe('TicketQrService (F05/F06/F07 shared UE1 HMAC-SHA256 format)', () => {
  const originalNodeEnv = process.env.NODE_ENV;

  afterEach(() => {
    process.env.NODE_ENV = originalNodeEnv;
  });

  it('signs and verifies UE1.<ticketId>.<eventId>.<sig> with zero PII and rejects tampered tokens', () => {
    const secret = 'test-qr-signing-secret';
    const token = signTicketQrToken('tkt_123', 'evt_456', secret);
    expect(token.startsWith('UE1.tkt_123.evt_456.')).toBe(true);
    expect(token).not.toContain(secret);
    expect(token).not.toContain('@');

    expect(verifyTicketQrToken(token, secret)).toEqual({
      v: 1,
      ticketId: 'tkt_123',
      eventId: 'evt_456',
    });

    // Tampered signature or eventId fails verification
    expect(verifyTicketQrToken(`${token}x`, secret)).toBeNull();
    expect(
      verifyTicketQrToken(token.replace('evt_456', 'evt_999'), secret),
    ).toBeNull();
    expect(verifyTicketQrToken('UE1.tkt_123.evt_456', secret)).toBeNull();
    expect(verifyTicketQrToken(token, 'wrong-secret')).toBeNull();
  });

  it('fails closed in production when TICKET_QR_SECRET is missing', () => {
    process.env.NODE_ENV = 'production';
    const service = new TicketQrService(
      createConfig({ SESSION_SECRET: 'should-not-fallback-in-prod' }),
    );
    expect(() => service.sign('tkt_1', 'evt_1')).toThrow(
      /not configured for production/i,
    );
  });
});
