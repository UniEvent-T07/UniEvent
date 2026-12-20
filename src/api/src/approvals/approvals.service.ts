import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Inject,
  Injectable,
  NotFoundException,
  Optional,
} from '@nestjs/common';
import {
  EventStatus,
  OrganisationStatus,
  OrganisationType,
  ReviewOutcome,
  Role,
  ScopeType,
  type Prisma,
} from '../../generated/prisma/client.js';
import { AuditService } from '../audit.service.js';
import type { SessionRequest } from '../auth/session.service.js';
import { ClockService } from '../events/clock.service.js';
import {
  computeAvailableTicketCount,
  throwValidationError,
} from '../events/event-validation.js';
import { TX_HOOK, type TxHook } from '../events/tx-hook.js';
import { PrismaService } from '../prisma.service.js';

type SessionUser = NonNullable<SessionRequest['sessionUser']>;

const reviewDetailInclude = {
  reviewSnapshot: true,
  club: { select: { id: true, code: true, name: true, status: true } },
  approvalUnit: { select: { id: true, code: true, name: true, status: true } },
  ticketTypes: {
    orderBy: [{ salesStart: 'asc' }, { id: 'asc' }],
    include: {
      reservations: {
        select: {
          status: true,
          expiresAt: true,
          allocation: { select: { id: true } },
        },
      },
    },
  },
  reviewRounds: {
    orderBy: [{ roundNumber: 'asc' }, { id: 'asc' }],
    include: {
      submittedBy: { select: { id: true, code: true, displayName: true } },
      decision: true,
    },
  },
} satisfies Prisma.EventInclude;

type ReviewDetailPayload = Prisma.EventGetPayload<{
  include: typeof reviewDetailInclude;
}>;

function serializeRounds(event: ReviewDetailPayload) {
  return event.reviewRounds.map((round) => ({
    id: round.id,
    roundNumber: round.roundNumber,
    submittedById: round.submittedById,
    submittedBy: round.submittedBy,
    submittedAt: round.submittedAt.toISOString(),
    approvalUnit: event.approvalUnit,
    decision: round.decision
      ? {
          id: round.decision.id,
          decision: round.decision.decision,
          reason: round.decision.reason,
          decidedAt: round.decision.decidedAt.toISOString(),
        }
      : null,
  }));
}

function reviewTitle(event: {
  status: EventStatus;
  title: string;
  reviewSnapshot: { title: string } | null;
}) {
  return event.status === EventStatus.CHANGES_REQUESTED
    ? (event.reviewSnapshot?.title ?? '\u2014')
    : event.title;
}

function serializeReviewDetail(
  event: ReviewDetailPayload,
  organiserClubIds: string[],
  now: Date,
) {
  const canDecide = !organiserClubIds.includes(event.clubId);
  const rounds = serializeRounds(event);
  const content = event.status === EventStatus.CHANGES_REQUESTED ? event.reviewSnapshot : event;
  if (!content) throw new ForbiddenException();

  const latestRound = rounds[rounds.length - 1] ?? null;
  const currentPendingRound =
    event.status === EventStatus.SUBMITTED &&
    latestRound &&
    latestRound.decision === null
      ? latestRound
      : null;

  return {
    id: event.id,
    clubId: event.clubId,
    approvalUnitId: event.approvalUnitId,
    club: event.club,
    approvalUnit: event.approvalUnit,
    title: content.title,
    description: content.description,
    eventStart: content.eventStart.toISOString(),
    eventEnd: content.eventEnd.toISOString(),
    location: content.location,
    capacity: content.capacity,
    poster: content.poster,
    status: event.status,
    canDecide,
    currentPendingRound,
    ticketTypes: event.ticketTypes.map(({ reservations, ...tt }) => ({
      ...tt,
      salesStart: tt.salesStart.toISOString(),
      salesEnd: tt.salesEnd.toISOString(),
      availableCount: computeAvailableTicketCount({ ...tt, reservations }, now),
    })),
    reviewRounds: rounds,
  };
}

@Injectable()
export class ApprovalsService {
  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(AuditService) private readonly audit: AuditService,
    @Inject(ClockService) private readonly clock: ClockService,
    @Optional() @Inject(TX_HOOK) private readonly txHook?: TxHook,
  ) {}

  private scopedIds(user: SessionUser, role: Role, scopeType: ScopeType): string[] {
    const ids = new Set<string>();
    for (const assignment of user.roles) {
      if (
        assignment.role === role &&
        assignment.scopeType === scopeType &&
        assignment.scopeId
      ) {
        ids.add(assignment.scopeId);
      }
    }
    return [...ids];
  }

  private assertApproverUnits(user: SessionUser): string[] {
    const unitIds = this.scopedIds(user, Role.APPROVER, ScopeType.APPROVAL_UNIT);
    if (unitIds.length === 0) {
      throw new ForbiddenException();
    }
    return unitIds;
  }

  private organiserClubIds(user: SessionUser): string[] {
    return this.scopedIds(user, Role.ORGANISER, ScopeType.CLUB);
  }

  async listMyApprovalUnits(user: SessionUser) {
    const unitIds = this.assertApproverUnits(user);
    return this.prisma.organisation.findMany({
      where: {
        id: { in: unitIds },
        type: OrganisationType.APPROVAL_UNIT,
      },
      select: {
        id: true,
        code: true,
        name: true,
        status: true,
      },
      orderBy: { name: 'asc' },
    });
  }

  async listQueue(user: SessionUser, approvalUnitId?: string) {
    const unitIds = this.assertApproverUnits(user);
    if (approvalUnitId && !unitIds.includes(approvalUnitId)) {
      throw new ForbiddenException();
    }
    const organiserClubs = this.organiserClubIds(user);

    const submitted = await this.prisma.event.findMany({
      where: {
        status: EventStatus.SUBMITTED,
        approvalUnitId: approvalUnitId ? approvalUnitId : { in: unitIds },
      },
      include: {
        club: { select: { id: true, code: true, name: true } },
        approvalUnit: { select: { id: true, code: true, name: true } },
        reviewRounds: {
          orderBy: [{ roundNumber: 'desc' }, { id: 'desc' }],
          include: {
            submittedBy: { select: { id: true, code: true, displayName: true } },
            decision: { select: { id: true } },
          },
        },
      },
      orderBy: [{ eventStart: 'asc' }, { id: 'asc' }],
    });

    const items = [];
    for (const event of submitted) {
      const pendingRound = event.reviewRounds.find((r) => r.decision === null);
      if (!pendingRound) continue;
      items.push({
        eventId: event.id,
        title: event.title,
        eventStart: event.eventStart.toISOString(),
        eventEnd: event.eventEnd.toISOString(),
        location: event.location,
        capacity: event.capacity,
        status: event.status,
        club: event.club,
        approvalUnit: event.approvalUnit,
        canDecide: !organiserClubs.includes(event.clubId),
        currentRound: {
          id: pendingRound.id,
          roundNumber: pendingRound.roundNumber,
          submittedAt: pendingRound.submittedAt.toISOString(),
          submittedBy: pendingRound.submittedBy,
        },
      });
    }
    return items;
  }

  async searchHistory(
    user: SessionUser,
    query?: string,
    approvalUnitId?: string,
  ) {
    const unitIds = this.assertApproverUnits(user);
    if (approvalUnitId && !unitIds.includes(approvalUnitId)) {
      throw new ForbiddenException();
    }

    const trimmedQuery = query?.trim();
    const titleFilter = { contains: trimmedQuery, mode: 'insensitive' as const };
    const decisions = await this.prisma.reviewDecision.findMany({
      where: {
        reviewRound: {
          event: {
            approvalUnitId: approvalUnitId ? approvalUnitId : { in: unitIds },
            ...(trimmedQuery
              ? {
                  OR: [
                    { status: { not: EventStatus.CHANGES_REQUESTED }, title: titleFilter },
                    {
                      status: EventStatus.CHANGES_REQUESTED,
                      reviewSnapshot: { is: { title: titleFilter } },
                    },
                  ],
                }
              : {}),
          },
        },
      },
      include: {
        reviewRound: {
          include: {
            submittedBy: { select: { id: true, code: true, displayName: true } },
            event: {
              select: {
                id: true,
                title: true,
                reviewSnapshot: { select: { title: true } },
                status: true,
                club: { select: { id: true, code: true, name: true } },
                approvalUnit: { select: { id: true, code: true, name: true } },
              },
            },
          },
        },
      },
      orderBy: [{ decidedAt: 'desc' }, { id: 'desc' }],
    });

    return decisions.map((entry) => ({
      id: entry.id,
      decision: entry.decision,
      reason: entry.reason,
      decidedAt: entry.decidedAt.toISOString(),
      roundId: entry.reviewRound.id,
      roundNumber: entry.reviewRound.roundNumber,
      submittedAt: entry.reviewRound.submittedAt.toISOString(),
      submittedBy: entry.reviewRound.submittedBy,
      eventId: entry.reviewRound.event.id,
      eventTitle: reviewTitle(entry.reviewRound.event),
      eventStatus: entry.reviewRound.event.status,
      club: entry.reviewRound.event.club,
      approvalUnit: entry.reviewRound.event.approvalUnit,
    }));
  }

  private async loadReview(user: SessionUser, eventId: string) {
    const unitIds = this.assertApproverUnits(user);
    const event = await this.prisma.event.findUnique({
      where: { id: eventId },
      include: reviewDetailInclude,
    });
    if (!event) {
      throw new NotFoundException('Proposal not found.');
    }
    if (!unitIds.includes(event.approvalUnitId)) {
      throw new ForbiddenException();
    }
    if (
      event.status === EventStatus.DRAFT ||
      event.reviewRounds.length === 0
    ) {
      throw new ForbiddenException();
    }

    return event;
  }

  async getReviewDetail(user: SessionUser, eventId: string) {
    const event = await this.loadReview(user, eventId);
    return serializeReviewDetail(event, this.organiserClubIds(user), this.clock.now());
  }

  async getEventReviewHistory(user: SessionUser, eventId: string) {
    const detail = await this.loadReview(user, eventId);
    return {
      id: detail.id,
      title: reviewTitle(detail),
      status: detail.status,
      club: detail.club,
      approvalUnit: detail.approvalUnit,
      reviewRounds: serializeRounds(detail),
    };
  }

  async recordDecision(
    user: SessionUser,
    eventId: string,
    body: Record<string, unknown>,
  ) {
    const unitIds = this.assertApproverUnits(user);
    const organiserClubs = this.organiserClubIds(user);

    const rawRoundId = body.roundId;
    const rawDecision = body.decision;
    const rawReason = body.reason;

    const result = await this.prisma.$transaction(async (tx) => {
      const lockedEvents = await tx.$queryRaw<{ id: string }[]>`
        SELECT id FROM events WHERE id = ${eventId} FOR UPDATE
      `;
      if (lockedEvents.length === 0) {
        throw new NotFoundException('Proposal not found.');
      }

      const event = await tx.event.findUnique({
        where: { id: eventId },
        include: {
          approvalUnit: { select: { id: true, status: true } },
          reviewRounds: {
            orderBy: [{ roundNumber: 'desc' }, { id: 'desc' }],
            include: { decision: true },
          },
        },
      });
      if (!event) {
        throw new NotFoundException('Proposal not found.');
      }

      // DT-F03-01 R1: Approver grant must cover original routed unit
      if (!unitIds.includes(event.approvalUnitId)) {
        throw new ForbiddenException();
      }
      // Match loadReview(): unsubmitted drafts are private and must not leak status/existence
      if (
        event.status === EventStatus.DRAFT ||
        event.reviewRounds.length === 0
      ) {
        throw new ForbiddenException();
      }
      // DT-F03-01 R2: Self-approval is prohibited for an Organiser of the proposing Club
      if (organiserClubs.includes(event.clubId)) {
        throw new ForbiddenException({
          message:
            'Self-approval is forbidden: you cannot decide a proposal from a Club you organise.',
          code: 'SELF_APPROVAL_FORBIDDEN',
        });
      }
      if (event.approvalUnit.status !== OrganisationStatus.ACTIVE) {
        throw new ForbiddenException('Approval unit is disabled.');
      }

      if (typeof rawRoundId !== 'string' || rawRoundId.trim().length === 0) {
        throwValidationError({ roundId: 'Target review round is required.' });
      }
      const roundId = rawRoundId.trim();

      if (
        rawDecision !== ReviewOutcome.APPROVED &&
        rawDecision !== ReviewOutcome.REJECTED &&
        rawDecision !== ReviewOutcome.CHANGES_REQUESTED
      ) {
        throwValidationError({
          decision:
            'Decision must be APPROVED, REJECTED, or CHANGES_REQUESTED.',
        });
      }
      const decision = rawDecision as ReviewOutcome;

      const lockedRounds = await tx.$queryRaw<{ id: string }[]>`
        SELECT id FROM review_rounds
        WHERE id = ${roundId} AND event_id = ${eventId}
        FOR UPDATE
      `;

      if (lockedRounds.length > 0 && this.txHook?.onAfterLock) {
        await this.txHook.onAfterLock('decide', roundId, tx);
      }

      const now = this.clock.now();

      const targetRound =
        lockedRounds.length > 0
          ? await tx.reviewRound.findUnique({
              where: { id: roundId },
              include: { decision: true },
            })
          : null;
      const latestRound = event.reviewRounds[0] ?? null;

      // DT-F03-01 R3: Event must be Submitted and targetRound must be current pending round
      if (
        event.status !== EventStatus.SUBMITTED ||
        !targetRound ||
        targetRound.decision !== null ||
        !latestRound ||
        targetRound.id !== latestRound.id
      ) {
        throw new ConflictException({
          message: 'Review round is no longer pending.',
          code: 'ROUND_NOT_PENDING',
          currentState: {
            eventId: event.id,
            eventStatus: event.status,
            targetRoundId: roundId,
            currentRoundId: latestRound?.id ?? null,
            currentRoundNumber: latestRound?.roundNumber ?? null,
            existingDecision: targetRound?.decision
              ? {
                  id: targetRound.decision.id,
                  decision: targetRound.decision.decision,
                  reason: targetRound.decision.reason,
                  decidedAt: targetRound.decision.decidedAt.toISOString(),
                }
              : null,
          },
        });
      }

      // DT-F03-01 R4: Rejection and Changes Requested require non-empty reason
      if (rawReason !== undefined && rawReason !== null && typeof rawReason !== 'string') {
        throwValidationError({ reason: 'Reason must be text.' });
      }
      const normalizedReason =
        typeof rawReason === 'string' && rawReason.trim().length > 0
          ? rawReason.trim()
          : null;
      if (
        (decision === ReviewOutcome.REJECTED ||
          decision === ReviewOutcome.CHANGES_REQUESTED) &&
        normalizedReason === null
      ) {
        throwValidationError({
          reason:
            decision === ReviewOutcome.REJECTED
              ? 'Rejection reason is required.'
              : 'Change description is required.',
        });
      }

      const outcomeMap: Record<
        ReviewOutcome,
        { eventStatus: EventStatus; auditAction: string }
      > = {
        [ReviewOutcome.APPROVED]: {
          eventStatus: EventStatus.APPROVED,
          auditAction: 'REVIEW_APPROVED',
        },
        [ReviewOutcome.REJECTED]: {
          eventStatus: EventStatus.REJECTED,
          auditAction: 'REVIEW_REJECTED',
        },
        [ReviewOutcome.CHANGES_REQUESTED]: {
          eventStatus: EventStatus.CHANGES_REQUESTED,
          auditAction: 'REVIEW_CHANGES_REQUESTED',
        },
      };

      const { eventStatus, auditAction } = outcomeMap[decision];

      await tx.reviewDecision.create({
        data: {
          reviewRoundId: targetRound.id,
          approverId: user.id,
          decision,
          reason: normalizedReason,
          decidedAt: now,
        },
      });

      // The event row is still locked and contains exactly what was reviewed.
      if (decision === ReviewOutcome.CHANGES_REQUESTED) {
        const { title, description, eventStart, eventEnd, location, capacity, poster } = event;
        const content = { title, description, eventStart, eventEnd, location, capacity, poster };
        await tx.reviewSnapshot.upsert({
          where: { eventId },
          create: { eventId, ...content },
          update: content,
        });
      }

      const updatedEvent = await tx.event.update({
        where: { id: event.id },
        data: { status: eventStatus },
        include: reviewDetailInclude,
      });

      await this.audit.record(tx, {
        actorId: user.id,
        action: auditAction,
        targetType: 'ReviewRound',
        targetId: targetRound.id,
        scopeType: ScopeType.APPROVAL_UNIT,
        scopeId: event.approvalUnitId,
        result: 'SUCCESS',
      });

      return { updatedEvent, now };
    });

    if (!result?.updatedEvent) {
      throw new BadRequestException('Failed to record decision.');
    }

    return serializeReviewDetail(result.updatedEvent, organiserClubs, result.now);
  }
}
