import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
} from '@nestjs/common';
import { describe, expect, it, vi } from 'vitest';
import {
  EventStatus,
  OrganisationStatus,
  ReviewOutcome,
  Role,
  ScopeType,
} from '../../generated/prisma/client.js';
import type { AuditService } from '../audit.service.js';
import type { ClockService } from '../events/clock.service.js';
import type { PrismaService } from '../prisma.service.js';
import { ApprovalsService } from './approvals.service.js';

const approverUnitA = {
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

const dualRoleUser = {
  id: 'usr_organiser_approver_a',
  displayName: 'Dual Role',
  roles: [
    {
      role: Role.ORGANISER,
      scopeType: ScopeType.CLUB,
      scopeId: 'org_club_a',
    },
    {
      role: Role.APPROVER,
      scopeType: ScopeType.APPROVAL_UNIT,
      scopeId: 'org_unit_a',
    },
  ],
};

function makeSubmittedEvent(overrides: Record<string, unknown> = {}) {
  const now = new Date('2026-12-10T10:00:00.000Z');
  return {
    id: 'evt_sub',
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
      name: 'Unit A',
      status: OrganisationStatus.ACTIVE,
    },
    title: 'Submitted Event',
    description: 'Desc',
    eventStart: new Date(now.getTime() + 72 * 3_600_000),
    eventEnd: new Date(now.getTime() + 74 * 3_600_000),
    location: 'Hall',
    capacity: 100,
    poster: '/fixtures/event-poster.png',
    status: EventStatus.SUBMITTED,
    ticketTypes: [],
    reviewRounds: [
      {
        id: 'rr_1',
        roundNumber: 1,
        submittedById: 'usr_organiser_club_a',
        submittedBy: {
          id: 'usr_organiser_club_a',
          code: 'usr_organiser_club_a',
          displayName: 'Org A',
        },
        submittedAt: new Date(now.getTime() - 3_600_000),
        decision: null,
      },
    ],
    ...overrides,
  };
}

describe('ApprovalsService', () => {
  it('denies Approver reading unsubmitted Drafts on detail and history, even in same unit or dual-role (P1 #2)', async () => {
    const draft = makeSubmittedEvent({
      id: 'evt_draft',
      status: EventStatus.DRAFT,
      reviewRounds: [],
    });
    const prisma = {
      event: {
        findUnique: vi.fn().mockResolvedValue(draft),
      },
    } as unknown as PrismaService;

    const service = new ApprovalsService(
      prisma,
      { record: vi.fn() } as unknown as AuditService,
      { now: () => new Date() } as ClockService,
    );

    await expect(
      service.getReviewDetail(approverUnitA, 'evt_draft'),
    ).rejects.toThrow(ForbiddenException);
    await expect(
      service.getEventReviewHistory(approverUnitA, 'evt_draft'),
    ).rejects.toThrow(ForbiddenException);
    await expect(
      service.getReviewDetail(dualRoleUser, 'evt_draft'),
    ).rejects.toThrow(ForbiddenException);
    await expect(
      service.getEventReviewHistory(dualRoleUser, 'evt_draft'),
    ).rejects.toThrow(ForbiddenException);
  });

  it('allows reading submitted/decided proposals in unit and forbids self-approval (TC-F03-09)', async () => {
    const prisma = {
      event: {
        findUnique: vi.fn().mockResolvedValue(makeSubmittedEvent()),
      },
      $transaction: vi.fn((fn: (tx: unknown) => Promise<unknown>) =>
        fn({
          $queryRaw: vi.fn().mockResolvedValue([{ id: 'evt_sub' }]),
          event: {
            findUnique: vi.fn().mockResolvedValue(makeSubmittedEvent()),
          },
        }),
      ),
    } as unknown as PrismaService;

    const service = new ApprovalsService(
      prisma,
      { record: vi.fn() } as unknown as AuditService,
      { now: () => new Date() } as ClockService,
    );

    const detail = await service.getReviewDetail(dualRoleUser, 'evt_sub');
    expect(detail.canDecide).toBe(false);

    await expect(
      service.recordDecision(dualRoleUser, 'evt_sub', {
        roundId: 'rr_1',
        decision: ReviewOutcome.APPROVED,
      }),
    ).rejects.toThrow(ForbiddenException);
  });

  it('requires non-empty reason for REJECTED and CHANGES_REQUESTED (TC-F03-08)', async () => {
    const submitted = makeSubmittedEvent();
    const prisma = {
      $transaction: vi.fn((fn: (tx: unknown) => Promise<unknown>) =>
        fn({
          $queryRaw: vi.fn().mockResolvedValue([{ id: 'evt_sub' }]),
          event: {
            findUnique: vi.fn().mockResolvedValue(submitted),
          },
          reviewRound: {
            findUnique: vi.fn().mockResolvedValue(submitted.reviewRounds[0]),
          },
        }),
      ),
    } as unknown as PrismaService;

    const service = new ApprovalsService(
      prisma,
      { record: vi.fn() } as unknown as AuditService,
      { now: () => new Date() } as ClockService,
    );

    await expect(
      service.recordDecision(approverUnitA, 'evt_sub', {
        roundId: 'rr_1',
        decision: ReviewOutcome.REJECTED,
        reason: '   ',
      }),
    ).rejects.toThrow(BadRequestException);

    await expect(
      service.recordDecision(approverUnitA, 'evt_sub', {
        roundId: 'rr_1',
        decision: ReviewOutcome.CHANGES_REQUESTED,
      }),
    ).rejects.toThrow(BadRequestException);
  });

  it('rejects deciding an already decided or stale round with ConflictException (TC-F03-10)', async () => {
    const decidedRound = {
      id: 'rr_1',
      roundNumber: 1,
      submittedById: 'usr_organiser_club_a',
      submittedAt: new Date(),
      decision: {
        id: 'rd_1',
        decision: ReviewOutcome.APPROVED,
        reason: null,
        approverId: 'usr_approver_unit_a',
        decidedAt: new Date(),
      },
    };
    const prisma = {
      $transaction: vi.fn((fn: (tx: unknown) => Promise<unknown>) =>
        fn({
          $queryRaw: vi.fn().mockResolvedValue([{ id: 'evt_sub' }]),
          event: {
            findUnique: vi.fn().mockResolvedValue(
              makeSubmittedEvent({
                status: EventStatus.APPROVED,
                reviewRounds: [decidedRound],
              }),
            ),
          },
          reviewRound: {
            findUnique: vi.fn().mockResolvedValue(decidedRound),
          },
        }),
      ),
    } as unknown as PrismaService;

    const service = new ApprovalsService(
      prisma,
      { record: vi.fn() } as unknown as AuditService,
      { now: () => new Date() } as ClockService,
    );

    await expect(
      service.recordDecision(approverUnitA, 'evt_sub', {
        roundId: 'rr_1',
        decision: ReviewOutcome.REJECTED,
        reason: 'Too late',
      }),
    ).rejects.toThrow(ConflictException);
  });

  it('applies DT-F03-01 R3 (ROUND_NOT_PENDING -> 409) before R4 (missing reason -> 400)', async () => {
    const decidedRound = {
      id: 'rr_1',
      roundNumber: 1,
      submittedById: 'usr_organiser_club_a',
      submittedAt: new Date(),
      decision: {
        id: 'rd_1',
        decision: ReviewOutcome.APPROVED,
        reason: null,
        approverId: 'usr_approver_unit_a',
        decidedAt: new Date(),
      },
    };
    const prisma = {
      $transaction: vi.fn((fn: (tx: unknown) => Promise<unknown>) =>
        fn({
          $queryRaw: vi.fn().mockResolvedValue([{ id: 'evt_sub' }]),
          event: {
            findUnique: vi.fn().mockResolvedValue(
              makeSubmittedEvent({
                status: EventStatus.APPROVED,
                reviewRounds: [decidedRound],
              }),
            ),
          },
          reviewRound: {
            findUnique: vi.fn().mockResolvedValue(decidedRound),
          },
        }),
      ),
    } as unknown as PrismaService;

    const service = new ApprovalsService(
      prisma,
      { record: vi.fn() } as unknown as AuditService,
      { now: () => new Date() } as ClockService,
    );

    await expect(
      service.recordDecision(approverUnitA, 'evt_sub', {
        roundId: 'rr_1',
        decision: ReviewOutcome.REJECTED,
        reason: '   ',
      }),
    ).rejects.toThrow(ConflictException);
  });
});
