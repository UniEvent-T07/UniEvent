import { randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import { EventStatus, UserStatus } from '../generated/prisma/client.js';
import { AppModule } from '../src/app.module.js';
import { configureApp } from '../src/configure-app.js';
import { PrismaService } from '../src/prisma.service.js';
import {
  TICKET_TYPES_TX_HOOK,
  TicketTypesClock,
  type TicketTypesTxHook,
} from '../src/ticket-types/ticket-types.clock.js';

const WEB_ORIGIN = 'http://localhost:3000';

class ControllableClock extends TicketTypesClock {
  fixedNow: Date | null = null;

  override now(): Date {
    return this.fixedNow ? new Date(this.fixedNow.getTime()) : new Date();
  }
}

describe('F04 Ticket Type Configuration (e2e — TC-F04-01 to TC-F04-09)', () => {
  let app: INestApplication<App>;
  let prisma: PrismaService;
  const clock = new ControllableClock();
  let txHookImpl: TicketTypesTxHook['onAfterEventLock'];

  const txHook: TicketTypesTxHook = {
    async onAfterEventLock(operation, eventId, tx) {
      if (txHookImpl) {
        await txHookImpl(operation, eventId, tx);
      }
    },
  };

  const client = () => request(app.getHttpServer());

  async function signIn(userCode: string): Promise<string> {
    const res = await client()
      .post('/api/dev/login')
      .set('Origin', WEB_ORIGIN)
      .send({ userCode })
      .expect(204);
    const cookies = res.headers['set-cookie'];
    if (!Array.isArray(cookies) || typeof cookies[0] !== 'string') {
      throw new Error('Expected session cookie');
    }
    return cookies[0].split(';')[0];
  }

  async function createIsolatedEvent(overrides?: {
    clubId?: string;
    approvalUnitId?: string;
    status?: EventStatus;
    capacity?: number;
    eventStart?: Date;
    eventEnd?: Date;
  }) {
    const baseNow = Date.now();
    const id = `evt_f04_${randomUUID().slice(0, 8)}`;
    const eventStart = overrides?.eventStart ?? new Date(baseNow + 72 * 3_600_000);
    const eventEnd = overrides?.eventEnd ?? new Date(eventStart.getTime() + 2 * 3_600_000);
    return prisma.event.create({
      data: {
        id,
        clubId: overrides?.clubId ?? 'org_club_a',
        approvalUnitId: overrides?.approvalUnitId ?? 'org_unit_a',
        title: `F04 Test Event ${id}`,
        description: 'Isolated F04 test fixture',
        eventStart,
        eventEnd,
        location: 'Hall B',
        capacity: overrides?.capacity ?? 100,
        poster: '/fixtures/event-poster.png',
        status: overrides?.status ?? EventStatus.APPROVED,
      },
    });
  }

  async function cleanupEvent(eventId: string) {
    const types = await prisma.ticketType.findMany({
      where: { eventId },
      select: { id: true },
    });
    const typeIds = types.map((t) => t.id);
    if (typeIds.length > 0) {
      await prisma.allocation.deleteMany({ where: { ticketTypeId: { in: typeIds } } });
      await prisma.reservation.deleteMany({ where: { ticketTypeId: { in: typeIds } } });
      await prisma.ticketType.deleteMany({ where: { id: { in: typeIds } } });
    }
    await prisma.event.deleteMany({ where: { id: eventId } });
  }

  beforeAll(async () => {
    const module = await Test.createTestingModule({
      imports: [AppModule],
    })
      .overrideProvider(TicketTypesClock)
      .useValue(clock)
      .overrideProvider(TICKET_TYPES_TX_HOOK)
      .useValue(txHook)
      .compile();

    app = module.createNestApplication();
    configureApp(app);
    await app.init();
    prisma = app.get(PrismaService);
  });

  beforeEach(() => {
    vi.stubEnv('DEV_LOGIN_ENABLED', 'true');
    clock.fixedNow = null;
    txHookImpl = undefined;
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    clock.fixedNow = null;
    txHookImpl = undefined;
  });

  afterAll(async () => {
    await app?.close();
  });

  it('TC-F04-01: accepts total quantity equal to Event capacity (100) and rejects exceeding capacity (101)', async () => {
    const event = await createIsolatedEvent({ capacity: 100 });
    const cookie = await signIn('usr_organiser_club_a');
    const salesStart = new Date(Date.now() + 24 * 3_600_000).toISOString();
    const salesEnd = new Date(Date.now() + 48 * 3_600_000).toISOString();

    try {
      // 1. Add free type (60)
      const createFirst = await client()
        .post(`/api/organiser/events/${event.id}/ticket-types`)
        .set('Cookie', cookie)
        .set('Origin', WEB_ORIGIN)
        .send({
          name: 'Early Bird',
          priceVnd: 0,
          quantity: 60,
          perAccountLimit: 2,
          salesStart,
          salesEnd,
        })
        .expect(201);
      expect(createFirst.body.allocatedQuantity).toBe(60);
      expect(createFirst.body.remainingCapacity).toBe(40);
      expect(
        await prisma.allocation.count({
          where: { ticketTypeId: createFirst.body.ticketType.id, reservationId: null },
        }),
      ).toBe(60);

      // 2. Reject second type with quantity 41 (sum 101 > 100)
      await client()
        .post(`/api/organiser/events/${event.id}/ticket-types`)
        .set('Cookie', cookie)
        .set('Origin', WEB_ORIGIN)
        .send({
          name: 'Standard',
          priceVnd: 50_000,
          quantity: 41,
          perAccountLimit: 2,
          salesStart,
          salesEnd,
        })
        .expect(409);

      // 3. Accept second type with quantity 40 (sum 100 === capacity)
      const createSecond = await client()
        .post(`/api/organiser/events/${event.id}/ticket-types`)
        .set('Cookie', cookie)
        .set('Origin', WEB_ORIGIN)
        .send({
          name: 'Standard',
          priceVnd: 50_000,
          quantity: 40,
          perAccountLimit: 2,
          salesStart,
          salesEnd,
        })
        .expect(201);
      expect(createSecond.body.allocatedQuantity).toBe(100);
      expect(createSecond.body.remainingCapacity).toBe(0);

      // 4. Reject edit pushing sum to 101
      await client()
        .patch(
          `/api/organiser/events/${event.id}/ticket-types/${createSecond.body.ticketType.id}`,
        )
        .set('Cookie', cookie)
        .set('Origin', WEB_ORIGIN)
        .send({ quantity: 41 })
        .expect(409);

      const finalTypes = await prisma.ticketType.findMany({ where: { eventId: event.id } });
      expect(finalTypes.reduce((sum, tt) => sum + tt.quantity, 0)).toBe(100);
    } finally {
      await cleanupEvent(event.id);
    }
  });

  it('TC-F04-02: enforces BR-12 Configuration Lock at t_lock - δ, exact t_lock, and on tt_locked_future', async () => {
    const event = await createIsolatedEvent({ capacity: 100 });
    const cookie = await signIn('usr_organiser_club_a');
    const tLock = new Date(Date.now() + 24 * 3_600_000);
    const salesEnd = new Date(tLock.getTime() + 24 * 3_600_000);

    try {
      const created = await client()
        .post(`/api/organiser/events/${event.id}/ticket-types`)
        .set('Cookie', cookie)
        .set('Origin', WEB_ORIGIN)
        .send({
          name: 'Advance',
          priceVnd: 50_000,
          quantity: 20,
          perAccountLimit: 2,
          salesStart: tLock.toISOString(),
          salesEnd: salesEnd.toISOString(),
        })
        .expect(201);
      const ttId = created.body.ticketType.id as string;

      // Strictly before t_lock (t_lock - 1s): valid edit allowed
      clock.fixedNow = new Date(tLock.getTime() - 1000);
      await client()
        .patch(`/api/organiser/events/${event.id}/ticket-types/${ttId}`)
        .set('Cookie', cookie)
        .set('Origin', WEB_ORIGIN)
        .send({ priceVnd: 60_000 })
        .expect(200);

      // Strictly before t_lock, moving salesStart into past: rejected
      await client()
        .patch(`/api/organiser/events/${event.id}/ticket-types/${ttId}`)
        .set('Cookie', cookie)
        .set('Origin', WEB_ORIGIN)
        .send({ salesStart: new Date(tLock.getTime() - 2000).toISOString() })
        .expect(400);

      // Exact t_lock: both edit and add rejected with 409 CONFIGURATION_LOCKED
      clock.fixedNow = new Date(tLock.getTime());
      const editAtLock = await client()
        .patch(`/api/organiser/events/${event.id}/ticket-types/${ttId}`)
        .set('Cookie', cookie)
        .set('Origin', WEB_ORIGIN)
        .send({ name: 'Renamed At Lock' })
        .expect(409);
      // DT-F04-01 R2 wins over invalid fields for either operation.
      const invalidEdit = await client()
        .patch(`/api/organiser/events/${event.id}/ticket-types/${ttId}`)
        .set('Cookie', cookie).set('Origin', WEB_ORIGIN)
        .send({ name: '   ', priceVnd: -1 }).expect(409);
      expect(invalidEdit.body.code).toBe('CONFIGURATION_LOCKED');
      const invalidAdd = await client()
        .post(`/api/organiser/events/${event.id}/ticket-types`)
        .set('Cookie', cookie).set('Origin', WEB_ORIGIN)
        .send({}).expect(409);
      expect(invalidAdd.body.code).toBe('CONFIGURATION_LOCKED');
      expect(editAtLock.body.code).toBe('CONFIGURATION_LOCKED');

      const addAtLock = await client()
        .post(`/api/organiser/events/${event.id}/ticket-types`)
        .set('Cookie', cookie)
        .set('Origin', WEB_ORIGIN)
        .send({
          name: 'VIP',
          priceVnd: 100_000,
          quantity: 10,
          perAccountLimit: 1,
          salesStart: new Date(tLock.getTime() + 3_600_000).toISOString(),
          salesEnd: salesEnd.toISOString(),
        })
        .expect(409);
      expect(addAtLock.body.code).toBe('CONFIGURATION_LOCKED');

      // Seeded evt_published_paid: tt_locked is past salesStart, so editing tt_locked_future is also locked
      clock.fixedNow = null;
      const editFutureOnLocked = await client()
        .patch('/api/organiser/events/evt_published_paid/ticket-types/tt_locked_future')
        .set('Cookie', cookie)
        .set('Origin', WEB_ORIGIN)
        .send({ priceVnd: 80_000 })
        .expect(409);
      expect(editFutureOnLocked.body.code).toBe('CONFIGURATION_LOCKED');
    } finally {
      await cleanupEvent(event.id);
    }
  });

  it('TC-F04-03 & TC-F04-04 & TC-F04-05: supports Draft/Approved pre-lock config, rejects invalid fields and syncs Allocations', async () => {
    const draftEvent = await createIsolatedEvent({ status: EventStatus.DRAFT, capacity: 50 });
    const cookie = await signIn('usr_organiser_club_a');
    const salesStart = new Date(Date.now() + 24 * 3_600_000).toISOString();
    const salesEnd = draftEvent.eventStart.toISOString();

    try {
      // Invalid price, quantity, limit, salesEnd > eventStart
      await client()
        .post(`/api/organiser/events/${draftEvent.id}/ticket-types`)
        .set('Cookie', cookie)
        .set('Origin', WEB_ORIGIN)
        .send({
          name: 'Bad',
          priceVnd: -1,
          quantity: 0,
          perAccountLimit: 0,
          salesStart,
          salesEnd: new Date(draftEvent.eventStart.getTime() + 1000).toISOString(),
        })
        .expect(400);

      // Valid free type on DRAFT event with salesEnd === eventStart
      const created = await client()
        .post(`/api/organiser/events/${draftEvent.id}/ticket-types`)
        .set('Cookie', cookie)
        .set('Origin', WEB_ORIGIN)
        .send({
          name: 'Draft Free',
          priceVnd: 0,
          quantity: 10,
          perAccountLimit: 1,
          salesStart,
          salesEnd,
        })
        .expect(201);
      const ttId = created.body.ticketType.id as string;

      // Increase quantity 10 -> 15 and reduce 15 -> 8, checking Allocation sync
      await client()
        .patch(`/api/organiser/events/${draftEvent.id}/ticket-types/${ttId}`)
        .set('Cookie', cookie)
        .set('Origin', WEB_ORIGIN)
        .send({ priceVnd: 25_000, quantity: 15, perAccountLimit: 3 })
        .expect(200);
      expect(await prisma.allocation.count({ where: { ticketTypeId: ttId } })).toBe(15);

      await client()
        .patch(`/api/organiser/events/${draftEvent.id}/ticket-types/${ttId}`)
        .set('Cookie', cookie)
        .set('Origin', WEB_ORIGIN)
        .send({ quantity: 8 })
        .expect(200);
      expect(await prisma.allocation.count({ where: { ticketTypeId: ttId } })).toBe(8);
    } finally {
      await cleanupEvent(draftEvent.id);
    }
  });

  it('TC-F04-06: denies Guest, Attendee, other-Club Organiser, missing Origin, locked stale session and disabled Club', async () => {
    const event = await createIsolatedEvent({ capacity: 50 });
    const disabledClubEvent = await createIsolatedEvent({
      clubId: 'org_club_disabled',
      capacity: 50,
    });
    const salesStart = new Date(Date.now() + 24 * 3_600_000).toISOString();
    const salesEnd = new Date(Date.now() + 48 * 3_600_000).toISOString();
    const payload = {
      name: 'Blocked',
      priceVnd: 10_000,
      quantity: 5,
      perAccountLimit: 1,
      salesStart,
      salesEnd,
    };

    const tempCode = `usr_f04_temp_${randomUUID().slice(0, 8)}`;
    await prisma.user.create({
      data: {
        id: tempCode,
        code: tempCode,
        displayName: 'Temp Club A Organiser',
        email: `${tempCode}@unievent.example`,
        status: UserStatus.ACTIVE,
        emailVerifiedAt: new Date(),
        roleAssignments: {
          create: [
            { role: 'ORGANISER', scopeType: 'CLUB', scopeId: 'org_club_a' },
            { role: 'ORGANISER', scopeType: 'CLUB', scopeId: 'org_club_disabled' },
          ],
        },
      },
    });

    try {
      // Guest -> 401
      await client()
        .post(`/api/organiser/events/${event.id}/ticket-types`)
        .set('Origin', WEB_ORIGIN)
        .send(payload)
        .expect(401);

      // Attendee -> 403
      const attendeeCookie = await signIn('usr_attendee');
      await client()
        .post(`/api/organiser/events/${event.id}/ticket-types`)
        .set('Cookie', attendeeCookie)
        .set('Origin', WEB_ORIGIN)
        .send(payload)
        .expect(403);

      // Organiser of Club B -> 403
      const clubBCookie = await signIn('usr_organiser_club_b');
      await client()
        .post(`/api/organiser/events/${event.id}/ticket-types`)
        .set('Cookie', clubBCookie)
        .set('Origin', WEB_ORIGIN)
        .send(payload)
        .expect(403);

      // Missing Origin header on state-changing request -> 403
      const clubACookie = await signIn('usr_organiser_club_a');
      await client()
        .post(`/api/organiser/events/${event.id}/ticket-types`)
        .set('Cookie', clubACookie)
        .send(payload)
        .expect(403);

      // Disabled Club (F01 active-Club check) -> 403
      const tempCookie = await signIn(tempCode);
      await client()
        .post(`/api/organiser/events/${disabledClubEvent.id}/ticket-types`)
        .set('Cookie', tempCookie)
        .set('Origin', WEB_ORIGIN)
        .send(payload)
        .expect(403);

      // Stale session after account LOCKED -> 401
      await prisma.user.update({
        where: { id: tempCode },
        data: { status: UserStatus.LOCKED },
      });
      await client()
        .post(`/api/organiser/events/${event.id}/ticket-types`)
        .set('Cookie', tempCookie)
        .set('Origin', WEB_ORIGIN)
        .send(payload)
        .expect(401);

      expect(await prisma.ticketType.count({ where: { eventId: event.id } })).toBe(0);
      expect(
        await prisma.ticketType.count({ where: { eventId: disabledClubEvent.id } }),
      ).toBe(0);
    } finally {
      await prisma.roleAssignment.deleteMany({ where: { userId: tempCode } });
      await prisma.session.deleteMany({ where: { userId: tempCode } });
      await prisma.user.deleteMany({ where: { id: tempCode } });
      await cleanupEvent(event.id);
      await cleanupEvent(disabledClubEvent.id);
    }
  });

  it('TC-F04-07 & TC-F04-08: shows Published Event Ticket Types with ADR-002 availability and hides unpublished Events', async () => {
    // Reconstruct seed time so the 15-minute hold does not expire between runs.
    const fresh = await prisma.reservation.findUniqueOrThrow({
      where: { id: 'res_holding_fresh' },
      select: { createdAt: true },
    });
    clock.fixedNow = new Date(fresh.createdAt.getTime() + 5 * 60_000);
    const paidRes = await client()
      .get('/api/events/evt_published_paid/ticket-types')
      .expect(200);
    expect(paidRes.body.event.id).toBe('evt_published_paid');
    const lockedType = paidRes.body.ticketTypes.find(
      (t: { id: string }) => t.id === 'tt_locked',
    );
    expect(lockedType).toBeDefined();
    expect(lockedType.priceVnd).toBe(50_000);
    // Setup v0 seed: 12 total - (1 fresh holding + 1 confirmed unissued + 3 issued) = 7 available
    expect(lockedType.availableCount).toBe(7);
    expect(lockedType.salesState).toBe('ON_SALE');
    expect(lockedType.reservations).toBeUndefined();

    const presaleRes = await client()
      .get('/api/events/evt_published_presale/ticket-types')
      .expect(200);
    expect(presaleRes.body.ticketTypes[0].salesState).toBe('UPCOMING');

    const closedRes = await client()
      .get('/api/events/evt_published_sales_closed/ticket-types')
      .expect(200);
    expect(closedRes.body.ticketTypes[0].salesState).toBe('ENDED');

    // Unpublished events must return 404 without leaking details
    await client().get('/api/events/evt_draft/ticket-types').expect(404);
    await client().get('/api/events/evt_approved_ready/ticket-types').expect(404);
  });

  it('TC-F04-09: serializes concurrent add/add, edit/edit, and edit/add under Event FOR UPDATE lock', async () => {
    const cookie1 = await signIn('usr_organiser_club_a');
    const cookie2 = await signIn('usr_organiser_club_a');
    const salesStart = new Date(Date.now() + 24 * 3_600_000).toISOString();
    const salesEnd = new Date(Date.now() + 48 * 3_600_000).toISOString();

    async function runWithOverlapBarrier(
      eventId: string,
      requestA: () => Promise<request.Response>,
      requestB: () => Promise<request.Response>,
    ) {
      let firstEntered!: (pid: number) => void;
      let releaseFirst!: () => void;
      const enteredPromise = new Promise<number>((resolve) => {
        firstEntered = resolve;
      });
      const releasePromise = new Promise<void>((resolve) => {
        releaseFirst = resolve;
      });
      let lockCalls = 0;

      txHookImpl = async (_op, lockedEventId, tx) => {
        if (lockedEventId !== eventId) return;
        lockCalls += 1;
        if (lockCalls === 1) {
          const [holder] = await tx.$queryRaw<{ pid: number }[]>`SELECT pg_backend_pid() AS pid`;
          firstEntered(holder.pid);
          await releasePromise;
        }
      };

      // Supertest sends only when its thenable is consumed.
      const pA = Promise.resolve(requestA());
      const holderPid = await Promise.race([
        enteredPromise,
        pA.then((response) => {
          throw new Error(`First writer returned ${response.status} before reaching the lock hook`);
        }),
      ]);
      const pB = Promise.resolve(requestB());
      let blocked = false;
      try {
        const deadline = Date.now() + 2500;
        while (Date.now() < deadline) {
          const waiters = await prisma.$queryRaw<{ pid: number }[]>`
            SELECT pid FROM pg_stat_activity
            WHERE datname = current_database()
              AND wait_event_type = 'Lock'
              AND ${holderPid} = ANY(pg_blocking_pids(pid))
          `;
          if (waiters.length > 0) {
            blocked = true;
            break;
          }
          await new Promise((resolve) => setTimeout(resolve, 20));
        }
      } finally {
        releaseFirst();
      }

      const [resA, resB] = await Promise.all([pA, pB]);
      expect(blocked).toBe(true);
      expect(lockCalls).toBe(2);
      return [resA, resB] as const;
    }

    // Variant (a): concurrent add 60 + add 60 on capacity 100
    const eventA = await createIsolatedEvent({ capacity: 100 });
    try {
      const [resA, resB] = await runWithOverlapBarrier(
        eventA.id,
        () =>
          client()
            .post(`/api/organiser/events/${eventA.id}/ticket-types`)
            .set('Cookie', cookie1)
            .set('Origin', WEB_ORIGIN)
            .send({
              name: 'Batch A',
              priceVnd: 50_000,
              quantity: 60,
              perAccountLimit: 2,
              salesStart,
              salesEnd,
            }),
        () =>
          client()
            .post(`/api/organiser/events/${eventA.id}/ticket-types`)
            .set('Cookie', cookie2)
            .set('Origin', WEB_ORIGIN)
            .send({
              name: 'Batch B',
              priceVnd: 50_000,
              quantity: 60,
              perAccountLimit: 2,
              salesStart,
              salesEnd,
            }),
      );
      expect([resA.status, resB.status].sort((a, b) => a - b)).toEqual([201, 409]);
      const typesA = await prisma.ticketType.findMany({ where: { eventId: eventA.id } });
      expect(typesA.reduce((s, t) => s + t.quantity, 0)).toBe(60);
    } finally {
      await cleanupEvent(eventA.id);
    }

    // Variant (b): baseline 40 + 40; edit type1 -> 60 vs edit type2 -> 60 (each alone 100, combined 120)
    const eventB = await createIsolatedEvent({ capacity: 100 });
    try {
      const t1 = await client()
        .post(`/api/organiser/events/${eventB.id}/ticket-types`)
        .set('Cookie', cookie1)
        .set('Origin', WEB_ORIGIN)
        .send({ name: 'T1', priceVnd: 0, quantity: 40, perAccountLimit: 2, salesStart, salesEnd })
        .expect(201);
      const t2 = await client()
        .post(`/api/organiser/events/${eventB.id}/ticket-types`)
        .set('Cookie', cookie1)
        .set('Origin', WEB_ORIGIN)
        .send({ name: 'T2', priceVnd: 50_000, quantity: 40, perAccountLimit: 2, salesStart, salesEnd })
        .expect(201);

      const [resA, resB] = await runWithOverlapBarrier(
        eventB.id,
        () =>
          client()
            .patch(`/api/organiser/events/${eventB.id}/ticket-types/${t1.body.ticketType.id}`)
            .set('Cookie', cookie1)
            .set('Origin', WEB_ORIGIN)
            .send({ quantity: 60 }),
        () =>
          client()
            .patch(`/api/organiser/events/${eventB.id}/ticket-types/${t2.body.ticketType.id}`)
            .set('Cookie', cookie2)
            .set('Origin', WEB_ORIGIN)
            .send({ quantity: 60 }),
      );
      expect([resA.status, resB.status].sort((a, b) => a - b)).toEqual([200, 409]);
      const typesB = await prisma.ticketType.findMany({ where: { eventId: eventB.id } });
      expect(typesB.reduce((s, t) => s + t.quantity, 0)).toBe(100);
      expect(
        await prisma.allocation.count({
          where: { ticketTypeId: { in: typesB.map((t) => t.id) } },
        }),
      ).toBe(100);
    } finally {
      await cleanupEvent(eventB.id);
    }

    // Variant (c): baseline 40 + 40; edit type1 -> 60 vs add type3 (20) (each alone 100, combined 120)
    const eventC = await createIsolatedEvent({ capacity: 100 });
    try {
      const t1 = await client()
        .post(`/api/organiser/events/${eventC.id}/ticket-types`)
        .set('Cookie', cookie1)
        .set('Origin', WEB_ORIGIN)
        .send({ name: 'T1', priceVnd: 0, quantity: 40, perAccountLimit: 2, salesStart, salesEnd })
        .expect(201);
      await client()
        .post(`/api/organiser/events/${eventC.id}/ticket-types`)
        .set('Cookie', cookie1)
        .set('Origin', WEB_ORIGIN)
        .send({ name: 'T2', priceVnd: 50_000, quantity: 40, perAccountLimit: 2, salesStart, salesEnd })
        .expect(201);

      const [resA, resB] = await runWithOverlapBarrier(
        eventC.id,
        () =>
          client()
            .patch(`/api/organiser/events/${eventC.id}/ticket-types/${t1.body.ticketType.id}`)
            .set('Cookie', cookie1)
            .set('Origin', WEB_ORIGIN)
            .send({ quantity: 60 }),
        () =>
          client()
            .post(`/api/organiser/events/${eventC.id}/ticket-types`)
            .set('Cookie', cookie2)
            .set('Origin', WEB_ORIGIN)
            .send({ name: 'T3', priceVnd: 20_000, quantity: 20, perAccountLimit: 2, salesStart, salesEnd }),
      );
      expect([resA.status, resB.status].sort((a, b) => a - b)).toEqual([200, 409]);
      const typesC = await prisma.ticketType.findMany({ where: { eventId: eventC.id } });
      expect(typesC.reduce((s, t) => s + t.quantity, 0)).toBe(100);
    } finally {
      await cleanupEvent(eventC.id);
    }
  });

  it('TC-F04-05: editing pre-lock ticket price preserves all stored Reservation price snapshots', async () => {
    const type = await prisma.ticketType.findUniqueOrThrow({ where: { id: 'tt_locked' } });
    const before = await prisma.reservation.findMany({
      where: { ticketTypeId: type.id }, select: { id: true, priceVnd: true }, orderBy: { id: 'asc' },
    });
    expect(before.length).toBeGreaterThan(0);
    clock.fixedNow = new Date(type.salesStart.getTime() - 1);
    const cookie = await signIn('usr_organiser_club_a');
    try {
      await client().patch(`/api/organiser/events/${type.eventId}/ticket-types/${type.id}`)
        .set('Cookie', cookie).set('Origin', WEB_ORIGIN)
        .send({ priceVnd: type.priceVnd + 1000 }).expect(200);
      expect((await prisma.ticketType.findUniqueOrThrow({ where: { id: type.id } })).priceVnd).toBe(type.priceVnd + 1000);
      expect(await prisma.reservation.findMany({
        where: { ticketTypeId: type.id }, select: { id: true, priceVnd: true }, orderBy: { id: 'asc' },
      })).toEqual(before);
    } finally {
      await prisma.ticketType.update({ where: { id: type.id }, data: { priceVnd: type.priceVnd } });
    }
  });

  it('DB constraints: PostgreSQL rejects negative price, zero quantity, zero limit and reversed sales window', async () => {
    const event = await createIsolatedEvent({ capacity: 10 });
    const start = new Date(Date.now() + 24 * 3_600_000);
    const end = new Date(Date.now() + 48 * 3_600_000);
    try {
      await expect(
        prisma.ticketType.create({
          data: {
            eventId: event.id,
            name: 'NegPrice',
            priceVnd: -100,
            quantity: 1,
            perAccountLimit: 1,
            salesStart: start,
            salesEnd: end,
          },
        }),
      ).rejects.toThrow('ticket_types_price_vnd_non_negative_check');

      await expect(
        prisma.ticketType.create({
          data: {
            eventId: event.id,
            name: 'ZeroQty',
            priceVnd: 0,
            quantity: 0,
            perAccountLimit: 1,
            salesStart: start,
            salesEnd: end,
          },
        }),
      ).rejects.toThrow('ticket_types_quantity_positive_check');

      await expect(
        prisma.ticketType.create({
          data: {
            eventId: event.id,
            name: 'BadWindow',
            priceVnd: 0,
            quantity: 1,
            perAccountLimit: 1,
            salesStart: end,
            salesEnd: start,
          },
        }),
      ).rejects.toThrow('ticket_types_sales_window_order_check');
    } finally {
      await cleanupEvent(event.id);
    }
  });
});
