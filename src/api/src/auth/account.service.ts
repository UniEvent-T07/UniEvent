import {
  HttpException,
  Inject,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { createHash, randomUUID } from 'node:crypto';
import { Prisma } from '../../generated/prisma/client.js';
import { PrismaService } from '../prisma.service.js';
import { SessionService } from './session.service.js';
import { SupabaseService } from './supabase.service.js';

@Injectable()
export class AccountService {
  constructor(
    @Inject(PrismaService) private readonly db: PrismaService,
    @Inject(SessionService) private readonly sessions: SessionService,
    @Inject(SupabaseService) private readonly auth: SupabaseService,
    @Inject(ConfigService) private readonly config: ConfigService,
  ) {}

  async microsoft(code: string, verifier: string, previousToken?: string) {
    const identity = await this.auth.authenticate({ code, verifier });
    const { email, supabaseId } = identity;
    let user = await this.db.user.findUnique({ where: { supabaseId } });
    if (!user) {
      try {
        user = await this.db.user.create({
          data: {
            ...identity,
            code: 'account_' + randomUUID(),
            status: 'ACTIVE',
            emailVerifiedAt: new Date(),
            roleAssignments: { create: { role: 'ATTENDEE' } },
          },
        });
      } catch (error) {
        if (!(
          error instanceof Prisma.PrismaClientKnownRequestError &&
          error.code === 'P2002'
        ))
          throw error;
        // Only a concurrent first sign-in with the same subject may win.
        user = await this.db.user.findUnique({ where: { supabaseId } });
      }
    }
    if (!user || user.demoSlot !== null || user.email !== email)
      throw new UnauthorizedException();
    return this.sessions.createSession(user.id, previousToken, supabaseId);
  }

  private positiveSetting(name: string, fallback: number) {
    const value = Number(this.config.get(name));
    return Number.isSafeInteger(value) && value > 0 ? value : fallback;
  }

  async login(
    body: { email?: unknown; password?: unknown },
    previousToken?: string,
  ) {
    const email =
      typeof body?.email === 'string' ? body.email.trim().toLowerCase() : '';
    if (
      !email ||
      email.length > 254 ||
      typeof body.password !== 'string' ||
      !body.password ||
      body.password.length > 1024
    )
      throw new UnauthorizedException();
    const key = createHash('sha256').update(email).digest('hex');
    const now = new Date();
    const expiresAt = new Date(
      now.getTime() + this.positiveSetting('LOGIN_WINDOW_SECONDS', 900) * 1000,
    );
    // Reserve a slot before the upstream request, including concurrent requests.
    await this.db.loginAttempt.deleteMany({
      where: { expiresAt: { lte: now } },
    });
    const attempt = await this.db.loginAttempt.upsert({
      where: { key },
      create: { key, attempts: 1, expiresAt },
      update: { attempts: { increment: 1 } },
    });
    if (attempt.attempts > this.positiveSetting('LOGIN_ATTEMPT_LIMIT', 5)) {
      throw new HttpException('Too many attempts', 429);
    }

    const user = await this.db.user.findUnique({ where: { email } });
    if (!user?.demoSlot || !user.supabaseId || user.status !== 'ACTIVE')
      throw new UnauthorizedException();
    const identity = await this.auth.authenticate({
      email,
      password: body.password,
    });
    if (identity.supabaseId !== user.supabaseId || identity.email !== email)
      throw new UnauthorizedException();
    const token = await this.sessions.createSession(
      user.id,
      previousToken,
      user.supabaseId,
    );
    await this.db.loginAttempt.deleteMany({
      where: { key, expiresAt: attempt.expiresAt },
    });
    return token;
  }
}
