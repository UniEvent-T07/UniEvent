import { ForbiddenException, Injectable } from '@nestjs/common';
import type { ConfigService } from '@nestjs/config';
import type { Request } from 'express';
import type { Prisma } from '../../generated/prisma/client.js';

@Injectable()
export class TicketTypesClock {
  now(): Date {
    return new Date();
  }
}

export const TICKET_TYPES_TX_HOOK = Symbol('TICKET_TYPES_TX_HOOK');

export interface TicketTypesTxHook {
  onAfterEventLock?(
    operation: 'create' | 'update',
    eventId: string,
    tx: Prisma.TransactionClient,
  ): Promise<void>;
}

/**
 * Same-origin CSRF guard per ADR-004 and contracts.md:
 * State-changing cookie-authenticated requests must carry an Origin header
 * matching WEB_ORIGIN exactly. Missing or mismatched Origin is rejected.
 */
export function verifyTicketTypesOrigin(request: Request, config: ConfigService): void {
  const origin = request.get('origin');
  const webOrigin = config
    .get<string>('WEB_ORIGIN', 'http://localhost:3000')
    .replace(/\/$/, '');
  if (!origin || origin !== webOrigin) {
    throw new ForbiddenException('Missing or invalid request origin.');
  }
}
