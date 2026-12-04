import { ForbiddenException } from '@nestjs/common';
import type { ConfigService } from '@nestjs/config';
import type { Request } from 'express';

/**
 * Enforces same-origin requests for cookie-authenticated mutations per ADR-004.
 * Rejects requests whose Origin header differs from WEB_ORIGIN.
 */
export function verifyRequestOrigin(request: Request, config: ConfigService) {
  const origin = request.get('origin');
  const webOrigin = config.get<string>('WEB_ORIGIN', 'http://localhost:3000');
  if (origin && origin !== webOrigin) {
    throw new ForbiddenException('Invalid request origin.');
  }
}
