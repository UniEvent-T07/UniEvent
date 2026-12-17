import { requireLocalDatabaseUrl } from '../prisma/local-database.js';
import { Controller, Get, type INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { randomUUID } from 'node:crypto';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import {
  EventStatus,
  OrganisationStatus,
  OrganisationType,
  Role,
  ScopeType,
  UserStatus,
} from '../generated/prisma/client.js';
import { AppModule } from '../src/app.module.js';
import { Roles, Scope } from '../src/auth/authorization.js';
import { SessionService } from '../src/auth/session.service.js';
import { configureApp } from '../src/configure-app.js';
import { PrismaService } from '../src/prisma.service.js';

@Controller('f01-102-probe')
class ScopeProbeController {
  @Get('clubs/:clubId')
  @Roles(Role.ORGANISER)
  @Scope({ type: ScopeType.CLUB, param: 'clubId' })
  clubScope() {
    return { ok: true };
  }

  @Get('units/:unitId')
  @Roles(Role.APPROVER)
  @Scope({ type: ScopeType.APPROVAL_UNIT, param: 'unitId' })
  unitScope() {
    return { ok: true };
  }

  @Get('events/:eventId/checker')
  @Roles(Role.CHECKER)
  @Scope({ type: ScopeType.EVENT, param: 'eventId' })
  checkerScope() {
    return { ok: true };
  }
}

describe('F01 #102 Role & Checker Assignments (e2e)', () => {
  let app: INestApplication<App>;
  let prisma: PrismaService;
  let sessions: SessionService;
  const origin = 'http://localhost:3000';
  const api = () => request(app.getHttpServer());

  const createdUserIds: string[] = [];
  const createdEventIds: string[] = [];
  const createdOrgIds: string[] = [];
  const createdAssignmentIds: string[] = [];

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
    const id = `usr_f01_102_${randomUUID().slice(0, 8)}`;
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
      createdAssignmentIds.push(created.id);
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
    const id = `usr_demo_102_${randomUUID().slice(0, 8)}`;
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
    const assignmentIds: string[] = [];
    for (const grant of roles) {
      const created = await prisma.roleAssignment.create({
        data: {
          userId: id,
          role: grant.role,
          scopeType: grant.scopeType ?? null,
          scopeId: grant.scopeId ?? null,
        },
      });
      assignmentIds.push(created.id);
      createdAssignmentIds.push(created.id);
    }
    const token = await sessions.createSession(id, undefined, supabaseId);
    return { id, cookie: `unievent_session=${token}`, assignmentIds };
  }

  beforeAll(async () => {
    // These tests install temporary triggers and must never touch a shared database.
    requireLocalDatabaseUrl(process.env.DATABASE_URL);
    vi.stubEnv('WEB_ORIGIN', origin);
    const module = await Test.createTestingModule({
      imports: [AppModule],
      controllers: [ScopeProbeController],
    }).compile();
    app = module.createNestApplication();
    configureApp(app);
    await app.init();
    prisma = app.get(PrismaService);
    sessions = app.get(SessionService);
  });

  afterEach(async () => {
    if (createdUserIds.length > 0) {
      await prisma.auditLog.deleteMany({
        where: {
          OR: [
            { actorId: { in: createdUserIds } },
            { targetId: { in: createdUserIds } },
          ],
        },
      });
    }
    if (createdEventIds.length > 0) {
      await prisma.auditLog.deleteMany({
        where: { scopeId: { in: createdEventIds } },
      });
      await prisma.roleAssignment.deleteMany({
        where: { scopeId: { in: createdEventIds } },
      });
      await prisma.event.deleteMany({
        where: { id: { in: createdEventIds } },
      });
      createdEventIds.length = 0;
    }
    if (createdAssignmentIds.length > 0) {
      await prisma.roleAssignment.deleteMany({
        where: { id: { in: createdAssignmentIds } },
      });
      createdAssignmentIds.length = 0;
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

  it('Admin grants and revokes Organiser per active Club and Approver per active Unit, preserves independent roles, and removes revoked role on existing session (FR-F01-04/08/12, TC-F01-11/12/14)', async () => {
    const admin = await createRegularUser({
      roles: [{ role: Role.ADMINISTRATOR }],
    });
    const target = await createRegularUser({
      roles: [{ role: Role.ATTENDEE }],
    });
    const adminCookie = await cookieForUser(admin.id);
    const targetCookie = await cookieForUser(target.id);

    // Baseline: target has neither Organiser nor Approver
    await api()
      .get('/api/f01-102-probe/clubs/org_club_a')
      .set('Cookie', targetCookie)
      .expect(403);
    await api()
      .get('/api/f01-102-probe/units/org_unit_a')
      .set('Cookie', targetCookie)
      .expect(403);

    // Grant Organiser on active org_club_a
    const grantOrgA = await api()
      .post('/api/admin/role-assignments')
      .set('Origin', origin)
      .set('Cookie', adminCookie)
      .send({
        userId: target.id,
        role: Role.ORGANISER,
        scopeId: 'org_club_a',
      })
      .expect(201);
    expect(grantOrgA.body).toMatchObject({
      userId: target.id,
      role: Role.ORGANISER,
      scopeType: ScopeType.CLUB,
      scopeId: 'org_club_a',
    });

    // Grant independent Organiser on org_club_b and Approver on org_unit_a
    const grantOrgB = await api()
      .post('/api/admin/role-assignments')
      .set('Origin', origin)
      .set('Cookie', adminCookie)
      .send({
        userId: target.id,
        role: Role.ORGANISER,
        scopeId: 'org_club_b',
      })
      .expect(201);

    const grantUnitA = await api()
      .post('/api/admin/role-assignments')
      .set('Origin', origin)
      .set('Cookie', adminCookie)
      .send({
        userId: target.id,
        role: Role.APPROVER,
        scopeId: 'org_unit_a',
      })
      .expect(201);

    // Duplicate grant is rejected with 409 and writes no extra audit
    const auditBeforeDup = await prisma.auditLog.count({
      where: { targetId: target.id },
    });
    await api()
      .post('/api/admin/role-assignments')
      .set('Origin', origin)
      .set('Cookie', adminCookie)
      .send({
        userId: target.id,
        role: Role.ORGANISER,
        scopeId: 'org_club_a',
      })
      .expect(409);
    expect(
      await prisma.auditLog.count({ where: { targetId: target.id } }),
    ).toBe(auditBeforeDup);

    // Existing target session immediately gains all three scopes without re-login
    await api()
      .get('/api/f01-102-probe/clubs/org_club_a')
      .set('Cookie', targetCookie)
      .expect(200);
    await api()
      .get('/api/f01-102-probe/clubs/org_club_b')
      .set('Cookie', targetCookie)
      .expect(200);
    await api()
      .get('/api/f01-102-probe/units/org_unit_a')
      .set('Cookie', targetCookie)
      .expect(200);
    await api()
      .get('/api/f01-102-probe/units/org_unit_b')
      .set('Cookie', targetCookie)
      .expect(403);

    // Revoke ONLY Organiser org_club_a
    await api()
      .delete(`/api/admin/role-assignments/${grantOrgA.body.id}`)
      .set('Origin', origin)
      .set('Cookie', adminCookie)
      .expect(200);

    // Existing session immediately loses org_club_a while keeping org_club_b and org_unit_a
    await api()
      .get('/api/f01-102-probe/clubs/org_club_a')
      .set('Cookie', targetCookie)
      .expect(403);
    await api()
      .get('/api/f01-102-probe/clubs/org_club_b')
      .set('Cookie', targetCookie)
      .expect(200);
    await api()
      .get('/api/f01-102-probe/units/org_unit_a')
      .set('Cookie', targetCookie)
      .expect(200);
    const meRes = await api()
      .get('/api/auth/me')
      .set('Cookie', targetCookie)
      .expect(200);
    expect(meRes.body.roles).toEqual(
      expect.arrayContaining([
        { role: Role.ATTENDEE, scopeType: null, scopeId: null },
        {
          role: Role.ORGANISER,
          scopeType: ScopeType.CLUB,
          scopeId: 'org_club_b',
        },
        {
          role: Role.APPROVER,
          scopeType: ScopeType.APPROVAL_UNIT,
          scopeId: 'org_unit_a',
        },
      ]),
    );
    expect(meRes.body.roles).not.toEqual(
      expect.arrayContaining([
        {
          role: Role.ORGANISER,
          scopeType: ScopeType.CLUB,
          scopeId: 'org_club_a',
        },
      ]),
    );

    // Revoke Approver org_unit_a as well; org_club_b remains intact
    await api()
      .delete(`/api/admin/role-assignments/${grantUnitA.body.id}`)
      .set('Origin', origin)
      .set('Cookie', adminCookie)
      .expect(200);
    await api()
      .get('/api/f01-102-probe/units/org_unit_a')
      .set('Cookie', targetCookie)
      .expect(403);
    await api()
      .get('/api/f01-102-probe/clubs/org_club_b')
      .set('Cookie', targetCookie)
      .expect(200);

    // Double revoke fails with 409
    await api()
      .delete(`/api/admin/role-assignments/${grantOrgA.body.id}`)
      .set('Origin', origin)
      .set('Cookie', adminCookie)
      .expect(409);

    // Verify AuditLog entries
    const logs = await prisma.auditLog.findMany({
      where: { actorId: admin.id, targetId: target.id },
      orderBy: { occurredAt: 'asc' },
    });
    expect(
      logs.map((l) => [l.action, l.scopeType, l.scopeId, l.result]),
    ).toEqual([
      ['ROLE_ORGANISER_GRANTED', ScopeType.CLUB, 'org_club_a', 'SUCCESS'],
      ['ROLE_ORGANISER_GRANTED', ScopeType.CLUB, 'org_club_b', 'SUCCESS'],
      [
        'ROLE_APPROVER_GRANTED',
        ScopeType.APPROVAL_UNIT,
        'org_unit_a',
        'SUCCESS',
      ],
      ['ROLE_ORGANISER_REVOKED', ScopeType.CLUB, 'org_club_a', 'SUCCESS'],
      [
        'ROLE_APPROVER_REVOKED',
        ScopeType.APPROVAL_UNIT,
        'org_unit_a',
        'SUCCESS',
      ],
    ]);

    // List endpoint reflects remaining active grant
    const listRes = await api()
      .get(
        `/api/admin/role-assignments?userId=${encodeURIComponent(target.id)}`,
      )
      .set('Cookie', adminCookie)
      .expect(200);
    expect(listRes.body.assignments).toHaveLength(1);
    expect(listRes.body.assignments[0].id).toBe(grantOrgB.body.id);
  });

  it('Rejects non-Admin, missing Origin, wrong org type, inactive org, ineligible users, and wrong roles on Admin endpoints (TC-F01-13)', async () => {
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
    const locked = await createRegularUser({ status: UserStatus.LOCKED });
    const unverified = await createRegularUser({
      status: UserStatus.UNVERIFIED,
      verified: false,
    });
    const activeTarget = await createRegularUser({
      roles: [{ role: Role.ATTENDEE }],
    });

    const disabledUnitId = `org_unit_dis_${randomUUID().slice(0, 6)}`;
    await prisma.organisation.create({
      data: {
        id: disabledUnitId,
        code: disabledUnitId,
        name: 'Disabled Unit',
        type: OrganisationType.APPROVAL_UNIT,
        status: OrganisationStatus.DISABLED,
      },
    });
    createdOrgIds.push(disabledUnitId);

    const adminCookie = await cookieForUser(admin.id);
    const orgCookie = await cookieForUser(organiser.id);

    // Guest -> 401
    await api().get('/api/admin/role-assignments').expect(401);

    // Non-admin -> 403
    await api()
      .get('/api/admin/role-assignments')
      .set('Cookie', orgCookie)
      .expect(403);
    await api()
      .post('/api/admin/role-assignments')
      .set('Origin', origin)
      .set('Cookie', orgCookie)
      .send({
        userId: activeTarget.id,
        role: Role.ORGANISER,
        scopeId: 'org_club_a',
      })
      .expect(403);

    // Missing / bad Origin -> 403
    await api()
      .post('/api/admin/role-assignments')
      .set('Cookie', adminCookie)
      .send({
        userId: activeTarget.id,
        role: Role.ORGANISER,
        scopeId: 'org_club_a',
      })
      .expect(403);

    // Wrong org type (ORGANISER on Approval Unit, APPROVER on Club) -> 400
    await api()
      .post('/api/admin/role-assignments')
      .set('Origin', origin)
      .set('Cookie', adminCookie)
      .send({
        userId: activeTarget.id,
        role: Role.ORGANISER,
        scopeId: 'org_unit_a',
      })
      .expect(400);
    await api()
      .post('/api/admin/role-assignments')
      .set('Origin', origin)
      .set('Cookie', adminCookie)
      .send({
        userId: activeTarget.id,
        role: Role.APPROVER,
        scopeId: 'org_club_a',
      })
      .expect(400);

    // Inactive org (org_club_disabled, disabledUnitId) -> 400
    await api()
      .post('/api/admin/role-assignments')
      .set('Origin', origin)
      .set('Cookie', adminCookie)
      .send({
        userId: activeTarget.id,
        role: Role.ORGANISER,
        scopeId: 'org_club_disabled',
      })
      .expect(400);
    await api()
      .post('/api/admin/role-assignments')
      .set('Origin', origin)
      .set('Cookie', adminCookie)
      .send({
        userId: activeTarget.id,
        role: Role.APPROVER,
        scopeId: disabledUnitId,
      })
      .expect(400);

    // Locked or unverified target user -> 400
    await api()
      .post('/api/admin/role-assignments')
      .set('Origin', origin)
      .set('Cookie', adminCookie)
      .send({
        userId: locked.id,
        role: Role.ORGANISER,
        scopeId: 'org_club_a',
      })
      .expect(400);
    await api()
      .post('/api/admin/role-assignments')
      .set('Origin', origin)
      .set('Cookie', adminCookie)
      .send({
        userId: unverified.id,
        role: Role.APPROVER,
        scopeId: 'org_unit_a',
      })
      .expect(400);

    // Unsupported role on grant & revoke -> 400
    await api()
      .post('/api/admin/role-assignments')
      .set('Origin', origin)
      .set('Cookie', adminCookie)
      .send({
        userId: activeTarget.id,
        role: Role.ADMINISTRATOR,
        scopeId: 'org_club_a',
      })
      .expect(400);
    await api()
      .delete(`/api/admin/role-assignments/${admin.assignmentIds[0]}`)
      .set('Origin', origin)
      .set('Cookie', adminCookie)
      .expect(400);

    // Zero audit logs written for rejected operations
    expect(await prisma.auditLog.count({ where: { actorId: admin.id } })).toBe(
      0,
    );
  });

  it('Organiser lists, assigns, removes verified unlocked Checkers for own-Club events and rejects wrong Club, wrong Event, wrong Role, ineligible users, and duplicates (FR-F01-10/12, TC-F01-16/17)', async () => {
    const organiserA = await createRegularUser({
      roles: [
        {
          role: Role.ORGANISER,
          scopeType: ScopeType.CLUB,
          scopeId: 'org_club_a',
        },
      ],
    });
    const organiserB = await createRegularUser({
      roles: [
        {
          role: Role.ORGANISER,
          scopeType: ScopeType.CLUB,
          scopeId: 'org_club_b',
        },
      ],
    });
    const adminOnly = await createRegularUser({
      roles: [{ role: Role.ADMINISTRATOR }],
    });
    const checkerCandidate = await createRegularUser({
      roles: [{ role: Role.ATTENDEE }],
    });
    const lockedUser = await createRegularUser({ status: UserStatus.LOCKED });
    const unverifiedUser = await createRegularUser({
      status: UserStatus.UNVERIFIED,
      verified: false,
    });

    const now = Date.now();
    const eventA1Id = `evt_f01_a1_${randomUUID().slice(0, 6)}`;
    const eventA2Id = `evt_f01_a2_${randomUUID().slice(0, 6)}`;
    for (const [id, title] of [
      [eventA1Id, 'Club A Event 1'],
      [eventA2Id, 'Club A Event 2'],
    ] as const) {
      await prisma.event.create({
        data: {
          id,
          clubId: 'org_club_a',
          approvalUnitId: 'org_unit_a',
          title,
          description: 'Isolated E2E checker test event.',
          eventStart: new Date(now + 48 * 3_600_000),
          eventEnd: new Date(now + 50 * 3_600_000),
          location: 'Hall A',
          capacity: 50,
          poster: '/fixtures/event-poster.png',
          status: EventStatus.PUBLISHED,
        },
      });
      createdEventIds.push(id);
    }

    const orgACookie = await cookieForUser(organiserA.id);
    const orgBCookie = await cookieForUser(organiserB.id);
    const adminOnlyCookie = await cookieForUser(adminOnly.id);
    const candidateCookie = await cookieForUser(checkerCandidate.id);

    // Wrong Club -> 403
    await api()
      .get(`/api/organiser/events/${eventA1Id}/checkers`)
      .set('Cookie', orgBCookie)
      .expect(403)
      .expect(({ body }) => {
        expect(body.code).toBe('FORBIDDEN_CLUB_SCOPE');
      });
    await api()
      .post(`/api/organiser/events/${eventA1Id}/checkers`)
      .set('Origin', origin)
      .set('Cookie', orgBCookie)
      .send({ userId: checkerCandidate.id })
      .expect(403)
      .expect(({ body }) => {
        expect(body.code).toBe('FORBIDDEN_CLUB_SCOPE');
      });

    // Wrong Role (Admin without Organiser, Attendee) -> 403
    await api()
      .get(`/api/organiser/events/${eventA1Id}/checkers`)
      .set('Cookie', adminOnlyCookie)
      .expect(403);
    await api()
      .get(`/api/organiser/events/${eventA1Id}/checkers`)
      .set('Cookie', candidateCookie)
      .expect(403);

    // Non-existent Event -> 404
    await api()
      .get('/api/organiser/events/evt_does_not_exist/checkers')
      .set('Cookie', orgACookie)
      .expect(404);

    const url = `/api/organiser/events/${eventA1Id}/checkers`;
    const list = await api().get(url).set('Cookie', orgACookie).expect(200);
    expect(list.body.checkers).toEqual([]);
    expect(list.body.eligibleUsers).toEqual([]);
    const lookup = (code: string) =>
      api().get(url).query({ userId: code }).set('Cookie', orgACookie).expect(200);
    const found = await lookup(checkerCandidate.id);
    expect(found.body.eligibleUsers).toEqual([
      {
        id: checkerCandidate.id,
        displayName: expect.any(String),
      },
    ]);
    for (const code of [
      lockedUser.id,
      unverifiedUser.id,
      checkerCandidate.id.slice(0, 4),
    ]) {
      expect((await lookup(code)).body.eligibleUsers).toEqual([]);
    }

    // Ineligible target users (locked, unverified) -> 400
    await api()
      .post(`/api/organiser/events/${eventA1Id}/checkers`)
      .set('Origin', origin)
      .set('Cookie', orgACookie)
      .send({ userId: lockedUser.id })
      .expect(400);
    await api()
      .post(`/api/organiser/events/${eventA1Id}/checkers`)
      .set('Origin', origin)
      .set('Cookie', orgACookie)
      .send({ userId: unverifiedUser.id })
      .expect(400);

    // Assign checkerCandidate to eventA1 and eventA2
    const assign1 = await api()
      .post(`/api/organiser/events/${eventA1Id}/checkers`)
      .set('Origin', origin)
      .set('Cookie', orgACookie)
      .send({ userId: checkerCandidate.id })
      .expect(201);
    const assign2 = await api()
      .post(`/api/organiser/events/${eventA2Id}/checkers`)
      .set('Origin', origin)
      .set('Cookie', orgACookie)
      .send({ userId: checkerCandidate.id })
      .expect(201);

    // Duplicate assignment on eventA1 -> 409
    await api()
      .post(`/api/organiser/events/${eventA1Id}/checkers`)
      .set('Origin', origin)
      .set('Cookie', orgACookie)
      .send({ userId: checkerCandidate.id })
      .expect(409);

    // Checker scope probe passes for assigned events, fails for unassigned event
    await api()
      .get(`/api/f01-102-probe/events/${eventA1Id}/checker`)
      .set('Cookie', candidateCookie)
      .expect(200);
    await api()
      .get(`/api/f01-102-probe/events/${eventA2Id}/checker`)
      .set('Cookie', candidateCookie)
      .expect(200);
    await api()
      .get('/api/f01-102-probe/events/evt_published_free/checker')
      .set('Cookie', candidateCookie)
      .expect(403);

    // Wrong Event removal: trying to remove eventA2's checker via eventA1's URL -> 403
    await api()
      .delete(`/api/organiser/events/${eventA1Id}/checkers/${assign2.body.id}`)
      .set('Origin', origin)
      .set('Cookie', orgACookie)
      .expect(403);

    // Wrong Role removal: trying to remove an ORGANISER assignment via checkers endpoint -> 400
    await api()
      .delete(
        `/api/organiser/events/${eventA1Id}/checkers/${organiserA.assignmentIds[0]}`,
      )
      .set('Origin', origin)
      .set('Cookie', orgACookie)
      .expect(400);

    // Wrong Club removal: organiserB cannot remove eventA1's checker -> 403
    await api()
      .delete(`/api/organiser/events/${eventA1Id}/checkers/${assign1.body.id}`)
      .set('Origin', origin)
      .set('Cookie', orgBCookie)
      .expect(403)
      .expect(({ body }) => {
        expect(body.code).toBe('FORBIDDEN_CLUB_SCOPE');
      });

    // Valid removal of assign1 on eventA1 -> 200
    await api()
      .delete(`/api/organiser/events/${eventA1Id}/checkers/${assign1.body.id}`)
      .set('Origin', origin)
      .set('Cookie', orgACookie)
      .expect(200);

    // Existing checker session immediately loses eventA1 while retaining eventA2
    await api()
      .get(`/api/f01-102-probe/events/${eventA1Id}/checker`)
      .set('Cookie', candidateCookie)
      .expect(403);
    await api()
      .get(`/api/f01-102-probe/events/${eventA2Id}/checker`)
      .set('Cookie', candidateCookie)
      .expect(200);

    // AuditLog matches exactly the 3 committed mutations
    const logs = await prisma.auditLog.findMany({
      where: { actorId: organiserA.id, targetId: checkerCandidate.id },
      orderBy: { occurredAt: 'asc' },
    });
    expect(
      logs.map((l) => [l.action, l.scopeType, l.scopeId, l.result]),
    ).toEqual([
      ['CHECKER_ASSIGNED', ScopeType.EVENT, eventA1Id, 'SUCCESS'],
      ['CHECKER_ASSIGNED', ScopeType.EVENT, eventA2Id, 'SUCCESS'],
      ['CHECKER_REMOVED', ScopeType.EVENT, eventA1Id, 'SUCCESS'],
    ]);
  });

  it('Enforces strict two-way demo and regular data boundary', async () => {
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
    const demoUser = await createDemoUser(5, [
      { role: Role.ADMINISTRATOR },
      {
        role: Role.ORGANISER,
        scopeType: ScopeType.CLUB,
        scopeId: 'org_club_a',
      },
    ]);

    const adminCookie = await cookieForUser(admin.id);
    const orgCookie = await cookieForUser(organiser.id);

    // Demo session cannot access regular role or checker endpoints (even with roles in DB)
    await api()
      .get('/api/admin/role-assignments')
      .set('Cookie', demoUser.cookie)
      .expect(403);
    await api()
      .post('/api/admin/role-assignments')
      .set('Origin', origin)
      .set('Cookie', demoUser.cookie)
      .send({
        userId: organiser.id,
        role: Role.APPROVER,
        scopeId: 'org_unit_a',
      })
      .expect(403);
    await api()
      .get('/api/organiser/events/evt_published_paid/checkers')
      .set('Cookie', demoUser.cookie)
      .expect(403);
    await api()
      .post('/api/organiser/events/evt_published_paid/checkers')
      .set('Origin', origin)
      .set('Cookie', demoUser.cookie)
      .send({ userId: organiser.id })
      .expect(403);

    // Regular Admin cannot grant or revoke roles on a demo user
    await api()
      .post('/api/admin/role-assignments')
      .set('Origin', origin)
      .set('Cookie', adminCookie)
      .send({
        userId: demoUser.id,
        role: Role.ORGANISER,
        scopeId: 'org_club_b',
      })
      .expect(403);
    await api()
      .delete(`/api/admin/role-assignments/${demoUser.assignmentIds[1]}`)
      .set('Origin', origin)
      .set('Cookie', adminCookie)
      .expect(403);

    // Regular Organiser cannot assign a demo user as checker to a regular event
    await api()
      .post('/api/organiser/events/evt_published_paid/checkers')
      .set('Origin', origin)
      .set('Cookie', orgCookie)
      .send({ userId: demoUser.id })
      .expect(403);

    // Regular listings exclude demo users
    const adminList = await api()
      .get('/api/admin/role-assignments')
      .set('Cookie', adminCookie)
      .expect(200);
    expect(
      adminList.body.users.some((u: { id: string }) => u.id === demoUser.id),
    ).toBe(false);
    expect(
      adminList.body.assignments.some(
        (a: { userId: string }) => a.userId === demoUser.id,
      ),
    ).toBe(false);

    const checkerList = await api()
      .get('/api/organiser/events/evt_published_paid/checkers')
      .query({ userId: demoUser.id })
      .set('Cookie', orgCookie)
      .expect(200);
    expect(
      checkerList.body.eligibleUsers.some(
        (u: { id: string }) => u.id === demoUser.id,
      ),
    ).toBe(false);
  });

  it('serializes reciprocal checker grants and concurrent duplicate requests', async () => {
    const organiser = () =>
      createRegularUser({
        roles: [
          {
            role: Role.ORGANISER,
            scopeType: ScopeType.CLUB,
            scopeId: 'org_club_a',
          },
        ],
      });
    const first = await organiser();
    const second = await organiser();
    const firstSession = await cookieForUser(first.id);
    const secondSession = await cookieForUser(second.id);
    const assign = (session: string, userId: string) =>
      api()
        .post('/api/organiser/events/evt_published_paid/checkers')
        .set('Origin', origin)
        .set('Cookie', session)
        .send({ userId });
    const results = await Promise.all([
      assign(firstSession, second.id),
      assign(secondSession, first.id),
      assign(firstSession, second.id),
    ]);
    const statuses = results.map((r) => r.status).sort((a, b) => a - b);
    expect(statuses).toEqual([201, 201, 409]);
    expect(
      await prisma.auditLog.count({
        where: {
          actorId: { in: [first.id, second.id] },
          action: 'CHECKER_ASSIGNED',
        },
      }),
    ).toBe(2);
  });

  it.each(['role_assignments', 'audit_logs'])(
    'Rolls back all four operations on %s failure (TC-F01-25)',
    async (table) => {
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
      const target = await createRegularUser({
        roles: [{ role: Role.ATTENDEE }],
      });

      const eventId = `evt_f01_audit_${randomUUID().slice(0, 6)}`;
      await prisma.event.create({
        data: {
          id: eventId,
          clubId: 'org_club_a',
          approvalUnitId: 'org_unit_a',
          title: 'Audit Rollback Test Event',
          description: 'Testing atomic audit rollback.',
          eventStart: new Date(Date.now() + 48 * 3_600_000),
          eventEnd: new Date(Date.now() + 50 * 3_600_000),
          location: 'Hall A',
          capacity: 50,
          poster: '/fixtures/event-poster.png',
          status: EventStatus.PUBLISHED,
        },
      });
      createdEventIds.push(eventId);

      const adminCookie = await cookieForUser(admin.id);
      const orgCookie = await cookieForUser(organiser.id);

      const fnName = `f01_102_audit_fault_${randomUUID().replace(/-/g, '')}`;
      const trigName = `trg_${fnName}`;

      const installFaultTrigger = async (action: string) => {
        const triggerEvent =
          table === 'audit_logs' ? 'INSERT' : 'INSERT OR UPDATE';
        const condition =
          table === 'audit_logs'
            ? `NEW.action = '${action}' AND NEW.target_id = '${target.id}'`
            : `NEW.user_id = '${target.id}'`;
        await prisma.$executeRawUnsafe(`
        CREATE OR REPLACE FUNCTION "${fnName}"() RETURNS trigger LANGUAGE plpgsql AS $$
        BEGIN
          IF ${condition} THEN
            RAISE EXCEPTION 'Simulated F01 write failure';
          END IF;
          RETURN NEW;
        END;
        $$;
      `);
        await prisma.$executeRawUnsafe(`
        DROP TRIGGER IF EXISTS "${trigName}" ON "${table}";
      `);
        await prisma.$executeRawUnsafe(`
        CREATE TRIGGER "${trigName}"
        BEFORE ${triggerEvent} ON "${table}"
        FOR EACH ROW EXECUTE FUNCTION "${fnName}"();
      `);
      };

      const removeFaultTrigger = async () => {
        await prisma.$executeRawUnsafe(
          `DROP TRIGGER IF EXISTS "${trigName}" ON "${table}";`,
        );
        await prisma.$executeRawUnsafe(
          `DROP FUNCTION IF EXISTS "${fnName}"();`,
        );
      };

      try {
        // 1. Admin grant Organiser rollback on audit failure
        await installFaultTrigger('ROLE_ORGANISER_GRANTED');
        await api()
          .post('/api/admin/role-assignments')
          .set('Origin', origin)
          .set('Cookie', adminCookie)
          .send({
            userId: target.id,
            role: Role.ORGANISER,
            scopeId: 'org_club_a',
          })
          .expect(500);
        expect(
          await prisma.roleAssignment.count({
            where: { userId: target.id, role: Role.ORGANISER, revokedAt: null },
          }),
        ).toBe(0);
        expect(
          await prisma.auditLog.count({
            where: { targetId: target.id, action: 'ROLE_ORGANISER_GRANTED' },
          }),
        ).toBe(0);
        await removeFaultTrigger();

        // Grant succeeds once fault is removed
        const granted = await api()
          .post('/api/admin/role-assignments')
          .set('Origin', origin)
          .set('Cookie', adminCookie)
          .send({
            userId: target.id,
            role: Role.ORGANISER,
            scopeId: 'org_club_a',
          })
          .expect(201);

        // 2. Admin revoke Organiser rollback on audit failure
        await installFaultTrigger('ROLE_ORGANISER_REVOKED');
        await api()
          .delete(`/api/admin/role-assignments/${granted.body.id}`)
          .set('Origin', origin)
          .set('Cookie', adminCookie)
          .expect(500);
        const afterRevokeFault = await prisma.roleAssignment.findUniqueOrThrow({
          where: { id: granted.body.id },
        });
        expect(afterRevokeFault.revokedAt).toBeNull();
        expect(
          await prisma.auditLog.count({
            where: { targetId: target.id, action: 'ROLE_ORGANISER_REVOKED' },
          }),
        ).toBe(0);
        await removeFaultTrigger();

        await api()
          .delete(`/api/admin/role-assignments/${granted.body.id}`)
          .set('Origin', origin)
          .set('Cookie', adminCookie)
          .expect(200);
        expect(
          await prisma.auditLog.count({
            where: { targetId: target.id, action: 'ROLE_ORGANISER_REVOKED' },
          }),
        ).toBe(1);

        // 3. Organiser assign Checker rollback on write failure
        await installFaultTrigger('CHECKER_ASSIGNED');
        await api()
          .post(`/api/organiser/events/${eventId}/checkers`)
          .set('Origin', origin)
          .set('Cookie', orgCookie)
          .send({ userId: target.id })
          .expect(500);
        expect(
          await prisma.roleAssignment.count({
            where: {
              userId: target.id,
              role: Role.CHECKER,
              scopeId: eventId,
              revokedAt: null,
            },
          }),
        ).toBe(0);
        expect(
          await prisma.auditLog.count({
            where: { targetId: target.id, action: 'CHECKER_ASSIGNED' },
          }),
        ).toBe(0);
        await removeFaultTrigger();

        // Assign succeeds once fault is removed
        const checker = await api()
          .post(`/api/organiser/events/${eventId}/checkers`)
          .set('Origin', origin)
          .set('Cookie', orgCookie)
          .send({ userId: target.id })
          .expect(201);

        // 4. Organiser remove Checker rollback on audit failure
        await installFaultTrigger('CHECKER_REMOVED');
        await api()
          .delete(
            `/api/organiser/events/${eventId}/checkers/${checker.body.id}`,
          )
          .set('Origin', origin)
          .set('Cookie', orgCookie)
          .expect(500);
        const afterCheckerRemoveFault =
          await prisma.roleAssignment.findUniqueOrThrow({
            where: { id: checker.body.id },
          });
        expect(afterCheckerRemoveFault.revokedAt).toBeNull();
        expect(
          await prisma.auditLog.count({
            where: { targetId: target.id, action: 'CHECKER_REMOVED' },
          }),
        ).toBe(0);
        await removeFaultTrigger();

        // Remove succeeds once fault is removed
        await api()
          .delete(
            `/api/organiser/events/${eventId}/checkers/${checker.body.id}`,
          )
          .set('Origin', origin)
          .set('Cookie', orgCookie)
          .expect(200);
        expect(
          await prisma.auditLog.count({
            where: { targetId: target.id, action: 'CHECKER_REMOVED' },
          }),
        ).toBe(1);
      } finally {
        await removeFaultTrigger();
      }
    },
  );
});
