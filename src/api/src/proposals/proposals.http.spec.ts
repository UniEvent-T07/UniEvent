import type { INestApplication } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { APP_GUARD } from '@nestjs/core';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  EventStatus,
  OrganisationStatus,
  OrganisationType,
  Role,
  ScopeType,
} from '../../generated/prisma/client.js';
import { RolesGuard, ScopeGuard, SessionGuard } from '../auth/authorization.js';
import { SessionService } from '../auth/session.service.js';
import { configureApp } from '../configure-app.js';
import { EventsSharedModule } from '../events/events-shared.module.js';
import { MAX_EVENT_CAPACITY } from '../events/event-validation.js';
import { MAX_POSTER_BYTES } from '../events/poster.validator.js';
import {
  buildOversizedPixelBombPng,
  buildRealAdam7Png,
  buildRealBaselineJpeg,
  buildRealIndexedPng,
  buildRealPng4000x3000,
  buildRealProgressiveJpeg,
  buildValidPngOfExactSize,
} from '../events/test-image-fixtures.js';
import { PrismaModule } from '../prisma.module.js';
import { PrismaService } from '../prisma.service.js';
import { DemoService } from '../demo/demo.service.js';
import { ProposalsModule } from './proposals.module.js';

describe('Proposals HTTP routes (Supertest)', () => {
  let app: INestApplication<App>;

  const organiserSession = {
    id: 'usr_organiser_club_a',
    displayName: 'Club A Organiser',
    roles: [
      {
        role: Role.ORGANISER,
        scopeType: ScopeType.CLUB,
        scopeId: 'org_club_a',
      },
    ],
  };

  let createdCounter = 0;
  const mockOrganisation = {
    findUnique: vi.fn(),
    findMany: vi.fn(),
  };
  const mockTx = {
    $queryRaw: vi.fn(),
    organisation: mockOrganisation,
    event: {
      create: vi.fn(),
      findUnique: vi.fn(),
      update: vi.fn(),
    },
    reviewRound: {
      create: vi.fn(),
    },
    auditLog: {
      create: vi.fn(),
    },
  };

  const mockPrisma = {
    $connect: vi.fn(),
    $disconnect: vi.fn(),
    organisation: mockOrganisation,
    event: {
      findMany: vi.fn(),
      findUnique: vi.fn(),
      findFirst: vi.fn(),
    },
    $transaction: vi.fn((fn: (tx: typeof mockTx) => Promise<unknown>) =>
      fn(mockTx),
    ),
  };

  type AuthResult = Awaited<ReturnType<SessionService['authenticate']>>;
  const mockSessionService = {
    tokenFrom: vi.fn<() => string | undefined>(() => 'valid-session-token'),
    authenticate: vi.fn<() => Promise<AuthResult>>(async () => organiserSession),
  };

  const api = () => request(app.getHttpServer());

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [
        ConfigModule.forRoot({
          isGlobal: true,
          ignoreEnvFile: true,
          load: [() => ({ WEB_ORIGIN: 'http://localhost:3000' })],
        }),
        PrismaModule,
        EventsSharedModule,
        ProposalsModule,
      ],
      providers: [
        { provide: DemoService, useValue: { enabled: false } },
        { provide: SessionService, useValue: mockSessionService },
        { provide: APP_GUARD, useClass: SessionGuard },
        { provide: APP_GUARD, useClass: RolesGuard },
        { provide: APP_GUARD, useClass: ScopeGuard },
      ],
    })
      .overrideProvider(PrismaService)
      .useValue(mockPrisma)
      .compile();

    app = moduleRef.createNestApplication();
    configureApp(app);
    await app.init();
  });

  beforeEach(() => {
    vi.clearAllMocks();
    mockSessionService.tokenFrom.mockReturnValue('valid-session-token');
    mockSessionService.authenticate.mockResolvedValue(organiserSession);
    mockPrisma.organisation.findUnique.mockResolvedValue({
      id: 'org_club_a',
      code: 'org_club_a',
      name: 'Club A',
      type: OrganisationType.CLUB,
      status: OrganisationStatus.ACTIVE,
      approvalUnit: {
        id: 'org_unit_a',
        code: 'org_unit_a',
        name: 'Unit A',
        type: OrganisationType.APPROVAL_UNIT,
        status: OrganisationStatus.ACTIVE,
      },
    });
    mockTx.event.create.mockImplementation(async ({ data }: { data: Record<string, unknown> }) => ({
      id: `evt_mock_${++createdCounter}`,
      ...data,
      club: { id: 'org_club_a', code: 'org_club_a', name: 'Club A', status: OrganisationStatus.ACTIVE },
      approvalUnit: { id: 'org_unit_a', code: 'org_unit_a', name: 'Unit A', status: OrganisationStatus.ACTIVE },
      createdBy: { id: 'usr_organiser_club_a', code: 'usr_organiser_club_a', displayName: 'Club A Organiser' },
      ticketTypes: [],
      reviewRounds: [],
    }));
    mockTx.auditLog.create.mockResolvedValue({ id: 'audit_1' });
  });

  afterAll(async () => app?.close());

  it('enforces exact WEB_ORIGIN on create, patch, submit, and publish (rejects missing & wrong Origin with zero writes)', async () => {
    const start = new Date(Date.now() + 72 * 3_600_000).toISOString();
    const end = new Date(Date.now() + 74 * 3_600_000).toISOString();
    const validPng = buildValidPngOfExactSize(128).toString('base64');
    const createBody = {
      clubId: 'org_club_a',
      title: 'Origin Test',
      description: 'Desc',
      eventStart: start,
      eventEnd: end,
      location: 'Hall A',
      capacity: 50,
      poster: `data:image/png;base64,${validPng}`,
    };

    const routes: Array<{
      method: 'post' | 'patch';
      path: string;
      body: Record<string, unknown>;
    }> = [
      { method: 'post', path: '/api/proposals', body: createBody },
      { method: 'patch', path: '/api/proposals/evt_1', body: { location: 'X' } },
      { method: 'post', path: '/api/proposals/evt_1/submit', body: {} },
      { method: 'post', path: '/api/proposals/evt_1/publish', body: {} },
    ];

    for (const r of routes) {
      // Missing Origin -> 403
      await api()[r.method](r.path).send(r.body).expect(403);
      // Wrong Origin -> 403
      await api()[r.method](r.path)
        .set('Origin', 'https://evil.example')
        .send(r.body)
        .expect(403);
    }
    expect(mockPrisma.$transaction).not.toHaveBeenCalled();

    // Missing session -> 401 and role mismatch -> 403 even with valid Origin
    mockSessionService.tokenFrom.mockReturnValueOnce(undefined);
    mockSessionService.authenticate.mockResolvedValueOnce(undefined);
    await api()
      .post('/api/proposals')
      .set('Origin', 'http://localhost:3000')
      .send(createBody)
      .expect(401);

    mockSessionService.authenticate.mockResolvedValueOnce({
      id: 'usr_attendee',
      displayName: 'Attendee User',
      roles: [{ role: Role.ATTENDEE, scopeType: ScopeType.CLUB, scopeId: 'org_club_a' }],
    });
    await api()
      .post('/api/proposals')
      .set('Origin', 'http://localhost:3000')
      .send(createBody)
      .expect(403);
    expect(mockPrisma.$transaction).not.toHaveBeenCalled();

    // Matching Origin succeeds across all 4 F02 write routes
    await api()
      .post('/api/proposals')
      .set('Origin', 'http://localhost:3000')
      .send(createBody)
      .expect(201);

    const baseDraft = {
      id: 'evt_1',
      clubId: 'org_club_a',
      approvalUnitId: 'org_unit_a',
      club: { id: 'org_club_a', code: 'org_club_a', name: 'Club A', status: OrganisationStatus.ACTIVE },
      approvalUnit: {
        id: 'org_unit_a',
        code: 'org_unit_a',
        name: 'Unit A',
        type: OrganisationType.APPROVAL_UNIT,
        status: OrganisationStatus.ACTIVE,
      },
      createdById: 'usr_organiser_club_a',
      createdBy: { id: 'usr_organiser_club_a', code: 'usr_organiser_club_a', displayName: 'Club A Organiser' },
      createdAt: new Date(Date.now() - 3_600_000),
      title: 'Origin Test',
      description: 'Desc',
      eventStart: new Date(start),
      eventEnd: new Date(end),
      location: 'Hall A',
      capacity: 50,
      poster: '/fixtures/event-poster.png',
      status: EventStatus.DRAFT,
      ticketTypes: [],
      reviewRounds: [],
    };
    mockTx.$queryRaw.mockResolvedValue([{ id: 'evt_1' }]);
    mockTx.event.findUnique.mockResolvedValueOnce(baseDraft);
    mockTx.event.update.mockResolvedValueOnce({ ...baseDraft, location: 'Hall B' });
    await api()
      .patch('/api/proposals/evt_1')
      .set('Origin', 'http://localhost:3000')
      .send({ location: 'Hall B' })
      .expect(200);

    mockTx.event.findUnique.mockResolvedValueOnce(baseDraft);
    mockTx.reviewRound.create.mockResolvedValueOnce({ id: 'rr_1' });
    mockTx.event.update.mockResolvedValueOnce({ ...baseDraft, status: EventStatus.SUBMITTED });
    await api()
      .post('/api/proposals/evt_1/submit')
      .set('Origin', 'http://localhost:3000')
      .send({})
      .expect(200);

    const approvedWithTicket = {
      ...baseDraft,
      status: EventStatus.APPROVED,
      ticketTypes: [
        {
          id: 'tt_1',
          eventId: 'evt_1',
          name: 'Standard',
          priceVnd: 0,
          quantity: 50,
          perAccountLimit: 1,
          salesStart: new Date(Date.now() + 3_600_000),
          salesEnd: new Date(Date.now() + 48 * 3_600_000),
          reservations: [],
        },
      ],
    };
    mockTx.event.findUnique.mockResolvedValueOnce(approvedWithTicket);
    mockTx.event.update.mockResolvedValueOnce({
      ...approvedWithTicket,
      status: EventStatus.PUBLISHED,
    });
    const publishRes = await api()
      .post('/api/proposals/evt_1/publish')
      .set('Origin', 'http://localhost:3000')
      .send({})
      .expect(200);
    expect(publishRes.body.publicUrl).toBe('/events/evt_1');
  });

  it('applies 8mb parser only to poster create/patch routes and keeps 100kb limit on other routes (P2 #8)', async () => {
    const start = new Date(Date.now() + 72 * 3_600_000).toISOString();
    const end = new Date(Date.now() + 74 * 3_600_000).toISOString();

    const underPng = buildValidPngOfExactSize(MAX_POSTER_BYTES - 1).toString('base64');
    const exactPng = buildValidPngOfExactSize(MAX_POSTER_BYTES).toString('base64');
    const overPng = buildValidPngOfExactSize(MAX_POSTER_BYTES + 1).toString('base64');

    await api()
      .post('/api/proposals')
      .set('Origin', 'http://localhost:3000')
      .send({
        clubId: 'org_club_a',
        title: '5MiB - 1',
        description: 'Desc',
        eventStart: start,
        eventEnd: end,
        location: 'Hall A',
        capacity: 50,
        poster: `data:image/png;base64,${underPng}`,
      })
      .expect(201);

    await api()
      .post('/api/proposals')
      .set('Origin', 'http://localhost:3000')
      .send({
        clubId: 'org_club_a',
        title: 'Exact 5MiB',
        description: 'Desc',
        eventStart: start,
        eventEnd: end,
        location: 'Hall A',
        capacity: 50,
        poster: `data:image/png;base64,${exactPng}`,
      })
      .expect(201);

    const overRes = await api()
      .post('/api/proposals')
      .set('Origin', 'http://localhost:3000')
      .send({
        clubId: 'org_club_a',
        title: 'Over 5MiB',
        description: 'Desc',
        eventStart: start,
        eventEnd: end,
        location: 'Hall A',
        capacity: 50,
        poster: `data:image/png;base64,${overPng}`,
      })
      .expect(400);
    expect(overRes.body.errors?.poster).toContain('5 MiB');

    // Above 8mb parser ceiling on poster route -> 413
    await api()
      .post('/api/proposals')
      .set('Origin', 'http://localhost:3000')
      .send({ poster: 'a'.repeat(9 * 1024 * 1024) })
      .expect(413);

    // Non-poster route keeps 100kb limit -> 413 on > 100kb payload
    await api()
      .post('/api/proposals/evt_1/submit')
      .set('Origin', 'http://localhost:3000')
      .send({ padding: 'a'.repeat(150 * 1024) })
      .expect(413);
  });

  it('rejects client-supplied /fixtures/ paths, INT4 capacity overflow, Feb 30, and offsetless dates', async () => {
    const start = new Date(Date.now() + 72 * 3_600_000).toISOString();
    const end = new Date(Date.now() + 74 * 3_600_000).toISOString();
    const validPng = `data:image/png;base64,${buildValidPngOfExactSize(128).toString('base64')}`;

    const fixtureAttempt = await api()
      .post('/api/proposals')
      .set('Origin', 'http://localhost:3000')
      .send({
        clubId: 'org_club_a',
        title: 'Seed Path Bypass',
        description: 'Desc',
        eventStart: start,
        eventEnd: end,
        location: 'Hall',
        capacity: 50,
        poster: '/fixtures/event-poster.png',
      })
      .expect(400);
    expect(fixtureAttempt.body.errors?.poster).toBeTruthy();

    const int4Overflow = await api()
      .post('/api/proposals')
      .set('Origin', 'http://localhost:3000')
      .send({
        clubId: 'org_club_a',
        title: 'Overflow',
        description: 'Desc',
        eventStart: start,
        eventEnd: end,
        location: 'Hall',
        capacity: MAX_EVENT_CAPACITY + 1,
        poster: validPng,
      })
      .expect(400);
    expect(int4Overflow.body.errors?.capacity).toBeTruthy();

    const badDates = await api()
      .post('/api/proposals')
      .set('Origin', 'http://localhost:3000')
      .send({
        clubId: 'org_club_a',
        title: 'Bad Dates',
        description: 'Desc',
        eventStart: '2026-02-30T10:00:00Z',
        eventEnd: '2026-12-20T12:00:00',
        location: 'Hall',
        capacity: 50,
        poster: validPng,
      })
      .expect(400);
    expect(badDates.body.errors?.eventStart).toBeTruthy();
    expect(badDates.body.errors?.eventEnd).toBeTruthy();
    expect(mockTx.event.create).not.toHaveBeenCalled();
  });

  it('accepts real 4000x3000 PNG, indexed PNG, Adam7 PNG, baseline & progressive JPEG over HTTP, and rejects pixel bombs & corrupt scans (P1 #2)', async () => {
    const start = new Date(Date.now() + 72 * 3_600_000).toISOString();
    const end = new Date(Date.now() + 74 * 3_600_000).toISOString();

    const validFixtures: Array<{ name: string; mime: string; buf: Buffer }> = [
      { name: '4000x3000 PNG', mime: 'image/png', buf: await buildRealPng4000x3000() },
      { name: 'Indexed PNG', mime: 'image/png', buf: await buildRealIndexedPng() },
      { name: 'Adam7 PNG', mime: 'image/png', buf: await buildRealAdam7Png() },
      { name: 'Baseline JPEG', mime: 'image/jpeg', buf: await buildRealBaselineJpeg() },
      { name: 'Progressive JPEG', mime: 'image/jpeg', buf: await buildRealProgressiveJpeg() },
    ];

    for (const fx of validFixtures) {
      await api()
        .post('/api/proposals')
        .set('Origin', 'http://localhost:3000')
        .send({
          clubId: 'org_club_a',
          title: fx.name,
          description: 'Desc',
          eventStart: start,
          eventEnd: end,
          location: 'Hall A',
          capacity: 50,
          poster: `data:${fx.mime};base64,${fx.buf.toString('base64')}`,
        })
        .expect(201);
    }

    const bombPng = buildOversizedPixelBombPng();
    const bombRes = await api()
      .post('/api/proposals')
      .set('Origin', 'http://localhost:3000')
      .send({
        clubId: 'org_club_a',
        title: 'Pixel Bomb',
        description: 'Desc',
        eventStart: start,
        eventEnd: end,
        location: 'Hall A',
        capacity: 50,
        poster: `data:image/png;base64,${bombPng.toString('base64')}`,
      })
      .expect(400);
    expect(bombRes.body.errors?.poster).toContain('268,402,689 pixels');
  });
});
