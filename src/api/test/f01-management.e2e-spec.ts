import { Controller, Get, type INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { randomUUID } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import {
  EventStatus,
  OrganisationStatus,
  OrganisationType,
  PaymentExceptionKind,
  PaymentExceptionStatus,
  ReservationStatus,
  ReviewOutcome,
  Role,
  ScopeType,
  UserStatus,
} from '../generated/prisma/client.js';
import { requireLocalDatabaseUrl } from '../prisma/local-database.js';
import { AppModule } from '../src/app.module.js';
import { AdministratorManagementService } from '../src/auth/admin-management.service.js';
import { ClockService } from '../src/events/clock.service.js';
import { AuditService } from '../src/audit.service.js';
import { Authenticated, Roles, Scope } from '../src/auth/authorization.js';
import { SessionService } from '../src/auth/session.service.js';
import { configureApp } from '../src/configure-app.js';
import { TX_HOOK, type TxHook } from '../src/events/tx-hook.js';
import { PrismaService } from '../src/prisma.service.js';

@Controller('f01-103-probe')
class F01ManagementProbeController {
  @Get('protected')
  @Authenticated()
  protectedRoute() {
    return { ok: true };
  }

  @Get('clubs/:clubId')
  @Roles(Role.ORGANISER)
  @Scope({ type: ScopeType.CLUB, param: 'clubId' })
  clubScope() {
    return { ok: true };
  }
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

describe('F01 #103 Admin Management, Accounts, Audit Logs & Public Catalogue (e2e)', () => {
  let app: INestApplication<App>;
  let prisma: PrismaService;
  let sessions: SessionService;
  let pauseAfterLock: TxHook['onAfterLock'];
  const origin = 'http://localhost:3000';
  const api = () => request(app.getHttpServer());

  const createdUserIds: string[] = [];
  const createdOrgIds: string[] = [];
  const createdEventIds: string[] = [];
  const createdTicketTypeIds: string[] = [];
  const createdReservationIds: string[] = [];
  const createdAllocationIds: string[] = [];
  const createdReceiptIds: string[] = [];
  const createdExceptionIds: string[] = [];
  const createdTicketIds: string[] = [];
  const createdAuditIds: string[] = [];

  async function cookieForUser(userId: string) {
    const token = await sessions.createSession(userId);
    return `unievent_session=${token}`;
  }

  async function createRegularUser(options?: {
    status?: UserStatus;
    verified?: boolean;
    roles?: {
      role: Role;
      scopeType?: ScopeType | null;
      scopeId?: string | null;
    }[];
  }) {
    const id = `usr_f01_103_${randomUUID().slice(0, 8)}`;
    const status = options?.status ?? UserStatus.ACTIVE;
    const verified = options?.verified ?? status !== UserStatus.UNVERIFIED;
    await prisma.user.create({
      data: {
        id,
        code: `code_${id}`,
        displayName: `Test ${id}`,
        email: `${id}@student.hcmus.edu.vn`,
        status,
        emailVerifiedAt: verified ? new Date() : null,
      },
    });
    createdUserIds.push(id);
    const assignmentIds: string[] = [];
    for (const grant of options?.roles ?? []) {
      const created = await prisma.roleAssignment.create({
        data: {
          userId: id,
          role: grant.role,
          scopeType: grant.scopeType ?? null,
          scopeId: grant.scopeId ?? null,
        },
      });
      assignmentIds.push(created.id);
    }
    return { id, assignmentIds };
  }

  async function createDemoUser(
    demoSlot: number,
    roles: {
      role: Role;
      scopeType?: ScopeType | null;
      scopeId?: string | null;
    }[] = [],
  ) {
    const id = `usr_demo_103_${randomUUID().slice(0, 8)}`;
    const supabaseId = randomUUID();
    await prisma.user.create({
      data: {
        id,
        code: `code_${id}`,
        displayName: `Demo Slot ${demoSlot}`,
        email: `${id}@demo.example`,
        status: UserStatus.ACTIVE,
        emailVerifiedAt: new Date(),
        supabaseId,
        demoSlot,
      },
    });
    createdUserIds.push(id);
    for (const grant of roles) {
      await prisma.roleAssignment.create({
        data: {
          userId: id,
          role: grant.role,
          scopeType: grant.scopeType ?? null,
          scopeId: grant.scopeId ?? null,
        },
      });
    }
    const token = await sessions.createSession(id, undefined, supabaseId);
    return { id, cookie: `unievent_session=${token}` };
  }

  async function createOrg(params: {
    type: OrganisationType;
    status?: OrganisationStatus;
    approvalUnitId?: string | null;
    name?: string;
  }) {
    const suffix = randomUUID().slice(0, 8);
    const id = `org_f01_103_${suffix}`;
    const org = await prisma.organisation.create({
      data: {
        id,
        code: id,
        name: params.name ?? `Org ${suffix}`,
        type: params.type,
        status: params.status ?? OrganisationStatus.ACTIVE,
        approvalUnitId: params.approvalUnitId ?? null,
      },
    });
    createdOrgIds.push(org.id);
    return org;
  }

  async function createEventForOrg(params: {
    clubId: string;
    approvalUnitId: string;
    status: EventStatus;
    eventStart: Date;
    eventEnd: Date;
    title?: string;
  }) {
    const id = `evt_f01_103_${randomUUID().slice(0, 8)}`;
    const event = await prisma.event.create({
      data: {
        id,
        clubId: params.clubId,
        approvalUnitId: params.approvalUnitId,
        title: params.title ?? `Event ${id}`,
        description: 'Isolated F01 #103 E2E test event.',
        eventStart: params.eventStart,
        eventEnd: params.eventEnd,
        location: 'Hall Test',
        capacity: 50,
        poster: '/fixtures/event-poster.png',
        status: params.status,
      },
    });
    createdEventIds.push(event.id);
    return event;
  }

  beforeAll(async () => {
    // These tests install temporary triggers and must never touch a shared database.
    requireLocalDatabaseUrl(process.env.DATABASE_URL);
    vi.stubEnv('WEB_ORIGIN', origin);
    const audit = new AuditService();
    const module = await Test.createTestingModule({
      imports: [AppModule],
      controllers: [F01ManagementProbeController],
    })
      .overrideProvider(TX_HOOK)
      .useValue({
        async onAfterLock(operation, targetId, tx) {
          await pauseAfterLock?.(operation, targetId, tx);
        },
      } satisfies TxHook)
      .overrideProvider(AuditService)
      .useValue({
        async record(...args: Parameters<AuditService['record']>) {
          const [tx, entry] = args;
          const recorded = await audit.record(tx, entry);
          if (entry.action === 'ORGANISATION_DEACTIVATED') {
            await pauseAfterLock?.('deactivate', entry.targetId, tx);
          }
          return recorded;
        },
      })
      .compile();
    app = module.createNestApplication();
    configureApp(app);
    await app.init();
    prisma = app.get(PrismaService);
    sessions = app.get(SessionService);
  });

  afterEach(async () => {
    if (createdAuditIds.length > 0) {
      await prisma.auditLog.deleteMany({
        where: { id: { in: createdAuditIds } },
      });
      createdAuditIds.length = 0;
    }
    if (createdUserIds.length > 0 || createdOrgIds.length > 0) {
      await prisma.auditLog.deleteMany({
        where: {
          OR: [
            ...(createdUserIds.length > 0
              ? [
                  { actorId: { in: createdUserIds } },
                  { targetId: { in: createdUserIds } },
                ]
              : []),
            ...(createdOrgIds.length > 0
              ? [
                  { targetId: { in: createdOrgIds } },
                  { scopeId: { in: createdOrgIds } },
                ]
              : []),
          ],
        },
      });
    }
    if (createdExceptionIds.length > 0) {
      await prisma.paymentException.deleteMany({
        where: { id: { in: createdExceptionIds } },
      });
      createdExceptionIds.length = 0;
    }
    if (createdTicketIds.length > 0) {
      await prisma.attendanceRecord.deleteMany({
        where: { ticketId: { in: createdTicketIds } },
      });
      await prisma.ticket.deleteMany({
        where: { id: { in: createdTicketIds } },
      });
      createdTicketIds.length = 0;
    }
    if (createdAllocationIds.length > 0) {
      await prisma.allocation.deleteMany({
        where: { id: { in: createdAllocationIds } },
      });
      createdAllocationIds.length = 0;
    }
    if (createdReservationIds.length > 0) {
      await prisma.reservation.updateMany({
        where: { id: { in: createdReservationIds } },
        data: { confirmingPaymentReceiptId: null },
      });
    }
    if (createdReceiptIds.length > 0) {
      await prisma.paymentReceipt.deleteMany({
        where: { id: { in: createdReceiptIds } },
      });
      createdReceiptIds.length = 0;
    }
    if (createdReservationIds.length > 0) {
      await prisma.reservation.deleteMany({
        where: { id: { in: createdReservationIds } },
      });
      createdReservationIds.length = 0;
    }
    if (createdTicketTypeIds.length > 0) {
      await prisma.ticketType.deleteMany({
        where: { id: { in: createdTicketTypeIds } },
      });
      createdTicketTypeIds.length = 0;
    }
    if (createdEventIds.length > 0) {
      await prisma.reviewDecision.deleteMany({
        where: { reviewRound: { eventId: { in: createdEventIds } } },
      });
      await prisma.reviewRound.deleteMany({
        where: { eventId: { in: createdEventIds } },
      });
      await prisma.event.deleteMany({
        where: { id: { in: createdEventIds } },
      });
      createdEventIds.length = 0;
    }
    if (createdUserIds.length > 0) {
      await prisma.session.deleteMany({
        where: { userId: { in: createdUserIds } },
      });
      await prisma.roleAssignment.deleteMany({
        where: { userId: { in: createdUserIds } },
      });
      await prisma.user.deleteMany({
        where: { id: { in: createdUserIds } },
      });
      createdUserIds.length = 0;
    }
    if (createdOrgIds.length > 0) {
      // Delete clubs before approval units to satisfy Restrict FK
      await prisma.organisation.deleteMany({
        where: {
          id: { in: createdOrgIds },
          type: OrganisationType.CLUB,
        },
      });
      await prisma.organisation.deleteMany({
        where: { id: { in: createdOrgIds } },
      });
      createdOrgIds.length = 0;
    }
  });

  afterAll(async () => {
    vi.unstubAllEnvs();
    await app?.close();
  });

  describe.each(['F02', 'Admin'] as const)('%s locks the Club first', (winner) => {
    it.each([
      { name: 'submit', initialStatus: EventStatus.DRAFT },
      { name: 'resubmit', initialStatus: EventStatus.CHANGES_REQUESTED },
      { name: 'publish', initialStatus: EventStatus.APPROVED },
    ])('serializes $name and deactivation for the same dual-role user', async ({
      name,
      initialStatus,
    }) => {
      const unit = await createOrg({ type: OrganisationType.APPROVAL_UNIT });
      const club = await createOrg({
        type: OrganisationType.CLUB,
        approvalUnitId: unit.id,
      });
      const actor = await createRegularUser({
        roles: [
          { role: Role.ADMINISTRATOR },
          { role: Role.ORGANISER, scopeType: ScopeType.CLUB, scopeId: club.id },
        ],
      });
      const day = 24 * 60 * 60 * 1000;
      const now = Date.now();
      const event = await createEventForOrg({
        clubId: club.id,
        approvalUnitId: unit.id,
        status: initialStatus,
        eventStart: new Date(now + 2 * day),
        eventEnd: new Date(now + 3 * day),
      });
      const publish = name === 'publish';
      if (initialStatus !== EventStatus.DRAFT) {
        const approver = await createRegularUser({
          roles: [
            { role: Role.APPROVER, scopeType: ScopeType.APPROVAL_UNIT, scopeId: unit.id },
          ],
        });
        await prisma.reviewRound.create({
          data: {
            eventId: event.id,
            roundNumber: 1,
            submittedById: actor.id,
            decision: {
              create: {
                approverId: approver.id,
                decision: publish ? ReviewOutcome.APPROVED : ReviewOutcome.CHANGES_REQUESTED,
                reason: publish ? null : 'Update the event description.',
              },
            },
          },
        });
      }
      if (publish) {
        const ticket = await prisma.ticketType.create({
          data: {
            eventId: event.id,
            name: 'General admission',
            priceVnd: 0,
            quantity: 10,
            perAccountLimit: 1,
            salesStart: new Date(now + day / 2),
            salesEnd: new Date(now + day),
          },
        });
        createdTicketTypeIds.push(ticket.id);
      }
      const readRounds = () => prisma.reviewRound.findMany({
        where: { eventId: event.id },
        orderBy: { roundNumber: 'asc' },
        include: { decision: true },
      });
      const previousRounds = await readRounds();
      const proposalCookie = await cookieForUser(actor.id);
      const adminCookie = await cookieForUser(actor.id);
      const operation = publish ? 'publish' : 'submit';
      const propose = () => api()
        .post(`/api/proposals/${event.id}/${operation}`)
        .set('Origin', origin)
        .set('Cookie', proposalCookie);
      const deactivate = () => api()
        .post(`/api/admin/organisations/${club.id}/deactivate`)
        .set('Origin', origin)
        .set('Cookie', adminCookie);
      const proposalWins = winner === 'F02';
      const acquired = deferred<number>();
      const release = deferred<void>();
      pauseAfterLock = async (action, id, tx) => {
        if (action === (proposalWins ? operation : 'deactivate') &&
            id === (proposalWins ? event.id : club.id) && tx) {
          const [{ pid }] = await tx.$queryRaw<{ pid: number }[]>`
            SELECT pg_backend_pid() AS pid
          `;
          acquired.resolve(pid);
          await release.promise;
        }
      };
      const first = (proposalWins ? propose() : deactivate()).then((response) => response);
      const pending: Promise<unknown>[] = [first];
      try {
        const holder = await Promise.race([
          acquired.promise,
          first.then(({ status }) => {
            throw new Error(`First request ended with HTTP ${status} before reaching its barrier`);
          }),
        ]);
        const second = (proposalWins ? deactivate() : propose()).then((response) => response);
        pending.push(second);
        const deadline = Date.now() + 3_000;
        let isWaiting = false;
        while (!isWaiting && Date.now() < deadline) {
          [{ blocked: isWaiting }] = await prisma.$queryRaw<{ blocked: boolean }[]>`
            SELECT EXISTS (
              SELECT 1 FROM pg_stat_activity
              WHERE datname = current_database()
                AND wait_event_type = 'Lock'
                AND ${holder} = ANY(pg_blocking_pids(pid))
            ) AS blocked
          `;
          if (!isWaiting) await delay(20);
        }
        expect(isWaiting, 'second request must wait on the first transaction').toBe(true);
        release.resolve();
        const [won, lost] = await Promise.all([first, second]);

        expect(won.status).toBe(200);
        expect(lost.status).toBe(proposalWins ? 409 : 403);
        if (proposalWins) {
          expect(lost.body).toMatchObject({
            code: 'ORGANISATION_DEACTIVATION_BLOCKED',
            blockers: [{
              code: publish ? 'FUTURE_PUBLISHED_EVENT' : 'SUBMITTED_PROPOSAL',
              count: 1,
            }],
          });
        } else {
          expect(lost.body.message).toBe('Selected Club is disabled.');
        }
        expect(await prisma.organisation.findUniqueOrThrow({ where: { id: club.id } }))
          .toMatchObject({ status: proposalWins ? OrganisationStatus.ACTIVE : OrganisationStatus.DISABLED });
        const expectedStatus = publish ? EventStatus.PUBLISHED : EventStatus.SUBMITTED;
        expect(await prisma.event.findUniqueOrThrow({ where: { id: event.id } }))
          .toMatchObject({ status: proposalWins ? expectedStatus : initialStatus });

        const rounds = await readRounds();
        expect(rounds.slice(0, previousRounds.length)).toEqual(previousRounds);
        const submitted = proposalWins && !publish;
        expect(rounds.slice(previousRounds.length)).toMatchObject(submitted ? [{
          eventId: event.id,
          roundNumber: previousRounds.length + 1,
          submittedById: actor.id,
          decision: null,
        }] : []);
        const entries = await prisma.auditLog.findMany({
          where: { targetId: { in: [club.id, event.id] } },
        });
        expect(entries).toMatchObject(submitted ? [{
          actorId: actor.id,
          action: name === 'resubmit' ? 'EVENT_RESUBMITTED' : 'EVENT_SUBMITTED',
          targetType: 'Event',
          targetId: event.id,
          scopeType: ScopeType.CLUB,
          scopeId: club.id,
          result: 'SUCCESS',
        }] : proposalWins ? [] : [{
          actorId: actor.id,
          action: 'ORGANISATION_DEACTIVATED',
          targetType: 'Organisation',
          targetId: club.id,
          scopeType: ScopeType.CLUB,
          scopeId: club.id,
          result: 'SUCCESS',
        }]);
      } finally {
        release.resolve();
        await Promise.allSettled(pending);
        pauseAfterLock = undefined;
      }
    });
  });

  it('Admin creates, renames, and preserves immutable code/type/route and historical links without BR-11 audit (FR-F01-06/07, TC-F01-18/24)', async () => {
    const admin = await createRegularUser({
      roles: [{ role: Role.ADMINISTRATOR }],
    });
    const adminCookie = await cookieForUser(admin.id);

    const other = await createRegularUser({
      roles: [{ role: Role.ADMINISTRATOR }],
    });
    const otherSession = await cookieForUser(other.id);
    const mixedCode = `unit_${randomUUID().slice(0, 8)}`;
    const createUnit = (session: string, code: string) =>
      api()
        .post('/api/admin/organisations')
        .set('Origin', origin)
        .set('Cookie', session)
        .send({
          code,
          name: 'Concurrent unit',
          type: OrganisationType.APPROVAL_UNIT,
        });
    const concurrent = await Promise.all([
      createUnit(adminCookie, mixedCode),
      createUnit(otherSession, mixedCode.toUpperCase()),
    ]);
    for (const response of concurrent) {
      if (response.status === 201) createdOrgIds.push(response.body.id);
    }
    expect(concurrent.map((r) => r.status).sort((a, b) => a - b)).toEqual([
      201, 409,
    ]);

    // Create Approval Unit
    const unitCode = `unit_${randomUUID().slice(0, 8)}`;
    const createdUnit = await api()
      .post('/api/admin/organisations')
      .set('Origin', origin)
      .set('Cookie', adminCookie)
      .send({
        code: unitCode,
        name: 'Khoa CNTT',
        type: OrganisationType.APPROVAL_UNIT,
      })
      .expect(201);
    createdOrgIds.push(createdUnit.body.id);

    // Duplicate code rejected with 409
    await api()
      .post('/api/admin/organisations')
      .set('Origin', origin)
      .set('Cookie', adminCookie)
      .send({
        code: unitCode.toUpperCase(),
        name: 'Khoa CNTT Duplicate',
        type: OrganisationType.APPROVAL_UNIT,
      })
      .expect(409);

    // Inactive Approval Unit rejected for new Club
    const disabledUnit = await createOrg({
      type: OrganisationType.APPROVAL_UNIT,
      status: OrganisationStatus.DISABLED,
    });
    await api()
      .post('/api/admin/organisations')
      .set('Origin', origin)
      .set('Cookie', adminCookie)
      .send({
        code: `club_bad_${randomUUID().slice(0, 6)}`,
        name: 'CLB Loi Tuyen',
        type: OrganisationType.CLUB,
        approvalUnitId: disabledUnit.id,
      })
      .expect(400);

    // Club missing approvalUnitId rejected
    await api()
      .post('/api/admin/organisations')
      .set('Origin', origin)
      .set('Cookie', adminCookie)
      .send({
        code: `club_no_unit_${randomUUID().slice(0, 6)}`,
        name: 'CLB Thieu Tuyen',
        type: OrganisationType.CLUB,
      })
      .expect(400);

    // Create valid Club linked to active Approval Unit
    const clubCode = `club_${randomUUID().slice(0, 8)}`;
    const createdClub = await api()
      .post('/api/admin/organisations')
      .set('Origin', origin)
      .set('Cookie', adminCookie)
      .send({
        code: clubCode,
        name: 'CLB Hoc Thuat',
        type: OrganisationType.CLUB,
        approvalUnitId: createdUnit.body.id,
      })
      .expect(201);
    createdOrgIds.push(createdClub.body.id);
    expect(createdClub.body).toMatchObject({
      code: clubCode,
      name: 'CLB Hoc Thuat',
      type: OrganisationType.CLUB,
      status: OrganisationStatus.ACTIVE,
      approvalUnitId: createdUnit.body.id,
    });

    // Attach a historical Event reference to verify TC-F01-24 preservation
    const historicalEvent = await createEventForOrg({
      clubId: createdClub.body.id,
      approvalUnitId: createdUnit.body.id,
      status: EventStatus.DRAFT,
      eventStart: new Date(Date.now() + 72 * 3_600_000),
      eventEnd: new Date(Date.now() + 74 * 3_600_000),
    });

    // Attempting to change code, type, or approvalUnitId is rejected
    await api()
      .patch(`/api/admin/organisations/${createdClub.body.id}`)
      .set('Origin', origin)
      .set('Cookie', adminCookie)
      .send({ code: 'mutated_code', name: 'Renamed' })
      .expect(400);
    await api()
      .patch(`/api/admin/organisations/${createdClub.body.id}`)
      .set('Origin', origin)
      .set('Cookie', adminCookie)
      .send({ type: OrganisationType.APPROVAL_UNIT, name: 'Renamed' })
      .expect(400);
    await api()
      .patch(`/api/admin/organisations/${createdClub.body.id}`)
      .set('Origin', origin)
      .set('Cookie', adminCookie)
      .send({ approvalUnitId: 'org_unit_a', name: 'Renamed' })
      .expect(400);

    // Rename succeeds and preserves code, type, route, and historical Event reference
    const renamed = await api()
      .patch(`/api/admin/organisations/${createdClub.body.id}`)
      .set('Origin', origin)
      .set('Cookie', adminCookie)
      .send({ name: 'CLB Hoc Thuat Doi Ten' })
      .expect(200);
    expect(renamed.body).toMatchObject({
      id: createdClub.body.id,
      code: clubCode,
      name: 'CLB Hoc Thuat Doi Ten',
      type: OrganisationType.CLUB,
      approvalUnitId: createdUnit.body.id,
      status: OrganisationStatus.ACTIVE,
    });

    const reloadedEvent = await prisma.event.findUniqueOrThrow({
      where: { id: historicalEvent.id },
      include: { club: true },
    });
    expect(reloadedEvent.clubId).toBe(createdClub.body.id);
    expect(reloadedEvent.approvalUnitId).toBe(createdUnit.body.id);
    expect(reloadedEvent.club.name).toBe('CLB Hoc Thuat Doi Ten');

    // Create/rename are outside BR-11 shared audit list -> 0 audit logs
    expect(
      await prisma.auditLog.count({
        where: {
          actorId: admin.id,
          targetId: { in: [createdUnit.body.id, createdClub.body.id] },
        },
      }),
    ).toBe(0);
  });

  it('Blocks deactivation for all 6 BR-10 dependency classes and allows deactivation when clear (FR-F01-07/12, BR-10, TC-F01-19/20)', async () => {
    const admin = await createRegularUser({
      roles: [{ role: Role.ADMINISTRATOR }],
    });
    const attendee = await createRegularUser({
      roles: [{ role: Role.ATTENDEE }],
    });
    const adminCookie = await cookieForUser(admin.id);
    const now = Date.now();
    const hour = 3_600_000;
    const day = 24 * hour;

    // 1. Active dependent Club blocks Approval Unit deactivation
    const unitWithActiveClub = await createOrg({
      type: OrganisationType.APPROVAL_UNIT,
    });
    await createOrg({
      type: OrganisationType.CLUB,
      approvalUnitId: unitWithActiveClub.id,
      status: OrganisationStatus.ACTIVE,
    });
    const block1 = await api()
      .post(`/api/admin/organisations/${unitWithActiveClub.id}/deactivate`)
      .set('Origin', origin)
      .set('Cookie', adminCookie)
      .expect(409);
    expect(block1.body.code).toBe('ORGANISATION_DEACTIVATION_BLOCKED');
    expect(block1.body.blockers.map((b: { code: string }) => b.code)).toContain(
      'ACTIVE_DEPENDENT_CLUB',
    );

    // 2. Submitted proposal blocks Club deactivation
    const clubSubmitted = await createOrg({
      type: OrganisationType.CLUB,
      approvalUnitId: 'org_unit_a',
    });
    await createEventForOrg({
      clubId: clubSubmitted.id,
      approvalUnitId: 'org_unit_a',
      status: EventStatus.SUBMITTED,
      eventStart: new Date(now + 5 * day),
      eventEnd: new Date(now + 5 * day + 2 * hour),
    });
    const block2 = await api()
      .post(`/api/admin/organisations/${clubSubmitted.id}/deactivate`)
      .set('Origin', origin)
      .set('Cookie', adminCookie)
      .expect(409);
    expect(block2.body.blockers.map((b: { code: string }) => b.code)).toContain(
      'SUBMITTED_PROPOSAL',
    );

    // 3. Future Published Event (far in future, e.g. +90 days - no invented horizon)
    const clubFuture = await createOrg({
      type: OrganisationType.CLUB,
      approvalUnitId: 'org_unit_a',
    });
    await createEventForOrg({
      clubId: clubFuture.id,
      approvalUnitId: 'org_unit_a',
      status: EventStatus.PUBLISHED,
      eventStart: new Date(now + 90 * day),
      eventEnd: new Date(now + 90 * day + 2 * hour),
    });
    const block3 = await api()
      .post(`/api/admin/organisations/${clubFuture.id}/deactivate`)
      .set('Origin', origin)
      .set('Cookie', adminCookie)
      .expect(409);
    expect(block3.body.blockers.map((b: { code: string }) => b.code)).toContain(
      'FUTURE_PUBLISHED_EVENT',
    );

    // 4. Ongoing Published Event (started in past, ends in future)
    const clubOngoing = await createOrg({
      type: OrganisationType.CLUB,
      approvalUnitId: 'org_unit_a',
    });
    await createEventForOrg({
      clubId: clubOngoing.id,
      approvalUnitId: 'org_unit_a',
      status: EventStatus.PUBLISHED,
      eventStart: new Date(now - 2 * hour),
      eventEnd: new Date(now + 2 * hour),
    });
    const block4 = await api()
      .post(`/api/admin/organisations/${clubOngoing.id}/deactivate`)
      .set('Origin', origin)
      .set('Cookie', adminCookie)
      .expect(409);
    expect(block4.body.blockers.map((b: { code: string }) => b.code)).toContain(
      'ONGOING_PUBLISHED_EVENT',
    );

    // 5. Unreleased Allocation (on an already ended event so only allocation blocks)
    const clubAlloc = await createOrg({
      type: OrganisationType.CLUB,
      approvalUnitId: 'org_unit_a',
    });
    const evtAlloc = await createEventForOrg({
      clubId: clubAlloc.id,
      approvalUnitId: 'org_unit_a',
      status: EventStatus.PUBLISHED,
      eventStart: new Date(now - 10 * day),
      eventEnd: new Date(now - 9 * day),
    });
    const ttAlloc = await prisma.ticketType.create({
      data: {
        id: `tt_f01_103_${randomUUID().slice(0, 8)}`,
        eventId: evtAlloc.id,
        name: 'Standard',
        priceVnd: 50_000,
        quantity: 5,
        perAccountLimit: 2,
        salesStart: new Date(now - 15 * day),
        salesEnd: new Date(now - 11 * day),
      },
    });
    createdTicketTypeIds.push(ttAlloc.id);
    const resAlloc = await prisma.reservation.create({
      data: {
        id: `res_f01_103_${randomUUID().slice(0, 8)}`,
        attendeeId: attendee.id,
        ticketTypeId: ttAlloc.id,
        status: ReservationStatus.HOLDING,
        priceVnd: 50_000,
        requestCode: `req_${randomUUID().slice(0, 8)}`,
        expiresAt: new Date(now + 10 * 60_000),
      },
    });
    createdReservationIds.push(resAlloc.id);
    const alloc = await prisma.allocation.create({
      data: {
        id: `alloc_f01_103_${randomUUID().slice(0, 8)}`,
        ticketTypeId: ttAlloc.id,
        reservationId: resAlloc.id,
      },
    });
    createdAllocationIds.push(alloc.id);

    const block5 = await api()
      .post(`/api/admin/organisations/${clubAlloc.id}/deactivate`)
      .set('Origin', origin)
      .set('Cookie', adminCookie)
      .expect(409);
    expect(block5.body.blockers.map((b: { code: string }) => b.code)).toContain(
      'UNRELEASED_ALLOCATION',
    );

    // 6. Unresolved Payment Exception (on an ended event with released allocation)
    const clubPex = await createOrg({
      type: OrganisationType.CLUB,
      approvalUnitId: 'org_unit_a',
    });
    const evtPex = await createEventForOrg({
      clubId: clubPex.id,
      approvalUnitId: 'org_unit_a',
      status: EventStatus.PUBLISHED,
      eventStart: new Date(now - 10 * day),
      eventEnd: new Date(now - 9 * day),
    });
    const ttPex = await prisma.ticketType.create({
      data: {
        id: `tt_f01_103_${randomUUID().slice(0, 8)}`,
        eventId: evtPex.id,
        name: 'Standard',
        priceVnd: 50_000,
        quantity: 5,
        perAccountLimit: 2,
        salesStart: new Date(now - 15 * day),
        salesEnd: new Date(now - 11 * day),
      },
    });
    createdTicketTypeIds.push(ttPex.id);
    const resPex = await prisma.reservation.create({
      data: {
        id: `res_f01_103_${randomUUID().slice(0, 8)}`,
        attendeeId: attendee.id,
        ticketTypeId: ttPex.id,
        status: ReservationStatus.EXPIRED,
        priceVnd: 50_000,
        requestCode: `req_${randomUUID().slice(0, 8)}`,
        createdAt: new Date(now - 12 * day),
        expiresAt: new Date(now - 12 * day + 15 * 60_000),
      },
    });
    createdReservationIds.push(resPex.id);
    const pex = await prisma.paymentException.create({
      data: {
        id: `pex_f01_103_${randomUUID().slice(0, 8)}`,
        reservationId: resPex.id,
        kind: PaymentExceptionKind.LATE_PAYMENT,
        status: PaymentExceptionStatus.OPEN,
      },
    });
    createdExceptionIds.push(pex.id);

    const block6 = await api()
      .post(`/api/admin/organisations/${clubPex.id}/deactivate`)
      .set('Origin', origin)
      .set('Cookie', adminCookie)
      .expect(409);
    expect(block6.body.blockers.map((b: { code: string }) => b.code)).toContain(
      'UNRESOLVED_PAYMENT_EXCEPTION',
    );

    // None of the 6 blocked organisations changed status or wrote audit entries
    const blockedIds = [
      unitWithActiveClub.id,
      clubSubmitted.id,
      clubFuture.id,
      clubOngoing.id,
      clubAlloc.id,
      clubPex.id,
    ];
    expect(
      await prisma.organisation.count({
        where: { id: { in: blockedIds }, status: OrganisationStatus.ACTIVE },
      }),
    ).toBe(6);
    expect(
      await prisma.auditLog.count({
        where: { targetId: { in: blockedIds } },
      }),
    ).toBe(0);

    // The confirming receipt is immutable. Run both transitions in a rollback-only
    // transaction, including the service queries and audit write.
    const rollback = new Error('Rollback paid BR-10 fixture');
    await expect(
      prisma.$transaction(async (tx) => {
        const service = new AdministratorManagementService(
          {
            $transaction: (work: (client: typeof tx) => Promise<unknown>) =>
              work(tx),
          } as unknown as PrismaService,
          app.get(AuditService),
          app.get(ClockService),
        );
        const actor = {
          id: admin.id,
          displayName: 'Administrator',
          roles: [{ role: Role.ADMINISTRATOR, scopeType: null, scopeId: null }],
        };
        // A confirmed payment still needs fulfilment until the allocation is released.
        const receipt = await tx.paymentReceipt.create({
          data: {
            reservationId: resAlloc.id,
            providerReference: randomUUID(),
            amountVnd: resAlloc.priceVnd,
            currency: 'VND',
          },
        });
        await tx.reservation.update({
          where: { id: resAlloc.id },
          data: {
            status: ReservationStatus.CONFIRMED,
            confirmingPaymentReceiptId: receipt.id,
          },
        });
        await expect(
          service.deactivateOrganisation(actor, clubAlloc.id),
        ).rejects.toMatchObject({
          status: 409,
          response: {
            blockers: [
              expect.objectContaining({ code: 'UNRELEASED_ALLOCATION' }),
            ],
          },
        });
        await tx.paymentException.create({
          data: {
            reservationId: resAlloc.id,
            paymentReceiptId: receipt.id,
            kind: PaymentExceptionKind.ISSUANCE_FAILURE,
            status: PaymentExceptionStatus.RESOLVED,
            resolvedAt: new Date(now),
          },
        });
        await tx.externalRefund.create({
          data: {
            paymentReceiptId: receipt.id,
            recordedById: admin.id,
            amountVnd: resAlloc.priceVnd,
            transferReference: randomUUID(),
            refundedAt: new Date(now),
            reason: 'Full refund before issuance',
            transferEvidence: 'fixture:refund',
            payerNotificationEvidence: 'fixture:notice',
          },
        });
        await tx.allocation.update({
          where: { id: alloc.id },
          data: { reservationId: null },
        });
        await expect(
          service.deactivateOrganisation(actor, clubAlloc.id),
        ).resolves.toMatchObject({
          status: OrganisationStatus.DISABLED,
        });
        expect(
          await tx.reservation.findUniqueOrThrow({
            where: { id: resAlloc.id },
          }),
        ).toMatchObject({
          status: ReservationStatus.CONFIRMED,
          confirmingPaymentReceiptId: receipt.id,
        });

        throw rollback;
      }),
    ).rejects.toBe(rollback);

    const deactivate = (id: string) =>
      api()
        .post(`/api/admin/organisations/${id}/deactivate`)
        .set('Origin', origin)
        .set('Cookie', adminCookie);
    // Issued tickets still retain their allocation after the event ends.
    const clubIssued = await createOrg({
      type: OrganisationType.CLUB,
      approvalUnitId: 'org_unit_a',
    });
    const evtEnded = await createEventForOrg({
      clubId: clubIssued.id,
      approvalUnitId: 'org_unit_a',
      status: EventStatus.PUBLISHED,
      eventStart: new Date(now - 10 * day),
      eventEnd: new Date(now - 9 * day),
    });
    const ttEnded = await prisma.ticketType.create({
      data: {
        id: `tt_f01_103_${randomUUID().slice(0, 8)}`,
        eventId: evtEnded.id,
        name: 'Free',
        priceVnd: 0,
        quantity: 5,
        perAccountLimit: 1,
        salesStart: new Date(now - 15 * day),
        salesEnd: new Date(now - 11 * day),
      },
    });
    createdTicketTypeIds.push(ttEnded.id);
    const resIssued = await prisma.reservation.create({
      data: {
        id: `res_f01_103_${randomUUID().slice(0, 8)}`,
        attendeeId: attendee.id,
        ticketTypeId: ttEnded.id,
        status: ReservationStatus.ISSUED,
        priceVnd: 0,
        requestCode: `req_${randomUUID().slice(0, 8)}`,
      },
    });
    createdReservationIds.push(resIssued.id);
    const allocIssued = await prisma.allocation.create({
      data: {
        id: `alloc_f01_103_${randomUUID().slice(0, 8)}`,
        ticketTypeId: ttEnded.id,
        reservationId: resIssued.id,
      },
    });
    createdAllocationIds.push(allocIssued.id);
    // Only a real Ticket proves issuance has completed.
    const incomplete = await deactivate(clubIssued.id).expect(409);
    expect(incomplete.body.blockers).toEqual([
      expect.objectContaining({ code: 'UNRELEASED_ALLOCATION' }),
    ]);
    const ticketIssued = await prisma.ticket.create({
      data: {
        id: `tkt_f01_103_${randomUUID().slice(0, 8)}`,
        reservationId: resIssued.id,
      },
    });
    createdTicketIds.push(ticketIssued.id);
    const pexResolved = await prisma.paymentException.create({
      data: {
        id: `pex_f01_103_${randomUUID().slice(0, 8)}`,
        reservationId: resIssued.id,
        kind: PaymentExceptionKind.ISSUANCE_FAILURE,
        status: PaymentExceptionStatus.RESOLVED,
        resolvedAt: new Date(now - 10 * day),
      },
    });
    createdExceptionIds.push(pexResolved.id);

    // A separate open exception still blocks even with a historical ticket.
    const openException = await prisma.paymentException.create({
      data: {
        reservationId: resIssued.id,
        kind: PaymentExceptionKind.EXTRA_TRANSFER,
        status: PaymentExceptionStatus.OPEN,
      },
    });
    createdExceptionIds.push(openException.id);
    const disputed = await deactivate(clubIssued.id).expect(409);
    expect(disputed.body.blockers).toEqual([
      expect.objectContaining({ code: 'UNRESOLVED_PAYMENT_EXCEPTION' }),
    ]);
    await prisma.paymentException.update({
      where: { id: openException.id },
      data: { status: PaymentExceptionStatus.RESOLVED, resolvedAt: new Date() },
    });

    const issuedResult = await deactivate(clubIssued.id).expect(200);
    expect(issuedResult.body.status).toBe(OrganisationStatus.DISABLED);
    expect(
      await prisma.auditLog.count({
        where: {
          actorId: admin.id,
          targetId: clubIssued.id,
          action: 'ORGANISATION_DEACTIVATED',
          result: 'SUCCESS',
        },
      }),
    ).toBe(1);
    expect(
      await prisma.reservation.findUniqueOrThrow({
        where: { id: resIssued.id },
        include: { ticket: true, allocation: true },
      }),
    ).toEqual({ ...resIssued, ticket: ticketIssued, allocation: allocIssued });

    const clubClean = await createOrg({
      type: OrganisationType.CLUB,
      approvalUnitId: 'org_unit_a',
    });
    await createEventForOrg({
      clubId: clubClean.id,
      approvalUnitId: 'org_unit_a',
      status: EventStatus.PUBLISHED,
      eventStart: new Date(now - 10 * day),
      eventEnd: new Date(now - 9 * day),
    });
    const deactivated = await api()
      .post(`/api/admin/organisations/${clubClean.id}/deactivate`)
      .set('Origin', origin)
      .set('Cookie', adminCookie)
      .expect(200);
    expect(deactivated.body.status).toBe(OrganisationStatus.DISABLED);

    // Repeating deactivation returns 409
    await api()
      .post(`/api/admin/organisations/${clubClean.id}/deactivate`)
      .set('Origin', origin)
      .set('Cookie', adminCookie)
      .expect(409);

    const deactivationAudits = await prisma.auditLog.findMany({
      where: {
        actorId: admin.id,
        targetId: clubClean.id,
        action: 'ORGANISATION_DEACTIVATED',
      },
    });
    expect(deactivationAudits).toHaveLength(1);
    expect(deactivationAudits[0]).toMatchObject({
      targetType: 'Organisation',
      scopeType: ScopeType.CLUB,
      scopeId: clubClean.id,
      result: 'SUCCESS',
    });

    // Approval Unit with only DISABLED Club can also be deactivated
    const unitOnlyDisabledClub = await createOrg({
      type: OrganisationType.APPROVAL_UNIT,
    });
    await createOrg({
      type: OrganisationType.CLUB,
      approvalUnitId: unitOnlyDisabledClub.id,
      status: OrganisationStatus.DISABLED,
    });
    await api()
      .post(`/api/admin/organisations/${unitOnlyDisabledClub.id}/deactivate`)
      .set('Origin', origin)
      .set('Cookie', adminCookie)
      .expect(200);
  });

  it('Locks/unlocks non-Admin accounts, invalidates pre-lock sessions permanently even after unlock, and rejects locking Admin (FR-F01-04/09/12, TC-F01-14/15)', async () => {
    const admin = await createRegularUser({
      roles: [{ role: Role.ADMINISTRATOR }],
    });
    const otherAdmin = await createRegularUser({
      roles: [{ role: Role.ADMINISTRATOR }],
    });
    const target = await createRegularUser({
      roles: [
        { role: Role.ATTENDEE },
        {
          role: Role.ORGANISER,
          scopeType: ScopeType.CLUB,
          scopeId: 'org_club_a',
        },
        {
          role: Role.ORGANISER,
          scopeType: ScopeType.CLUB,
          scopeId: 'org_club_b',
        },
      ],
    });

    const adminCookie = await cookieForUser(admin.id);
    const preLockCookie = await cookieForUser(target.id);

    // Baseline: target session accesses protected route & both clubs
    await api()
      .get('/api/f01-103-probe/protected')
      .set('Cookie', preLockCookie)
      .expect(200);
    await api()
      .get('/api/f01-103-probe/clubs/org_club_a')
      .set('Cookie', preLockCookie)
      .expect(200);
    await api()
      .get('/api/f01-103-probe/clubs/org_club_b')
      .set('Cookie', preLockCookie)
      .expect(200);

    const draftFor = (suffix: 'a' | 'b') =>
      createEventForOrg({
        clubId: `org_club_${suffix}`,
        approvalUnitId: `org_unit_${suffix}`,
        status: EventStatus.DRAFT,
        eventStart: new Date(Date.now() + 86400000),
        eventEnd: new Date(Date.now() + 90000000),
      });
    const draftA = await draftFor('a');
    const draftB = await draftFor('b');
    await api()
      .get(`/api/proposals/${draftA.id}`)
      .set('Cookie', preLockCookie)
      .expect(200);

    // Revoking Club A role immediately drops Club A (403) while preserving Club B (200)
    await api()
      .delete(`/api/admin/role-assignments/${target.assignmentIds[1]}`)
      .set('Origin', origin)
      .set('Cookie', adminCookie)
      .expect(200);
    await api()
      .get('/api/f01-103-probe/clubs/org_club_a')
      .set('Cookie', preLockCookie)
      .expect(403);
    await api()
      .get('/api/f01-103-probe/clubs/org_club_b')
      .set('Cookie', preLockCookie)
      .expect(200);

    await api()
      .patch(`/api/proposals/${draftA.id}`)
      .set('Origin', origin)
      .set('Cookie', preLockCookie)
      .send({ title: 'Denied change' })
      .expect(403);
    expect(
      (await prisma.event.findUniqueOrThrow({ where: { id: draftA.id } }))
        .title,
    ).toBe(draftA.title);
    const retained = await api()
      .get(`/api/proposals/${draftB.id}`)
      .set('Cookie', preLockCookie)
      .expect(200);
    expect(retained.body.title).toBe(draftB.title);

    // Attempting to lock an Administrator is rejected with no state change or audit
    await api()
      .post(`/api/admin/accounts/${otherAdmin.id}/lock`)
      .set('Origin', origin)
      .set('Cookie', adminCookie)
      .expect(400);
    expect(
      (await prisma.user.findUniqueOrThrow({ where: { id: otherAdmin.id } }))
        .status,
    ).toBe(UserStatus.ACTIVE);
    expect(
      await prisma.auditLog.count({ where: { targetId: otherAdmin.id } }),
    ).toBe(0);

    // Lock regular user
    const lockRes = await api()
      .post(`/api/admin/accounts/${target.id}/lock`)
      .set('Origin', origin)
      .set('Cookie', adminCookie)
      .expect(200);
    expect(lockRes.body.status).toBe(UserStatus.LOCKED);
    expect(lockRes.body.revokedSessions).toBeGreaterThanOrEqual(1);

    // Pre-lock cookie is rejected immediately (401)
    await api()
      .get('/api/f01-103-probe/protected')
      .set('Cookie', preLockCookie)
      .expect(401);

    // New session creation fails while locked
    await expect(sessions.createSession(target.id)).rejects.toThrow();

    // Unlock regular user
    const unlockRes = await api()
      .post(`/api/admin/accounts/${target.id}/unlock`)
      .set('Origin', origin)
      .set('Cookie', adminCookie)
      .expect(200);
    expect(unlockRes.body.status).toBe(UserStatus.ACTIVE);

    // CRITICAL (TC-F01-15): pre-lock cookie STILL fails with 401 BEFORE any new sign-in
    await api()
      .get('/api/f01-103-probe/protected')
      .set('Cookie', preLockCookie)
      .expect(401);
    await api().get('/api/auth/me').set('Cookie', preLockCookie).expect(401);

    // Fresh sign-in succeeds and accesses remaining Club B role
    const freshCookie = await cookieForUser(target.id);
    await api()
      .get('/api/f01-103-probe/protected')
      .set('Cookie', freshCookie)
      .expect(200);
    await api()
      .get('/api/f01-103-probe/clubs/org_club_b')
      .set('Cookie', freshCookie)
      .expect(200);

    // Pre-lock cookie STILL fails with 401 AFTER fresh sign-in
    await api()
      .get('/api/f01-103-probe/protected')
      .set('Cookie', preLockCookie)
      .expect(401);

    // Verify ACCOUNT_LOCKED and ACCOUNT_UNLOCKED audit logs
    const audits = await prisma.auditLog.findMany({
      where: {
        actorId: admin.id,
        targetId: target.id,
        action: { in: ['ACCOUNT_LOCKED', 'ACCOUNT_UNLOCKED'] },
      },
      orderBy: { occurredAt: 'asc' },
    });
    expect(audits.map((a) => a.action)).toEqual([
      'ACCOUNT_LOCKED',
      'ACCOUNT_UNLOCKED',
    ]);
    expect(audits.every((a) => a.result === 'SUCCESS')).toBe(true);
  });

  it('Enforces Guest 401, non-Admin 403, Origin CSRF 403, and two-way Demo isolation', async () => {
    const admin = await createRegularUser({
      roles: [{ role: Role.ADMINISTRATOR }],
    });
    const organiser = await createRegularUser({
      roles: [
        {
          role: Role.ORGANISER,
          scopeType: ScopeType.CLUB,
          scopeId: 'org_club_a',
        },
      ],
    });
    const demoAdmin = await createDemoUser(6, [{ role: Role.ADMINISTRATOR }]);

    const adminCookie = await cookieForUser(admin.id);
    const orgCookie = await cookieForUser(organiser.id);

    // Guest -> 401
    await api().get('/api/admin/organisations').expect(401);
    await api().get('/api/admin/accounts').expect(401);
    await api().get('/api/admin/audit-logs').expect(401);

    // Non-Admin -> 403
    await api()
      .get('/api/admin/organisations')
      .set('Cookie', orgCookie)
      .expect(403);
    await api()
      .post('/api/admin/organisations')
      .set('Origin', origin)
      .set('Cookie', orgCookie)
      .send({
        code: 'forbidden_org',
        name: 'Forbidden',
        type: OrganisationType.APPROVAL_UNIT,
      })
      .expect(403);
    await api().get('/api/admin/accounts').set('Cookie', orgCookie).expect(403);
    await api()
      .post(`/api/admin/accounts/${admin.id}/lock`)
      .set('Origin', origin)
      .set('Cookie', orgCookie)
      .expect(403);
    await api()
      .get('/api/admin/audit-logs')
      .set('Cookie', orgCookie)
      .expect(403);

    // Missing or wrong Origin -> 403
    await api()
      .post('/api/admin/organisations')
      .set('Cookie', adminCookie)
      .send({
        code: 'no_origin_org',
        name: 'No Origin',
        type: OrganisationType.APPROVAL_UNIT,
      })
      .expect(403);
    await api()
      .post(`/api/admin/accounts/${organiser.id}/lock`)
      .set('Origin', 'https://evil.example')
      .set('Cookie', adminCookie)
      .expect(403);

    // Demo session (even with ADMINISTRATOR role) -> 403 on all admin routes
    await api()
      .get('/api/admin/organisations')
      .set('Cookie', demoAdmin.cookie)
      .expect(403);
    await api()
      .get('/api/admin/accounts')
      .set('Cookie', demoAdmin.cookie)
      .expect(403);
    await api()
      .get('/api/admin/audit-logs')
      .set('Cookie', demoAdmin.cookie)
      .expect(403);

    // Regular Admin cannot lock/unlock a demo user and demo user is excluded from list
    await api()
      .post(`/api/admin/accounts/${demoAdmin.id}/lock`)
      .set('Origin', origin)
      .set('Cookie', adminCookie)
      .expect(403);
    const accountsList = await api()
      .get('/api/admin/accounts')
      .set('Cookie', adminCookie)
      .expect(200);
    expect(
      accountsList.body.accounts.some(
        (acc: { id: string }) => acc.id === demoAdmin.id,
      ),
    ).toBe(false);

    // Demo actor audit entry is excluded from regular audit log list
    const demoAudit = await prisma.auditLog.create({
      data: {
        actorId: demoAdmin.id,
        action: 'DEMO_INTERNAL_ACTION',
        targetType: 'User',
        targetId: demoAdmin.id,
        result: 'SUCCESS',
        occurredAt: new Date(Date.now() + 10 * 3_600_000),
      },
    });
    createdAuditIds.push(demoAudit.id);

    const auditPage = await api()
      .get('/api/admin/audit-logs?page=1&pageSize=20')
      .set('Cookie', adminCookie)
      .expect(200);
    expect(
      auditPage.body.items.some(
        (entry: { id: string }) => entry.id === demoAudit.id,
      ),
    ).toBe(false);
  });

  it('Returns immutable newest-first Audit Entries with pagination BVA and denies mutations (FR-F01-11, TC-F01-22)', async () => {
    const admin = await createRegularUser({
      roles: [{ role: Role.ADMINISTRATOR }],
    });
    const adminCookie = await cookieForUser(admin.id);

    // Insert 5 distinct future-timestamped entries so they appear cleanly at the top of page 1..3 (pageSize=2)
    const baseMs = Date.now() + 365 * 24 * 3_600_000;
    const insertedIds: string[] = [];
    for (let i = 0; i < 5; i += 1) {
      const entry = await prisma.auditLog.create({
        data: {
          actorId: admin.id,
          action: `TC_F01_22_EVENT_${i}`,
          targetType: 'User',
          targetId: admin.id,
          result: 'SUCCESS',
          occurredAt: new Date(baseMs + i * 60_000),
        },
      });
      createdAuditIds.push(entry.id);
      insertedIds.push(entry.id);
    }

    const page1 = await api()
      .get('/api/admin/audit-logs?page=1&pageSize=2')
      .set('Cookie', adminCookie)
      .expect(200);
    expect(page1.body.items).toHaveLength(2);
    expect(page1.body.items[0].id).toBe(insertedIds[4]);
    expect(page1.body.items[1].id).toBe(insertedIds[3]);
    expect(page1.body.hasPreviousPage).toBe(false);
    expect(page1.body.hasNextPage).toBe(true);

    const page2 = await api()
      .get('/api/admin/audit-logs?page=2&pageSize=2')
      .set('Cookie', adminCookie)
      .expect(200);
    expect(page2.body.items).toHaveLength(2);
    expect(page2.body.items[0].id).toBe(insertedIds[2]);
    expect(page2.body.items[1].id).toBe(insertedIds[1]);

    const lastPageNum = page1.body.totalPages as number;
    await api()
      .get(`/api/admin/audit-logs?page=${lastPageNum}&pageSize=2`)
      .set('Cookie', adminCookie)
      .expect(200);

    for (const key of ['page', 'pageSize']) {
      await api()
        .get(`/api/admin/audit-logs?${key}=1&${key}=2`)
        .set('Cookie', adminCookie)
        .expect(400);
    }
    // Boundary invalid pages: 0, -1, last + 1
    await api()
      .get('/api/admin/audit-logs?page=0&pageSize=2')
      .set('Cookie', adminCookie)
      .expect(400);
    await api()
      .get('/api/admin/audit-logs?page=-1&pageSize=2')
      .set('Cookie', adminCookie)
      .expect(400);
    await api()
      .get(`/api/admin/audit-logs?page=${lastPageNum + 1}&pageSize=2`)
      .set('Cookie', adminCookie)
      .expect(400);

    // Immutability: PATCH / PUT / DELETE are rejected and DB row stays intact
    const targetAuditId = insertedIds[4];
    await api()
      .patch(`/api/admin/audit-logs/${targetAuditId}`)
      .set('Origin', origin)
      .set('Cookie', adminCookie)
      .send({ action: 'TAMPERED' })
      .expect(404);
    await api()
      .delete(`/api/admin/audit-logs/${targetAuditId}`)
      .set('Origin', origin)
      .set('Cookie', adminCookie)
      .expect(404);

    const unchanged = await prisma.auditLog.findUniqueOrThrow({
      where: { id: targetAuditId },
    });
    expect(unchanged.action).toBe('TC_F01_22_EVENT_4');
  });

  it.each(['business', 'audit_logs'])(
    'Rolls back organisation deactivation and account lock/unlock on %s write failure (BR-11, TC-F01-25)',
    async (mode) => {
      const admin = await createRegularUser({
        roles: [{ role: Role.ADMINISTRATOR }],
      });
      const targetUser = await createRegularUser({
        roles: [{ role: Role.ATTENDEE }],
      });
      const targetOrg = await createOrg({
        type: OrganisationType.CLUB,
        approvalUnitId: 'org_unit_a',
      });

      const adminCookie = await cookieForUser(admin.id);
      const userCookie = await cookieForUser(targetUser.id);

      const fnName = `f01_103_fault_${randomUUID().replace(/-/g, '')}`;
      const trigName = `trg_${fnName}`;

      const installTrigger = async (
        table: 'organisations' | 'users' | 'audit_logs',
        condition: string,
      ) => {
        const triggerEvent =
          table === 'audit_logs' ? 'INSERT' : 'INSERT OR UPDATE';
        await prisma.$executeRawUnsafe(`
          CREATE OR REPLACE FUNCTION "${fnName}"() RETURNS trigger LANGUAGE plpgsql AS $$
          BEGIN
            IF ${condition} THEN
              RAISE EXCEPTION 'Simulated F01 #103 write failure';
            END IF;
            RETURN NEW;
          END;
          $$;
        `);
        await prisma.$executeRawUnsafe(
          `DROP TRIGGER IF EXISTS "${trigName}" ON "${table}";`,
        );
        await prisma.$executeRawUnsafe(`
          CREATE TRIGGER "${trigName}"
          BEFORE ${triggerEvent} ON "${table}"
          FOR EACH ROW EXECUTE FUNCTION "${fnName}"();
        `);
      };

      const removeTrigger = async (
        table: 'organisations' | 'users' | 'audit_logs',
      ) => {
        await prisma.$executeRawUnsafe(
          `DROP TRIGGER IF EXISTS "${trigName}" ON "${table}";`,
        );
        await prisma.$executeRawUnsafe(
          `DROP FUNCTION IF EXISTS "${fnName}"();`,
        );
      };

      try {
        // 1. Organisation deactivation rollback
        const orgTable = mode === 'audit_logs' ? 'audit_logs' : 'organisations';
        const orgCond =
          mode === 'audit_logs'
            ? `NEW.action = 'ORGANISATION_DEACTIVATED' AND NEW.target_id = '${targetOrg.id}'`
            : `NEW.id = '${targetOrg.id}'`;
        await installTrigger(orgTable, orgCond);

        await api()
          .post(`/api/admin/organisations/${targetOrg.id}/deactivate`)
          .set('Origin', origin)
          .set('Cookie', adminCookie)
          .expect(500);
        expect(
          (
            await prisma.organisation.findUniqueOrThrow({
              where: { id: targetOrg.id },
            })
          ).status,
        ).toBe(OrganisationStatus.ACTIVE);
        expect(
          await prisma.auditLog.count({
            where: {
              targetId: targetOrg.id,
              action: 'ORGANISATION_DEACTIVATED',
            },
          }),
        ).toBe(0);
        await removeTrigger(orgTable);

        // Succeeds once fault removed
        await api()
          .post(`/api/admin/organisations/${targetOrg.id}/deactivate`)
          .set('Origin', origin)
          .set('Cookie', adminCookie)
          .expect(200);
        expect(
          await prisma.auditLog.count({
            where: {
              targetId: targetOrg.id,
              action: 'ORGANISATION_DEACTIVATED',
            },
          }),
        ).toBe(1);

        // 2. Account lock rollback (both status AND session revocation roll back!)
        const userTable = mode === 'audit_logs' ? 'audit_logs' : 'users';
        const lockCond =
          mode === 'audit_logs'
            ? `NEW.action = 'ACCOUNT_LOCKED' AND NEW.target_id = '${targetUser.id}'`
            : `NEW.id = '${targetUser.id}' AND NEW.status = 'LOCKED'`;
        await installTrigger(userTable, lockCond);

        await api()
          .post(`/api/admin/accounts/${targetUser.id}/lock`)
          .set('Origin', origin)
          .set('Cookie', adminCookie)
          .expect(500);
        expect(
          (
            await prisma.user.findUniqueOrThrow({
              where: { id: targetUser.id },
            })
          ).status,
        ).toBe(UserStatus.ACTIVE);
        expect(
          await prisma.session.count({
            where: { userId: targetUser.id, revokedAt: null },
          }),
        ).toBeGreaterThanOrEqual(1);
        expect(
          await prisma.auditLog.count({
            where: { targetId: targetUser.id, action: 'ACCOUNT_LOCKED' },
          }),
        ).toBe(0);
        // Existing user session still works because lock rolled back
        await api()
          .get('/api/f01-103-probe/protected')
          .set('Cookie', userCookie)
          .expect(200);
        await removeTrigger(userTable);

        // Lock succeeds once fault removed
        await api()
          .post(`/api/admin/accounts/${targetUser.id}/lock`)
          .set('Origin', origin)
          .set('Cookie', adminCookie)
          .expect(200);
        expect(
          await prisma.auditLog.count({
            where: { targetId: targetUser.id, action: 'ACCOUNT_LOCKED' },
          }),
        ).toBe(1);

        // 3. Account unlock rollback
        const unlockCond =
          mode === 'audit_logs'
            ? `NEW.action = 'ACCOUNT_UNLOCKED' AND NEW.target_id = '${targetUser.id}'`
            : `NEW.id = '${targetUser.id}' AND NEW.status = 'ACTIVE'`;
        await installTrigger(userTable, unlockCond);

        await api()
          .post(`/api/admin/accounts/${targetUser.id}/unlock`)
          .set('Origin', origin)
          .set('Cookie', adminCookie)
          .expect(500);
        expect(
          (
            await prisma.user.findUniqueOrThrow({
              where: { id: targetUser.id },
            })
          ).status,
        ).toBe(UserStatus.LOCKED);
        expect(
          await prisma.auditLog.count({
            where: { targetId: targetUser.id, action: 'ACCOUNT_UNLOCKED' },
          }),
        ).toBe(0);
        await removeTrigger(userTable);

        // Unlock succeeds once fault removed
        await api()
          .post(`/api/admin/accounts/${targetUser.id}/unlock`)
          .set('Origin', origin)
          .set('Cookie', adminCookie)
          .expect(200);
        expect(
          await prisma.auditLog.count({
            where: { targetId: targetUser.id, action: 'ACCOUNT_UNLOCKED' },
          }),
        ).toBe(1);
      } finally {
        await removeTrigger('organisations');
        await removeTrigger('users');
        await removeTrigger('audit_logs');
      }
    },
  );

  it('Cross-checks public Catalogue with F02: only Published events visible for Guest and signed-in users, Draft hidden (FR-F01-05, TC-F01-21)', async () => {
    const attendee = await createRegularUser({
      roles: [{ role: Role.ATTENDEE }],
    });
    const attendeeCookie = await cookieForUser(attendee.id);
    const now = Date.now();
    const day = 24 * 3_600_000;

    const draftEvt = await createEventForOrg({
      clubId: 'org_club_a',
      approvalUnitId: 'org_unit_a',
      status: EventStatus.DRAFT,
      eventStart: new Date(now + 4 * day),
      eventEnd: new Date(now + 4 * day + 7_200_000),
      title: 'Private Draft Title Should Not Leak',
    });
    const submittedEvt = await createEventForOrg({
      clubId: 'org_club_a',
      approvalUnitId: 'org_unit_a',
      status: EventStatus.SUBMITTED,
      eventStart: new Date(now + 4 * day),
      eventEnd: new Date(now + 4 * day + 7_200_000),
      title: 'Private Submitted Title Should Not Leak',
    });
    const publishedEvt = await createEventForOrg({
      clubId: 'org_club_a',
      approvalUnitId: 'org_unit_a',
      status: EventStatus.PUBLISHED,
      eventStart: new Date(now + 4 * day),
      eventEnd: new Date(now + 4 * day + 7_200_000),
      title: 'Public Published Event F01 Check',
    });

    for (const cookie of [undefined, attendeeCookie]) {
      const listReq = api().get('/api/events');
      if (cookie) listReq.set('Cookie', cookie);
      const listRes = await listReq.expect(200);
      const items = listRes.body as { id: string; status: string }[];

      expect(items.every((e) => e.status === EventStatus.PUBLISHED)).toBe(true);
      expect(items.some((e) => e.id === publishedEvt.id)).toBe(true);
      expect(items.some((e) => e.id === draftEvt.id)).toBe(false);
      expect(items.some((e) => e.id === submittedEvt.id)).toBe(false);

      const detailReq = api().get(`/api/events/${publishedEvt.id}`);
      if (cookie) detailReq.set('Cookie', cookie);
      const detailRes = await detailReq.expect(200);
      expect(detailRes.body).toMatchObject({
        id: publishedEvt.id,
        title: 'Public Published Event F01 Check',
        status: EventStatus.PUBLISHED,
      });
      // Private approval/creator metadata must not leak
      expect(detailRes.body.reviewRounds).toBeUndefined();
      expect(detailRes.body.createdBy).toBeUndefined();
      expect(detailRes.body.approvalUnit).toBeUndefined();

      // Direct public links to Draft or Submitted return 404 without leaking title
      for (const hidden of [draftEvt, submittedEvt]) {
        const hiddenReq = api().get(`/api/events/${hidden.id}`);
        if (cookie) hiddenReq.set('Cookie', cookie);
        const hiddenRes = await hiddenReq.expect(404);
        expect(JSON.stringify(hiddenRes.body)).not.toContain(hidden.title);
      }
    }
  });
});
