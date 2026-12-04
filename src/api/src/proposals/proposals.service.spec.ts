import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
} from '@nestjs/common';
import { describe, expect, it, vi } from 'vitest';
import {
  EventStatus,
  OrganisationStatus,
  OrganisationType,
  Role,
  ScopeType,
} from '../../generated/prisma/client.js';
import type { AuditService } from '../audit.service.js';
import type { ClockService } from '../events/clock.service.js';
import type { PrismaService } from '../prisma.service.js';
import { ProposalsService } from './proposals.service.js';

const organiserUser = {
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

function makeBaseEvent(overrides: Record<string, unknown> = {}) {
  const now = new Date('2026-12-10T10:00:00.000Z');
  return {
    id: 'evt_1',
    clubId: 'org_club_a',
    approvalUnitId: 'org_unit_a',
    club: {
      id: 'org_club_a',
      code: 'org_club_a',
      name: 'Club A',
      status: OrganisationStatus.ACTIVE,
    },
    approvalUnit: {
      id: 'org_unit_a',
      code: 'org_unit_a',
      name: 'Approval Unit A',
      type: OrganisationType.APPROVAL_UNIT,
      status: OrganisationStatus.ACTIVE,
    },
    title: 'Sample Event',
    description: 'Sample Description',
    eventStart: new Date(now.getTime() + 72 * 3_600_000),
    eventEnd: new Date(now.getTime() + 74 * 3_600_000),
    location: 'Hall A',
    capacity: 60,
    poster: '/fixtures/event-poster.png',
    status: EventStatus.DRAFT,
    createdById: 'usr_organiser_club_a',
    createdBy: {
      id: 'usr_organiser_club_a',
      code: 'usr_organiser_club_a',
      displayName: 'Club A Organiser',
    },
    createdAt: new Date(now.getTime() - 3_600_000),
    ticketTypes: [],
    reviewRounds: [],
    ...overrides,
  };
}

describe('ProposalsService', () => {
  it('rejects submit at or after eventStart using server ClockService (TC-F02-09)', async () => {
    const start = new Date('2026-12-10T10:00:00.000Z');
    let currentNow = new Date(start.getTime()); // exact start -> rejected

    const tx = {
      $queryRaw: vi.fn().mockResolvedValue([{ id: 'evt_1' }]),
      event: {
        findUnique: vi.fn().mockResolvedValue(
          makeBaseEvent({ eventStart: start, eventEnd: new Date(start.getTime() + 3_600_000) }),
        ),
        update: vi.fn(),
      },
      reviewRound: { create: vi.fn() },
    };
    const prisma = {
      $transaction: vi.fn((fn: (t: typeof tx) => Promise<unknown>) => fn(tx)),
    } as unknown as PrismaService;
    const audit = { record: vi.fn() } as unknown as AuditService;
    const clock = { now: () => currentNow } as ClockService;

    const service = new ProposalsService(prisma, audit, clock);
    await expect(service.submitProposal(organiserUser, 'evt_1')).rejects.toThrow(
      BadRequestException,
    );

    currentNow = new Date(start.getTime() + 1_000); // 1s after start -> rejected
    await expect(service.submitProposal(organiserUser, 'evt_1')).rejects.toThrow(
      BadRequestException,
    );
    expect(tx.reviewRound.create).not.toHaveBeenCalled();
  });

  it('rejects submit when original Approval Unit is inactive (TC-F02-16)', async () => {
    const tx = {
      $queryRaw: vi.fn().mockResolvedValue([{ id: 'evt_1' }]),
      event: {
        findUnique: vi.fn().mockResolvedValue(
          makeBaseEvent({
            approvalUnit: {
              id: 'org_unit_a',
              type: OrganisationType.APPROVAL_UNIT,
              status: OrganisationStatus.DISABLED,
            },
          }),
        ),
        update: vi.fn(),
      },
      reviewRound: { create: vi.fn() },
    };
    const prisma = {
      $transaction: vi.fn((fn: (t: typeof tx) => Promise<unknown>) => fn(tx)),
    } as unknown as PrismaService;
    const auditRecord = vi.fn();
    const audit = { record: auditRecord } as unknown as AuditService;
    const clock = { now: () => new Date('2026-12-10T10:00:00.000Z') } as ClockService;

    const service = new ProposalsService(prisma, audit, clock);
    await expect(service.submitProposal(organiserUser, 'evt_1')).rejects.toThrow(
      BadRequestException,
    );
    expect(auditRecord).not.toHaveBeenCalled();
  });

  it('publishes Approved Event at t_lock - delta, t_lock, and t_lock + delta and handles repeat idempotently (TC-F02-12, TC-F02-22)', async () => {
    const t0 = Date.parse('2026-12-10T00:00:00.000Z');
    const tLock = t0 + 24 * 3_600_000;
    let currentNow = new Date(tLock - 1_000);

    const ticketTypes = [
      {
        id: 'tt_1',
        eventId: 'evt_1',
        name: 'Standard',
        priceVnd: 50_000,
        quantity: 30,
        perAccountLimit: 2,
        salesStart: new Date(tLock),
        salesEnd: new Date(t0 + 48 * 3_600_000),
        reservations: [],
      },
    ];

    for (const clockOffset of [-1_000, 0, 1_000]) {
      currentNow = new Date(tLock + clockOffset);
      const approved = makeBaseEvent({
        status: EventStatus.APPROVED,
        eventStart: new Date(t0 + 72 * 3_600_000),
        eventEnd: new Date(t0 + 74 * 3_600_000),
        ticketTypes,
      });
      const published = { ...approved, status: EventStatus.PUBLISHED };

      const tx = {
        $queryRaw: vi.fn().mockResolvedValue([{ id: 'evt_1' }]),
        event: {
          findUnique: vi.fn().mockResolvedValue(approved),
          update: vi.fn().mockResolvedValue(published),
        },
      };
      const prisma = {
        $transaction: vi.fn((fn: (t: typeof tx) => Promise<unknown>) => fn(tx)),
      } as unknown as PrismaService;
      const audit = { record: vi.fn() } as unknown as AuditService;
      const clock = { now: () => currentNow } as ClockService;

      const service = new ProposalsService(prisma, audit, clock);
      const result = await service.publishProposal(organiserUser, 'evt_1');
      expect(result.transitionCommitted).toBe(true);
      expect(result.alreadyPublished).toBe(false);
      expect(result.event.status).toBe(EventStatus.PUBLISHED);
    }

    // Repeat publish on already Published Event
    const txRepeat = {
      $queryRaw: vi.fn().mockResolvedValue([{ id: 'evt_1' }]),
      event: {
        findUnique: vi.fn().mockResolvedValue(
          makeBaseEvent({
            status: EventStatus.PUBLISHED,
            eventStart: new Date(t0 + 72 * 3_600_000),
            eventEnd: new Date(t0 + 74 * 3_600_000),
            ticketTypes,
          }),
        ),
        update: vi.fn(),
      },
    };
    const prismaRepeat = {
      $transaction: vi.fn((fn: (t: typeof txRepeat) => Promise<unknown>) =>
        fn(txRepeat),
      ),
    } as unknown as PrismaService;
    const serviceRepeat = new ProposalsService(
      prismaRepeat,
      { record: vi.fn() } as unknown as AuditService,
      { now: () => new Date(tLock + 1_000) } as ClockService,
    );
    const repeatRes = await serviceRepeat.publishProposal(organiserUser, 'evt_1');
    expect(repeatRes.alreadyPublished).toBe(true);
    expect(repeatRes.transitionCommitted).toBe(false);
    expect(txRepeat.event.update).not.toHaveBeenCalled();
  });

  it('denies cross-club reads and edits on non-editable states (TC-F02-11, TC-F02-15)', async () => {
    const prisma = {
      event: {
        findUnique: vi.fn().mockResolvedValue(
          makeBaseEvent({ clubId: 'org_club_b' }),
        ),
      },
      $transaction: vi.fn((fn: (t: unknown) => Promise<unknown>) =>
        fn({
          $queryRaw: vi.fn().mockResolvedValue([{ id: 'evt_1' }]),
          event: {
            findUnique: vi.fn().mockResolvedValue(
              makeBaseEvent({ status: EventStatus.REJECTED }),
            ),
          },
        }),
      ),
    } as unknown as PrismaService;

    const service = new ProposalsService(
      prisma,
      { record: vi.fn() } as unknown as AuditService,
      { now: () => new Date() } as ClockService,
    );

    await expect(service.getProposal(organiserUser, 'evt_1')).rejects.toThrow(
      ForbiddenException,
    );
    await expect(
      service.updateDraft(organiserUser, 'evt_1', { location: 'New Hall' }),
    ).rejects.toThrow(ConflictException);
  });
});
