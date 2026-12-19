import { ConfigService } from '@nestjs/config';
import { verifyRequestOrigin } from '../events/origin-check.js';
import {
  ForbiddenException,
  Inject,
  Injectable,
  SetMetadata,
  UnauthorizedException,
  type CanActivate,
  type ExecutionContext,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { Role, ScopeType } from '../../generated/prisma/client.js';
import { SessionService, type SessionRequest } from './session.service.js';

const demoSafeKey = Symbol('demoSafe');
export const DemoSafe = () => SetMetadata(demoSafeKey, true);

const policyKey = Symbol('policy');
export const Public = () => SetMetadata(policyKey, 'public');
export const Authenticated = () => SetMetadata(policyKey, 'authenticated');
export const Webhook = () => SetMetadata(policyKey, 'webhook');

const rolesKey = Symbol('roles');
const scopeKey = Symbol('scope');
type RouteScope = { type: ScopeType; param: string };

export const Roles = (...roles: Role[]) => SetMetadata(rolesKey, roles);
export const Scope = (scope: RouteScope) => SetMetadata(scopeKey, scope);

@Injectable()
export class SessionGuard implements CanActivate {
  constructor(
    @Inject(SessionService) private readonly sessions: SessionService,
    @Inject(Reflector) private readonly reflector: Reflector,
    @Inject(ConfigService) private readonly config: ConfigService,
  ) {}

  async canActivate(context: ExecutionContext) {
    const request = context.switchToHttp().getRequest<SessionRequest>();
    const handler = context.getHandler();
    const policy = this.reflector.get<string>(policyKey, handler);
    if (
      !policy &&
      !this.reflector.get(rolesKey, handler) &&
      !this.reflector.get(scopeKey, handler)
    ) {
      throw new ForbiddenException();
    }
    if (policy === 'webhook') {
      // Server-to-server webhooks (e.g. SePay IPN per ADR-004) authenticate
      // independently without browser session cookies or Origin headers.
      request.sessionUser = undefined;
      return true;
    }
    if (!['GET', 'HEAD', 'OPTIONS'].includes(request.method)) {
      verifyRequestOrigin(request, this.config);
    }
    request.sessionUser = await this.sessions.authenticate(
      this.sessions.tokenFrom(request),
    );
    // Until #102 supplies isolated resources, expose session endpoints only.
    if (request.sessionUser?.demo && !this.reflector.get(demoSafeKey, handler))
      throw new ForbiddenException();
    if (policy !== 'public' && !request.sessionUser)
      throw new UnauthorizedException();
    return true;
  }
}

@Injectable()
export class RolesGuard implements CanActivate {
  constructor(@Inject(Reflector) private readonly reflector: Reflector) {}

  canActivate(context: ExecutionContext) {
    const roles = this.reflector.get<Role[] | undefined>(
      rolesKey,
      context.getHandler(),
    );
    if (!roles) return true;

    const { sessionUser } = context.switchToHttp().getRequest<SessionRequest>();
    if (!sessionUser) throw new UnauthorizedException();
    if (
      !sessionUser.roles.some((assignment) => roles.includes(assignment.role))
    ) {
      throw new ForbiddenException();
    }
    return true;
  }
}

@Injectable()
export class ScopeGuard implements CanActivate {
  constructor(@Inject(Reflector) private readonly reflector: Reflector) {}

  canActivate(context: ExecutionContext) {
    const handler = context.getHandler();
    const scope = this.reflector.get<RouteScope | undefined>(scopeKey, handler);
    if (!scope) return true;

    const request = context.switchToHttp().getRequest<SessionRequest>();
    if (!request.sessionUser) throw new UnauthorizedException();

    const roles = this.reflector.get<Role[] | undefined>(rolesKey, handler);
    const id = request.params[scope.param];
    const allowed =
      typeof id === 'string' &&
      request.sessionUser.roles.some(
        (assignment) =>
          assignment.scopeType === scope.type &&
          assignment.scopeId === id &&
          (!roles || roles.includes(assignment.role)),
      );
    if (!allowed) throw new ForbiddenException();
    return true;
  }
}
