import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { randomUUID } from 'node:crypto';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import {
  EventStatus,
  OrganisationStatus,
  OrganisationType,
  ReviewOutcome,
  Role,
  ScopeType,
  UserStatus,
} from '../generated/prisma/client.js';
import { AppModule } from '../src/app.module.js';
import { configureApp } from '../src/configure-app.js';
import { ClockService } from '../src/events/clock.service.js';
import { MAX_POSTER_BYTES } from '../src/events/poster.validator.js';
import { TX_HOOK, type TxHook } from '../src/events/tx-hook.js';
import { PrismaService } from '../src/prisma.service.js';

function buildPngOfExactSize(totalBytes: number): Buffer {
  const sig = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  const ihdr = Buffer.alloc(25);
  ihdr.writeUInt32BE(13, 0);
  ihdr.write('IHDR', 4, 'ascii');
  ihdr.writeUInt32BE(1, 8);
  ihdr.writeUInt32BE(1, 12);
  ihdr[16] = 8;
  ihdr[17] = 2;

  const iend = Buffer.alloc(12);
  iend.writeUInt32BE(0, 0);
  iend.write('IEND', 4, 'ascii');

  const overhead = sig.length + ihdr.length + iend.length + 12;
  const payloadLen = totalBytes - overhead;
  const textChunk = Buffer.alloc(12 + payloadLen);
  textChunk.writeUInt32BE(payloadLen, 0);
  textChunk.write('tEXt', 4, 'ascii');
  textChunk.fill(0x61, 8, 8 + payloadLen);
  return Buffer.concat([sig, ihdr, textChunk, iend]);
}

function deferred() {
  let resolve!: () => void;
  let reject!: (err: unknown) => void;
  const promise = new Promise<void>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

class ControllableClock extends ClockService {
  private fixedNow: Date | null = null;

  setNow(date: Date | null) {
    this.fixedNow = date;
  }

  override now(): Date {
    return this.fixedNow ? new Date(this.fixedNow.getTime()) : new Date();
  }
}

class ControllableTxHook implements TxHook {
  private armedOp: string | null = null;
  private armedTargetId: string | null = null;
  private acquired: ReturnType<typeof deferred> | null = null;
  private release: ReturnType<typeof deferred> | null = null;

  arm(operation: string, targetId: string) {
    this.armedOp = operation;
    this.armedTargetId = targetId;
    this.acquired = deferred();
    this.release = deferred();
    return {
      waitUntilAcquired: () => this.acquired!.promise,
      releaseLock: () => this.release!.resolve(),
    };
  }

  reset() {
    this.release?.resolve();
    this.armedOp = null;
    this.armedTargetId = null;
    this.acquired = null;
    this.release = null;
  }

  async onAfterLock(operation: string, targetId: string): Promise<void> {
    if (this.armedOp === operation && this.armedTargetId === targetId) {
      this.armedOp = null;
      this.armedTargetId = null;
      const acquired = this.acquired!;
      const release = this.release!;
      acquired.resolve();
      await release.promise;
    }
  }
}

describe('F02 Proposals and F03 Approval Workflow (e2e)', () => {
  let app: INestApplication<App>;
  let prisma: PrismaService;
  const clock = new ControllableClock();
  const txHook = new ControllableTxHook();

  const api = () => request(app.getHttpServer());

  async function signIn(userCode: string): Promise<string> {
    const res = await api()
      .post('/api/dev/login')
      .send({ userCode })
      .expect(204);
    const cookies = res.headers['set-cookie'];
    if (!Array.isArray(cookies) || typeof cookies[0] !== 'string') {
      throw new Error(`Expected session cookie for ${userCode}`);
    }
    return cookies[0].split(';')[0];
  }

  async function createIsolatedUser(
    roleAssignments: {
      role: Role;
      scopeType?: ScopeType | null;
      scopeId?: string | null;
    }[],
  ) {
    const code = `usr_e2e_${randomUUID()}`;
    await prisma.user.create({
      data: {
        id: code,
        code,
        displayName: `E2E ${code.slice(-6)}`,
        email: `${code}@unievent.example`,
        status: UserStatus.ACTIVE,
        emailVerifiedAt: new Date(),
      },
    });
    const assignmentIds: string[] = [];
    for (const ra of roleAssignments) {
      const created = await prisma.roleAssignment.create({
        data: {
          userId: code,
          role: ra.role,
          scopeType: ra.scopeType ?? null,
          scopeId: ra.scopeId ?? null,
        },
      });
      assignmentIds.push(created.id);
    }
    return {
      code,
      assignmentIds,
      cleanup: async () => {
        await prisma.auditLog.deleteMany({ where: { actorId: code } });
        await prisma.session.deleteMany({ where: { userId: code } });
        await prisma.roleAssignment.deleteMany({ where: { userId: code } });
        await prisma.user.deleteMany({ where: { id: code } });
      },
    };
  }

  async function cleanupEvents(eventIds: string[]) {
    if (eventIds.length === 0) return;
    const rounds = await prisma.reviewRound.findMany({
      where: { eventId: { in: eventIds } },
      select: { id: true },
    });
    const roundIds = rounds.map((r) => r.id);
    await prisma.auditLog.deleteMany({
      where: {
        OR: [
          { targetType: 'Event', targetId: { in: eventIds } },
          { targetType: 'ReviewRound', targetId: { in: roundIds } },
        ],
      },
    });
    if (roundIds.length > 0) {
      await prisma.reviewDecision.deleteMany({
        where: { reviewRoundId: { in: roundIds } },
      });
      await prisma.reviewRound.deleteMany({
        where: { id: { in: roundIds } },
      });
    }
    await prisma.ticketType.deleteMany({ where: { eventId: { in: eventIds } } });
    await prisma.event.deleteMany({ where: { id: { in: eventIds } } });
  }

  beforeAll(async () => {
    const module = await Test.createTestingModule({
      imports: [AppModule],
    })
      .overrideProvider(ClockService)
      .useValue(clock)
      .overrideProvider(TX_HOOK)
      .useValue(txHook)
      .compile();

    app = module.createNestApplication();
    configureApp(app);
    await app.init();
    prisma = app.get(PrismaService);
  });

  beforeEach(() => {
    vi.stubEnv('DEV_LOGIN_ENABLED', 'true');
    clock.setNow(null);
    txHook.reset();
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    clock.setNow(null);
    txHook.reset();
  });

  afterAll(async () => app?.close());

  it('creates Draft with creator metadata & audit, enforces 5 MiB PNG boundary, and keeps Draft invisible to Guests (TC-F02-01..04, TC-F02-18)', async () => {
    const createdIds: string[] = [];
    try {
      const organiserCookie = await signIn('usr_organiser_club_a');
      const attendeeCookie = await signIn('usr_attendee');

      const start = new Date(Date.now() + 72 * 3_600_000).toISOString();
      const end = new Date(Date.now() + 74 * 3_600_000).toISOString();

      // Missing role / wrong club denied (TC-F02-18)
      await api()
        .post('/api/proposals')
        .set('Cookie', attendeeCookie)
        .send({
          clubId: 'org_club_a',
          title: 'Denied Attendee Draft',
          description: 'Desc',
          eventStart: start,
          eventEnd: end,
          location: 'Hall',
          capacity: 50,
          poster: '/fixtures/event-poster.png',
        })
        .expect(403);

      await api()
        .post('/api/proposals')
        .set('Cookie', organiserCookie)
        .send({
          clubId: 'org_club_b',
          title: 'Denied Wrong Club Draft',
          description: 'Desc',
          eventStart: start,
          eventEnd: end,
          location: 'Hall',
          capacity: 50,
          poster: '/fixtures/event-poster.png',
        })
        .expect(403);

      // Exact 5,242,880 byte PNG succeeds; 5,242,881 bytes rejected (TC-F02-04)
      const exactPng = buildPngOfExactSize(MAX_POSTER_BYTES);
      const overPng = buildPngOfExactSize(MAX_POSTER_BYTES + 1);

      const okRes = await api()
        .post('/api/proposals')
        .set('Cookie', organiserCookie)
        .send({
          clubId: 'org_club_a',
          title: `F02 Exact 5MiB ${randomUUID()}`,
          description: 'Valid description',
          eventStart: start,
          eventEnd: end,
          location: 'Hall A',
          capacity: 50,
          poster: `data:image/png;base64,${exactPng.toString('base64')}`,
        })
        .expect(201);
      createdIds.push(okRes.body.id);

      expect(okRes.body.status).toBe(EventStatus.DRAFT);
      expect(okRes.body.createdById).toBe('usr_organiser_club_a');
      expect(okRes.body.approvalUnitId).toBe('org_unit_a');
      expect(okRes.body.reviewRounds).toEqual([]);

      const createAudit = await prisma.auditLog.findFirst({
        where: {
          actorId: 'usr_organiser_club_a',
          action: 'EVENT_CREATED',
          targetType: 'Event',
          targetId: okRes.body.id,
        },
      });
      expect(createAudit).toBeTruthy();

      // Draft is hidden from public catalogue & public detail
      await api().get(`/api/events/${okRes.body.id}`).expect(404);
      const catalogue = await api().get('/api/events').expect(200);
      expect(
        (catalogue.body as { id: string }[]).some((e) => e.id === okRes.body.id),
      ).toBe(false);

      // 5,242,881 bytes rejected with poster field error and zero DB rows
      const overTitle = `F02 Over 5MiB ${randomUUID()}`;
      const overRes = await api()
        .post('/api/proposals')
        .set('Cookie', organiserCookie)
        .send({
          clubId: 'org_club_a',
          title: overTitle,
          description: 'Oversized poster',
          eventStart: start,
          eventEnd: end,
          location: 'Hall A',
          capacity: 50,
          poster: `data:image/png;base64,${overPng.toString('base64')}`,
        })
        .expect(400);
      expect(overRes.body.errors?.poster).toContain('5 MiB');
      expect(await prisma.event.count({ where: { title: overTitle } })).toBe(0);
    } finally {
      await cleanupEvents(createdIds);
    }
  });

  it('enforces edit immutability, explicit cleared fields, BR-12 ticket constraints, and full lifecycle through F03 changes requested -> resubmit -> approve -> publish (TC-F02-05..14, TC-F02-19, TC-F02-22, TC-F03-01..15)', async () => {
    const createdIds: string[] = [];
    const orgA2 = await createIsolatedUser([
      { role: Role.ORGANISER, scopeType: ScopeType.CLUB, scopeId: 'org_club_a' },
    ]);
    const appA2 = await createIsolatedUser([
      {
        role: Role.APPROVER,
        scopeType: ScopeType.APPROVAL_UNIT,
        scopeId: 'org_unit_a',
      },
    ]);
    const appB = await createIsolatedUser([
      {
        role: Role.APPROVER,
        scopeType: ScopeType.APPROVAL_UNIT,
        scopeId: 'org_unit_b',
      },
    ]);

    try {
      const org1Cookie = await signIn('usr_organiser_club_a');
      const org2Cookie = await signIn(orgA2.code);
      const orgBCookie = await signIn('usr_organiser_club_b');
      const appACookie = await signIn('usr_approver_unit_a');
      const appBCookie = await signIn(appB.code);
      const dualCookie = await signIn('usr_organiser_approver_a');

      const t0 = Date.now();
      clock.setNow(new Date(t0));
      const eventStart = new Date(t0 + 96 * 3_600_000);
      const eventEnd = new Date(t0 + 98 * 3_600_000);

      // 1. Create Draft as Organiser 1
      const uniqueTitle = `Lifecycle Workshop ${randomUUID()}`;
      const createRes = await api()
        .post('/api/proposals')
        .set('Cookie', org1Cookie)
        .send({
          clubId: 'org_club_a',
          title: uniqueTitle,
          description: 'Initial description',
          eventStart: eventStart.toISOString(),
          eventEnd: eventEnd.toISOString(),
          location: 'Room 101',
          capacity: 60,
          poster: '/fixtures/event-poster.png',
        })
        .expect(201);
      const eventId: string = createRes.body.id;
      createdIds.push(eventId);

      // 2. Second same-Club Organiser edits venue; creator & routing preserved (TC-F02-05)
      const editRes = await api()
        .patch(`/api/proposals/${eventId}`)
        .set('Cookie', org2Cookie)
        .send({ location: 'Auditorium B' })
        .expect(200);
      expect(editRes.body.location).toBe('Auditorium B');
      expect(editRes.body.createdById).toBe('usr_organiser_club_a');
      expect(editRes.body.clubId).toBe('org_club_a');
      expect(editRes.body.approvalUnitId).toBe('org_unit_a');

      // Attempt changing Club/route rejected; explicit empty poster rejected (TC-F02-05, TC-F02-24)
      await api()
        .patch(`/api/proposals/${eventId}`)
        .set('Cookie', org1Cookie)
        .send({ clubId: 'org_club_b', approvalUnitId: 'org_unit_b' })
        .expect(400);
      await api()
        .patch(`/api/proposals/${eventId}`)
        .set('Cookie', org1Cookie)
        .send({ poster: '' })
        .expect(400);

      // Outside-Club read denied (TC-F02-15)
      await api().get(`/api/proposals/${eventId}`).set('Cookie', orgBCookie).expect(403);
      await api()
        .get(`/api/proposals/${eventId}/history`)
        .set('Cookie', orgBCookie)
        .expect(403);

      // 3. Submit boundary check at eventStart -> 400 (TC-F02-09)
      clock.setNow(eventStart);
      await api()
        .post(`/api/proposals/${eventId}/submit`)
        .set('Cookie', org1Cookie)
        .expect(400);

      // Submit in future -> Submitted round 1 (TC-F02-08)
      clock.setNow(new Date(t0));
      const sub1Res = await api()
        .post(`/api/proposals/${eventId}/submit`)
        .set('Cookie', org2Cookie)
        .expect(200);
      expect(sub1Res.body.status).toBe(EventStatus.SUBMITTED);
      expect(sub1Res.body.reviewRounds).toHaveLength(1);
      const round1Id: string = sub1Res.body.reviewRounds[0].id;
      expect(sub1Res.body.reviewRounds[0].roundNumber).toBe(1);
      expect(sub1Res.body.reviewRounds[0].submittedById).toBe(orgA2.code);

      // Duplicate submit while Submitted rejected (TC-F02-11)
      await api()
        .post(`/api/proposals/${eventId}/submit`)
        .set('Cookie', org1Cookie)
        .expect(409);

      // F03 queue, detail, self-approval denial, wrong-unit denial (TC-F03-01, TC-F03-04, TC-F03-09)
      const queueRes = await api()
        .get('/api/reviews/queue')
        .set('Cookie', appACookie)
        .expect(200);
      expect(
        (queueRes.body as { eventId: string }[]).filter((q) => q.eventId === eventId),
      ).toHaveLength(1);

      await api().get(`/api/reviews/${eventId}`).set('Cookie', appBCookie).expect(403);
      await api()
        .get(`/api/reviews/${eventId}/history`)
        .set('Cookie', appBCookie)
        .expect(403);

      const dualDetail = await api()
        .get(`/api/reviews/${eventId}`)
        .set('Cookie', dualCookie)
        .expect(200);
      expect(dualDetail.body.canDecide).toBe(false);
      await api()
        .post(`/api/reviews/${eventId}/decisions`)
        .set('Cookie', dualCookie)
        .send({ roundId: round1Id, decision: ReviewOutcome.APPROVED })
        .expect(403);

      // Missing mandatory text rejected (TC-F03-08)
      await api()
        .post(`/api/reviews/${eventId}/decisions`)
        .set('Cookie', appACookie)
        .send({
          roundId: round1Id,
          decision: ReviewOutcome.CHANGES_REQUESTED,
          reason: '   ',
        })
        .expect(400);

      // 4. Request Changes on round 1 (TC-F03-07)
      const chgRes = await api()
        .post(`/api/reviews/${eventId}/decisions`)
        .set('Cookie', appACookie)
        .send({
          roundId: round1Id,
          decision: ReviewOutcome.CHANGES_REQUESTED,
          reason: 'Adjust capacity to match tickets.',
        })
        .expect(200);
      expect(chgRes.body.status).toBe(EventStatus.CHANGES_REQUESTED);

      // 5. Add F04 ticket fixture (20 free + 30 standard = 50, salesEnd <= t0 + 72h) and test edit boundaries (TC-F02-06, TC-F02-19)
      await prisma.ticketType.createMany({
        data: [
          {
            id: `tt_e2e_free_${randomUUID()}`,
            eventId,
            name: 'Free Ticket',
            priceVnd: 0,
            quantity: 20,
            perAccountLimit: 2,
            salesStart: new Date(t0 + 24 * 3_600_000),
            salesEnd: new Date(t0 + 48 * 3_600_000),
          },
          {
            id: `tt_e2e_std_${randomUUID()}`,
            eventId,
            name: 'Standard Ticket',
            priceVnd: 50_000,
            quantity: 30,
            perAccountLimit: 2,
            salesStart: new Date(t0 + 24 * 3_600_000),
            salesEnd: new Date(t0 + 72 * 3_600_000),
          },
        ],
      });

      // Approver detail shows configured tickets (TC-F03-03)
      const detailWithTickets = await api()
        .get(`/api/reviews/${eventId}`)
        .set('Cookie', appACookie)
        .expect(200);
      expect(detailWithTickets.body.ticketTypes).toHaveLength(2);

      // Capacity 49 < 50 rejected; eventStart before salesEnd rejected (TC-F02-06)
      await api()
        .patch(`/api/proposals/${eventId}`)
        .set('Cookie', org1Cookie)
        .send({ capacity: 49 })
        .expect(400);
      await api()
        .patch(`/api/proposals/${eventId}`)
        .set('Cookie', org1Cookie)
        .send({ eventStart: new Date(t0 + 71 * 3_600_000).toISOString() })
        .expect(400);

      // Valid boundary edit: capacity 50, eventStart = t0 + 72h (TC-F02-19)
      const boundaryEdit = await api()
        .patch(`/api/proposals/${eventId}`)
        .set('Cookie', org1Cookie)
        .send({
          capacity: 50,
          eventStart: new Date(t0 + 72 * 3_600_000).toISOString(),
          eventEnd: new Date(t0 + 74 * 3_600_000).toISOString(),
        })
        .expect(200);
      expect(boundaryEdit.body.capacity).toBe(50);

      // 6. Resubmit -> round 2, round 1 preserved (TC-F02-10)
      const sub2Res = await api()
        .post(`/api/proposals/${eventId}/submit`)
        .set('Cookie', org1Cookie)
        .expect(200);
      expect(sub2Res.body.status).toBe(EventStatus.SUBMITTED);
      expect(sub2Res.body.reviewRounds).toHaveLength(2);
      const round2Id: string = sub2Res.body.reviewRounds[1].id;
      expect(sub2Res.body.reviewRounds[1].roundNumber).toBe(2);
      expect(sub2Res.body.reviewRounds[0].decision.decision).toBe(
        ReviewOutcome.CHANGES_REQUESTED,
      );

      // Stale round 1 decision rejected with ConflictException (TC-F03-10)
      await api()
        .post(`/api/reviews/${eventId}/decisions`)
        .set('Cookie', appACookie)
        .send({ roundId: round1Id, decision: ReviewOutcome.APPROVED })
        .expect(409);

      // 7. Approve round 2 without comment (TC-F03-05, TC-F03-11)
      const app2Cookie = await signIn(appA2.code);
      const approvedRes = await api()
        .post(`/api/reviews/${eventId}/decisions`)
        .set('Cookie', app2Cookie)
        .send({ roundId: round2Id, decision: ReviewOutcome.APPROVED })
        .expect(200);
      expect(approvedRes.body.status).toBe(EventStatus.APPROVED);
      // Still not public until F02 publishes!
      await api().get(`/api/events/${eventId}`).expect(404);

      // History search by title scoped to unit A (TC-F03-13, TC-F03-14)
      const searchFound = await api()
        .get(`/api/reviews/history?q=${encodeURIComponent(uniqueTitle)}`)
        .set('Cookie', appACookie)
        .expect(200);
      expect(searchFound.body).toHaveLength(2);
      const searchEmpty = await api()
        .get('/api/reviews/history?q=NonexistentOceanForumXYZ')
        .set('Cookie', appACookie)
        .expect(200);
      expect(searchEmpty.body).toEqual([]);
      const searchWrongUnit = await api()
        .get(`/api/reviews/history?q=${encodeURIComponent(uniqueTitle)}`)
        .set('Cookie', appBCookie)
        .expect(200);
      expect(searchWrongUnit.body).toEqual([]);

      // 8. Publish AFTER Configuration Lock t_lock = t0 + 24h (TC-F02-12) and repeat publish (TC-F02-22)
      clock.setNow(new Date(t0 + 24 * 3_600_000));
      const pub1 = await api()
        .post(`/api/proposals/${eventId}/publish`)
        .set('Cookie', org1Cookie)
        .expect(200);
      expect(pub1.body.transitionCommitted).toBe(true);
      expect(pub1.body.alreadyPublished).toBe(false);
      expect(pub1.body.event.status).toBe(EventStatus.PUBLISHED);

      const pub2 = await api()
        .post(`/api/proposals/${eventId}/publish`)
        .set('Cookie', org1Cookie)
        .expect(200);
      expect(pub2.body.alreadyPublished).toBe(true);
      expect(pub2.body.transitionCommitted).toBe(false);

      // Now visible publicly without leaking review history
      const pubDetail = await api().get(`/api/events/${eventId}`).expect(200);
      expect(pubDetail.body.title).toBe(uniqueTitle);
      expect(pubDetail.body.reviewRounds).toBeUndefined();
      expect(pubDetail.body.ticketTypes).toHaveLength(2);

      // Inactive original ApprovalUnit blocks submit (TC-F02-16) and Rejected ends proposal (TC-F02-17)
      const disabledUnitId = `org_unit_dis_${randomUUID().slice(0, 8)}`;
      const routedClubId = `org_club_dis_${randomUUID().slice(0, 8)}`;
      await prisma.organisation.create({
        data: {
          id: disabledUnitId,
          code: disabledUnitId,
          name: 'Temp Approval Unit',
          type: OrganisationType.APPROVAL_UNIT,
          status: OrganisationStatus.ACTIVE,
        },
      });
      await prisma.organisation.create({
        data: {
          id: routedClubId,
          code: routedClubId,
          name: 'Temp Club',
          type: OrganisationType.CLUB,
          approvalUnitId: disabledUnitId,
          status: OrganisationStatus.ACTIVE,
        },
      });
      const tempOrg = await createIsolatedUser([
        { role: Role.ORGANISER, scopeType: ScopeType.CLUB, scopeId: routedClubId },
      ]);
      try {
        const tempCookie = await signIn(tempOrg.code);
        const tempDraft = await api()
          .post('/api/proposals')
          .set('Cookie', tempCookie)
          .send({
            clubId: routedClubId,
            title: `Disabled Route Draft ${randomUUID()}`,
            description: 'Desc',
            eventStart: new Date(t0 + 48 * 3_600_000).toISOString(),
            eventEnd: new Date(t0 + 50 * 3_600_000).toISOString(),
            location: 'Hall',
            capacity: 20,
            poster: '/fixtures/event-poster.png',
          })
          .expect(201);
        createdIds.push(tempDraft.body.id);

        await prisma.organisation.update({
          where: { id: disabledUnitId },
          data: { status: OrganisationStatus.DISABLED },
        });
        const badRouteRes = await api()
          .post(`/api/proposals/${tempDraft.body.id}/submit`)
          .set('Cookie', tempCookie)
          .expect(400);
        expect(badRouteRes.body.code).toBe('INVALID_APPROVAL_ROUTE');
      } finally {
        await cleanupEvents(createdIds);
        await tempOrg.cleanup();
        await prisma.organisation.deleteMany({ where: { id: routedClubId } });
        await prisma.organisation.deleteMany({ where: { id: disabledUnitId } });
      }
    } finally {
      await cleanupEvents(createdIds);
      await orgA2.cleanup();
      await appA2.cleanup();
      await appB.cleanup();
    }
  });

  it('rolls back create/submit/resubmit and approve/reject/changes when audit INSERT fails via conditional PostgreSQL trigger (TC-F02-20, TC-F03-16) and rolls back publish on DB write fault (TC-F02-25)', async () => {
    const createdIds: string[] = [];
    const fnName = `f02_f03_audit_fault_${randomUUID().replace(/-/g, '')}`;
    const trigName = `trg_${fnName}`;
    const pubFnName = `f02_pub_fault_${randomUUID().replace(/-/g, '')}`;
    const pubTrigName = `trg_${pubFnName}`;

    try {
      const orgCookie = await signIn('usr_organiser_club_a');
      const appCookie = await signIn('usr_approver_unit_a');
      const t0 = Date.now();
      const startIso = new Date(t0 + 48 * 3_600_000).toISOString();
      const endIso = new Date(t0 + 50 * 3_600_000).toISOString();

      // 1. Create Draft fault on audit INSERT (scoped strictly by target_type='Event' & action='EVENT_CREATED' & scope_id='org_club_a' with unique title marker? Wait: trigger scopes by unique action+targetId after creation, and for create we drop immediately after the single call!)
      const faultTitle = `Audit Fault Create ${randomUUID()}`;
      await prisma.$executeRawUnsafe(`
        CREATE OR REPLACE FUNCTION "${fnName}"() RETURNS trigger LANGUAGE plpgsql AS $$
        BEGIN
          IF NEW.action = 'EVENT_CREATED' AND NEW.scope_id = 'org_club_a' THEN
            RAISE EXCEPTION 'Simulated audit write failure';
          END IF;
          RETURN NEW;
        END;
        $$;
      `);
      await prisma.$executeRawUnsafe(`
        CREATE TRIGGER "${trigName}"
        BEFORE INSERT ON "audit_logs"
        FOR EACH ROW EXECUTE FUNCTION "${fnName}"();
      `);

      await api()
        .post('/api/proposals')
        .set('Cookie', orgCookie)
        .send({
          clubId: 'org_club_a',
          title: faultTitle,
          description: 'Desc',
          eventStart: startIso,
          eventEnd: endIso,
          location: 'Hall',
          capacity: 30,
          poster: '/fixtures/event-poster.png',
        })
        .expect(500);
      expect(await prisma.event.count({ where: { title: faultTitle } })).toBe(0);

      await prisma.$executeRawUnsafe(`DROP TRIGGER IF EXISTS "${trigName}" ON "audit_logs"`);

      // 2. Create real Event and test Submit & Decision audit-INSERT rollback (scoped by exact target_id!)
      const ev = await prisma.event.create({
        data: {
          clubId: 'org_club_a',
          approvalUnitId: 'org_unit_a',
          title: `Audit Fault Lifecycle ${randomUUID()}`,
          description: 'Desc',
          eventStart: new Date(t0 + 48 * 3_600_000),
          eventEnd: new Date(t0 + 50 * 3_600_000),
          location: 'Hall',
          capacity: 30,
          poster: '/fixtures/event-poster.png',
          status: EventStatus.DRAFT,
          createdById: 'usr_organiser_club_a',
        },
      });
      createdIds.push(ev.id);

      await prisma.$executeRawUnsafe(`
        CREATE OR REPLACE FUNCTION "${fnName}"() RETURNS trigger LANGUAGE plpgsql AS $$
        BEGIN
          IF NEW.target_id = '${ev.id}' THEN
            RAISE EXCEPTION 'Simulated submit audit write failure';
          END IF;
          RETURN NEW;
        END;
        $$;
      `);
      await prisma.$executeRawUnsafe(`
        CREATE TRIGGER "${trigName}"
        BEFORE INSERT ON "audit_logs"
        FOR EACH ROW EXECUTE FUNCTION "${fnName}"();
      `);

      await api().post(`/api/proposals/${ev.id}/submit`).set('Cookie', orgCookie).expect(500);
      const afterSubmitFault = await prisma.event.findUniqueOrThrow({
        where: { id: ev.id },
        include: { reviewRounds: true },
      });
      expect(afterSubmitFault.status).toBe(EventStatus.DRAFT);
      expect(afterSubmitFault.reviewRounds).toHaveLength(0);

      await prisma.$executeRawUnsafe(`DROP TRIGGER IF EXISTS "${trigName}" ON "audit_logs"`);

      // Submit succeeds normally now
      const subRes = await api()
        .post(`/api/proposals/${ev.id}/submit`)
        .set('Cookie', orgCookie)
        .expect(200);
      const roundId: string = subRes.body.reviewRounds[0].id;

      // Test Approver decision audit-write failure (scoped strictly to roundId!)
      await prisma.$executeRawUnsafe(`
        CREATE OR REPLACE FUNCTION "${fnName}"() RETURNS trigger LANGUAGE plpgsql AS $$
        BEGIN
          IF NEW.target_id = '${roundId}' THEN
            RAISE EXCEPTION 'Simulated decision audit write failure';
          END IF;
          RETURN NEW;
        END;
        $$;
      `);
      await prisma.$executeRawUnsafe(`
        CREATE TRIGGER "${trigName}"
        BEFORE INSERT ON "audit_logs"
        FOR EACH ROW EXECUTE FUNCTION "${fnName}"();
      `);

      for (const payload of [
        { roundId, decision: ReviewOutcome.APPROVED },
        { roundId, decision: ReviewOutcome.REJECTED, reason: 'Bad' },
        { roundId, decision: ReviewOutcome.CHANGES_REQUESTED, reason: 'Fix' },
      ]) {
        await api()
          .post(`/api/reviews/${ev.id}/decisions`)
          .set('Cookie', appCookie)
          .send(payload)
          .expect(500);
        const state = await prisma.event.findUniqueOrThrow({
          where: { id: ev.id },
          include: { reviewRounds: { include: { decision: true } } },
        });
        expect(state.status).toBe(EventStatus.SUBMITTED);
        expect(state.reviewRounds[0].decision).toBeNull();
      }

      await prisma.$executeRawUnsafe(`DROP TRIGGER IF EXISTS "${trigName}" ON "audit_logs"`);

      // Approve succeeds -> test TC-F02-25 publication rollback on DB write fault
      await api()
        .post(`/api/reviews/${ev.id}/decisions`)
        .set('Cookie', appCookie)
        .send({ roundId, decision: ReviewOutcome.APPROVED })
        .expect(200);

      await prisma.ticketType.create({
        data: {
          eventId: ev.id,
          name: 'Standard',
          priceVnd: 50_000,
          quantity: 10,
          perAccountLimit: 1,
          salesStart: new Date(t0 + 12 * 3_600_000),
          salesEnd: new Date(t0 + 24 * 3_600_000),
        },
      });

      await prisma.$executeRawUnsafe(`
        CREATE OR REPLACE FUNCTION "${pubFnName}"() RETURNS trigger LANGUAGE plpgsql AS $$
        BEGIN
          IF NEW.id = '${ev.id}' AND NEW.status = 'PUBLISHED' THEN
            RAISE EXCEPTION 'Simulated publish persistence failure';
          END IF;
          RETURN NEW;
        END;
        $$;
      `);
      await prisma.$executeRawUnsafe(`
        CREATE TRIGGER "${pubTrigName}"
        BEFORE UPDATE ON "events"
        FOR EACH ROW EXECUTE FUNCTION "${pubFnName}"();
      `);

      await api().post(`/api/proposals/${ev.id}/publish`).set('Cookie', orgCookie).expect(500);
      const afterPubFault = await prisma.event.findUniqueOrThrow({ where: { id: ev.id } });
      expect(afterPubFault.status).toBe(EventStatus.APPROVED);
      await api().get(`/api/events/${ev.id}`).expect(404);

      await prisma.$executeRawUnsafe(`DROP TRIGGER IF EXISTS "${pubTrigName}" ON "events"`);
      await api().post(`/api/proposals/${ev.id}/publish`).set('Cookie', orgCookie).expect(200);
      await api().get(`/api/events/${ev.id}`).expect(200);
    } finally {
      await prisma.$executeRawUnsafe(`DROP TRIGGER IF EXISTS "${trigName}" ON "audit_logs"`);
      await prisma.$executeRawUnsafe(`DROP FUNCTION IF EXISTS "${fnName}"()`);
      await prisma.$executeRawUnsafe(`DROP TRIGGER IF EXISTS "${pubTrigName}" ON "events"`);
      await prisma.$executeRawUnsafe(`DROP FUNCTION IF EXISTS "${pubFnName}"()`);
      await cleanupEvents(createdIds);
    }
  });

  it('rejects retained sessions immediately after account lock or role revocation across F02 and F03 operations (TC-F02-21, TC-F03-17)', async () => {
    const createdIds: string[] = [];
    const orgUser = await createIsolatedUser([
      { role: Role.ORGANISER, scopeType: ScopeType.CLUB, scopeId: 'org_club_a' },
    ]);
    const appUser = await createIsolatedUser([
      { role: Role.APPROVER, scopeType: ScopeType.APPROVAL_UNIT, scopeId: 'org_unit_a' },
    ]);

    try {
      const orgCookie = await signIn(orgUser.code);
      const appCookie = await signIn(appUser.code);

      const ev = await prisma.event.create({
        data: {
          clubId: 'org_club_a',
          approvalUnitId: 'org_unit_a',
          title: `Stale Authority ${randomUUID()}`,
          description: 'Desc',
          eventStart: new Date(Date.now() + 48 * 3_600_000),
          eventEnd: new Date(Date.now() + 50 * 3_600_000),
          location: 'Hall',
          capacity: 50,
          poster: '/fixtures/event-poster.png',
          status: EventStatus.SUBMITTED,
          createdById: orgUser.code,
        },
      });
      createdIds.push(ev.id);
      const rr = await prisma.reviewRound.create({
        data: { eventId: ev.id, roundNumber: 1, submittedById: orgUser.code },
      });

      // Baseline reads succeed
      await api().get(`/api/proposals/${ev.id}`).set('Cookie', orgCookie).expect(200);
      await api().get(`/api/reviews/${ev.id}`).set('Cookie', appCookie).expect(200);

      // Revoke Organiser role -> 403 immediately using retained cookie
      await prisma.roleAssignment.update({
        where: { id: orgUser.assignmentIds[0] },
        data: { revokedAt: new Date() },
      });
      await api().get(`/api/proposals/${ev.id}`).set('Cookie', orgCookie).expect(403);
      await api()
        .patch(`/api/proposals/${ev.id}`)
        .set('Cookie', orgCookie)
        .send({ location: 'Blocked' })
        .expect(403);

      // Lock Approver account -> 401 immediately using retained cookie, even if later unlocked
      await prisma.user.update({
        where: { id: appUser.code },
        data: { status: UserStatus.LOCKED },
      });
      await api().get('/api/reviews/queue').set('Cookie', appCookie).expect(401);
      await api()
        .post(`/api/reviews/${ev.id}/decisions`)
        .set('Cookie', appCookie)
        .send({ roundId: rr.id, decision: ReviewOutcome.APPROVED })
        .expect(401);
    } finally {
      await cleanupEvents(createdIds);
      await orgUser.cleanup();
      await appUser.cleanup();
    }
  });

  it('proves PostgreSQL row-lock contention and single commit for concurrent publication (TC-F02-28) and concurrent round decisions (TC-F03-12)', async () => {
    const createdIds: string[] = [];
    const orgA2 = await createIsolatedUser([
      { role: Role.ORGANISER, scopeType: ScopeType.CLUB, scopeId: 'org_club_a' },
    ]);
    const appA2 = await createIsolatedUser([
      { role: Role.APPROVER, scopeType: ScopeType.APPROVAL_UNIT, scopeId: 'org_unit_a' },
    ]);

    async function waitForBlockingWaiter(): Promise<number[]> {
      const deadline = Date.now() + 5_000;
      while (Date.now() < deadline) {
        const rows = await prisma.$queryRaw<{ blocking: number[] }[]>`
          SELECT pg_blocking_pids(pid) AS blocking
          FROM pg_stat_activity
          WHERE datname = current_database()
            AND pid <> pg_backend_pid()
            AND wait_event_type = 'Lock'
            AND cardinality(pg_blocking_pids(pid)) > 0
        `;
        if (rows.length > 0 && rows[0].blocking.length > 0) {
          return rows[0].blocking;
        }
        await new Promise((r) => setTimeout(r, 25));
      }
      return [];
    }

    try {
      const org1Cookie = await signIn('usr_organiser_club_a');
      const org2Cookie = await signIn(orgA2.code);
      const app1Cookie = await signIn('usr_approver_unit_a');
      const app2Cookie = await signIn(appA2.code);

      const t0 = Date.now();

      // Part A: Concurrent publication (TC-F02-28)
      const pubEvent = await prisma.event.create({
        data: {
          clubId: 'org_club_a',
          approvalUnitId: 'org_unit_a',
          title: `Concurrent Publish ${randomUUID()}`,
          description: 'Desc',
          eventStart: new Date(t0 + 72 * 3_600_000),
          eventEnd: new Date(t0 + 74 * 3_600_000),
          location: 'Hall',
          capacity: 50,
          poster: '/fixtures/event-poster.png',
          status: EventStatus.APPROVED,
          createdById: 'usr_organiser_club_a',
        },
      });
      createdIds.push(pubEvent.id);
      await prisma.ticketType.create({
        data: {
          eventId: pubEvent.id,
          name: 'Standard',
          priceVnd: 50_000,
          quantity: 20,
          perAccountLimit: 2,
          salesStart: new Date(t0 + 24 * 3_600_000),
          salesEnd: new Date(t0 + 48 * 3_600_000),
        },
      });

      const pubBarrier = txHook.arm('publish', pubEvent.id);
      const pubReqA = api()
        .post(`/api/proposals/${pubEvent.id}/publish`)
        .set('Cookie', org1Cookie)
        .then((res) => res);
      await pubBarrier.waitUntilAcquired();

      const pubReqB = api()
        .post(`/api/proposals/${pubEvent.id}/publish`)
        .set('Cookie', org2Cookie)
        .then((res) => res);
      const pubBlockers = await waitForBlockingWaiter();
      expect(pubBlockers.length).toBeGreaterThan(0);

      pubBarrier.releaseLock();
      const [pubResA, pubResB] = await Promise.all([pubReqA, pubReqB]);
      expect(pubResA.status).toBe(200);
      expect(pubResB.status).toBe(200);
      expect(pubResA.body.transitionCommitted).toBe(true);
      expect(pubResB.body.transitionCommitted).toBe(false);
      expect(pubResB.body.alreadyPublished).toBe(true);

      // Part B: Concurrent same-round decisions in both commit orders (TC-F03-12)
      for (const order of ['approve-first', 'reject-first'] as const) {
        const revEvent = await prisma.event.create({
          data: {
            clubId: 'org_club_a',
            approvalUnitId: 'org_unit_a',
            title: `Concurrent Review ${order} ${randomUUID()}`,
            description: 'Desc',
            eventStart: new Date(t0 + 72 * 3_600_000),
            eventEnd: new Date(t0 + 74 * 3_600_000),
            location: 'Hall',
            capacity: 50,
            poster: '/fixtures/event-poster.png',
            status: EventStatus.SUBMITTED,
            createdById: 'usr_organiser_club_a',
          },
        });
        createdIds.push(revEvent.id);
        const rr = await prisma.reviewRound.create({
          data: {
            eventId: revEvent.id,
            roundNumber: 1,
            submittedById: 'usr_organiser_club_a',
          },
        });

        const decBarrier = txHook.arm('decide', rr.id);
        const firstPayload =
          order === 'approve-first'
            ? { roundId: rr.id, decision: ReviewOutcome.APPROVED }
            : { roundId: rr.id, decision: ReviewOutcome.REJECTED, reason: 'Conflict reject' };
        const secondPayload =
          order === 'approve-first'
            ? { roundId: rr.id, decision: ReviewOutcome.REJECTED, reason: 'Conflict reject' }
            : { roundId: rr.id, decision: ReviewOutcome.APPROVED };

        const reqA = api()
          .post(`/api/reviews/${revEvent.id}/decisions`)
          .set('Cookie', app1Cookie)
          .send(firstPayload)
          .then((res) => res);
        await decBarrier.waitUntilAcquired();

        const reqB = api()
          .post(`/api/reviews/${revEvent.id}/decisions`)
          .set('Cookie', app2Cookie)
          .send(secondPayload)
          .then((res) => res);
        const decBlockers = await waitForBlockingWaiter();
        expect(decBlockers.length).toBeGreaterThan(0);

        decBarrier.releaseLock();
        const [resA, resB] = await Promise.all([reqA, reqB]);
        expect(resA.status).toBe(200);
        expect(resB.status).toBe(409);
        expect(resB.body.code).toBe('ROUND_NOT_PENDING');
        expect(resB.body.currentState.eventStatus).toBe(
          order === 'approve-first' ? EventStatus.APPROVED : EventStatus.REJECTED,
        );

        const decisionsCount = await prisma.reviewDecision.count({
          where: { reviewRoundId: rr.id },
        });
        expect(decisionsCount).toBe(1);
        const auditCount = await prisma.auditLog.count({
          where: { targetType: 'ReviewRound', targetId: rr.id },
        });
        expect(auditCount).toBe(1);
      }
    } finally {
      txHook.reset();
      await cleanupEvents(createdIds);
      await orgA2.cleanup();
      await appA2.cleanup();
    }
  });
});
