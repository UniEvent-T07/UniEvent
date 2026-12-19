import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
} from '@nestjs/common';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  EventStatus,
  OrganisationStatus,
  OrganisationType,
  ReviewOutcome,
  Role,
  ScopeType,
} from '../../generated/prisma/client.js';
import type { AuditService } from '../audit.service.js';
import type { ClockService } from '../events/clock.service.js';
import * as eventValidation from '../events/event-validation.js';
import type { TxHook } from '../events/tx-hook.js';
import type { PrismaService } from '../prisma.service.js';
import { ProposalsService } from './proposals.service.js';

vi.mock('../events/event-validation.js', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../events/event-validation.js')>();
  return {
    ...actual,
    validateEventFields: vi.fn(actual.validateEventFields),
  };
});

afterEach(() => {
  vi.restoreAllMocks();
});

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
  it('evaluates eventStart > clock.now() AFTER acquiring the Event lock on submit (TC-F02-09)', async () => {
    const start = new Date('2026-12-10T10:00:00.000Z');
    let currentNow = new Date(start.getTime() - 5_000); // future before lock

    const tx = {
      $queryRaw: vi.fn().mockResolvedValue([{ id: 'evt_1' }]),
      event: {
        findUnique: vi.fn().mockResolvedValue(
          makeBaseEvent({
            eventStart: start,
            eventEnd: new Date(start.getTime() + 3_600_000),
          }),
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
    const txHook: TxHook = {
      onAfterLock: () => {
        // Time crosses eventStart while waiting for the row lock.
        currentNow = new Date(start.getTime());
        return Promise.resolve();
      },
    };

    const service = new ProposalsService(prisma, audit, clock, txHook);
    await expect(
      service.submitProposal(organiserUser, 'evt_1'),
    ).rejects.toThrow(BadRequestException);
    expect(tx.reviewRound.create).not.toHaveBeenCalled();
  });

  it('rejects submit and resubmit with INVALID_EVENT_START when server clock reaches or passes eventStart during async validation (BR-07, TC-F02-09, P1)', async () => {
    const start = new Date('2026-12-10T10:00:00.000Z');
    const priorRound = {
      id: 'rr_1',
      roundNumber: 1,
      submittedById: 'usr_organiser_club_a',
      submittedBy: {
        id: 'usr_organiser_club_a',
        code: 'usr_organiser_club_a',
        displayName: 'Club A Organiser',
      },
      submittedAt: new Date('2026-12-09T10:00:00.000Z'),
      decision: {
        id: 'rd_1',
        decision: ReviewOutcome.CHANGES_REQUESTED,
        reason: 'Please update schedule.',
        approverId: 'usr_approver_unit_a',
        approver: {
          id: 'usr_approver_unit_a',
          code: 'usr_approver_unit_a',
          displayName: 'Approver A',
        },
        decidedAt: new Date('2026-12-09T11:00:00.000Z'),
      },
    };

    const cases: Array<{
      label: string;
      status: EventStatus;
      reviewRounds: (typeof priorRound)[];
      clockAtFinish: Date;
    }> = [
      {
        label: 'Draft reaching exact eventStart during async validation',
        status: EventStatus.DRAFT,
        reviewRounds: [],
        clockAtFinish: new Date(start.getTime()),
      },
      {
        label: 'Draft passing eventStart during async validation',
        status: EventStatus.DRAFT,
        reviewRounds: [],
        clockAtFinish: new Date(start.getTime() + 1_000),
      },
      {
        label: 'Changes Requested reaching exact eventStart during async validation',
        status: EventStatus.CHANGES_REQUESTED,
        reviewRounds: [priorRound],
        clockAtFinish: new Date(start.getTime()),
      },
      {
        label: 'Changes Requested passing eventStart during async validation',
        status: EventStatus.CHANGES_REQUESTED,
        reviewRounds: [priorRound],
        clockAtFinish: new Date(start.getTime() + 1_000),
      },
    ];

    const realValidate = vi.mocked(eventValidation.validateEventFields).getMockImplementation()!;

    for (const tc of cases) {
      let currentNow = new Date(start.getTime() - 5_000); // strictly before start when lock is acquired
      let releaseValidation!: () => void;
      const validationStarted = new Promise<void>((resolveStarted) => {
        vi.mocked(eventValidation.validateEventFields).mockImplementationOnce(
          async (input, opts) => {
            const validated = await realValidate(input, opts);
            resolveStarted();
            await new Promise<void>((resolve) => {
              releaseValidation = resolve;
            });
            return validated;
          },
        );
      });

      const baseEvent = makeBaseEvent({
        status: tc.status,
        eventStart: start,
        eventEnd: new Date(start.getTime() + 3_600_000),
        reviewRounds: tc.reviewRounds,
      });
      const tx = {
        $queryRaw: vi.fn().mockResolvedValue([{ id: 'evt_1' }]),
        event: {
          findUnique: vi.fn().mockResolvedValue(baseEvent),
          update: vi.fn().mockResolvedValue({
            ...baseEvent,
            status: EventStatus.SUBMITTED,
          }),
        },
        reviewRound: { create: vi.fn().mockResolvedValue({ id: 'rr_new' }) },
      };
      const prisma = {
        $transaction: vi.fn((fn: (t: typeof tx) => Promise<unknown>) => fn(tx)),
      } as unknown as PrismaService;
      const auditRecord = vi.fn();
      const clock = { now: () => currentNow } as ClockService;

      const service = new ProposalsService(
        prisma,
        { record: auditRecord } as unknown as AuditService,
        clock,
      );

      const pendingSubmit = service.submitProposal(organiserUser, 'evt_1');
      await validationStarted;
      currentNow = tc.clockAtFinish;
      releaseValidation();

      let caught: unknown;
      try {
        await pendingSubmit;
      } catch (err) {
        caught = err;
      }
      expect(caught, tc.label).toBeInstanceOf(BadRequestException);
      expect(
        ((caught as BadRequestException).getResponse() as { code?: string }).code,
        tc.label,
      ).toBe('INVALID_EVENT_START');
      expect(tx.reviewRound.create, tc.label).not.toHaveBeenCalled();
      expect(tx.event.update, tc.label).not.toHaveBeenCalled();
      expect(auditRecord, tc.label).not.toHaveBeenCalled();
    }
  });

  it('commits submit and resubmit using post-validation server clock when validation finishes strictly before eventStart (BR-07, FR-F02-03/04)', async () => {
    const start = new Date('2026-12-10T10:00:00.000Z');
    const postValidationNow = new Date(start.getTime() - 1_000);
    const priorRound = {
      id: 'rr_1',
      roundNumber: 1,
      submittedById: 'usr_organiser_club_a',
      submittedBy: {
        id: 'usr_organiser_club_a',
        code: 'usr_organiser_club_a',
        displayName: 'Club A Organiser',
      },
      submittedAt: new Date('2026-12-09T10:00:00.000Z'),
      decision: {
        id: 'rd_1',
        decision: ReviewOutcome.CHANGES_REQUESTED,
        reason: 'Please update schedule.',
        approverId: 'usr_approver_unit_a',
        approver: {
          id: 'usr_approver_unit_a',
          code: 'usr_approver_unit_a',
          displayName: 'Approver A',
        },
        decidedAt: new Date('2026-12-09T11:00:00.000Z'),
      },
    };

    const realValidate = vi.mocked(eventValidation.validateEventFields).getMockImplementation()!;

    for (const variant of [
      {
        status: EventStatus.DRAFT,
        existingRounds: [] as (typeof priorRound)[],
        expectedRoundNumber: 1,
        expectedAuditAction: 'EVENT_SUBMITTED',
      },
      {
        status: EventStatus.CHANGES_REQUESTED,
        existingRounds: [priorRound],
        expectedRoundNumber: 2,
        expectedAuditAction: 'EVENT_RESUBMITTED',
      },
    ]) {
      let currentNow = new Date(start.getTime() - 5_000);
      let releaseValidation!: () => void;
      const validationStarted = new Promise<void>((resolveStarted) => {
        vi.mocked(eventValidation.validateEventFields).mockImplementationOnce(
          async (input, opts) => {
            const validated = await realValidate(input, opts);
            resolveStarted();
            await new Promise<void>((resolve) => {
              releaseValidation = resolve;
            });
            return validated;
          },
        );
      });

      const baseEvent = makeBaseEvent({
        status: variant.status,
        eventStart: start,
        eventEnd: new Date(start.getTime() + 3_600_000),
        reviewRounds: variant.existingRounds,
      });

      const tx = {
        $queryRaw: vi.fn().mockResolvedValue([{ id: 'evt_1' }]),
        event: {
          findUnique: vi.fn().mockResolvedValue(baseEvent),
          update: vi.fn().mockImplementation(async () => ({
            ...baseEvent,
            status: EventStatus.SUBMITTED,
            reviewRounds: [
              ...variant.existingRounds,
              {
                id: `rr_${variant.expectedRoundNumber}`,
                roundNumber: variant.expectedRoundNumber,
                submittedById: organiserUser.id,
                submittedBy: baseEvent.createdBy,
                submittedAt: postValidationNow,
                decision: null,
              },
            ],
          })),
        },
        reviewRound: { create: vi.fn().mockResolvedValue({ id: `rr_${variant.expectedRoundNumber}` }) },
      };
      const prisma = {
        $transaction: vi.fn((fn: (t: typeof tx) => Promise<unknown>) => fn(tx)),
      } as unknown as PrismaService;
      const auditRecord = vi.fn().mockResolvedValue(undefined);
      const clock = { now: () => currentNow } as ClockService;

      const service = new ProposalsService(
        prisma,
        { record: auditRecord } as unknown as AuditService,
        clock,
      );

      const pendingSubmit = service.submitProposal(organiserUser, 'evt_1');
      await validationStarted;
      currentNow = postValidationNow;
      releaseValidation();

      const result = await pendingSubmit;
      expect(result.status).toBe(EventStatus.SUBMITTED);
      expect(tx.reviewRound.create).toHaveBeenCalledTimes(1);
      expect(tx.reviewRound.create).toHaveBeenCalledWith({
        data: {
          eventId: 'evt_1',
          roundNumber: variant.expectedRoundNumber,
          submittedById: organiserUser.id,
          submittedAt: postValidationNow,
        },
      });
      expect(tx.event.update).toHaveBeenCalledTimes(1);
      expect(auditRecord).toHaveBeenCalledTimes(1);
      expect(auditRecord).toHaveBeenCalledWith(
        tx,
        expect.objectContaining({
          actorId: organiserUser.id,
          action: variant.expectedAuditAction,
          targetType: 'Event',
          targetId: 'evt_1',
          result: 'SUCCESS',
        }),
      );
      if (variant.existingRounds.length > 0) {
        expect(result.reviewRounds).toHaveLength(2);
        expect(result.reviewRounds[0].decision?.id).toBe('rd_1');
        expect(result.reviewRounds[0].decision?.decision).toBe(
          ReviewOutcome.CHANGES_REQUESTED,
        );
      }
    }
  });

  it('re-validates stored content and ticket constraints on submit/resubmit', async () => {
    const now = new Date('2026-12-10T10:00:00.000Z');
    const tx = {
      $queryRaw: vi.fn().mockResolvedValue([{ id: 'evt_1' }]),
      event: {
        findUnique: vi.fn().mockResolvedValue(
          makeBaseEvent({
            status: EventStatus.CHANGES_REQUESTED,
            title: '   ', // corrupt/empty stored title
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
    const service = new ProposalsService(
      prisma,
      { record: auditRecord } as unknown as AuditService,
      { now: () => now } as ClockService,
    );

    await expect(
      service.submitProposal(organiserUser, 'evt_1'),
    ).rejects.toThrow(BadRequestException);
    expect(auditRecord).not.toHaveBeenCalled();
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
    const clock = {
      now: () => new Date('2026-12-10T10:00:00.000Z'),
    } as ClockService;

    const service = new ProposalsService(prisma, audit, clock);
    await expect(
      service.submitProposal(organiserUser, 'evt_1'),
    ).rejects.toThrow(BadRequestException);
    expect(auditRecord).not.toHaveBeenCalled();
  });

  it('publishes Approved Event at t_lock - delta, t_lock, and t_lock + delta and handles repeat idempotently (TC-F02-12, TC-F02-22)', async () => {
    const t0 = Date.parse('2026-12-10T00:00:00.000Z');
    const tLock = t0 + 24 * 3_600_000;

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

    for (const clockOffset of [-1, 0, 1]) {
      const currentNow = new Date(tLock + clockOffset);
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

  it('uses the F04 ticket data and accepts only valid publication boundaries (TC-F02-13)', async () => {
    const now = new Date('2026-12-10T00:00:00.000Z');
    const eventStart = new Date(now.getTime() + 72 * 3_600_000);
    const ticket = {
      id: 'tt_1',
      eventId: 'evt_1',
      name: 'Standard',
      priceVnd: 50_000,
      quantity: 30,
      perAccountLimit: 2,
      salesStart: new Date(now.getTime() + 24 * 3_600_000),
      salesEnd: new Date(now.getTime() + 48 * 3_600_000),
      reservations: [],
    };
    const approved = makeBaseEvent({
      status: EventStatus.APPROVED,
      eventStart,
      eventEnd: new Date(eventStart.getTime() + 2 * 3_600_000),
    });
    const tx = {
      $queryRaw: vi.fn().mockResolvedValue([{ id: 'evt_1' }]),
      event: { findUnique: vi.fn(), update: vi.fn() },
    };
    const service = new ProposalsService(
      { $transaction: (fn: (t: typeof tx) => Promise<unknown>) => fn(tx) } as unknown as PrismaService,
      { record: vi.fn() } as unknown as AuditService,
      { now: () => now } as ClockService,
    );

    for (const status of [
      EventStatus.DRAFT,
      EventStatus.SUBMITTED,
      EventStatus.CHANGES_REQUESTED,
      EventStatus.REJECTED,
    ]) {
      tx.event.findUnique.mockResolvedValueOnce({ ...approved, status, ticketTypes: [ticket] });
      await expect(service.publishProposal(organiserUser, 'evt_1'), status).rejects.toMatchObject({
        status: 409,
        response: { code: 'EVENT_NOT_APPROVED' },
      });
    }

    tx.event.findUnique.mockResolvedValueOnce({ ...approved, ticketTypes: [] });
    await expect(service.publishProposal(organiserUser, 'evt_1')).rejects.toMatchObject({
      status: 400,
      response: {
        code: 'MISSING_TICKET_TYPES',
        errors: { ticketTypes: expect.stringContaining('At least one valid Ticket Type') },
      },
    });

    // Supply each invalid configuration through the read boundary without persisting it.
    for (const [invalidTicket, expectedError] of [
      [{ ...ticket, quantity: 61 }, 'exceeds Event capacity'],
      [
        { ...ticket, salesEnd: new Date(eventStart.getTime() + 1) },
        'salesEnd must not exceed eventStart',
      ],
    ] as const) {
      tx.event.findUnique.mockResolvedValueOnce({ ...approved, ticketTypes: [invalidTicket] });
      await expect(service.publishProposal(organiserUser, 'evt_1')).rejects.toMatchObject({
        response: {
          code: 'INVALID_TICKET_CONFIGURATION',
          errors: { ticketTypes: expect.stringContaining(expectedError) },
        },
      });
    }
    expect(tx.event.update).not.toHaveBeenCalled();

    for (const validTicket of [{ ...ticket, quantity: 60 }, { ...ticket, salesEnd: eventStart }]) {
      const existing = { ...approved, ticketTypes: [validTicket] };
      tx.event.findUnique.mockResolvedValueOnce(existing);
      tx.event.update.mockResolvedValueOnce({ ...existing, status: EventStatus.PUBLISHED });
      const published = await service.publishProposal(organiserUser, 'evt_1');
      expect(published).toMatchObject({
        transitionCommitted: true,
        event: { status: EventStatus.PUBLISHED },
      });
    }
    expect(tx.event.update).toHaveBeenCalledTimes(2);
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

  it('returns decision type, unit, time, and reason while omitting deciding account from Organiser payloads (FR-F03-06, AC-F03-06.1, TC-F03-11)', async () => {
    const round1SubmittedAt = new Date('2026-12-09T02:00:00.000Z');
    const round1DecidedAt = new Date('2026-12-09T03:30:00.000Z');
    const round2SubmittedAt = new Date('2026-12-09T05:00:00.000Z');
    const round2DecidedAt = new Date('2026-12-09T06:15:00.000Z');

    const eventWithTwoRounds = makeBaseEvent({
      status: EventStatus.APPROVED,
      reviewRounds: [
        {
          id: 'rr_1',
          roundNumber: 1,
          submittedById: 'usr_organiser_club_a',
          submittedBy: {
            id: 'usr_organiser_club_a',
            code: 'usr_organiser_club_a',
            displayName: 'Club A Organiser',
          },
          submittedAt: round1SubmittedAt,
          decision: {
            id: 'rd_1',
            decision: ReviewOutcome.CHANGES_REQUESTED,
            reason: 'Update capacity plan.',
            approverId: 'usr_approver_unit_a',
            approver: {
              id: 'usr_approver_unit_a',
              code: 'usr_approver_unit_a',
              displayName: 'Approver A',
            },
            decidedAt: round1DecidedAt,
          },
        },
        {
          id: 'rr_2',
          roundNumber: 2,
          submittedById: 'usr_organiser_club_a',
          submittedBy: {
            id: 'usr_organiser_club_a',
            code: 'usr_organiser_club_a',
            displayName: 'Club A Organiser',
          },
          submittedAt: round2SubmittedAt,
          decision: {
            id: 'rd_2',
            decision: ReviewOutcome.APPROVED,
            reason: null,
            approverId: 'usr_approver_unit_a_2',
            approver: {
              id: 'usr_approver_unit_a_2',
              code: 'usr_approver_unit_a_2',
              displayName: 'Approver A2',
            },
            decidedAt: round2DecidedAt,
          },
        },
      ],
    });

    const prisma = {
      event: {
        findUnique: vi.fn().mockResolvedValue(eventWithTwoRounds),
        findMany: vi.fn().mockResolvedValue([eventWithTwoRounds]),
      },
    } as unknown as PrismaService;

    const service = new ProposalsService(
      prisma,
      { record: vi.fn() } as unknown as AuditService,
      { now: () => new Date('2026-12-10T00:00:00.000Z') } as ClockService,
    );

    const detail = await service.getProposal(organiserUser, 'evt_1');
    const history = await service.getProposalHistory(organiserUser, 'evt_1');
    const list = await service.listProposals(organiserUser);

    for (const rounds of [detail.reviewRounds, history.reviewRounds, list[0].reviewRounds]) {
      expect(rounds).toHaveLength(2);
      expect(rounds[0].approvalUnit.id).toBe('org_unit_a');
      expect(rounds[0].decision).toEqual({
        id: 'rd_1',
        decision: ReviewOutcome.CHANGES_REQUESTED,
        reason: 'Update capacity plan.',
        decidedAt: round1DecidedAt.toISOString(),
      });
      expect('approverId' in (rounds[0].decision as Record<string, unknown>)).toBe(false);
      expect('approver' in (rounds[0].decision as Record<string, unknown>)).toBe(false);

      expect(rounds[1].approvalUnit.id).toBe('org_unit_a');
      expect(rounds[1].decision).toEqual({
        id: 'rd_2',
        decision: ReviewOutcome.APPROVED,
        reason: null,
        decidedAt: round2DecidedAt.toISOString(),
      });
      expect('approverId' in (rounds[1].decision as Record<string, unknown>)).toBe(false);
      expect('approver' in (rounds[1].decision as Record<string, unknown>)).toBe(false);
    }
  });

  it('re-verifies active Club and Approval Unit under FOR SHARE lock inside createDraft transaction (BR-05, BR-10)', async () => {
    const now = new Date('2026-12-10T10:00:00.000Z');
    const validBody = {
      clubId: 'org_club_a',
      title: 'Concurrent Draft',
      description: 'Desc',
      eventStart: new Date(now.getTime() + 72 * 3_600_000).toISOString(),
      eventEnd: new Date(now.getTime() + 74 * 3_600_000).toISOString(),
      location: 'Hall A',
      capacity: 50,
      poster: '/fixtures/event-poster.png',
    };
    vi.mocked(eventValidation.validateEventFields).mockResolvedValue({
      title: validBody.title,
      description: validBody.description,
      eventStart: new Date(validBody.eventStart),
      eventEnd: new Date(validBody.eventEnd),
      location: validBody.location,
      capacity: validBody.capacity,
      poster: validBody.poster,
    });

    const activeRoute = {
      id: 'org_club_a',
      type: OrganisationType.CLUB,
      status: OrganisationStatus.ACTIVE,
      approvalUnitId: 'org_unit_a',
      approvalUnit: {
        id: 'org_unit_a',
        type: OrganisationType.APPROVAL_UNIT,
        status: OrganisationStatus.ACTIVE,
      },
    };

    // Case 1: Club becomes DISABLED while validateEventFields runs before transaction lock
    const txClubDisabled = {
      $queryRaw: vi.fn().mockResolvedValue([{ id: 'org_club_a' }, { id: 'org_unit_a' }]),
      organisation: {
        findUnique: vi.fn().mockResolvedValue({
          ...activeRoute,
          status: OrganisationStatus.DISABLED,
        }),
      },
      event: { create: vi.fn() },
    };
    const recordAudit1 = vi.fn();
    const audit1 = { record: recordAudit1 } as unknown as AuditService;
    const service1 = new ProposalsService(
      {
        organisation: { findUnique: vi.fn().mockResolvedValue(activeRoute) },
        $transaction: vi.fn((fn: (t: typeof txClubDisabled) => Promise<unknown>) =>
          fn(txClubDisabled),
        ),
      } as unknown as PrismaService,
      audit1,
      { now: () => now } as ClockService,
    );

    await expect(service1.createDraft(organiserUser, validBody)).rejects.toThrow(
      ForbiddenException,
    );
    expect(txClubDisabled.$queryRaw).toHaveBeenCalledTimes(1);
    expect(txClubDisabled.event.create).not.toHaveBeenCalled();
    expect(recordAudit1).not.toHaveBeenCalled();

    // Case 2: Approval Unit becomes DISABLED while validateEventFields runs before transaction lock
    const txUnitDisabled = {
      $queryRaw: vi.fn().mockResolvedValue([{ id: 'org_club_a' }, { id: 'org_unit_a' }]),
      organisation: {
        findUnique: vi.fn().mockResolvedValue({
          ...activeRoute,
          approvalUnit: {
            ...activeRoute.approvalUnit,
            status: OrganisationStatus.DISABLED,
          },
        }),
      },
      event: { create: vi.fn() },
    };
    const recordAudit2 = vi.fn();
    const audit2 = { record: recordAudit2 } as unknown as AuditService;
    const service2 = new ProposalsService(
      {
        organisation: { findUnique: vi.fn().mockResolvedValue(activeRoute) },
        $transaction: vi.fn((fn: (t: typeof txUnitDisabled) => Promise<unknown>) =>
          fn(txUnitDisabled),
        ),
      } as unknown as PrismaService,
      audit2,
      { now: () => now } as ClockService,
    );

    await expect(service2.createDraft(organiserUser, validBody)).rejects.toMatchObject({
      status: 400,
      response: { code: 'INVALID_APPROVAL_ROUTE' },
    });
    expect(txUnitDisabled.$queryRaw).toHaveBeenCalledTimes(1);
    expect(txUnitDisabled.event.create).not.toHaveBeenCalled();
    expect(recordAudit2).not.toHaveBeenCalled();
  });
});
