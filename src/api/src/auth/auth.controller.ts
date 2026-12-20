import {
  BadRequestException,
  Body,
  Controller,
  Get,
  Header,
  HttpCode,
  Inject,
  Post,
  Req,
  Res,
} from '@nestjs/common';
import { SupabaseService } from './supabase.service.js';
import { Authenticated, Public, DemoSafe } from './authorization.js';
import { AccountService } from './account.service.js';
import type { Response } from 'express';
import {
  SESSION_COOKIE,
  SessionService,
  type SessionRequest,
} from './session.service.js';

@Controller()
export class AuthController {
  constructor(
    @Inject(SessionService) private readonly sessions: SessionService,
    @Inject(SupabaseService) private readonly auth: SupabaseService,
    @Inject(AccountService) private readonly accounts: AccountService,
  ) {}

  @Public()
  @Post('auth/microsoft')
  @DemoSafe()
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  async start(@Res({ passthrough: true }) response: Response) {
    const { url, verifier } = await this.auth.start();
    response.cookie('unievent_pkce', verifier, {
      ...this.sessions.cookieOptions,
      path: '/api/auth/callback',
      maxAge: 600000,
    });
    return { url };
  }

  @Public()
  @Get('auth/callback')
  @DemoSafe()
  async callback(@Req() request: SessionRequest, @Res() response: Response) {
    response.set({
      'Cache-Control': 'no-store',
      'Referrer-Policy': 'no-referrer',
    });
    response.clearCookie('unievent_pkce', {
      ...this.sessions.cookieOptions,
      path: '/api/auth/callback',
    });
    const verifier: unknown = request.cookies?.unievent_pkce;
    const { code, error } = request.query;
    try {
      if (
        error !== undefined ||
        typeof code !== 'string' ||
        !/^[a-zA-Z0-9_-]{1,256}$/.test(code) ||
        typeof verifier !== 'string' ||
        !/^[a-zA-Z0-9._~-]{43,128}$/.test(verifier)
      )
        throw new BadRequestException();
      const token = await this.accounts.microsoft(
        code,
        verifier,
        this.sessions.tokenFrom(request),
      );
      this.issueCookie(response, token);
    } catch {
      return response.redirect(303, '/login?microsoft=failed');
    }
    return response.redirect(303, '/login?microsoft=ok');
  }

  @Public()
  @Post('auth/login')
  @DemoSafe()
  @HttpCode(204)
  @Header('Cache-Control', 'no-store')
  async login(
    @Body() body: Parameters<AccountService['login']>[0],
    @Req() request: SessionRequest,
    @Res({ passthrough: true }) response: Response,
  ) {
    const token = await this.accounts.login(
      body,
      this.sessions.tokenFrom(request),
    );
    this.issueCookie(response, token);
  }

  @Public()
  @Get('dev/users')
  @DemoSafe()
  @Header('Cache-Control', 'no-store')
  listDevUsers() {
    this.sessions.ensureDevLogin();
    return this.sessions.listDevUsers();
  }

  @Public()
  @Post('dev/login')
  @DemoSafe()
  @HttpCode(204)
  @Header('Cache-Control', 'no-store')
  async devLogin(
    @Body('userCode') userCode: unknown,
    @Req() request: SessionRequest,
    @Res({ passthrough: true }) response: Response,
  ) {
    this.sessions.ensureDevLogin();
    if (
      typeof userCode !== 'string' ||
      userCode.length === 0 ||
      userCode.length > 150
    ) {
      throw new BadRequestException();
    }
    const token = await this.sessions.signInDev(
      userCode,
      this.sessions.tokenFrom(request),
    );
    this.issueCookie(response, token);
  }

  private issueCookie(response: Response, token: string) {
    response.cookie(SESSION_COOKIE, token, {
      ...this.sessions.cookieOptions,
      maxAge: this.sessions.cookieMaxAge,
    });
  }

  @Authenticated()
  @DemoSafe(true)
  @Get('auth/me')
  @Header('Cache-Control', 'no-store')
  me(@Req() request: SessionRequest) {
    return request.sessionUser;
  }

  @Public()
  @DemoSafe()
  @Post('auth/logout')
  @HttpCode(204)
  @Header('Cache-Control', 'no-store')
  async logout(
    @Req() request: SessionRequest,
    @Res({ passthrough: true }) response: Response,
  ) {
    await this.sessions.revoke(this.sessions.tokenFrom(request));
    response.clearCookie(SESSION_COOKIE, this.sessions.cookieOptions);
  }
}
