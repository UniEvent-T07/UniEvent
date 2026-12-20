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
  it('hides unsubmitted edits on legacy returned events while preserving history', async () => {
    const returned = makeSubmittedEvent({
      status: EventStatus.CHANGES_REQUESTED,
      title: 'Private edit',
      reviewSnapshot: null,
    });
    const prisma = { event: { findUnique: vi.fn().mockResolvedValue(returned) } };
    const service = new ApprovalsService(
      prisma as unknown as PrismaService,
      { record: vi.fn() } as unknown as AuditService,
      { now: () => new Date() } as ClockService,
    );
    await expect(service.getReviewDetail(approverUnitA, returned.id)).rejects.toThrow(ForbiddenException);
    const history = await service.getEventReviewHistory(approverUnitA, returned.id);
    expect(history.title).not.toBe(returned.title);
    expect(history.reviewRounds).toHaveLength(1);
  });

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

  it('denies Approver and dual-role users deciding unsubmitted Drafts without leaking DRAFT status', async () => {
    const draft = makeSubmittedEvent({
      id: 'evt_draft',
      status: EventStatus.DRAFT,
      reviewRounds: [],
    });
    const prisma = {
      $transaction: vi.fn((fn: (tx: unknown) => Promise<unknown>) =>
        fn({
          $queryRaw: vi.fn().mockResolvedValue([{ id: 'evt_draft' }]),
          event: {
            findUnique: vi.fn().mockResolvedValue(draft),
          },
        }),
      ),
    } as unknown as PrismaService;

    const service = new ApprovalsService(
      prisma,
      { record: vi.fn() } as unknown as AuditService,
      { now: () => new Date() } as ClockService,
    );

    for (const actor of [approverUnitA, dualRoleUser]) {
      for (const payload of [
        { roundId: 'rr_fake', decision: ReviewOutcome.APPROVED },
        {},
      ]) {
        await expect(
          service.recordDecision(actor, 'evt_draft', payload),
        ).rejects.toSatisfy((err: unknown) => {
          expect(err).toBeInstanceOf(ForbiddenException);
          const body = JSON.stringify((err as ForbiddenException).getResponse());
          expect(body).not.toContain('DRAFT');
          expect(body).not.toContain('ROUND_NOT_PENDING');
          expect(body).not.toContain('SELF_APPROVAL_FORBIDDEN');
          return true;
        });
      }
    }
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

  it('omits deciding account from review detail, event history, and title-search payloads while preserving internal approverId on write (FR-F03-06, AC-F03-06.1, TC-F03-11)', async () => {
    const decidedAt = new Date('2026-12-09T04:00:00.000Z');
    const submittedAt = new Date('2026-12-09T02:00:00.000Z');
    const decidedEvent = makeSubmittedEvent({
      status: EventStatus.REJECTED,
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
          submittedAt,
          decision: {
            id: 'rd_1',
            decision: ReviewOutcome.REJECTED,
            reason: 'Venue unavailable.',
            approverId: 'usr_approver_unit_a',
            approver: {
              id: 'usr_approver_unit_a',
              code: 'usr_approver_unit_a',
              displayName: 'Unit A Approver',
            },
            decidedAt,
          },
        },
      ],
    });

    const prisma = {
      event: {
        findUnique: vi.fn().mockResolvedValue(decidedEvent),
      },
      reviewDecision: {
        findMany: vi.fn().mockResolvedValue([
          {
            id: 'rd_1',
            decision: ReviewOutcome.REJECTED,
            reason: 'Venue unavailable.',
            decidedAt,
            approverId: 'usr_approver_unit_a',
            approver: {
              id: 'usr_approver_unit_a',
              code: 'usr_approver_unit_a',
              displayName: 'Unit A Approver',
            },
            reviewRound: {
              id: 'rr_1',
              roundNumber: 1,
              submittedAt,
              submittedBy: {
                id: 'usr_organiser_club_a',
                code: 'usr_organiser_club_a',
                displayName: 'Org A',
              },
              event: {
                id: 'evt_sub',
                title: 'Submitted Event',
                status: EventStatus.REJECTED,
                club: { id: 'org_club_a', code: 'org_club_a', name: 'Club A' },
                approvalUnit: { id: 'org_unit_a', code: 'org_unit_a', name: 'Unit A' },
              },
            },
          },
        ]),
      },
    } as unknown as PrismaService;

    const service = new ApprovalsService(
      prisma,
      { record: vi.fn() } as unknown as AuditService,
      { now: () => new Date('2026-12-10T00:00:00.000Z') } as ClockService,
    );

    const detail = await service.getReviewDetail(approverUnitA, 'evt_sub');
    const history = await service.getEventReviewHistory(approverUnitA, 'evt_sub');
    const search = await service.searchHistory(approverUnitA, 'Submitted');

    for (const round of [detail.reviewRounds[0], history.reviewRounds[0]]) {
      expect(round.approvalUnit.id).toBe('org_unit_a');
      expect(round.decision).toEqual({
        id: 'rd_1',
        decision: ReviewOutcome.REJECTED,
        reason: 'Venue unavailable.',
        decidedAt: decidedAt.toISOString(),
      });
      expect('approverId' in (round.decision as Record<string, unknown>)).toBe(false);
      expect('approver' in (round.decision as Record<string, unknown>)).toBe(false);
    }

    expect(search).toHaveLength(1);
    expect(search[0].decidedAt).toBe(decidedAt.toISOString());
    expect(search[0].approvalUnit.id).toBe('org_unit_a');
    expect('approverId' in (search[0] as Record<string, unknown>)).toBe(false);
    expect('approver' in (search[0] as Record<string, unknown>)).toBe(false);
  });
});
