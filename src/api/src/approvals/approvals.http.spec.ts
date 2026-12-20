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
  ReviewOutcome,
  Role,
  ScopeType,
} from '../../generated/prisma/client.js';
import { RolesGuard, ScopeGuard, SessionGuard } from '../auth/authorization.js';
import { SessionService } from '../auth/session.service.js';
import { configureApp } from '../configure-app.js';
import { EventsSharedModule } from '../events/events-shared.module.js';
import { PrismaModule } from '../prisma.module.js';
import { PrismaService } from '../prisma.service.js';
import { DemoService } from '../demo/demo.service.js';
import { ApprovalsModule } from './approvals.module.js';

describe('Approvals HTTP routes (Supertest)', () => {
  let app: INestApplication<App>;

  const approverSession = {
    id: 'usr_approver_unit_a',
    displayName: 'Unit A Approver',
    roles: [
      {
        role: Role.APPROVER,
        scopeType: ScopeType.APPROVAL_UNIT,
        scopeId: 'org_unit_a',
      },
    ],
  };

  const mockTx = {
    $queryRaw: vi.fn(),
    event: {
      findUnique: vi.fn(),
      update: vi.fn(),
    },
    reviewRound: {
      findUnique: vi.fn(),
    },
    reviewDecision: {
      create: vi.fn(),
    },
    auditLog: {
      create: vi.fn(),
    },
  };

  const mockPrisma = {
    $connect: vi.fn(),
    $disconnect: vi.fn(),
    event: {
      findUnique: vi.fn(),
      findMany: vi.fn(),
    },
    organisation: {
      findMany: vi.fn(),
    },
    reviewDecision: {
      findMany: vi.fn(),
    },
    $transaction: vi.fn((fn: (tx: typeof mockTx) => Promise<unknown>) =>
      fn(mockTx),
    ),
  };

  type AuthResult = Awaited<ReturnType<SessionService['authenticate']>>;
  const mockSessionService = {
    tokenFrom: vi.fn<() => string | undefined>(() => 'valid-approver-token'),
    authenticate: vi.fn<() => Promise<AuthResult>>(async () => approverSession),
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
        ApprovalsModule,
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
    mockSessionService.tokenFrom.mockReturnValue('valid-approver-token');
    mockSessionService.authenticate.mockResolvedValue(approverSession);
  });

  afterAll(async () => app?.close());

  it('rejects missing and wrong Origin on POST /api/reviews/:id/decisions and enforces 100kb limit', async () => {
    await api()
      .post('/api/reviews/evt_sub/decisions')
      .send({ roundId: 'rr_1', decision: 'APPROVED' })
      .expect(403);

    await api()
      .post('/api/reviews/evt_sub/decisions')
      .set('Origin', 'https://evil.example')
      .send({ roundId: 'rr_1', decision: 'APPROVED' })
      .expect(403);

    await api()
      .post('/api/reviews/evt_sub/decisions')
      .set('Origin', 'http://localhost:3000')
      .send({ roundId: 'rr_1', decision: 'APPROVED', pad: 'x'.repeat(150 * 1024) })
      .expect(413);

    expect(mockPrisma.$transaction).not.toHaveBeenCalled();

    // Missing session -> 401 and role mismatch -> 403 even with valid Origin
    mockSessionService.tokenFrom.mockReturnValueOnce(undefined);
    mockSessionService.authenticate.mockResolvedValueOnce(undefined);
    await api()
      .post('/api/reviews/evt_sub/decisions')
      .set('Origin', 'http://localhost:3000')
      .send({ roundId: 'rr_1', decision: 'APPROVED' })
      .expect(401);

    mockSessionService.authenticate.mockResolvedValueOnce({
      id: 'usr_organiser',
      displayName: 'Organiser Only',
      roles: [{ role: Role.ORGANISER, scopeType: ScopeType.CLUB, scopeId: 'org_club_a' }],
    });
    await api()
      .post('/api/reviews/evt_sub/decisions')
      .set('Origin', 'http://localhost:3000')
      .send({ roundId: 'rr_1', decision: 'APPROVED' })
      .expect(403);
    expect(mockPrisma.$transaction).not.toHaveBeenCalled();

    // Matching Origin succeeds on POST /api/reviews/:id/decisions
    const pendingRound = {
      id: 'rr_1',
      eventId: 'evt_sub',
      roundNumber: 1,
      submittedById: 'usr_organiser_club_a',
      submittedBy: { id: 'usr_organiser_club_a', code: 'usr_organiser_club_a', displayName: 'Organiser' },
      submittedAt: new Date(Date.now() - 3_600_000),
      decision: null,
    };
    const submittedEvent = {
      id: 'evt_sub',
      clubId: 'org_club_a',
      approvalUnitId: 'org_unit_a',
      club: { id: 'org_club_a', code: 'org_club_a', name: 'Club A', status: OrganisationStatus.ACTIVE },
      approvalUnit: { id: 'org_unit_a', code: 'org_unit_a', name: 'Unit A', status: OrganisationStatus.ACTIVE },
      title: 'Submitted Proposal',
      description: 'Desc',
      eventStart: new Date(Date.now() + 72 * 3_600_000),
      eventEnd: new Date(Date.now() + 74 * 3_600_000),
      location: 'Hall A',
      capacity: 100,
      poster: '/fixtures/event-poster.png',
      status: EventStatus.SUBMITTED,
      ticketTypes: [],
      reviewRounds: [pendingRound],
    };
    mockTx.$queryRaw
      .mockResolvedValueOnce([{ id: 'evt_sub' }])
      .mockResolvedValueOnce([{ id: 'rr_1' }]);
    mockTx.event.findUnique.mockResolvedValueOnce(submittedEvent);
    mockTx.reviewRound.findUnique.mockResolvedValueOnce(pendingRound);
    mockTx.reviewDecision.create.mockResolvedValueOnce({ id: 'rd_1' });
    mockTx.event.update.mockResolvedValueOnce({
      ...submittedEvent,
      status: EventStatus.APPROVED,
      reviewRounds: [
        {
          ...pendingRound,
          decision: {
            id: 'rd_1',
            decision: ReviewOutcome.APPROVED,
            reason: null,
            approverId: approverSession.id,
            approver: { id: approverSession.id, code: approverSession.id, displayName: approverSession.displayName },
            decidedAt: new Date(),
          },
        },
      ],
    });
    mockTx.auditLog.create.mockResolvedValueOnce({ id: 'audit_1' });

    const okRes = await api()
      .post('/api/reviews/evt_sub/decisions')
      .set('Origin', 'http://localhost:3000')
      .send({ roundId: 'rr_1', decision: 'APPROVED' })
      .expect(200);
    expect(okRes.body.status).toBe(EventStatus.APPROVED);
    expect(okRes.body.reviewRounds[0].decision.approverId).toBeUndefined();
    expect(okRes.body.reviewRounds[0].decision.approver).toBeUndefined();
  });

  it('denies Approver reading unsubmitted Draft detail and history via HTTP (P1 #2)', async () => {
    mockPrisma.event.findUnique.mockResolvedValue({
      id: 'evt_draft',
      clubId: 'org_club_a',
      approvalUnitId: 'org_unit_a',
      club: { id: 'org_club_a', code: 'org_club_a', name: 'Club A', status: OrganisationStatus.ACTIVE },
      approvalUnit: { id: 'org_unit_a', code: 'org_unit_a', name: 'Unit A', status: OrganisationStatus.ACTIVE },
      title: 'Secret Draft',
      description: 'Private draft content',
      eventStart: new Date(Date.now() + 72 * 3_600_000),
      eventEnd: new Date(Date.now() + 74 * 3_600_000),
      location: 'Hall A',
      capacity: 50,
      poster: '/fixtures/event-poster.png',
      status: EventStatus.DRAFT,
      ticketTypes: [],
      reviewRounds: [],
    });

    const detailRes = await api().get('/api/reviews/evt_draft').expect(403);
    const historyRes = await api().get('/api/reviews/evt_draft/history').expect(403);
    expect(JSON.stringify(detailRes.body)).not.toContain('Secret Draft');
    expect(JSON.stringify(historyRes.body)).not.toContain('Secret Draft');

    mockTx.$queryRaw.mockResolvedValueOnce([{ id: 'evt_draft' }]);
    mockTx.event.findUnique.mockResolvedValueOnce({
      id: 'evt_draft',
      clubId: 'org_club_a',
      approvalUnitId: 'org_unit_a',
      club: { id: 'org_club_a', code: 'org_club_a', name: 'Club A', status: OrganisationStatus.ACTIVE },
      approvalUnit: { id: 'org_unit_a', code: 'org_unit_a', name: 'Unit A', status: OrganisationStatus.ACTIVE },
      title: 'Secret Draft',
      description: 'Private draft content',
      eventStart: new Date(Date.now() + 72 * 3_600_000),
      eventEnd: new Date(Date.now() + 74 * 3_600_000),
      location: 'Hall A',
      capacity: 50,
      poster: '/fixtures/event-poster.png',
      status: EventStatus.DRAFT,
      ticketTypes: [],
      reviewRounds: [],
    });
    const decideRes = await api()
      .post('/api/reviews/evt_draft/decisions')
      .set('Origin', 'http://localhost:3000')
      .send({ roundId: 'rr_fake', decision: 'APPROVED' })
      .expect(403);
    expect(JSON.stringify(decideRes.body)).not.toContain('DRAFT');
    expect(JSON.stringify(decideRes.body)).not.toContain('Secret Draft');
  });
});
