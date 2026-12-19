import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { randomUUID } from 'node:crypto';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import {
  EventStatus,
  OrganisationStatus,
  OrganisationType,
  type Prisma,
  ReviewOutcome,
  Role,
  ScopeType,
  UserStatus,
} from '../generated/prisma/client.js';
import { AppModule } from '../src/app.module.js';
import { configureApp } from '../src/configure-app.js';
import { ClockService } from '../src/events/clock.service.js';
import { MAX_POSTER_BYTES } from '../src/events/poster.validator.js';
import {
  buildValidBaselineJpeg,
  buildValidPngOfExactSize,
} from '../src/events/test-image-fixtures.js';
import { TX_HOOK, type TxHook } from '../src/events/tx-hook.js';
import { PrismaService } from '../src/prisma.service.js';

const WEB_ORIGIN = 'http://localhost:3000';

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
  private holderPid: number | null = null;
  private acquired: ReturnType<typeof deferred> | null = null;
  private release: ReturnType<typeof deferred> | null = null;

  arm(operation: string, targetId: string) {
    this.armedOp = operation;
    this.armedTargetId = targetId;
    this.holderPid = null;
    this.acquired = deferred();
    this.release = deferred();
    return {
      waitUntilAcquired: () => this.acquired!.promise,
      getHolderPid: () => this.holderPid,
      releaseLock: () => this.release!.resolve(),
    };
  }

  reset() {
    this.release?.resolve();
    this.armedOp = null;
    this.armedTargetId = null;
    this.holderPid = null;
    this.acquired = null;
    this.release = null;
  }

  async onAfterLock(
    operation: string,
    targetId: string,
    tx?: Prisma.TransactionClient,
  ): Promise<void> {
    if (this.armedOp === operation && this.armedTargetId === targetId) {
      this.armedOp = null;
      this.armedTargetId = null;
      if (tx) {
        const rows = await tx.$queryRaw<{ pid: number }[]>`
          SELECT pg_backend_pid() AS pid
        `;
        this.holderPid = rows[0]?.pid ?? null;
      }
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

  const validSmallPng = `data:image/png;base64,${buildValidPngOfExactSize(128).toString('base64')}`;
  const validJpeg = `data:image/jpeg;base64,${buildValidBaselineJpeg().toString('base64')}`;

  const api = () => request(app.getHttpServer());
  async function expectDeniedPublication(
    id: string,
    organiser: string,
    code: 'EVENT_NOT_APPROVED' | 'MISSING_TICKET_TYPES',
  ) {
    const snapshot = () => prisma.event.findUniqueOrThrow({
      where: { id },
      include: {
        ticketTypes: { orderBy: { id: 'asc' } },
        reviewRounds: { orderBy: { roundNumber: 'asc' }, include: { decision: true } },
      },
    });
    const history = `/api/proposals/${id}/history`;
    const before = await snapshot();
    const previous = await api().get(history).set('Cookie', organiser).expect(200);
    const result = await api()
      .post(`/api/proposals/${id}/publish`)
      .set('Origin', WEB_ORIGIN)
      .set('Cookie', organiser)
      .expect(code === 'EVENT_NOT_APPROVED' ? 409 : 400);
    expect(result.body.code).toBe(code);
    if (code === 'MISSING_TICKET_TYPES') {
      expect(result.body.errors?.ticketTypes).toContain('Ticket Type');
    }
    expect(await snapshot()).toEqual(before);
    const current = await api().get(history).set('Cookie', organiser).expect(200);
    expect(current.body).toEqual(previous.body);
    await api().get(history).expect(401);
    await api().get(`/api/events/${id}`).expect(404);
    const catalogue = await api().get('/api/events').expect(200);
    expect(catalogue.body).not.toContainEqual(expect.objectContaining({ id }));
  }


  async function signIn(userCode: string): Promise<string> {
    const res = await api()
      .post('/api/dev/login')
      .set('Origin', WEB_ORIGIN)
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
    await prisma.allocation.deleteMany({ where: { ticketType: { eventId: { in: eventIds } } } });
    await prisma.ticketType.deleteMany({ where: { eventId: { in: eventIds } } });
    await prisma.event.deleteMany({ where: { id: { in: eventIds } } });
  }

  async function waitForBlockedByHolder(holderPid: number): Promise<number[]> {
    const deadline = Date.now() + 5_000;
    while (Date.now() < deadline) {
      const rows = await prisma.$queryRaw<{ pid: number }[]>`
        SELECT pid
        FROM pg_stat_activity
        WHERE datname = current_database()
          AND pid <> pg_backend_pid()
          AND wait_event_type = 'Lock'
          AND ${holderPid} = ANY(pg_blocking_pids(pid))
      `;
      if (rows.length > 0) {
        return rows.map((r) => r.pid);
      }
      await new Promise((r) => setTimeout(r, 25));
    }
    return [];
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

  it('shows the seeded Changes Requested snapshot in review detail and history', async () => {
    const cookie = await signIn('usr_approver_unit_a');
    const eventId = 'evt_changes_requested';
    const title = 'Event Awaiting Changes';
    const detail = await api().get(`/api/reviews/${eventId}`).set('Cookie', cookie).expect(200);
    expect(detail.body.title).toBe(title);
    const history = await api().get('/api/reviews/history').query({ q: title }).set('Cookie', cookie).expect(200);
    expect(history.body).toContainEqual(expect.objectContaining({ eventId, eventTitle: title }));
  });

  it('enforces exact WEB_ORIGIN (missing & wrong Origin -> 403) across all 5 write endpoints without mutating data (P1 #1)', async () => {
    const createdIds: string[] = [];
    try {
      const orgCookie = await signIn('usr_organiser_club_a');
      const appCookie = await signIn('usr_approver_unit_a');
      const t0 = Date.now();

      const subEv = await prisma.event.create({
        data: {
          clubId: 'org_club_a',
          approvalUnitId: 'org_unit_a',
          title: `Origin Guard Event ${randomUUID()}`,
          description: 'Desc',
          eventStart: new Date(t0 + 48 * 3_600_000),
          eventEnd: new Date(t0 + 50 * 3_600_000),
          location: 'Hall A',
          capacity: 50,
          poster: '/fixtures/event-poster.png',
          status: EventStatus.SUBMITTED,
          createdById: 'usr_organiser_club_a',
        },
      });
      createdIds.push(subEv.id);
      const rr = await prisma.reviewRound.create({
        data: {
          eventId: subEv.id,
          roundNumber: 1,
          submittedById: 'usr_organiser_club_a',
        },
      });

      const badOrigins: (string | undefined)[] = [undefined, 'https://attacker.example'];
      for (const originHeader of badOrigins) {
        const sendReq = (req: request.Test) =>
          originHeader ? req.set('Origin', originHeader) : req;

        await sendReq(
          api()
            .post('/api/proposals')
            .set('Cookie', orgCookie)
            .send({
              clubId: 'org_club_a',
              title: 'Blocked CSRF Draft',
              description: 'Desc',
              eventStart: new Date(t0 + 48 * 3_600_000).toISOString(),
              eventEnd: new Date(t0 + 50 * 3_600_000).toISOString(),
              location: 'Hall A',
              capacity: 50,
              poster: validSmallPng,
            }),
        ).expect(403);

        await sendReq(
          api()
            .patch(`/api/proposals/${subEv.id}`)
            .set('Cookie', orgCookie)
            .send({ location: 'Tampered' }),
        ).expect(403);

        await sendReq(
          api().post(`/api/proposals/${subEv.id}/submit`).set('Cookie', orgCookie),
        ).expect(403);

        await sendReq(
          api().post(`/api/proposals/${subEv.id}/publish`).set('Cookie', orgCookie),
        ).expect(403);

        await sendReq(
          api()
            .post(`/api/reviews/${subEv.id}/decisions`)
            .set('Cookie', appCookie)
            .send({ roundId: rr.id, decision: ReviewOutcome.APPROVED }),
        ).expect(403);
      }

      const fresh = await prisma.event.findUniqueOrThrow({
        where: { id: subEv.id },
        include: { reviewRounds: { include: { decision: true } } },
      });
      expect(fresh.location).toBe('Hall A');
      expect(fresh.status).toBe(EventStatus.SUBMITTED);
      expect(fresh.reviewRounds[0].decision).toBeNull();
    } finally {
      await cleanupEvents(createdIds);
    }
  });

  it('creates Draft with genuine 5,242,879/5,242,880 PNG and JPEG, rejects 5,242,881 PNG, denies Approver reading Drafts, and keeps Draft hidden from Guests (TC-F02-01..04, TC-F02-18, P1 #2, P1 #3)', async () => {
    const createdIds: string[] = [];
    try {
      const organiserCookie = await signIn('usr_organiser_club_a');
      const approverCookie = await signIn('usr_approver_unit_a');
      const attendeeCookie = await signIn('usr_attendee');

      const start = new Date(Date.now() + 72 * 3_600_000).toISOString();
      const end = new Date(Date.now() + 74 * 3_600_000).toISOString();

      await api()
        .post('/api/proposals')
        .set('Origin', WEB_ORIGIN)
        .set('Cookie', attendeeCookie)
        .send({
          clubId: 'org_club_a',
          title: 'Denied Attendee Draft',
          description: 'Desc',
          eventStart: start,
          eventEnd: end,
          location: 'Hall',
          capacity: 50,
          poster: validSmallPng,
        })
        .expect(403);

      await api()
        .post('/api/proposals')
        .set('Origin', WEB_ORIGIN)
        .set('Cookie', organiserCookie)
        .send({
          clubId: 'org_club_b',
          title: 'Denied Wrong Club Draft',
          description: 'Desc',
          eventStart: start,
          eventEnd: end,
          location: 'Hall',
          capacity: 50,
          poster: validSmallPng,
        })
        .expect(403);

      const underPng = buildValidPngOfExactSize(MAX_POSTER_BYTES - 1);
      const exactPng = buildValidPngOfExactSize(MAX_POSTER_BYTES);
      const overPng = buildValidPngOfExactSize(MAX_POSTER_BYTES + 1);

      const underRes = await api()
        .post('/api/proposals')
        .set('Origin', WEB_ORIGIN)
        .set('Cookie', organiserCookie)
        .send({
          clubId: 'org_club_a',
          title: `F02 Under 5MiB ${randomUUID()}`,
          description: 'Valid PNG 5242879',
          eventStart: start,
          eventEnd: end,
          location: 'Hall A',
          capacity: 50,
          poster: `data:image/png;base64,${underPng.toString('base64')}`,
        })
        .expect(201);
      createdIds.push(underRes.body.id);

      const okRes = await api()
        .post('/api/proposals')
        .set('Origin', WEB_ORIGIN)
        .set('Cookie', organiserCookie)
        .send({
          clubId: 'org_club_a',
          title: `F02 Exact 5MiB ${randomUUID()}`,
          description: 'Valid PNG 5242880',
          eventStart: start,
          eventEnd: end,
          location: 'Hall A',
          capacity: 50,
          poster: `data:image/png;base64,${exactPng.toString('base64')}`,
        })
        .expect(201);
      createdIds.push(okRes.body.id);

      const jpegRes = await api()
        .post('/api/proposals')
        .set('Origin', WEB_ORIGIN)
        .set('Cookie', organiserCookie)
        .send({
          clubId: 'org_club_a',
          title: `F02 JPEG ${randomUUID()}`,
          description: 'Valid JPEG',
          eventStart: start,
          eventEnd: end,
          location: 'Hall A',
          capacity: 50,
          poster: validJpeg,
        })
        .expect(201);
      createdIds.push(jpegRes.body.id);

      // Approver in same unit MUST be denied reading unsubmitted Draft detail or history (P1 #2)
      await api().get(`/api/reviews/${okRes.body.id}`).set('Cookie', approverCookie).expect(403);
      await api().get(`/api/reviews/${okRes.body.id}/history`).set('Cookie', approverCookie).expect(403);

      // Draft hidden from public catalogue & public detail
      await api().get(`/api/events/${okRes.body.id}`).expect(404);
      const catalogue = await api().get('/api/events').expect(200);
      expect(
        (catalogue.body as { id: string }[]).some((e) => e.id === okRes.body.id),
      ).toBe(false);

      // 5,242,881 bytes rejected with poster field error
      const overTitle = `F02 Over 5MiB ${randomUUID()}`;
      const overRes = await api()
        .post('/api/proposals')
        .set('Origin', WEB_ORIGIN)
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
  }, 20_000);

  it('enforces full F02/F03 lifecycle, own-Club list isolation, rejection & new proposal, invalid config publish denial, and BR-12 t_lock boundaries (TC-F02-05..19, TC-F02-22, TC-F03-01..15)', async () => {
    const createdIds: string[] = [];
    const orgA2 = await createIsolatedUser([
      { role: Role.ORGANISER, scopeType: ScopeType.CLUB, scopeId: 'org_club_a' },
    ]);
    const appA2 = await createIsolatedUser([
      { role: Role.APPROVER, scopeType: ScopeType.APPROVAL_UNIT, scopeId: 'org_unit_a' },
    ]);
    const appB = await createIsolatedUser([
      { role: Role.APPROVER, scopeType: ScopeType.APPROVAL_UNIT, scopeId: 'org_unit_b' },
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

      const uniqueTitle = `Lifecycle Workshop ${randomUUID()}`;
      const createRes = await api()
        .post('/api/proposals')
        .set('Origin', WEB_ORIGIN)
        .set('Cookie', org1Cookie)
        .send({
          clubId: 'org_club_a',
          title: uniqueTitle,
          description: 'Initial description',
          eventStart: eventStart.toISOString(),
          eventEnd: eventEnd.toISOString(),
          location: 'Room 101',
          capacity: 60,
          poster: validSmallPng,
        })
        .expect(201);
      const eventId: string = createRes.body.id;
      createdIds.push(eventId);

      // Positive data in BOTH Club A and Club B; lists are strictly own-Club isolated (TC-F02-14)
      const clubBTitle = `Club B Draft ${randomUUID()}`;
      const clubBCreateRes = await api()
        .post('/api/proposals')
        .set('Origin', WEB_ORIGIN)
        .set('Cookie', orgBCookie)
        .send({
          clubId: 'org_club_b',
          title: clubBTitle,
          description: 'Club B description',
          eventStart: eventStart.toISOString(),
          eventEnd: eventEnd.toISOString(),
          location: 'Club B Hall',
          capacity: 40,
          poster: validSmallPng,
        })
        .expect(201);
      const clubBEventId: string = clubBCreateRes.body.id;
      createdIds.push(clubBEventId);

      const listClubA = await api().get('/api/proposals').set('Cookie', org1Cookie).expect(200);
      const clubAItems = listClubA.body as { id: string; clubId: string; status: EventStatus }[];
      expect(clubAItems.every((p) => p.clubId === 'org_club_a')).toBe(true);
      expect(clubAItems.some((p) => p.id === eventId && p.status === EventStatus.DRAFT)).toBe(true);
      expect(clubAItems.some((p) => p.id === clubBEventId)).toBe(false);

      const listClubB = await api().get('/api/proposals').set('Cookie', orgBCookie).expect(200);
      const clubBItems = listClubB.body as { id: string; clubId: string; status: EventStatus }[];
      expect(clubBItems.every((p) => p.clubId === 'org_club_b')).toBe(true);
      expect(clubBItems.some((p) => p.id === clubBEventId && p.status === EventStatus.DRAFT)).toBe(true);
      expect(clubBItems.some((p) => p.id === eventId)).toBe(false);

      // Edit preserves creator & routing (TC-F02-05)
      const editRes = await api()
        .patch(`/api/proposals/${eventId}`)
        .set('Origin', WEB_ORIGIN)
        .set('Cookie', org2Cookie)
        .send({ location: 'Auditorium B' })
        .expect(200);
      expect(editRes.body.location).toBe('Auditorium B');
      expect(editRes.body.createdById).toBe('usr_organiser_club_a');
      expect(editRes.body.clubId).toBe('org_club_a');
      expect(editRes.body.approvalUnitId).toBe('org_unit_a');

      // Immutable fields & explicit cleared poster rejected (TC-F02-05, TC-F02-24)
      await api()
        .patch(`/api/proposals/${eventId}`)
        .set('Origin', WEB_ORIGIN)
        .set('Cookie', org1Cookie)
        .send({ clubId: 'org_club_b', approvalUnitId: 'org_unit_b' })
        .expect(400);
      await api()
        .patch(`/api/proposals/${eventId}`)
        .set('Origin', WEB_ORIGIN)
        .set('Cookie', org1Cookie)
        .send({ poster: '' })
        .expect(400);

      // Direct proposal/history reads outside Club denied (TC-F02-15)
      await api().get(`/api/proposals/${eventId}`).set('Cookie', orgBCookie).expect(403);
      await api()
        .get(`/api/proposals/${eventId}/history`)
        .set('Cookie', orgBCookie)
        .expect(403);

      // Submit at eventStart rejected (TC-F02-09)
      clock.setNow(eventStart);
      await api()
        .post(`/api/proposals/${eventId}/submit`)
        .set('Origin', WEB_ORIGIN)
        .set('Cookie', org1Cookie)
        .expect(400);

      // Submit in future -> round 1 & exactly one queue entry in target unit (TC-F02-08, TC-F03-01)
      clock.setNow(new Date(t0));
      const sub1Res = await api()
        .post(`/api/proposals/${eventId}/submit`)
        .set('Origin', WEB_ORIGIN)
        .set('Cookie', org2Cookie)
        .expect(200);
      expect(sub1Res.body.status).toBe(EventStatus.SUBMITTED);
      expect(sub1Res.body.reviewRounds).toHaveLength(1);
      const round1Id: string = sub1Res.body.reviewRounds[0].id;
      expect(sub1Res.body.reviewRounds[0].roundNumber).toBe(1);
      expect(sub1Res.body.reviewRounds[0].submittedById).toBe(orgA2.code);

      // Repeated submit while Submitted rejected (TC-F02-11)
      await api()
        .post(`/api/proposals/${eventId}/submit`)
        .set('Origin', WEB_ORIGIN)
        .set('Cookie', org1Cookie)
        .expect(409);

      const queueRes = await api()
        .get('/api/reviews/queue')
        .set('Cookie', appACookie)
        .expect(200);
      expect(
        (queueRes.body as { eventId: string }[]).filter((q) => q.eventId === eventId),
      ).toHaveLength(1);

      // Direct review detail/history reads outside Approval Unit denied (TC-F03-04, TC-F03-15)
      await api().get(`/api/reviews/${eventId}`).set('Cookie', appBCookie).expect(403);
      await api()
        .get(`/api/reviews/${eventId}/history`)
        .set('Cookie', appBCookie)
        .expect(403);

      // Self-approval forbidden, read retained (TC-F03-09)
      const dualDetail = await api()
        .get(`/api/reviews/${eventId}`)
        .set('Cookie', dualCookie)
        .expect(200);
      expect(dualDetail.body.canDecide).toBe(false);
      await api()
        .post(`/api/reviews/${eventId}/decisions`)
        .set('Origin', WEB_ORIGIN)
        .set('Cookie', dualCookie)
        .send({ roundId: round1Id, decision: ReviewOutcome.APPROVED })
        .expect(403);

      // Missing mandatory text rejected (TC-F03-08)
      await api()
        .post(`/api/reviews/${eventId}/decisions`)
        .set('Origin', WEB_ORIGIN)
        .set('Cookie', appACookie)
        .send({
          roundId: round1Id,
          decision: ReviewOutcome.CHANGES_REQUESTED,
          reason: '   ',
        })
        .expect(400);
      await api()
        .post(`/api/reviews/${eventId}/decisions`)
        .set('Origin', WEB_ORIGIN)
        .set('Cookie', appACookie)
        .send({
          roundId: round1Id,
          decision: ReviewOutcome.REJECTED,
          reason: '',
        })
        .expect(400);

      // Request Changes (TC-F03-07)
      const chgRes = await api()
        .post(`/api/reviews/${eventId}/decisions`)
        .set('Origin', WEB_ORIGIN)
        .set('Cookie', appACookie)
        .send({
          roundId: round1Id,
          decision: ReviewOutcome.CHANGES_REQUESTED,
          reason: 'Adjust capacity to match tickets.',
        })
        .expect(200);
      expect(chgRes.body.status).toBe(EventStatus.CHANGES_REQUESTED);

      // Configure via F04 so F03 review and F02 publishing exercise the same ticket data.
      for (const ticket of [
        { name: 'Free Ticket', priceVnd: 0, quantity: 20, hours: 48 },
        { name: 'Standard Ticket', priceVnd: 50_000, quantity: 30, hours: 72 },
      ]) {
        await api()
          .post(`/api/organiser/events/${eventId}/ticket-types`)
          .set('Origin', WEB_ORIGIN)
          .set('Cookie', org1Cookie)
          .send({
            name: ticket.name,
            priceVnd: ticket.priceVnd,
            quantity: ticket.quantity,
            perAccountLimit: 2,
            salesStart: new Date(t0 + 24 * 3_600_000).toISOString(),
            salesEnd: new Date(t0 + ticket.hours * 3_600_000).toISOString(),
          })
          .expect(201);
      }
      await api().get(`/api/events/${eventId}/ticket-types`).expect(404);

      // TC-F02-13: valid F04 tickets cannot replace approval.
      await expectDeniedPublication(eventId, org1Cookie, 'EVENT_NOT_APPROVED');

      // Approver detail shows configured tickets (TC-F03-03)
      const detailWithTickets = await api()
        .get(`/api/reviews/${eventId}`)
        .set('Cookie', appACookie)
        .expect(200);
      expect(detailWithTickets.body.ticketTypes).toHaveLength(2);

      const unapprovedPublish = await api()
        .post(`/api/proposals/${eventId}/publish`)
        .set('Origin', WEB_ORIGIN)
        .set('Cookie', org1Cookie)
        .expect(409);
      expect(unapprovedPublish.body.code).toBe('EVENT_NOT_APPROVED');
      expect((await prisma.event.findUniqueOrThrow({ where: { id: eventId } })).status).toBe(
        EventStatus.CHANGES_REQUESTED,
      );
      await api().get(`/api/events/${eventId}`).expect(404);

      // Ticket boundary edit denials (TC-F02-06)
      await api()
        .patch(`/api/proposals/${eventId}`)
        .set('Origin', WEB_ORIGIN)
        .set('Cookie', org1Cookie)
        .send({ capacity: 49 })
        .expect(400);
      await api()
        .patch(`/api/proposals/${eventId}`)
        .set('Origin', WEB_ORIGIN)
        .set('Cookie', org1Cookie)
        .send({ eventStart: new Date(t0 + 71 * 3_600_000).toISOString() })
        .expect(400);

      // Valid boundary edit: capacity == sum(quantity), eventStart == max(salesEnd) (TC-F02-19)
      const boundaryEdit = await api()
        .patch(`/api/proposals/${eventId}`)
        .set('Origin', WEB_ORIGIN)
        .set('Cookie', org1Cookie)
        .send({
          capacity: 50,
          eventStart: new Date(t0 + 72 * 3_600_000).toISOString(),
          eventEnd: new Date(t0 + 74 * 3_600_000).toISOString(),
        })
        .expect(200);
      expect(boundaryEdit.body.capacity).toBe(50);

      // FR-F03-02/06/07: only the organiser can see edits until the next submission.
      const privateTitle = `Private ${randomUUID()}`;
      await api()
        .patch(`/api/proposals/${eventId}`)
        .set('Origin', WEB_ORIGIN)
        .set('Cookie', org1Cookie)
        .send({ title: privateTitle, description: 'Private revision' })
        .expect(200);
      const review = await api().get(`/api/reviews/${eventId}`).set('Cookie', appACookie).expect(200);
      expect(review.body.title).toBe(uniqueTitle);
      expect(review.body.description).toBe(detailWithTickets.body.description);
      expect(review.body.capacity).toBe(detailWithTickets.body.capacity);
      const prior = await api()
        .get(`/api/reviews/${eventId}/history`)
        .set('Cookie', appACookie)
        .expect(200);
      expect(prior.body.title).toBe(uniqueTitle);
      expect(prior.body.reviewRounds).toHaveLength(1);
      const search = (q: string) => api().get('/api/reviews/history').query({ q }).set('Cookie', appACookie);
      await search(privateTitle).expect(200, []);
      const visible = await search(uniqueTitle).expect(200);
      expect(visible.body).toContainEqual(expect.objectContaining({ eventId, eventTitle: uniqueTitle }));
      await api()
        .patch(`/api/proposals/${eventId}`)
        .set('Origin', WEB_ORIGIN)
        .set('Cookie', org1Cookie)
        .send({ title: uniqueTitle })
        .expect(200);

      // Resubmit -> round 2, round 1 preserved (TC-F02-10)
      const sub2Res = await api()
        .post(`/api/proposals/${eventId}/submit`)
        .set('Origin', WEB_ORIGIN)
        .set('Cookie', org1Cookie)
        .expect(200);
      expect(sub2Res.body.status).toBe(EventStatus.SUBMITTED);
      expect(sub2Res.body.reviewRounds).toHaveLength(2);
      const revised = await api().get(`/api/reviews/${eventId}`).set('Cookie', appACookie).expect(200);
      expect(revised.body.description).toBe('Private revision');
      expect(revised.body.capacity).toBe(50);
      const round2Id: string = sub2Res.body.reviewRounds[1].id;
      expect(sub2Res.body.reviewRounds[1].roundNumber).toBe(2);
      expect(sub2Res.body.reviewRounds[0].decision.decision).toBe(
        ReviewOutcome.CHANGES_REQUESTED,
      );

      // Decision targeting stale round 1 while round 2 is pending -> 409 conflict & unchanged data (TC-F03-10)
      const staleRoundRes = await api()
        .post(`/api/reviews/${eventId}/decisions`)
        .set('Origin', WEB_ORIGIN)
        .set('Cookie', appACookie)
        .send({ roundId: round1Id, decision: ReviewOutcome.APPROVED })
        .expect(409);
      expect(staleRoundRes.body.code).toBe('ROUND_NOT_PENDING');
      const afterStale = await prisma.event.findUniqueOrThrow({
        where: { id: eventId },
        include: { reviewRounds: { orderBy: { roundNumber: 'asc' }, include: { decision: true } } },
      });
      expect(afterStale.status).toBe(EventStatus.SUBMITTED);
      expect(afterStale.reviewRounds[0].decision?.decision).toBe(ReviewOutcome.CHANGES_REQUESTED);
      expect(afterStale.reviewRounds[1].decision).toBeNull();

      // Approve round 2 (TC-F03-05, TC-F03-11)
      const app2Cookie = await signIn(appA2.code);
      const approvedRes = await api()
        .post(`/api/reviews/${eventId}/decisions`)
        .set('Origin', WEB_ORIGIN)
        .set('Cookie', app2Cookie)
        .send({ roundId: round2Id, decision: ReviewOutcome.APPROVED })
        .expect(200);
      expect(approvedRes.body.status).toBe(EventStatus.APPROVED);

      // Both permitted readers view complete 2-round history while deciding account stays internal (TC-F03-11)
      const orgHistory = await api()
        .get(`/api/proposals/${eventId}/history`)
        .set('Cookie', org1Cookie)
        .expect(200);
      expect(orgHistory.body.reviewRounds).toHaveLength(2);
      const appHistory = await api()
        .get(`/api/reviews/${eventId}/history`)
        .set('Cookie', appACookie)
        .expect(200);
      expect(appHistory.body.reviewRounds).toHaveLength(2);
      for (const payload of [orgHistory.body, appHistory.body, approvedRes.body]) {
        for (const r of payload.reviewRounds as Array<{
          approvalUnit: { id: string };
          decision: Record<string, unknown>;
        }>) {
          expect(r.approvalUnit.id).toBe('org_unit_a');
          expect(typeof r.decision.decidedAt).toBe('string');
          expect(r.decision.approverId).toBeUndefined();
          expect(r.decision.approver).toBeUndefined();
        }
      }
      const internalDecisions = await prisma.reviewDecision.findMany({
        where: { reviewRound: { eventId } },
        include: { reviewRound: { select: { roundNumber: true } } },
        orderBy: { reviewRound: { roundNumber: 'asc' } },
      });
      expect(
        internalDecisions.map((d) => ({
          roundNumber: d.reviewRound.roundNumber,
          approverId: d.approverId,
        })),
      ).toEqual([
        { roundNumber: 1, approverId: 'usr_approver_unit_a' },
        { roundNumber: 2, approverId: appA2.code },
      ]);

      // History search by title scoped to unit A: two decided rounds for one Event + non-matching empty search + wrong-unit isolation (TC-F03-13, TC-F03-14)
      const round1DecisionId: string = approvedRes.body.reviewRounds[0].decision.id;
      const round2DecisionId: string = approvedRes.body.reviewRounds[1].decision.id;
      expect(round1DecisionId).toBeTruthy();
      expect(round2DecisionId).toBeTruthy();
      expect(round2DecisionId).not.toBe(round1DecisionId);

      const searchFound = await api()
        .get(`/api/reviews/history?q=${encodeURIComponent(uniqueTitle)}`)
        .set('Cookie', appACookie)
        .expect(200);
      const foundItems = searchFound.body as Array<{
        id: string;
        decision: ReviewOutcome;
        reason: string | null;
        roundId: string;
        roundNumber: number;
        eventId: string;
        eventTitle: string;
        club: { id: string };
        approvalUnit: { id: string };
      }>;
      expect(foundItems).toHaveLength(2);
      expect(foundItems.every((item) => item.eventId === eventId)).toBe(true);
      expect(foundItems.every((item) => item.eventTitle === uniqueTitle)).toBe(true);
      expect(foundItems.every((item) => item.club.id === 'org_club_a')).toBe(true);
      expect(foundItems.every((item) => item.approvalUnit.id === 'org_unit_a')).toBe(true);
      expect(
        foundItems.every(
          (item) =>
            !('approver' in (item as Record<string, unknown>)) &&
            !('approverId' in (item as Record<string, unknown>)),
        ),
      ).toBe(true);
      expect(
        foundItems
          .map((item) => ({
            id: item.id,
            roundId: item.roundId,
            roundNumber: item.roundNumber,
            decision: item.decision,
            reason: item.reason,
          }))
          .sort((a, b) => a.roundNumber - b.roundNumber),
      ).toEqual([
        {
          id: round1DecisionId,
          roundId: round1Id,
          roundNumber: 1,
          decision: ReviewOutcome.CHANGES_REQUESTED,
          reason: 'Adjust capacity to match tickets.',
        },
        {
          id: round2DecisionId,
          roundId: round2Id,
          roundNumber: 2,
          decision: ReviewOutcome.APPROVED,
          reason: null,
        },
      ]);

      const searchEmpty = await api()
        .get('/api/reviews/history?q=NonexistentOceanForumXYZ')
        .set('Cookie', appACookie)
        .expect(200);
      expect(searchEmpty.body).toEqual([]);
      expect(
        await prisma.reviewDecision.count({
          where: { reviewRound: { eventId } },
        }),
      ).toBe(2);

      const searchWrongUnit = await api()
        .get(`/api/reviews/history?q=${encodeURIComponent(uniqueTitle)}`)
        .set('Cookie', appBCookie)
        .expect(200);
      expect(searchWrongUnit.body).toEqual([]);

      // Pre-publish: Approved Event is still hidden from Guests
      await api().get(`/api/events/${eventId}`).expect(404);

      // Publish & repeat publish + public payload must NOT leak review history (TC-F02-22)
      clock.setNow(new Date(t0 + 24 * 3_600_000 + 1_000));
      const pub1 = await api()
        .post(`/api/proposals/${eventId}/publish`)
        .set('Origin', WEB_ORIGIN)
        .set('Cookie', org1Cookie)
        .expect(200);
      expect(pub1.body.transitionCommitted).toBe(true);
      expect(pub1.body.alreadyPublished).toBe(false);
      expect(pub1.body.event.status).toBe(EventStatus.PUBLISHED);

      const pub2 = await api()
        .post(`/api/proposals/${eventId}/publish`)
        .set('Origin', WEB_ORIGIN)
        .set('Cookie', org1Cookie)
        .expect(200);
      expect(pub2.body.alreadyPublished).toBe(true);
      expect(pub2.body.transitionCommitted).toBe(false);
      expect((await prisma.event.findUniqueOrThrow({ where: { id: eventId } })).status).toBe(
        EventStatus.PUBLISHED,
      );

      const pubDetail = await api().get(`/api/events/${eventId}`).expect(200);
      expect(pubDetail.body.title).toBe(uniqueTitle);
      expect(pubDetail.body.reviewRounds).toBeUndefined();
      expect(pubDetail.body.ticketTypes).toHaveLength(2);
      const publicTypes = await api().get(`/api/events/${eventId}/ticket-types`).expect(200);
      expect(publicTypes.body.ticketTypes).toHaveLength(2);
      for (const ticket of pubDetail.body.ticketTypes as Array<{
        id: string;
        priceVnd: number;
        availableCount: number;
      }>) {
        expect(publicTypes.body.ticketTypes).toContainEqual(expect.objectContaining({
          id: ticket.id,
          priceVnd: ticket.priceVnd,
          availableCount: ticket.availableCount,
        }));
      }

      // TC-F02-12: Use the database clock precision and retain the coarse controls.
      const tLockMs = t0 + 24 * 3_600_000;
      const approvedRounds = await prisma.reviewRound.findMany({
        where: { eventId },
        orderBy: { roundNumber: 'asc' },
        include: { decision: true },
      });
      const roundFixtures = approvedRounds.map(({ roundNumber, submittedById, submittedAt, decision }) => {
        if (!decision) throw new Error('Publication fixture requires a decision in every round.');
        return {
          roundNumber,
          submittedById,
          submittedAt,
          decision: {
            create: {
              approverId: decision.approverId,
              decision: decision.decision,
              reason: decision.reason,
              decidedAt: decision.decidedAt,
            },
          },
        };
      });
      for (const [label, offsetMs] of [
        ['one_hour_before_t_lock', -3_600_000],
        ['immediately_before_t_lock', -1],
        ['at_t_lock', 0],
        ['immediately_after_t_lock', 1],
        ['one_hour_after_t_lock', 3_600_000],
      ] as const) {
        const lockEvt = await prisma.event.create({
          data: {
            clubId: 'org_club_a',
            approvalUnitId: 'org_unit_a',
            title: `Publish ${label} ${randomUUID()}`,
            description: 'BR-12 boundary event',
            eventStart: new Date(t0 + 72 * 3_600_000),
            eventEnd: new Date(t0 + 74 * 3_600_000),
            location: 'Hall A',
            capacity: 60,
            poster: '/fixtures/event-poster.png',
            status: EventStatus.APPROVED,
            createdById: 'usr_organiser_club_a',
            reviewRounds: { create: roundFixtures },
          },
        });
        createdIds.push(lockEvt.id);
        const { salesStart } = await prisma.ticketType.create({
          data: {
            eventId: lockEvt.id,
            name: 'Standard',
            priceVnd: 50_000,
            quantity: 30,
            perAccountLimit: 2,
            salesStart: new Date(tLockMs),
            salesEnd: new Date(t0 + 48 * 3_600_000),
          },
          select: { salesStart: true },
        });
        expect(salesStart.getTime()).toBe(tLockMs);
        clock.setNow(new Date(tLockMs + offsetMs));
        expect(clock.now().getTime() - salesStart.getTime()).toBe(offsetMs);

        const historyPath = `/api/proposals/${lockEvt.id}/history`;
        const historyBefore = await api().get(historyPath).set('Cookie', org1Cookie).expect(200);
        const roundDecisions = (historyBefore.body.reviewRounds as {
          decision: { decision: ReviewOutcome };
        }[]).map((round) => round.decision.decision);
        expect(roundDecisions).toEqual([ReviewOutcome.CHANGES_REQUESTED, ReviewOutcome.APPROVED]);

        const beforeCatalogue = await api().get('/api/events').expect(200);
        expect((beforeCatalogue.body as { id: string }[]).some((event) => event.id === lockEvt.id)).toBe(false);
        await api().get(`/api/events/${lockEvt.id}`).expect(404);

        const res = await api()
          .post(`/api/proposals/${lockEvt.id}/publish`)
          .set('Origin', WEB_ORIGIN)
          .set('Cookie', org1Cookie)
          .expect(200);
        expect(res.body.transitionCommitted).toBe(true);
        expect(res.body.event.status).toBe(EventStatus.PUBLISHED);
        const storedEvent = await prisma.event.findUniqueOrThrow({
          where: { id: lockEvt.id },
          select: { status: true },
        });
        expect(storedEvent.status).toBe(EventStatus.PUBLISHED);

        const afterCatalogue = await api().get('/api/events').expect(200);
        expect((afterCatalogue.body as { id: string }[]).some((event) => event.id === lockEvt.id)).toBe(true);
        const pubView = await api().get(`/api/events/${lockEvt.id}`).expect(200);
        expect(pubView.body.id).toBe(lockEvt.id);
        expect(pubView.body.reviewRounds).toBeUndefined();
        const guestHistory = await api().get(historyPath).expect(401);
        expect(guestHistory.body.reviewRounds).toBeUndefined();

        const historyAfter = await api().get(historyPath).set('Cookie', org1Cookie).expect(200);
        expect(historyAfter.body.reviewRounds).toEqual(historyBefore.body.reviewRounds);
      }
      clock.setNow(new Date(t0));

      // TC-F02-13: Approved Event with missing tickets rejected on publish
      const noTicketEvt = await prisma.event.create({
        data: {
          clubId: 'org_club_a',
          approvalUnitId: 'org_unit_a',
          title: `No Tickets ${randomUUID()}`,
          description: 'Missing tickets',
          eventStart: new Date(t0 + 72 * 3_600_000),
          eventEnd: new Date(t0 + 74 * 3_600_000),
          location: 'Hall A',
          capacity: 50,
          poster: '/fixtures/event-poster.png',
          status: EventStatus.APPROVED,
          reviewRounds: { create: roundFixtures },
          createdById: 'usr_organiser_club_a',
        },
      });
      createdIds.push(noTicketEvt.id);
      await expectDeniedPublication(noTicketEvt.id, org1Cookie, 'MISSING_TICKET_TYPES');

      // Same-title search isolation across Unit A and Unit B (TC-F03-13)
      const sharedTitle = `Shared Forum ${randomUUID()}`;
      const unitBEvent = await prisma.event.create({
        data: {
          clubId: 'org_club_b',
          approvalUnitId: 'org_unit_b',
          title: sharedTitle,
          description: 'Unit B event',
          eventStart: new Date(t0 + 72 * 3_600_000),
          eventEnd: new Date(t0 + 74 * 3_600_000),
          location: 'Hall B',
          capacity: 40,
          poster: '/fixtures/event-poster.png',
          status: EventStatus.REJECTED,
          createdById: 'usr_organiser_club_b',
        },
      });
      createdIds.push(unitBEvent.id);
      const rrB = await prisma.reviewRound.create({
        data: {
          eventId: unitBEvent.id,
          roundNumber: 1,
          submittedById: 'usr_organiser_club_b',
        },
      });
      await prisma.reviewDecision.create({
        data: {
          reviewRoundId: rrB.id,
          approverId: appB.code,
          decision: ReviewOutcome.REJECTED,
          reason: 'Unit B rejected',
        },
      });

      const unitAEvent = await prisma.event.create({
        data: {
          clubId: 'org_club_a',
          approvalUnitId: 'org_unit_a',
          title: sharedTitle,
          description: 'Unit A event',
          eventStart: new Date(t0 + 72 * 3_600_000),
          eventEnd: new Date(t0 + 74 * 3_600_000),
          location: 'Hall A',
          capacity: 40,
          poster: '/fixtures/event-poster.png',
          status: EventStatus.APPROVED,
          createdById: 'usr_organiser_club_a',
        },
      });
      createdIds.push(unitAEvent.id);
      const rrA = await prisma.reviewRound.create({
        data: {
          eventId: unitAEvent.id,
          roundNumber: 1,
          submittedById: 'usr_organiser_club_a',
        },
      });
      await prisma.reviewDecision.create({
        data: {
          reviewRoundId: rrA.id,
          approverId: 'usr_approver_unit_a',
          decision: ReviewOutcome.APPROVED,
        },
      });

      const unitASearch = await api()
        .get(`/api/reviews/history?q=${encodeURIComponent(sharedTitle)}`)
        .set('Cookie', appACookie)
        .expect(200);
      expect(unitASearch.body).toHaveLength(1);
      expect(unitASearch.body[0].eventId).toBe(unitAEvent.id);
      expect(unitASearch.body[0].approvalUnit.id).toBe('org_unit_a');

      const unitBSearch = await api()
        .get(`/api/reviews/history?q=${encodeURIComponent(sharedTitle)}`)
        .set('Cookie', appBCookie)
        .expect(200);
      expect(unitBSearch.body).toHaveLength(1);
      expect(unitBSearch.body[0].eventId).toBe(unitBEvent.id);

      // Rejected proposal remains terminal; new proposal created & submitted with distinct ID & round 1 while old Rejected stays intact (TC-F02-17)
      await api()
        .post(`/api/proposals/${unitBEvent.id}/submit`)
        .set('Origin', WEB_ORIGIN)
        .set('Cookie', orgBCookie)
        .expect(409);
      await api()
        .patch(`/api/proposals/${unitBEvent.id}`)
        .set('Origin', WEB_ORIGIN)
        .set('Cookie', orgBCookie)
        .send({ location: 'Blocked Edit' })
        .expect(409);

      const replacementDraft = await api()
        .post('/api/proposals')
        .set('Origin', WEB_ORIGIN)
        .set('Cookie', orgBCookie)
        .send({
          clubId: 'org_club_b',
          title: `Replacement After Reject ${randomUUID()}`,
          description: 'Fresh proposal after rejection',
          eventStart: new Date(t0 + 72 * 3_600_000).toISOString(),
          eventEnd: new Date(t0 + 74 * 3_600_000).toISOString(),
          location: 'Hall B2',
          capacity: 45,
          poster: validSmallPng,
        })
        .expect(201);
      createdIds.push(replacementDraft.body.id);
      expect(replacementDraft.body.id).not.toBe(unitBEvent.id);

      const replacementSub = await api()
        .post(`/api/proposals/${replacementDraft.body.id}/submit`)
        .set('Origin', WEB_ORIGIN)
        .set('Cookie', orgBCookie)
        .expect(200);
      expect(replacementSub.body.status).toBe(EventStatus.SUBMITTED);
      expect(replacementSub.body.reviewRounds).toHaveLength(1);
      expect(replacementSub.body.reviewRounds[0].roundNumber).toBe(1);

      const preservedRejected = await api()
        .get(`/api/proposals/${unitBEvent.id}`)
        .set('Cookie', orgBCookie)
        .expect(200);
      expect(preservedRejected.body.status).toBe(EventStatus.REJECTED);
      expect(preservedRejected.body.reviewRounds).toHaveLength(1);
      expect(preservedRejected.body.reviewRounds[0].decision.decision).toBe(
        ReviewOutcome.REJECTED,
      );

      // Disabled original ApprovalUnit blocks submit (TC-F02-16)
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
          .set('Origin', WEB_ORIGIN)
          .set('Cookie', tempCookie)
          .send({
            clubId: routedClubId,
            title: `Disabled Route Draft ${randomUUID()}`,
            description: 'Desc',
            eventStart: new Date(t0 + 48 * 3_600_000).toISOString(),
            eventEnd: new Date(t0 + 50 * 3_600_000).toISOString(),
            location: 'Hall',
            capacity: 20,
            poster: validSmallPng,
          })
          .expect(201);
        createdIds.push(tempDraft.body.id);

        await prisma.organisation.update({
          where: { id: disabledUnitId },
          data: { status: OrganisationStatus.DISABLED },
        });
        const badRouteRes = await api()
          .post(`/api/proposals/${tempDraft.body.id}/submit`)
          .set('Origin', WEB_ORIGIN)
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
  }, 20_000);

  it('rolls back create, submit, resubmit, and all 3 review outcomes on audit trigger failure (TC-F02-20, TC-F03-16) and publish DB fault (TC-F02-25)', async () => {
    const createdIds: string[] = [];
    const fnName = `f02_f03_audit_fault_${randomUUID().replace(/-/g, '')}`;
    const trigName = `trg_${fnName}`;
    const pubFnName = `f02_pub_fault_${randomUUID().replace(/-/g, '')}`;
    const pubTrigName = `trg_${pubFnName}`;
    const pubFaultSequence = `${pubFnName}_seq`;

    try {
      const orgCookie = await signIn('usr_organiser_club_a');
      const appCookie = await signIn('usr_approver_unit_a');
      const t0 = Date.now();
      const startIso = new Date(t0 + 48 * 3_600_000).toISOString();
      const endIso = new Date(t0 + 50 * 3_600_000).toISOString();

      // 1. Create Draft rollback when audit INSERT fails (TC-F02-20)
      const faultTitle = `Audit Fault Create ${randomUUID()}`;
      const beforeCreateAuditCount = await prisma.auditLog.count({
        where: { action: 'EVENT_CREATED', scopeId: 'org_club_a' },
      });
      await prisma.$executeRawUnsafe(`
        CREATE OR REPLACE FUNCTION "${fnName}"() RETURNS trigger LANGUAGE plpgsql AS $$
        BEGIN
          IF NEW.action = 'EVENT_CREATED' AND NEW.scope_id = 'org_club_a' THEN
            RAISE EXCEPTION 'Simulated create audit write failure';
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
        .set('Origin', WEB_ORIGIN)
        .set('Cookie', orgCookie)
        .send({
          clubId: 'org_club_a',
          title: faultTitle,
          description: 'Desc',
          eventStart: startIso,
          eventEnd: endIso,
          location: 'Hall',
          capacity: 30,
          poster: validSmallPng,
        })
        .expect(500);
      expect(await prisma.event.count({ where: { title: faultTitle } })).toBe(0);
      expect(
        await prisma.auditLog.count({
          where: { action: 'EVENT_CREATED', scopeId: 'org_club_a' },
        }),
      ).toBe(beforeCreateAuditCount);
      await prisma.$executeRawUnsafe(`DROP TRIGGER IF EXISTS "${trigName}" ON "audit_logs"`);

      // 2. Submit, Resubmit, and all 3 Review outcomes rollback on audit INSERT fault (TC-F02-20, TC-F03-16)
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

      // Submit audit fault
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

      await api()
        .post(`/api/proposals/${ev.id}/submit`)
        .set('Origin', WEB_ORIGIN)
        .set('Cookie', orgCookie)
        .expect(500);
      const afterSubmitFault = await prisma.event.findUniqueOrThrow({
        where: { id: ev.id },
        include: { reviewRounds: true },
      });
      expect(afterSubmitFault.status).toBe(EventStatus.DRAFT);
      expect(afterSubmitFault.reviewRounds).toHaveLength(0);
      expect(
        await prisma.auditLog.count({ where: { targetId: ev.id, action: 'EVENT_SUBMITTED' } }),
      ).toBe(0);
      await prisma.$executeRawUnsafe(`DROP TRIGGER IF EXISTS "${trigName}" ON "audit_logs"`);

      // Submit succeeds -> Request Changes -> Resubmit audit fault (TC-F02-20)
      const sub1 = await api()
        .post(`/api/proposals/${ev.id}/submit`)
        .set('Origin', WEB_ORIGIN)
        .set('Cookie', orgCookie)
        .expect(200);
      const round1Id: string = sub1.body.reviewRounds[0].id;

      await api()
        .post(`/api/reviews/${ev.id}/decisions`)
        .set('Origin', WEB_ORIGIN)
        .set('Cookie', appCookie)
        .send({
          roundId: round1Id,
          decision: ReviewOutcome.CHANGES_REQUESTED,
          reason: 'Need update',
        })
        .expect(200);

      await prisma.$executeRawUnsafe(`
        CREATE TRIGGER "${trigName}"
        BEFORE INSERT ON "audit_logs"
        FOR EACH ROW EXECUTE FUNCTION "${fnName}"();
      `);
      await api()
        .post(`/api/proposals/${ev.id}/submit`)
        .set('Origin', WEB_ORIGIN)
        .set('Cookie', orgCookie)
        .expect(500);
      const afterResubmitFault = await prisma.event.findUniqueOrThrow({
        where: { id: ev.id },
        include: { reviewRounds: true },
      });
      expect(afterResubmitFault.status).toBe(EventStatus.CHANGES_REQUESTED);
      expect(afterResubmitFault.reviewRounds).toHaveLength(1);
      expect(
        await prisma.auditLog.count({ where: { targetId: ev.id, action: 'EVENT_RESUBMITTED' } }),
      ).toBe(0);
      await prisma.$executeRawUnsafe(`DROP TRIGGER IF EXISTS "${trigName}" ON "audit_logs"`);

      // Resubmit succeeds -> test all 3 decision audit faults
      const sub2 = await api()
        .post(`/api/proposals/${ev.id}/submit`)
        .set('Origin', WEB_ORIGIN)
        .set('Cookie', orgCookie)
        .expect(200);
      const round2Id: string = sub2.body.reviewRounds[1].id;

      await prisma.$executeRawUnsafe(`
        CREATE OR REPLACE FUNCTION "${fnName}"() RETURNS trigger LANGUAGE plpgsql AS $$
        BEGIN
          IF NEW.target_id = '${round2Id}' THEN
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
        { roundId: round2Id, decision: ReviewOutcome.APPROVED },
        { roundId: round2Id, decision: ReviewOutcome.REJECTED, reason: 'Bad' },
        { roundId: round2Id, decision: ReviewOutcome.CHANGES_REQUESTED, reason: 'Fix' },
      ]) {
        await api()
          .post(`/api/reviews/${ev.id}/decisions`)
          .set('Origin', WEB_ORIGIN)
          .set('Cookie', appCookie)
          .send(payload)
          .expect(500);
        const state = await prisma.event.findUniqueOrThrow({
          where: { id: ev.id },
          include: { reviewRounds: { orderBy: { roundNumber: 'asc' }, include: { decision: true } } },
        });
        expect(state.status).toBe(EventStatus.SUBMITTED);
        expect(state.reviewRounds[1].decision).toBeNull();
        expect(await prisma.auditLog.count({ where: { targetId: round2Id } })).toBe(0);
      }
      await prisma.$executeRawUnsafe(`DROP TRIGGER IF EXISTS "${trigName}" ON "audit_logs"`);

      // Approve succeeds -> test TC-F02-25 publish rollback & recovery
      await api()
        .post(`/api/reviews/${ev.id}/decisions`)
        .set('Origin', WEB_ORIGIN)
        .set('Cookie', appCookie)
        .send({ roundId: round2Id, decision: ReviewOutcome.APPROVED })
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

      const readPublication = () =>
        prisma.event.findUniqueOrThrow({
          where: { id: ev.id },
          include: {
            ticketTypes: { orderBy: { id: 'asc' } },
            reviewRounds: { orderBy: { roundNumber: 'asc' }, include: { decision: true } },
          },
        });
      const beforePublish = await readPublication();
      expect(beforePublish.status).toBe(EventStatus.APPROVED);
      expect(beforePublish.reviewRounds).toHaveLength(2);
      const beforeCatalogue = await api().get('/api/events').expect(200);
      expect(
        (beforeCatalogue.body as { id: string }[]).some((event) => event.id === ev.id),
      ).toBe(false);
      await api().get(`/api/events/${ev.id}`).expect(404);

      // A sequence preserves the fault marker even when PostgreSQL aborts the transaction.
      await prisma.$executeRawUnsafe(`CREATE SEQUENCE "${pubFaultSequence}"`);
      const readPublishFaults = () => prisma.$queryRawUnsafe<{ count: number }[]>(`
        SELECT CASE WHEN is_called THEN last_value::integer ELSE 0 END AS count
        FROM "${pubFaultSequence}"
      `);
      expect(await readPublishFaults()).toEqual([{ count: 0 }]);

      await prisma.$executeRawUnsafe(`
        CREATE OR REPLACE FUNCTION "${pubFnName}"() RETURNS trigger LANGUAGE plpgsql AS $$
        BEGIN
          IF NEW.id = '${ev.id}' AND OLD.status = 'APPROVED' AND NEW.status = 'PUBLISHED' THEN
            PERFORM nextval('${pubFaultSequence}'::regclass);
            RAISE EXCEPTION 'Simulated publish failure at commit';
          END IF;
          RETURN NEW;
        END;
        $$;
      `);
      await prisma.$executeRawUnsafe(`
        CREATE CONSTRAINT TRIGGER "${pubTrigName}"
        AFTER UPDATE ON "events"
        DEFERRABLE INITIALLY DEFERRED
        FOR EACH ROW EXECUTE FUNCTION "${pubFnName}"();
      `);

      const failedPublish = await api()
        .post(`/api/proposals/${ev.id}/publish`)
        .set('Origin', WEB_ORIGIN)
        .set('Cookie', orgCookie)
        .expect(500);
      expect(failedPublish.body.transitionCommitted).toBeUndefined();
      expect(failedPublish.body.publicUrl).toBeUndefined();
      expect(await readPublishFaults()).toEqual([{ count: 1 }]);
      expect(await readPublication()).toEqual(beforePublish);
      const afterFailureCatalogue = await api().get('/api/events').expect(200);
      expect(
        (afterFailureCatalogue.body as { id: string }[]).some((event) => event.id === ev.id),
      ).toBe(false);
      await api().get(`/api/events/${ev.id}`).expect(404);

      await prisma.$executeRawUnsafe(`DROP TRIGGER IF EXISTS "${pubTrigName}" ON "events"`);
      const retry = await api()
        .post(`/api/proposals/${ev.id}/publish`)
        .set('Origin', WEB_ORIGIN)
        .set('Cookie', orgCookie)
        .expect(200);
      expect(retry.body.transitionCommitted).toBe(true);
      expect(await readPublication()).toEqual({ ...beforePublish, status: EventStatus.PUBLISHED });
      expect(await readPublishFaults()).toEqual([{ count: 1 }]);
      await api().get(`/api/events/${ev.id}`).expect(200);
    } finally {
      await prisma.$executeRawUnsafe(`DROP TRIGGER IF EXISTS "${trigName}" ON "audit_logs"`);
      await prisma.$executeRawUnsafe(`DROP FUNCTION IF EXISTS "${fnName}"()`);
      await prisma.$executeRawUnsafe(`DROP TRIGGER IF EXISTS "${pubTrigName}" ON "events"`);
      await prisma.$executeRawUnsafe(`DROP FUNCTION IF EXISTS "${pubFnName}"()`);
      await prisma.$executeRawUnsafe(`DROP SEQUENCE IF EXISTS "${pubFaultSequence}"`);
      await cleanupEvents(createdIds);
    }
  });

  it('rejects retained sessions after role revocation and account lock for BOTH Organiser and Approver (TC-F02-21, TC-F03-17)', async () => {
    const createdIds: string[] = [];
    const orgRevokeUser = await createIsolatedUser([
      { role: Role.ORGANISER, scopeType: ScopeType.CLUB, scopeId: 'org_club_a' },
    ]);
    const orgLockUser = await createIsolatedUser([
      { role: Role.ORGANISER, scopeType: ScopeType.CLUB, scopeId: 'org_club_a' },
    ]);
    const appRevokeUser = await createIsolatedUser([
      { role: Role.APPROVER, scopeType: ScopeType.APPROVAL_UNIT, scopeId: 'org_unit_a' },
    ]);
    const appLockUser = await createIsolatedUser([
      { role: Role.APPROVER, scopeType: ScopeType.APPROVAL_UNIT, scopeId: 'org_unit_a' },
    ]);

    try {
      const orgRevokeCookie = await signIn(orgRevokeUser.code);
      const orgLockCookie = await signIn(orgLockUser.code);
      const appRevokeCookie = await signIn(appRevokeUser.code);
      const appLockCookie = await signIn(appLockUser.code);

      const draftEv = await prisma.event.create({
        data: {
          clubId: 'org_club_a',
          approvalUnitId: 'org_unit_a',
          title: `Stale Organiser Draft ${randomUUID()}`,
          description: 'Desc',
          eventStart: new Date(Date.now() + 48 * 3_600_000),
          eventEnd: new Date(Date.now() + 50 * 3_600_000),
          location: 'Original Hall',
          capacity: 50,
          poster: '/fixtures/event-poster.png',
          status: EventStatus.DRAFT,
          createdById: orgRevokeUser.code,
        },
      });
      createdIds.push(draftEv.id);

      const submittedEv = await prisma.event.create({
        data: {
          clubId: 'org_club_a',
          approvalUnitId: 'org_unit_a',
          title: `Stale Approver Submitted ${randomUUID()}`,
          description: 'Desc',
          eventStart: new Date(Date.now() + 48 * 3_600_000),
          eventEnd: new Date(Date.now() + 50 * 3_600_000),
          location: 'Review Hall',
          capacity: 50,
          poster: '/fixtures/event-poster.png',
          status: EventStatus.SUBMITTED,
          createdById: orgRevokeUser.code,
        },
      });
      createdIds.push(submittedEv.id);
      const rr = await prisma.reviewRound.create({
        data: { eventId: submittedEv.id, roundNumber: 1, submittedById: orgRevokeUser.code },
      });

      // Prove ALL 4 sessions work BEFORE revocation/lock
      await api().get(`/api/proposals/${draftEv.id}`).set('Cookie', orgRevokeCookie).expect(200);
      await api().get(`/api/proposals/${draftEv.id}`).set('Cookie', orgLockCookie).expect(200);
      await api().get(`/api/reviews/${submittedEv.id}`).set('Cookie', appRevokeCookie).expect(200);
      await api().get(`/api/reviews/${submittedEv.id}`).set('Cookie', appLockCookie).expect(200);

      // 1. Organiser role revocation -> 403 across read/edit/submit/publish, business data unchanged
      await prisma.roleAssignment.update({
        where: { id: orgRevokeUser.assignmentIds[0] },
        data: { revokedAt: new Date() },
      });
      await api().get(`/api/proposals/${draftEv.id}`).set('Cookie', orgRevokeCookie).expect(403);
      await api().get(`/api/proposals/${draftEv.id}/history`).set('Cookie', orgRevokeCookie).expect(403);
      await api()
        .patch(`/api/proposals/${draftEv.id}`)
        .set('Origin', WEB_ORIGIN)
        .set('Cookie', orgRevokeCookie)
        .send({ location: 'Blocked Revoke' })
        .expect(403);
      await api()
        .post(`/api/proposals/${draftEv.id}/submit`)
        .set('Origin', WEB_ORIGIN)
        .set('Cookie', orgRevokeCookie)
        .expect(403);

      // 2. Organiser account lock -> 401 across read/edit/submit, business data unchanged
      await prisma.user.update({
        where: { id: orgLockUser.code },
        data: { status: UserStatus.LOCKED },
      });
      await api().get(`/api/proposals/${draftEv.id}`).set('Cookie', orgLockCookie).expect(401);
      await api()
        .patch(`/api/proposals/${draftEv.id}`)
        .set('Origin', WEB_ORIGIN)
        .set('Cookie', orgLockCookie)
        .send({ location: 'Blocked Lock' })
        .expect(401);
      await api()
        .post(`/api/proposals/${draftEv.id}/submit`)
        .set('Origin', WEB_ORIGIN)
        .set('Cookie', orgLockCookie)
        .expect(401);

      const draftAfter = await prisma.event.findUniqueOrThrow({ where: { id: draftEv.id } });
      expect(draftAfter.location).toBe('Original Hall');
      expect(draftAfter.status).toBe(EventStatus.DRAFT);

      // 3. Approver role revocation -> 403 across queue/detail/history/decide, round unchanged
      await prisma.roleAssignment.update({
        where: { id: appRevokeUser.assignmentIds[0] },
        data: { revokedAt: new Date() },
      });
      await api().get('/api/reviews/queue').set('Cookie', appRevokeCookie).expect(403);
      await api().get(`/api/reviews/${submittedEv.id}`).set('Cookie', appRevokeCookie).expect(403);
      await api().get(`/api/reviews/${submittedEv.id}/history`).set('Cookie', appRevokeCookie).expect(403);
      await api()
        .post(`/api/reviews/${submittedEv.id}/decisions`)
        .set('Origin', WEB_ORIGIN)
        .set('Cookie', appRevokeCookie)
        .send({ roundId: rr.id, decision: ReviewOutcome.APPROVED })
        .expect(403);

      // 4. Approver account lock -> 401 across queue/detail/history/decide, round unchanged
      await prisma.user.update({
        where: { id: appLockUser.code },
        data: { status: UserStatus.LOCKED },
      });
      await api().get('/api/reviews/queue').set('Cookie', appLockCookie).expect(401);
      await api().get(`/api/reviews/${submittedEv.id}`).set('Cookie', appLockCookie).expect(401);
      await api().get(`/api/reviews/${submittedEv.id}/history`).set('Cookie', appLockCookie).expect(401);
      await api()
        .post(`/api/reviews/${submittedEv.id}/decisions`)
        .set('Origin', WEB_ORIGIN)
        .set('Cookie', appLockCookie)
        .send({ roundId: rr.id, decision: ReviewOutcome.APPROVED })
        .expect(401);

      const submittedAfter = await prisma.event.findUniqueOrThrow({
        where: { id: submittedEv.id },
        include: { reviewRounds: { include: { decision: true } } },
      });
      expect(submittedAfter.status).toBe(EventStatus.SUBMITTED);
      expect(submittedAfter.reviewRounds[0].decision).toBeNull();
    } finally {
      await cleanupEvents(createdIds);
      await orgRevokeUser.cleanup();
      await orgLockUser.cleanup();
      await appRevokeUser.cleanup();
      await appLockUser.cleanup();
    }
  });

  it('proves PostgreSQL FOR UPDATE lock contention with exact holderPid matching in both winner orders (TC-F02-28, TC-F03-12)', async () => {
    const createdIds: string[] = [];
    const orgA2 = await createIsolatedUser([
      { role: Role.ORGANISER, scopeType: ScopeType.CLUB, scopeId: 'org_club_a' },
    ]);
    const appA2 = await createIsolatedUser([
      { role: Role.APPROVER, scopeType: ScopeType.APPROVAL_UNIT, scopeId: 'org_unit_a' },
    ]);

    try {
      const org1Cookie = await signIn('usr_organiser_club_a');
      const org2Cookie = await signIn(orgA2.code);
      const app1Cookie = await signIn('usr_approver_unit_a');
      const app2Cookie = await signIn(appA2.code);
      const t0 = Date.now();

      // Part A: Concurrent publication in both winner orders (TC-F02-28)
      for (const firstActor of ['org1', 'org2'] as const) {
        const pubEvent = await prisma.event.create({
          data: {
            clubId: 'org_club_a',
            approvalUnitId: 'org_unit_a',
            title: `Concurrent Publish ${firstActor} ${randomUUID()}`,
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

        const firstCookie = firstActor === 'org1' ? org1Cookie : org2Cookie;
        const secondCookie = firstActor === 'org1' ? org2Cookie : org1Cookie;
        const pubBarrier = txHook.arm('publish', pubEvent.id);

        const pubReqA = api()
          .post(`/api/proposals/${pubEvent.id}/publish`)
          .set('Origin', WEB_ORIGIN)
          .set('Cookie', firstCookie)
          .then((res) => res);
        await pubBarrier.waitUntilAcquired();
        // Both organisations must stay locked through the publish transaction.
        const available = await prisma.$queryRaw<{ id: string }[]>`
          SELECT id FROM organisations
          WHERE id IN (${pubEvent.clubId}, ${pubEvent.approvalUnitId})
          FOR UPDATE SKIP LOCKED
        `;
        const holderPid = pubBarrier.getHolderPid();
        expect(holderPid).toBeTypeOf('number');

        const pubReqB = api()
          .post(`/api/proposals/${pubEvent.id}/publish`)
          .set('Origin', WEB_ORIGIN)
          .set('Cookie', secondCookie)
          .then((res) => res);
        const waiters = await waitForBlockedByHolder(holderPid!);
        expect(waiters.length).toBe(1);

        pubBarrier.releaseLock();
        const [pubResA, pubResB] = await Promise.all([pubReqA, pubReqB]);
        expect(available).toEqual([]);
        expect(pubResA.status).toBe(200);
        expect(pubResB.status).toBe(200);
        expect(pubResA.body.transitionCommitted).toBe(true);
        expect(pubResB.body.transitionCommitted).toBe(false);
        expect(pubResB.body.alreadyPublished).toBe(true);

        const committedPub = await prisma.event.findUniqueOrThrow({
          where: { id: pubEvent.id },
        });
        expect(committedPub.status).toBe(EventStatus.PUBLISHED);
        await api().get(`/api/events/${pubEvent.id}`).expect(200);
        // BR-11 does not require a publish audit entry
        expect(
          await prisma.auditLog.count({
            where: { targetType: 'Event', targetId: pubEvent.id },
          }),
        ).toBe(0);
      }

      // Part B: Concurrent round-2 decisions preserving round 1 in both orders (TC-F03-12)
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
        const rr1 = await prisma.reviewRound.create({
          data: {
            eventId: revEvent.id,
            roundNumber: 1,
            submittedById: 'usr_organiser_club_a',
          },
        });
        await prisma.reviewDecision.create({
          data: {
            reviewRoundId: rr1.id,
            approverId: 'usr_approver_unit_a',
            decision: ReviewOutcome.CHANGES_REQUESTED,
            reason: 'Round 1 note',
          },
        });
        const rr2 = await prisma.reviewRound.create({
          data: {
            eventId: revEvent.id,
            roundNumber: 2,
            submittedById: 'usr_organiser_club_a',
          },
        });

        const decBarrier = txHook.arm('decide', rr2.id);
        const firstPayload =
          order === 'approve-first'
            ? { roundId: rr2.id, decision: ReviewOutcome.APPROVED }
            : { roundId: rr2.id, decision: ReviewOutcome.REJECTED, reason: 'Conflict reject' };
        const secondPayload =
          order === 'approve-first'
            ? { roundId: rr2.id, decision: ReviewOutcome.REJECTED, reason: 'Conflict reject' }
            : { roundId: rr2.id, decision: ReviewOutcome.APPROVED };

        const reqA = api()
          .post(`/api/reviews/${revEvent.id}/decisions`)
          .set('Origin', WEB_ORIGIN)
          .set('Cookie', app1Cookie)
          .send(firstPayload)
          .then((res) => res);
        await decBarrier.waitUntilAcquired();
        const holderPid = decBarrier.getHolderPid();
        expect(holderPid).toBeTypeOf('number');

        const reqB = api()
          .post(`/api/reviews/${revEvent.id}/decisions`)
          .set('Origin', WEB_ORIGIN)
          .set('Cookie', app2Cookie)
          .send(secondPayload)
          .then((res) => res);
        const waiters = await waitForBlockedByHolder(holderPid!);
        expect(waiters.length).toBe(1);

        decBarrier.releaseLock();
        const [resA, resB] = await Promise.all([reqA, reqB]);
        expect(resA.status).toBe(200);
        expect(resB.status).toBe(409);
        expect(resB.body.code).toBe('ROUND_NOT_PENDING');
        const expectedStatus =
          order === 'approve-first' ? EventStatus.APPROVED : EventStatus.REJECTED;
        const expectedOutcome =
          order === 'approve-first' ? ReviewOutcome.APPROVED : ReviewOutcome.REJECTED;
        expect(resB.body.currentState.eventStatus).toBe(expectedStatus);

        const committedEvent = await prisma.event.findUniqueOrThrow({
          where: { id: revEvent.id },
        });
        expect(committedEvent.status).toBe(expectedStatus);
        const round1Decision = await prisma.reviewDecision.findUniqueOrThrow({
          where: { reviewRoundId: rr1.id },
        });
        expect(round1Decision.decision).toBe(ReviewOutcome.CHANGES_REQUESTED);
        expect(round1Decision.reason).toBe('Round 1 note');
        const round2Decision = await prisma.reviewDecision.findUniqueOrThrow({
          where: { reviewRoundId: rr2.id },
        });
        expect(round2Decision.decision).toBe(expectedOutcome);
        expect(
          await prisma.reviewDecision.count({ where: { reviewRoundId: rr2.id } }),
        ).toBe(1);
        expect(
          await prisma.auditLog.count({
            where: { targetType: 'ReviewRound', targetId: rr2.id },
          }),
        ).toBe(1);
      }
    } finally {
      txHook.reset();
      await cleanupEvents(createdIds);
      await orgA2.cleanup();
      await appA2.cleanup();
    }
  });

  it('enforces cross-club/role denials, forbidden-state guards, resubmit route check, queue scope isolation, standalone reject, and DT-F03-01 R3-before-R4 (TC-F02-07/11/16/18, TC-F03-01/06/09)', async () => {
    const createdIds: string[] = [];
    const appB = await createIsolatedUser([
      { role: Role.APPROVER, scopeType: ScopeType.APPROVAL_UNIT, scopeId: 'org_unit_b' },
    ]);
    const disabledUnitId = `org_unit_resub_${randomUUID().slice(0, 8)}`;
    const routedClubId = `org_club_resub_${randomUUID().slice(0, 8)}`;
    let tempOrg: Awaited<ReturnType<typeof createIsolatedUser>> | null = null;
    let tempApp: Awaited<ReturnType<typeof createIsolatedUser>> | null = null;

    try {
      const attendeeCookie = await signIn('usr_attendee');
      const orgACookie = await signIn('usr_organiser_club_a');
      const orgBCookie = await signIn('usr_organiser_club_b');
      const appACookie = await signIn('usr_approver_unit_a');
      const appBCookie = await signIn(appB.code);

      const t0 = Date.now();
      clock.setNow(new Date(t0));
      const eventStart = new Date(t0 + 96 * 3_600_000);
      const eventEnd = new Date(t0 + 98 * 3_600_000);

      // TC-F02-18: Non-Organiser roles and cross-Club target denied on POST /api/proposals without creating Draft or audit
      const blockedTitle = `Blocked Draft ${randomUUID()}`;
      const baseCreateBody = {
        clubId: 'org_club_a',
        title: blockedTitle,
        description: 'Unauthorized create attempt',
        eventStart: eventStart.toISOString(),
        eventEnd: eventEnd.toISOString(),
        location: 'Hall Z',
        capacity: 30,
        poster: validSmallPng,
      };
      const auditsBeforeCreate = await prisma.auditLog.count({
        where: { action: 'EVENT_CREATED' },
      });
      await api()
        .post('/api/proposals')
        .set('Origin', WEB_ORIGIN)
        .set('Cookie', attendeeCookie)
        .send(baseCreateBody)
        .expect(403);
      await api()
        .post('/api/proposals')
        .set('Origin', WEB_ORIGIN)
        .set('Cookie', appACookie)
        .send(baseCreateBody)
        .expect(403);
      await api()
        .post('/api/proposals')
        .set('Origin', WEB_ORIGIN)
        .set('Cookie', orgACookie)
        .send({ ...baseCreateBody, clubId: 'org_club_b' })
        .expect(403);
      expect(await prisma.event.count({ where: { title: blockedTitle } })).toBe(0);
      expect(await prisma.auditLog.count({ where: { action: 'EVENT_CREATED' } })).toBe(
        auditsBeforeCreate,
      );

      // Build eligible Club A fixtures across all lifecycle states + Club B Submitted control
      const makeClubAEvent = async (status: EventStatus, label: string, withTicket = false) => {
        const evt = await prisma.event.create({
          data: {
            clubId: 'org_club_a',
            approvalUnitId: 'org_unit_a',
            title: `${label} ${randomUUID()}`,
            description: 'State guard fixture',
            eventStart,
            eventEnd,
            location: 'Hall A',
            capacity: 50,
            poster: '/fixtures/event-poster.png',
            status,
            createdById: 'usr_organiser_club_a',
          },
        });
        createdIds.push(evt.id);
        if (withTicket) {
          await prisma.ticketType.create({
            data: {
              eventId: evt.id,
              name: 'Standard',
              priceVnd: 20_000,
              quantity: 20,
              perAccountLimit: 2,
              salesStart: new Date(t0 + 24 * 3_600_000),
              salesEnd: new Date(t0 + 72 * 3_600_000),
            },
          });
        }
        return evt;
      };

      const draftA = await makeClubAEvent(EventStatus.DRAFT, 'Draft A');
      const submittedA = await makeClubAEvent(EventStatus.SUBMITTED, 'Submitted A');
      const submittedARound = await prisma.reviewRound.create({
        data: {
          eventId: submittedA.id,
          roundNumber: 1,
          submittedById: 'usr_organiser_club_a',
        },
      });
      const changesA = await makeClubAEvent(EventStatus.CHANGES_REQUESTED, 'Changes A');
      const changesARound = await prisma.reviewRound.create({
        data: {
          eventId: changesA.id,
          roundNumber: 1,
          submittedById: 'usr_organiser_club_a',
        },
      });
      await prisma.reviewDecision.create({
        data: {
          reviewRoundId: changesARound.id,
          approverId: 'usr_approver_unit_a',
          decision: ReviewOutcome.CHANGES_REQUESTED,
          reason: 'Update schedule',
        },
      });
      const approvedA = await makeClubAEvent(EventStatus.APPROVED, 'Approved A', true);
      const rejectedA = await makeClubAEvent(EventStatus.REJECTED, 'Rejected A');
      const publishedA = await makeClubAEvent(EventStatus.PUBLISHED, 'Published A', true);

      const submittedB = await prisma.event.create({
        data: {
          clubId: 'org_club_b',
          approvalUnitId: 'org_unit_b',
          title: `Submitted B ${randomUUID()}`,
          description: 'Unit B control',
          eventStart,
          eventEnd,
          location: 'Hall B',
          capacity: 40,
          poster: '/fixtures/event-poster.png',
          status: EventStatus.SUBMITTED,
          createdById: 'usr_organiser_club_b',
        },
      });
      createdIds.push(submittedB.id);
      await prisma.reviewRound.create({
        data: {
          eventId: submittedB.id,
          roundNumber: 1,
          submittedById: 'usr_organiser_club_b',
        },
      });

      // TC-F02-07: Other-Club Organiser independently denied across edit, submit, resubmit, and publish
      await api()
        .patch(`/api/proposals/${draftA.id}`)
        .set('Origin', WEB_ORIGIN)
        .set('Cookie', orgBCookie)
        .send({ location: 'Hijacked Hall' })
        .expect(403);
      await api()
        .post(`/api/proposals/${draftA.id}/submit`)
        .set('Origin', WEB_ORIGIN)
        .set('Cookie', orgBCookie)
        .expect(403);
      await api()
        .post(`/api/proposals/${changesA.id}/submit`)
        .set('Origin', WEB_ORIGIN)
        .set('Cookie', orgBCookie)
        .expect(403);
      await api()
        .post(`/api/proposals/${approvedA.id}/publish`)
        .set('Origin', WEB_ORIGIN)
        .set('Cookie', orgBCookie)
        .expect(403);
      expect((await prisma.event.findUniqueOrThrow({ where: { id: draftA.id } })).location).toBe(
        'Hall A',
      );
      expect((await prisma.event.findUniqueOrThrow({ where: { id: draftA.id } })).status).toBe(
        EventStatus.DRAFT,
      );
      expect((await prisma.event.findUniqueOrThrow({ where: { id: changesA.id } })).status).toBe(
        EventStatus.CHANGES_REQUESTED,
      );
      expect((await prisma.event.findUniqueOrThrow({ where: { id: approvedA.id } })).status).toBe(
        EventStatus.APPROVED,
      );

      // TC-F02-11: Exhaustive forbidden states reject both edit and submit with 409 without mutating Event/tickets/rounds
      for (const evt of [submittedA, approvedA, rejectedA, publishedA]) {
        const roundsBefore = await prisma.reviewRound.count({ where: { eventId: evt.id } });
        const ticketsBefore = await prisma.ticketType.count({ where: { eventId: evt.id } });
        await api()
          .patch(`/api/proposals/${evt.id}`)
          .set('Origin', WEB_ORIGIN)
          .set('Cookie', orgACookie)
          .send({ location: 'Forbidden Edit' })
          .expect(409);
        await api()
          .post(`/api/proposals/${evt.id}/submit`)
          .set('Origin', WEB_ORIGIN)
          .set('Cookie', orgACookie)
          .expect(409);
        const afterEvt = await prisma.event.findUniqueOrThrow({ where: { id: evt.id } });
        expect(afterEvt.status).toBe(evt.status);
        expect(afterEvt.location).toBe('Hall A');
        expect(await prisma.reviewRound.count({ where: { eventId: evt.id } })).toBe(roundsBefore);
        expect(await prisma.ticketType.count({ where: { eventId: evt.id } })).toBe(ticketsBefore);
      }

      // TC-F02-13: Unapproved states reject publication with 409 EVENT_NOT_APPROVED and stay hidden from Guests
      for (const evt of [draftA, submittedA, changesA, rejectedA]) {
        await expectDeniedPublication(evt.id, orgACookie, 'EVENT_NOT_APPROVED');
      }

      // TC-F03-01: Queue strictly scoped to Unit A Submitted proposals (excludes Unit B & non-Submitted Unit A states)
      const queueUnitA = await api()
        .get('/api/reviews/queue')
        .set('Cookie', appACookie)
        .expect(200);
      const queueIds = (queueUnitA.body as { eventId: string }[]).map((q) => q.eventId);
      expect(queueIds.filter((id) => id === submittedA.id)).toHaveLength(1);
      expect(queueIds).not.toContain(submittedB.id);
      expect(queueIds).not.toContain(draftA.id);
      expect(queueIds).not.toContain(changesA.id);
      expect(queueIds).not.toContain(approvedA.id);
      expect(queueIds).not.toContain(rejectedA.id);
      expect(queueIds).not.toContain(publishedA.id);

      // TC-F03-09: Wrong-unit Approver and non-Approver roles cannot record a decision
      for (const deniedCookie of [appBCookie, attendeeCookie, orgACookie]) {
        await api()
          .post(`/api/reviews/${submittedA.id}/decisions`)
          .set('Origin', WEB_ORIGIN)
          .set('Cookie', deniedCookie)
          .send({ roundId: submittedARound.id, decision: ReviewOutcome.APPROVED })
          .expect(403);
      }
      expect(
        await prisma.reviewDecision.count({ where: { reviewRoundId: submittedARound.id } }),
      ).toBe(0);
      expect(
        await prisma.auditLog.count({
          where: { targetType: 'ReviewRound', targetId: submittedARound.id },
        }),
      ).toBe(0);

      // TC-F03-06: Standalone Reject persists reason, writes REVIEW_REJECTED audit, and removes queue entry
      const rejectRes = await api()
        .post(`/api/reviews/${submittedA.id}/decisions`)
        .set('Origin', WEB_ORIGIN)
        .set('Cookie', appACookie)
        .send({
          roundId: submittedARound.id,
          decision: ReviewOutcome.REJECTED,
          reason: 'Budget breakdown is incomplete.',
        })
        .expect(200);
      expect(rejectRes.body.status).toBe(EventStatus.REJECTED);
      const savedRejection = await prisma.reviewDecision.findUniqueOrThrow({
        where: { reviewRoundId: submittedARound.id },
      });
      expect(savedRejection.decision).toBe(ReviewOutcome.REJECTED);
      expect(savedRejection.reason).toBe('Budget breakdown is incomplete.');
      expect(
        await prisma.auditLog.count({
          where: {
            action: 'REVIEW_REJECTED',
            targetType: 'ReviewRound',
            targetId: submittedARound.id,
            result: 'SUCCESS',
          },
        }),
      ).toBe(1);
      const queueAfterReject = await api()
        .get('/api/reviews/queue')
        .set('Cookie', appACookie)
        .expect(200);
      expect(
        (queueAfterReject.body as { eventId: string }[]).some((q) => q.eventId === submittedA.id),
      ).toBe(false);

      // DT-F03-01 R3 before R4: deciding an already-decided round with blank reason returns 409 ROUND_NOT_PENDING (not 400)
      const r3BeforeR4Res = await api()
        .post(`/api/reviews/${submittedA.id}/decisions`)
        .set('Origin', WEB_ORIGIN)
        .set('Cookie', appACookie)
        .send({
          roundId: submittedARound.id,
          decision: ReviewOutcome.REJECTED,
          reason: '   ',
        })
        .expect(409);
      expect(r3BeforeR4Res.body.code).toBe('ROUND_NOT_PENDING');
      expect(r3BeforeR4Res.body.currentState.eventStatus).toBe(EventStatus.REJECTED);

      // TC-F02-16: Disabled original Approval Unit blocks resubmission of CHANGES_REQUESTED
      await prisma.organisation.create({
        data: {
          id: disabledUnitId,
          code: disabledUnitId,
          name: 'Temp Resubmit Unit',
          type: OrganisationType.APPROVAL_UNIT,
          status: OrganisationStatus.ACTIVE,
        },
      });
      await prisma.organisation.create({
        data: {
          id: routedClubId,
          code: routedClubId,
          name: 'Temp Resubmit Club',
          type: OrganisationType.CLUB,
          approvalUnitId: disabledUnitId,
          status: OrganisationStatus.ACTIVE,
        },
      });
      tempOrg = await createIsolatedUser([
        { role: Role.ORGANISER, scopeType: ScopeType.CLUB, scopeId: routedClubId },
      ]);
      tempApp = await createIsolatedUser([
        { role: Role.APPROVER, scopeType: ScopeType.APPROVAL_UNIT, scopeId: disabledUnitId },
      ]);
      const tempOrgCookie = await signIn(tempOrg.code);
      const tempAppCookie = await signIn(tempApp.code);

      const resubDraft = await api()
        .post('/api/proposals')
        .set('Origin', WEB_ORIGIN)
        .set('Cookie', tempOrgCookie)
        .send({
          clubId: routedClubId,
          title: `Resubmit Disabled Route ${randomUUID()}`,
          description: 'Will become Changes Requested before route is disabled',
          eventStart: eventStart.toISOString(),
          eventEnd: eventEnd.toISOString(),
          location: 'Hall R',
          capacity: 30,
          poster: validSmallPng,
        })
        .expect(201);
      createdIds.push(resubDraft.body.id);

      const resubFirstSubmit = await api()
        .post(`/api/proposals/${resubDraft.body.id}/submit`)
        .set('Origin', WEB_ORIGIN)
        .set('Cookie', tempOrgCookie)
        .expect(200);
      await api()
        .post(`/api/reviews/${resubDraft.body.id}/decisions`)
        .set('Origin', WEB_ORIGIN)
        .set('Cookie', tempAppCookie)
        .send({
          roundId: resubFirstSubmit.body.reviewRounds[0].id,
          decision: ReviewOutcome.CHANGES_REQUESTED,
          reason: 'Please revise agenda',
        })
        .expect(200);

      await prisma.organisation.update({
        where: { id: disabledUnitId },
        data: { status: OrganisationStatus.DISABLED },
      });

      const resubDenied = await api()
        .post(`/api/proposals/${resubDraft.body.id}/submit`)
        .set('Origin', WEB_ORIGIN)
        .set('Cookie', tempOrgCookie)
        .expect(400);
      expect(resubDenied.body.code).toBe('INVALID_APPROVAL_ROUTE');
      const afterDeniedResub = await prisma.event.findUniqueOrThrow({
        where: { id: resubDraft.body.id },
        include: { reviewRounds: true },
      });
      expect(afterDeniedResub.status).toBe(EventStatus.CHANGES_REQUESTED);
      expect(afterDeniedResub.reviewRounds).toHaveLength(1);
      expect(
        await prisma.auditLog.count({
          where: { action: 'EVENT_RESUBMITTED', targetId: resubDraft.body.id },
        }),
      ).toBe(0);
    } finally {
      await cleanupEvents(createdIds);
      if (tempOrg) await tempOrg.cleanup();
      if (tempApp) await tempApp.cleanup();
      await appB.cleanup();
      await prisma.organisation.deleteMany({ where: { id: routedClubId } });
      await prisma.organisation.deleteMany({ where: { id: disabledUnitId } });
    }
  });

  it('locks Club and Approval Unit FOR SHARE during Draft creation and editing so concurrent deactivation cannot commit stale writes (BR-05, BR-10)', async () => {
    const unitId = `org_unit_lock_${randomUUID().slice(0, 8)}`;
    const clubId = `org_club_lock_${randomUUID().slice(0, 8)}`;
    const createdIds: string[] = [];
    let tempOrg: Awaited<ReturnType<typeof createIsolatedUser>> | null = null;

    const nowBase = Date.now();
    clock.setNow(new Date(nowBase));
    const eventStart = new Date(nowBase + 72 * 3_600_000);
    const eventEnd = new Date(nowBase + 74 * 3_600_000);

    try {
      await prisma.organisation.create({
        data: {
          id: unitId,
          code: unitId,
          name: 'Draft Lock Unit',
          type: OrganisationType.APPROVAL_UNIT,
          status: OrganisationStatus.ACTIVE,
        },
      });
      await prisma.organisation.create({
        data: {
          id: clubId,
          code: clubId,
          name: 'Draft Lock Club',
          type: OrganisationType.CLUB,
          approvalUnitId: unitId,
          status: OrganisationStatus.ACTIVE,
        },
      });

      tempOrg = await createIsolatedUser([
        { role: Role.ORGANISER, scopeType: ScopeType.CLUB, scopeId: clubId },
      ]);
      const orgCookie = await signIn(tempOrg.code);

      // 1. Deactivation commits after pre-check / poster decode and before createDraft transaction:
      // createDraft must re-verify under FOR SHARE lock and reject 403 with 0 Drafts and 0 EVENT_CREATED audits.
      const preTxBarrier = txHook.arm('beforeCreateTx', clubId);
      const staleCreateTitle = `Stale Disabled Club Draft ${randomUUID()}`;
      const staleCreateReq = api()
        .post('/api/proposals')
        .set('Origin', WEB_ORIGIN)
        .set('Cookie', orgCookie)
        .send({
          clubId,
          title: staleCreateTitle,
          description: 'Must not persist if Club is disabled before transaction lock',
          eventStart: eventStart.toISOString(),
          eventEnd: eventEnd.toISOString(),
          location: 'Hall L1',
          capacity: 40,
          poster: validSmallPng,
        })
        .then((res) => res);

      await preTxBarrier.waitUntilAcquired();
      await prisma.organisation.update({
        where: { id: clubId },
        data: { status: OrganisationStatus.DISABLED },
      });
      preTxBarrier.releaseLock();

      const staleCreateRes = await staleCreateReq;
      if (staleCreateRes.body?.id) {
        createdIds.push(staleCreateRes.body.id);
      }
      expect(staleCreateRes.status).toBe(403);
      expect(await prisma.event.count({ where: { clubId, title: staleCreateTitle } })).toBe(0);
      expect(
        await prisma.auditLog.count({
          where: { action: 'EVENT_CREATED', scopeType: ScopeType.CLUB, scopeId: clubId },
        }),
      ).toBe(0);

      // Re-enable Club and verify both route organisations are held FOR SHARE during createDraft transaction.
      await prisma.organisation.update({
        where: { id: clubId },
        data: { status: OrganisationStatus.ACTIVE },
      });

      const createLockBarrier = txHook.arm('create', clubId);
      const lockedCreateReq = api()
        .post('/api/proposals')
        .set('Origin', WEB_ORIGIN)
        .set('Cookie', orgCookie)
        .send({
          clubId,
          title: `Locked Create Draft ${randomUUID()}`,
          description: 'Holds FOR SHARE on Club and Approval Unit',
          eventStart: eventStart.toISOString(),
          eventEnd: eventEnd.toISOString(),
          location: 'Hall L2',
          capacity: 40,
          poster: validSmallPng,
        })
        .then((res) => res);

      await createLockBarrier.waitUntilAcquired();
      const unlockedDuringCreate = await prisma.$queryRaw<{ id: string }[]>`
        SELECT id FROM organisations
        WHERE id IN (${clubId}, ${unitId})
        FOR UPDATE SKIP LOCKED
      `;
      createLockBarrier.releaseLock();

      const lockedCreateRes = await lockedCreateReq;
      expect(lockedCreateRes.status).toBe(201);
      createdIds.push(lockedCreateRes.body.id);
      expect(unlockedDuringCreate).toEqual([]);

      // 2. updateDraft holds FOR SHARE on both route organisations and rejects 403 if deactivation commits first.
      const draftId = lockedCreateRes.body.id as string;
      const updateLockBarrier = txHook.arm('update', draftId);
      const lockedUpdateReq = api()
        .patch(`/api/proposals/${draftId}`)
        .set('Origin', WEB_ORIGIN)
        .set('Cookie', orgCookie)
        .send({ location: 'Hall L2 Updated' })
        .then((res) => res);

      await updateLockBarrier.waitUntilAcquired();
      const unlockedDuringUpdate = await prisma.$queryRaw<{ id: string }[]>`
        SELECT id FROM organisations
        WHERE id IN (${clubId}, ${unitId})
        FOR UPDATE SKIP LOCKED
      `;
      updateLockBarrier.releaseLock();

      const lockedUpdateRes = await lockedUpdateReq;
      expect(lockedUpdateRes.status).toBe(200);
      expect(lockedUpdateRes.body.location).toBe('Hall L2 Updated');
      expect(unlockedDuringUpdate).toEqual([]);

      // Hold FOR UPDATE on the Club, start updateDraft so it blocks on FOR SHARE, commit DISABLED, then verify 403.
      const holdAcquired = deferred();
      const releaseHold = deferred();
      let deactivateHolderPid: number | null = null;
      const deactivateTx = prisma.$transaction(async (tx) => {
        await tx.$queryRaw`
          SELECT id FROM organisations WHERE id = ${clubId} FOR UPDATE
        `;
        const pidRows = await tx.$queryRaw<{ pid: number }[]>`
          SELECT pg_backend_pid() AS pid
        `;
        deactivateHolderPid = pidRows[0]?.pid ?? null;
        holdAcquired.resolve();
        await releaseHold.promise;
        await tx.organisation.update({
          where: { id: clubId },
          data: { status: OrganisationStatus.DISABLED },
        });
        return deactivateHolderPid;
      });

      let waiters: number[] = [];
      let blockedPatchReq: Promise<request.Response>;
      try {
        await holdAcquired.promise;
        expect(deactivateHolderPid).toBeTypeOf('number');
        blockedPatchReq = api()
          .patch(`/api/proposals/${draftId}`)
          .set('Origin', WEB_ORIGIN)
          .set('Cookie', orgCookie)
          .send({ location: 'Should Be Rejected After Deactivation' })
          .then((res) => res);

        // Wait until the PATCH backend session genuinely blocks on this deactivation lock holder.
        waiters = await waitForBlockedByHolder(deactivateHolderPid!);
      } catch (err) {
        releaseHold.resolve();
        await deactivateTx.catch(() => undefined);
        throw err;
      }
      releaseHold.resolve();

      const [, deniedPatchRes] = await Promise.all([deactivateTx, blockedPatchReq]);
      expect(waiters.length).toBe(1);
      expect(deniedPatchRes.status).toBe(403);

      const persistedAfterDeniedPatch = await prisma.event.findUniqueOrThrow({
        where: { id: draftId },
      });
      expect(persistedAfterDeniedPatch.location).toBe('Hall L2 Updated');
    } finally {
      txHook.reset();
      await cleanupEvents(createdIds);
      if (tempOrg) await tempOrg.cleanup();
      await prisma.organisation.deleteMany({ where: { id: clubId } });
      await prisma.organisation.deleteMany({ where: { id: unitId } });
    }
  });

  it('TC-F02-13 (F04 read boundary): rejects publication via POST /api/proposals/:id/publish for isolated invalid ticket configs while preserving DB constraints and accepting exact boundaries', async () => {
    const createdIds: string[] = [];
    const t0Ms = Date.now() + 14 * 24 * 3_600_000;
    const salesStart = new Date(t0Ms);
    const baseSalesEnd = new Date(t0Ms + 48 * 3_600_000);
    const eventStart = new Date(t0Ms + 72 * 3_600_000);
    const eventEnd = new Date(t0Ms + 75 * 3_600_000);

    try {
      const orgCookie = await signIn('usr_organiser_club_a');

      async function createApprovedEventWithTickets(
        label: string,
        capacity: number,
        ticketTypes: Array<{
          name: string;
          priceVnd: number;
          quantity: number;
          perAccountLimit: number;
          salesStart: Date;
          salesEnd: Date;
        }>,
      ) {
        const event = await prisma.event.create({
          data: {
            clubId: 'org_club_a',
            approvalUnitId: 'org_unit_a',
            title: `TC-F02-13 ${label} ${randomUUID().slice(0, 8)}`,
            description: 'Isolated Prisma fixture preserving all PostgreSQL CHECK constraints.',
            eventStart,
            eventEnd,
            location: 'Hall TC-F02-13',
            capacity,
            poster: '/fixtures/event-poster.png',
            status: EventStatus.APPROVED,
            createdById: 'usr_organiser_club_a',
            reviewRounds: {
              create: {
                roundNumber: 1,
                submittedById: 'usr_organiser_club_a',
                decision: {
                  create: {
                    decision: ReviewOutcome.APPROVED,
                    approverId: 'usr_approver_unit_a',
                  },
                },
              },
            },
            ticketTypes: {
              create: ticketTypes,
            },
          },
        });
        createdIds.push(event.id);
        return event.id;
      }

      const invalidVariants: Array<{
        label: string;
        capacity: number;
        expectedErrorSubstring: string;
        ticketTypes: Array<{
          name: string;
          priceVnd: number;
          quantity: number;
          perAccountLimit: number;
          salesStart: Date;
          salesEnd: Date;
        }>;
      }> = [
        {
          label: 'single-exceeds-capacity',
          capacity: 60,
          expectedErrorSubstring: 'exceeds Event capacity',
          ticketTypes: [
            {
              name: 'Oversized Single',
              priceVnd: 50_000,
              quantity: 61,
              perAccountLimit: 2,
              salesStart,
              salesEnd: baseSalesEnd,
            },
          ],
        },
        {
          label: 'sum-exceeds-capacity',
          capacity: 60,
          expectedErrorSubstring: 'exceeds Event capacity',
          ticketTypes: [
            {
              name: 'Tier A',
              priceVnd: 0,
              quantity: 31,
              perAccountLimit: 1,
              salesStart,
              salesEnd: baseSalesEnd,
            },
            {
              name: 'Tier B',
              priceVnd: 50_000,
              quantity: 30,
              perAccountLimit: 1,
              salesStart,
              salesEnd: baseSalesEnd,
            },
          ],
        },
        {
          label: 'sales-end-after-event-start',
          capacity: 60,
          expectedErrorSubstring: 'salesEnd must not exceed eventStart',
          ticketTypes: [
            {
              name: 'Late Window',
              priceVnd: 50_000,
              quantity: 30,
              perAccountLimit: 2,
              salesStart,
              salesEnd: new Date(eventStart.getTime() + 60_000),
            },
          ],
        },
      ];

      for (const variant of invalidVariants) {
        const eventId = await createApprovedEventWithTickets(
          variant.label,
          variant.capacity,
          variant.ticketTypes,
        );
        const snapshot = () =>
          prisma.event.findUniqueOrThrow({
            where: { id: eventId },
            include: {
              ticketTypes: { orderBy: { id: 'asc' } },
              reviewRounds: {
                orderBy: { roundNumber: 'asc' },
                include: { decision: true },
              },
            },
          });

        const before = await snapshot();
        const historyBefore = await api()
          .get(`/api/proposals/${eventId}/history`)
          .set('Cookie', orgCookie)
          .expect(200);

        const publishRes = await api()
          .post(`/api/proposals/${eventId}/publish`)
          .set('Origin', WEB_ORIGIN)
          .set('Cookie', orgCookie)
          .expect(400);
        expect(publishRes.body.code).toBe('INVALID_TICKET_CONFIGURATION');
        expect(publishRes.body.errors?.ticketTypes).toContain(
          variant.expectedErrorSubstring,
        );

        expect(await snapshot()).toEqual(before);
        const historyAfter = await api()
          .get(`/api/proposals/${eventId}/history`)
          .set('Cookie', orgCookie)
          .expect(200);
        expect(historyAfter.body).toEqual(historyBefore.body);

        await api().get(`/api/proposals/${eventId}/history`).expect(401);
        await api().get(`/api/events/${eventId}`).expect(404);
        const catalogue = await api().get('/api/events').expect(200);
        expect(catalogue.body).not.toContainEqual(
          expect.objectContaining({ id: eventId }),
        );
      }

      // Separate single-field valid boundary controls per F02.md TC-F02-13:
      // (1) total quantity === capacity (60) with base salesEnd (t0 + 48h)
      // (2) salesEnd === eventStart (t0 + 72h) with base quantity (30)
      const validControls = [
        {
          label: 'valid-exact-capacity-boundary',
          ticketTypes: [
            {
              name: 'Free Boundary',
              priceVnd: 0,
              quantity: 30,
              perAccountLimit: 1,
              salesStart,
              salesEnd: baseSalesEnd,
            },
            {
              name: 'Paid Boundary',
              priceVnd: 50_000,
              quantity: 30,
              perAccountLimit: 2,
              salesStart,
              salesEnd: baseSalesEnd,
            },
          ],
        },
        {
          label: 'valid-exact-sales-end-boundary',
          ticketTypes: [
            {
              name: 'Exact Sales End',
              priceVnd: 50_000,
              quantity: 30,
              perAccountLimit: 2,
              salesStart,
              salesEnd: eventStart,
            },
          ],
        },
      ];

      for (const control of validControls) {
        const controlId = await createApprovedEventWithTickets(
          control.label,
          60,
          control.ticketTypes,
        );
        const okPublish = await api()
          .post(`/api/proposals/${controlId}/publish`)
          .set('Origin', WEB_ORIGIN)
          .set('Cookie', orgCookie)
          .expect(200);
        expect(okPublish.body.event.status).toBe(EventStatus.PUBLISHED);
        expect(okPublish.body.transitionCommitted).toBe(true);
        await api().get(`/api/events/${controlId}`).expect(200);
      }
    } finally {
      await cleanupEvents(createdIds);
    }
  });
});
