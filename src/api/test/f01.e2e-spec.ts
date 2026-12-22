import { Controller, Get, type INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { createHash, randomUUID } from 'node:crypto';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import { AppModule } from '../src/app.module.js';
import { Public, Roles, Scope } from '../src/auth/authorization.js';
import { SessionService } from '../src/auth/session.service.js';

import { configureApp } from '../src/configure-app.js';
import { PrismaService } from '../src/prisma.service.js';

@Controller('f01')
@Public() // A class decorator must not expose an undeclared handler.
class ProtectedController {
  @Get('undeclared')
  undeclared() {
    return true;
  }

  @Get('clubs/:id')
  @Roles('ORGANISER')
  @Scope({ type: 'CLUB', param: 'id' })
  club() {
    return true;
  }
}

describe('F01 account lifecycle', () => {
  let app: INestApplication<App>;
  let db: PrismaService;
  let email: string;
  let subject: string;
  let tenant: string;
  let provider: string;
  let linked: boolean;
  let verified: boolean;
  let issuer: string;
  const origin = 'https://web.example';
  const password = randomUUID();
  const start = Date.now();
  const api = () => request(app.getHttpServer());
  const post = (path: string) =>
    api()
      .post('/api/auth/' + path)
      .set('Origin', origin);
  const login = (value: string = password) =>
    post('login').send({ email, password: value });
  const me = (cookie: string) =>
    api().get('/api/auth/me').set('Cookie', cookie);
  const at = (ms: number) => vi.setSystemTime(start + ms);
  const callback = async () => {
    const begin = await post('microsoft').expect(200);
    const url = new URL(begin.body.url);
    expect(url.searchParams.get('redirect_to')).toBe(
      origin + '/api/auth/callback',
    );
    expect(url.searchParams.get('code_challenge_method')).toBe('s256');
    expect(url.searchParams.get('provider')).toBe('azure');
    expect(url.searchParams.get('scopes')).toBe('email');
    const cookie = begin.headers['set-cookie'][0].split(';')[0];
    return api()
      .get('/api/auth/callback?code=' + randomUUID())
      .set('Cookie', cookie)
      .expect(303);
  };

  beforeAll(async () => {
    const module = await Test.createTestingModule({
      imports: [AppModule],
      controllers: [ProtectedController],
    }).compile();
    app = module.createNestApplication();
    configureApp(app);
    await app.init();
    db = app.get(PrismaService);
  });
  beforeEach(() => {
    vi.stubEnv('WEB_ORIGIN', origin);
    vi.stubEnv('LOGIN_ATTEMPT_LIMIT', '5');
    vi.stubEnv('LOGIN_WINDOW_SECONDS', '900');

    subject = randomUUID();
    tenant = randomUUID();
    issuer = 'https://login.microsoftonline.com/' + tenant + '/v2.0';
    provider = 'azure';
    linked = false;
    verified = true;
    email = randomUUID() + '@student.hcmus.edu.vn';
    vi.stubEnv('SUPABASE_URL', 'https://local-test.supabase.co');
    vi.stubEnv('SUPABASE_PUBLISHABLE_KEY', randomUUID());
    vi.stubEnv('AZURE_TENANT_ID', tenant);
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: string, init: RequestInit) => {
        const url = new URL(input);
        if (url.host !== 'local-test.supabase.co')
          throw new Error('Unexpected request');
        const user = {
          id: subject,
          email,
          email_confirmed_at: new Date().toISOString(),
          app_metadata: {
            provider,
            providers: linked ? ['azure', 'email'] : [provider],
          },
          identities: [
            {
              provider,
              user_id: subject,
              identity_data: {
                email,
                email_verified: verified,
                sub: subject,
                iss: issuer,
              },
            },
          ],
        };
        if (url.pathname.endsWith('/user')) return Response.json(user);
        if (url.pathname.endsWith('/logout'))
          return new Response(null, { status: 204 });
        if (!url.pathname.endsWith('/token'))
          return new Response(null, { status: 400 });
        if (typeof init.body !== 'string') throw new Error('Expected JSON');
        const body = JSON.parse(init.body);
        if (
          url.searchParams.get('grant_type') === 'password'
            ? body.password !== password
            : !body.code_verifier
        )
          return Response.json({ message: 'denied' }, { status: 400 });
        return Response.json({
          user,
          access_token: randomUUID(),
          refresh_token: randomUUID(),
          expires_in: 3600,
          token_type: 'bearer',
        });
      }),
    );
    vi.useFakeTimers({ toFake: ['Date'] });
    at(0);
  });
  afterEach(async () => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
    await db.roleAssignment.deleteMany({ where: { user: { email } } });
    await db.user.deleteMany({ where: { email } });
    await db.loginAttempt.deleteMany({
      where: { key: createHash('sha256').update(email).digest('hex') },
    });
  });
  afterAll(async () => app?.close());

  async function activeAccount() {
    expect((await callback()).headers.location).toBe('/login?microsoft=ok');
    return db.user.findUniqueOrThrow({ where: { email } });
  }
  async function demo() {
    provider = 'email';
    email = randomUUID() + '@demo.example';
    return db.user.create({
      data: {
        email,
        code: randomUUID(),
        displayName: 'Demo',
        supabaseId: subject,
        demoSlot: 1,
        status: 'ACTIVE',
        emailVerifiedAt: new Date(),
      },
    });
  }
  async function signIn() {
    const result = await callback();
    expect(result.headers.location).toBe('/login?microsoft=ok');
    const cookies = Array.from<string>(result.headers['set-cookie']);
    const cookie = cookies.find((c) => c.startsWith('unievent_session='));
    if (!cookie) throw new Error('Missing session');
    for (const flag of ['HttpOnly', 'SameSite=Lax', 'Path=/'])
      expect(cookie.includes(flag)).toBe(true);
    expect(cookie.includes('Secure')).toBe(
      process.env.NODE_ENV === 'production',
    );
    return cookie.split(';')[0];
  }

  it('rejects signup, direct bearer, unsolicited callback and denied consent', async () => {
    await post('register').expect(404);
    await api()
      .get('/api/auth/me')
      .set('Authorization', 'Bearer ' + randomUUID())
      .expect(401);
    for (const query of ['code=x', 'error=access_denied']) {
      await api()
        .get('/api/auth/callback?' + query)
        .expect(303)
        .expect('Location', '/login?microsoft=failed');
    }
    expect(fetch).not.toHaveBeenCalled();
  });
  it.each(['tenant', 'domain', 'unverified', 'linked', 'provider'])(
    'refuses %s mismatch',
    async (kind) => {
      if (kind === 'tenant')
        issuer = 'https://login.microsoftonline.com/' + randomUUID() + '/v2.0';
      if (kind === 'domain') email += '.example';
      if (kind === 'linked') linked = true;
      if (kind === 'unverified') verified = false;
      if (kind === 'provider') provider = 'email';
      expect((await callback()).headers.location).toBe(
        '/login?microsoft=failed',
      );
      expect(await db.user.count({ where: { email } })).toBe(0);
    },
  );
  it('never links a new subject by email or reopens a locked account', async () => {
    const user = await activeAccount();
    subject = randomUUID();
    expect((await callback()).headers.location).toBe('/login?microsoft=failed');
    subject = user.supabaseId!;
    await db.user.update({ where: { email }, data: { status: 'LOCKED' } });
    expect((await callback()).headers.location).toBe('/login?microsoft=failed');
  });
  it('requires pre-provisioning even for a valid demo email', async () => {
    provider = 'email';
    email = randomUUID() + '@demo.example';
    await login().expect(401);
    expect(fetch).not.toHaveBeenCalled();
  });

  it('confines pre-provisioned demo sessions and rejects unmapped subjects', async () => {
    const user = await demo();
    const result = await login().expect(204);
    const cookie = result.headers['set-cookie'][0].split(';')[0];
    expect((await me(cookie).expect(200)).body.demo).toBe(true);
    for (const path of ['/api/events', '/api/proposals/clubs'])
      await api().get(path).set('Cookie', cookie).expect(403);
    await post('logout').set('Cookie', cookie).expect(204);
    await me(cookie).expect(401);
    subject = randomUUID();
    await login().expect(401);
    expect(
      await db.session.count({ where: { userId: user.id, revokedAt: null } }),
    ).toBe(0);
  });
  it('throttles demo failures and restores access after the window', async () => {
    await demo();
    for (let i = 0; i < 5; i++) await login(randomUUID()).expect(401);
    await login().expect(429);
    at(900_000);
    await login().expect(204);
  });

  it('TC-F01-06: generic failures create no session for wrong password and unknown account; throttle expires at 900s', async () => {
    const user = await demo();
    const knownEmail = email;
    const bodies: unknown[] = [];
    for (const candidate of [knownEmail, randomUUID() + '@demo.example']) {
      email = candidate;
      for (let i = 0; i < 5; i++) {
        const result = await login('wrong-password').expect(401);
        expect(result.headers['set-cookie']).toBeUndefined();
        bodies.push(result.body);
      }
      const limited = await login().expect(429);
      expect(limited.headers['set-cookie']).toBeUndefined();
      at(899_999);
      await login().expect(429);
      at(900_000);
      // Unknown accounts still fail after the throttle window; known accounts sign in.
      await login().expect(candidate === knownEmail ? 204 : 401);
      await db.loginAttempt.deleteMany({
        where: { key: createHash('sha256').update(email).digest('hex') },
      });
      at(0);
    }
    email = knownEmail;
    expect(bodies.every(body => JSON.stringify(body) === JSON.stringify(bodies[0]))).toBe(true);
    expect(await db.session.count({ where: { userId: user.id } })).toBe(1);
  });

  it('rejects a lock between password verification and session creation', async () => {
    const user = await demo();
    const sessions = app.get(SessionService);
    const create = sessions.createSession.bind(sessions);
    const spy = vi
      .spyOn(sessions, 'createSession')
      .mockImplementationOnce(async (...args) => {
        await db.user.update({
          where: { id: user.id },
          data: { status: 'LOCKED' },
        });
        return create(...args);
      });
    try {
      const result = await login().expect(401);
      expect(spy).toHaveBeenCalledOnce();
      expect(Boolean(result.headers['set-cookie'])).toBe(false);
      expect(await db.session.count({ where: { userId: user.id } })).toBe(0);
    } finally {
      spy.mockRestore();
    }
  });

  it('requires Origin on all account writes, blocks undeclared handlers and revokes on logout', async () => {
    const user = await activeAccount();
    vi.stubEnv('NODE_ENV', 'production');
    const cookie = await signIn();
    await api().get('/api/f01/undeclared').expect(403);
    await api().get('/api/f01/undeclared').set('Cookie', cookie).expect(403);
    for (const route of [
      'auth/microsoft',
      'auth/login',
      'auth/logout',
      'dev/login',
    ]) {
      const send = () =>
        api()
          .post('/api/' + route)
          .set('Cookie', cookie);
      await send().expect(403);
      await send()
        .set('Origin', origin + '.example')
        .expect(403);
    }
    await me(cookie).expect(200, {
      id: user.id,
      displayName: user.displayName,
      roles: [{ role: 'ATTENDEE', scopeType: null, scopeId: null }],
    });
    await post('logout').set('Cookie', cookie).expect(204);
    await me(cookie).expect(401);
    await post('logout').set('Cookie', cookie).expect(204);
  });

  it('checks current scope and revocation on an existing session', async () => {
    const { id: userId } = await activeAccount();
    const cookie = await signIn();
    const club = (id: string) =>
      api()
        .get('/api/f01/clubs/' + id)
        .set('Cookie', cookie);
    const role = await db.roleAssignment.create({
      data: {
        userId,
        role: 'ORGANISER',
        scopeType: 'CLUB',
        scopeId: 'org_club_a',
      },
    });
    await db.roleAssignment.create({
      data: {
        userId,
        role: 'APPROVER',
        scopeType: 'APPROVAL_UNIT',
        scopeId: 'org_unit_a',
      },
    });
    const get = (path: string) => api().get(path).set('Cookie', cookie);
    await get('/api/proposals/clubs').expect(200);
    await get('/api/reviews/units').expect(200);
    await club('org_club_a').expect(200);
    await club('org_club_b').expect(403);
    await db.roleAssignment.update({
      where: { id: role.id },
      data: { revokedAt: new Date() },
    });
    await club('org_club_a').expect(403);
    await get('/api/proposals/clubs').expect(403);
    const units = await get('/api/reviews/units').expect(200);
    expect(units.body).toEqual([expect.objectContaining({ id: 'org_unit_a' })]);
    await me(cookie).expect(200);
  });

  it('expires at 30 minutes idle and at 8 hours with continued activity', async () => {
    await activeAccount();
    const first = await signIn();
    const minute = 60_000;
    at(30 * minute - 1);
    await me(first).expect(200);
    at(60 * minute - 1);
    await me(first).expect(401);
    at(60 * minute);
    const second = await signIn();
    for (let m = 80; m < 540; m += 20) {
      at(m * minute);
      await me(second).expect(200);
    }
    at(540 * minute - 1);
    await me(second).expect(200);
    at(540 * minute);
    await me(second).expect(401);
  }, 20000);
});
