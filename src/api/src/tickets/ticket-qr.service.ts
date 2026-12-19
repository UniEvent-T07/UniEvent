import { createHmac, timingSafeEqual } from 'node:crypto';
import { Inject, Injectable, ServiceUnavailableException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';

export interface SignedTicketQrClaims {
  v: 1;
  ticketId: string;
  eventId: string;
}

/**
 * Shared HMAC-SHA256 QR token signer and verifier for F05 (free issuance), F06 (paid issuance / My Tickets)
 * and F07 (QR scanner). Format: `UE1.<ticketId>.<eventId>.<sig>` — contains zero personal data (NFR-09).
 */
export function signTicketQrToken(
  ticketId: string,
  eventId: string,
  secret: string,
): string {
  const payload = `UE1.${ticketId}.${eventId}`;
  const sig = createHmac('sha256', secret).update(payload).digest('base64url');
  return `${payload}.${sig}`;
}

export function verifyTicketQrToken(
  token: string,
  secret: string,
): SignedTicketQrClaims | null {
  const parts = token.trim().split('.');
  if (parts.length !== 4 || parts[0] !== 'UE1') {
    return null;
  }
  const [, ticketId, eventId, providedSig] = parts;
  if (!ticketId || !eventId || !providedSig) {
    return null;
  }
  const expectedSig = createHmac('sha256', secret)
    .update(`UE1.${ticketId}.${eventId}`)
    .digest('base64url');
  const providedBuf = Buffer.from(providedSig, 'utf8');
  const expectedBuf = Buffer.from(expectedSig, 'utf8');
  if (
    providedBuf.length !== expectedBuf.length ||
    !timingSafeEqual(providedBuf, expectedBuf)
  ) {
    return null;
  }
  return { v: 1, ticketId, eventId };
}

@Injectable()
export class TicketQrService {
  constructor(@Inject(ConfigService) private readonly config: ConfigService) {}

  private resolveSecret(): string {
    const dedicated = this.config.get<string>('TICKET_QR_SECRET')?.trim();
    if (dedicated) {
      return dedicated;
    }
    if (process.env.NODE_ENV === 'production') {
      throw new ServiceUnavailableException(
        'Ticket QR signing secret is not configured for production.',
      );
    }
    const fallback = this.config.get<string>('SESSION_SECRET')?.trim();
    if (!fallback) {
      throw new ServiceUnavailableException(
        'Ticket QR signing secret is not configured.',
      );
    }
    return fallback;
  }

  sign(ticketId: string, eventId: string): string {
    return signTicketQrToken(ticketId, eventId, this.resolveSecret());
  }

  verify(token: string): SignedTicketQrClaims | null {
    return verifyTicketQrToken(token, this.resolveSecret());
  }
}
