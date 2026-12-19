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
  validateEditAgainstTickets,
  validateEventFields,
  validateTicketsForPublication,
  type FieldErrors,
} from '../events/event-validation.js';
import { TRUSTED_SEED_POSTERS } from '../events/poster.validator.js';
import { TX_HOOK, type TxHook } from '../events/tx-hook.js';
import { PrismaService } from '../prisma.service.js';

type SessionUser = NonNullable<SessionRequest['sessionUser']>;

// Hold both organisations through submit/publish so BR-10 sees the committed
// event state, or the transition sees a deactivation that committed first.
async function lockProposalRoute(tx: Prisma.TransactionClient, eventId: string) {
  await tx.$queryRaw`
    SELECT o.id FROM organisations o
    JOIN events e ON o.id IN (e.club_id, e.approval_unit_id)
    WHERE e.id = ${eventId}
    ORDER BY o.id FOR SHARE OF o
  `;
}

const eventDetailInclude = {
  club: { select: { id: true, code: true, name: true, status: true } },
  approvalUnit: { select: { id: true, code: true, name: true, status: true } },
  createdBy: { select: { id: true, code: true, displayName: true } },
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

type EventDetailPayload = Prisma.EventGetPayload<{
  include: typeof eventDetailInclude;
}>;

const publicEventSelect = {
  id: true,
  title: true,
  description: true,
  eventStart: true,
  eventEnd: true,
  location: true,
  capacity: true,
  poster: true,
  status: true,
  club: { select: { id: true, name: true } },
  ticketTypes: {
    orderBy: [{ salesStart: 'asc' }, { id: 'asc' }],
    select: {
      id: true,
      eventId: true,
      name: true,
      priceVnd: true,
      quantity: true,
      perAccountLimit: true,
      salesStart: true,
      salesEnd: true,
      reservations: {
        select: {
          status: true,
          expiresAt: true,
          allocation: { select: { id: true } },
        },
      },
    },
  },
} satisfies Prisma.EventSelect;

type PublicEventPayload = Prisma.EventGetPayload<{
  select: typeof publicEventSelect;
}>;

function serializePublicEvent(event: PublicEventPayload, now: Date) {
  return {
    id: event.id,
    title: event.title,
    description: event.description,
    eventStart: event.eventStart.toISOString(),
    eventEnd: event.eventEnd.toISOString(),
    location: event.location,
    capacity: event.capacity,
    poster: event.poster,
    status: event.status,
    club: event.club,
    ticketTypes: event.ticketTypes.map(({ reservations, ...tt }) => ({
      ...tt,
      salesStart: tt.salesStart.toISOString(),
      salesEnd: tt.salesEnd.toISOString(),
      availableCount: computeAvailableTicketCount({ ...tt, reservations }, now),
    })),
  };
}

function serializeOrganiserEvent(event: EventDetailPayload, now: Date) {
  return {
    id: event.id,
    clubId: event.clubId,
    approvalUnitId: event.approvalUnitId,
    club: event.club,
    approvalUnit: event.approvalUnit,
    title: event.title,
    description: event.description,
    eventStart: event.eventStart.toISOString(),
    eventEnd: event.eventEnd.toISOString(),
    location: event.location,
    capacity: event.capacity,
    poster: event.poster,
    status: event.status,
    createdById: event.createdById,
    createdBy: event.createdBy,
    createdAt: event.createdAt.toISOString(),
    ticketTypes: event.ticketTypes.map(({ reservations, ...tt }) => ({
      ...tt,
      salesStart: tt.salesStart.toISOString(),
      salesEnd: tt.salesEnd.toISOString(),
      availableCount: computeAvailableTicketCount({ ...tt, reservations }, now),
    })),
    reviewRounds: event.reviewRounds.map((round) => ({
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
    })),
  };
}

@Injectable()
export class ProposalsService {
  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(AuditService) private readonly audit: AuditService,
    @Inject(ClockService) private readonly clock: ClockService,
    @Optional() @Inject(TX_HOOK) private readonly txHook?: TxHook,
  ) {}

  private organiserClubIds(user: SessionUser): string[] {
    const ids = new Set<string>();
    for (const assignment of user.roles) {
      if (
        assignment.role === Role.ORGANISER &&
        assignment.scopeType === ScopeType.CLUB &&
        assignment.scopeId
      ) {
        ids.add(assignment.scopeId);
      }
    }
    return [...ids];
  }

  private assertOrganiserClubs(user: SessionUser): string[] {
    const clubIds = this.organiserClubIds(user);
    if (clubIds.length === 0) {
      throw new ForbiddenException();
    }
    return clubIds;
  }

  async listPublicEvents() {
    const now = this.clock.now();
    const events = await this.prisma.event.findMany({
      where: { status: EventStatus.PUBLISHED },
      select: publicEventSelect,
      orderBy: [{ eventStart: 'asc' }, { id: 'asc' }],
    });
    return events.map((event) => serializePublicEvent(event, now));
  }

  async getPublicEvent(eventId: string) {
    const now = this.clock.now();
    const event = await this.prisma.event.findFirst({
      where: { id: eventId, status: EventStatus.PUBLISHED },
      select: publicEventSelect,
    });
    if (!event) {
      throw new NotFoundException('Published event not found.');
    }
    return serializePublicEvent(event, now);
  }

  async listMyClubs(user: SessionUser) {
    const clubIds = this.assertOrganiserClubs(user);
    return this.prisma.organisation.findMany({
      where: {
        id: { in: clubIds },
        type: OrganisationType.CLUB,
      },
      select: {
        id: true,
        code: true,
        name: true,
        status: true,
        approvalUnitId: true,
        approvalUnit: {
          select: { id: true, code: true, name: true, status: true },
        },
      },
      orderBy: { name: 'asc' },
    });
  }

  async listProposals(user: SessionUser, clubIdFilter?: string) {
    const clubIds = this.assertOrganiserClubs(user);
    if (clubIdFilter) {
      if (!clubIds.includes(clubIdFilter)) {
        throw new ForbiddenException();
      }
    }

    const now = this.clock.now();
    const events = await this.prisma.event.findMany({
      where: {
        clubId: clubIdFilter ? clubIdFilter : { in: clubIds },
      },
      include: eventDetailInclude,
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    });
    return events.map((event) => serializeOrganiserEvent(event, now));
  }

  async getProposal(user: SessionUser, eventId: string) {
    const clubIds = this.assertOrganiserClubs(user);
    const now = this.clock.now();
    const event = await this.prisma.event.findUnique({
      where: { id: eventId },
      include: eventDetailInclude,
    });
    if (!event) {
      throw new NotFoundException('Proposal not found.');
    }
    if (!clubIds.includes(event.clubId)) {
      throw new ForbiddenException();
    }
    return serializeOrganiserEvent(event, now);
  }

  async getProposalHistory(user: SessionUser, eventId: string) {
    const detail = await this.getProposal(user, eventId);
    return {
      id: detail.id,
      title: detail.title,
      status: detail.status,
      club: detail.club,
      approvalUnit: detail.approvalUnit,
      reviewRounds: detail.reviewRounds,
    };
  }

  private assertValidActiveClubRoute(
    club: {
      id: string;
      type: OrganisationType;
      status: OrganisationStatus;
      approvalUnit: {
        id: string;
        type: OrganisationType;
        status: OrganisationStatus;
      } | null;
    } | null,
  ): asserts club is {
    id: string;
    type: OrganisationType;
    status: OrganisationStatus;
    approvalUnit: {
      id: string;
      type: OrganisationType;
      status: OrganisationStatus;
    };
  } {
    if (!club || club.type !== OrganisationType.CLUB) {
      throw new BadRequestException({
        message: 'Selected Club does not exist.',
        code: 'INVALID_CLUB',
      });
    }
    if (club.status !== OrganisationStatus.ACTIVE) {
      throw new ForbiddenException('Selected Club is disabled.');
    }
    if (
      !club.approvalUnit ||
      club.approvalUnit.type !== OrganisationType.APPROVAL_UNIT ||
      club.approvalUnit.status !== OrganisationStatus.ACTIVE
    ) {
      throw new BadRequestException({
        message: 'Selected Club does not have an active Approval Unit route.',
        code: 'INVALID_APPROVAL_ROUTE',
      });
    }
  }

  async createDraft(user: SessionUser, body: Record<string, unknown>) {
    const clubIds = this.assertOrganiserClubs(user);
    const rawClubId = body.clubId;
    if (typeof rawClubId !== 'string' || rawClubId.trim().length === 0) {
      throwValidationError({ clubId: 'Club is required.' });
    }
    const clubId = rawClubId.trim();
    if (!clubIds.includes(clubId)) {
      throw new ForbiddenException();
    }

    const club = await this.prisma.organisation.findUnique({
      where: { id: clubId },
      include: { approvalUnit: true },
    });
    this.assertValidActiveClubRoute(club);

    const validated = await validateEventFields(body);
    if (this.txHook?.onAfterLock) {
      await this.txHook.onAfterLock('beforeCreateTx', club.id);
    }

    const routeIds = [club.id, club.approvalUnit.id].sort();
    const { created, now } = await this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`
        SELECT id FROM organisations
        WHERE id IN (${routeIds[0]}, ${routeIds[1]})
        ORDER BY id FOR SHARE
      `;
      if (this.txHook?.onAfterLock) {
        await this.txHook.onAfterLock('create', club.id, tx);
      }

      const lockedClub = await tx.organisation.findUnique({
        where: { id: club.id },
        include: { approvalUnit: true },
      });
      this.assertValidActiveClubRoute(lockedClub);

      const createdAt = this.clock.now();
      const event = await tx.event.create({
        data: {
          clubId: lockedClub.id,
          approvalUnitId: lockedClub.approvalUnit.id,
          title: validated.title,
          description: validated.description,
          eventStart: validated.eventStart,
          eventEnd: validated.eventEnd,
          location: validated.location,
          capacity: validated.capacity,
          poster: validated.poster,
          status: EventStatus.DRAFT,
          createdById: user.id,
          createdAt,
        },
        include: eventDetailInclude,
      });

      await this.audit.record(tx, {
        actorId: user.id,
        action: 'EVENT_CREATED',
        targetType: 'Event',
        targetId: event.id,
        scopeType: ScopeType.CLUB,
        scopeId: lockedClub.id,
        result: 'SUCCESS',
      });

      return { created: event, now: createdAt };
    });

    return serializeOrganiserEvent(created, now);
  }

  async updateDraft(
    user: SessionUser,
    eventId: string,
    body: Record<string, unknown>,
  ) {
    const clubIds = this.assertOrganiserClubs(user);
    const now = this.clock.now();

    const updated = await this.prisma.$transaction(async (tx) => {
      const locked = await tx.$queryRaw<{ id: string }[]>`
        SELECT id FROM events WHERE id = ${eventId} FOR UPDATE
      `;
      if (locked.length === 0) {
        throw new NotFoundException('Proposal not found.');
      }

      await lockProposalRoute(tx, eventId);
      if (this.txHook?.onAfterLock) {
        await this.txHook.onAfterLock('update', eventId, tx);
      }

      const existing = await tx.event.findUnique({
        where: { id: eventId },
        include: {
          club: { select: { status: true } },
          ticketTypes: { select: { quantity: true, salesEnd: true } },
        },
      });
      if (!existing) {
        throw new NotFoundException('Proposal not found.');
      }
      if (!clubIds.includes(existing.clubId)) {
        throw new ForbiddenException();
      }
      if (existing.club.status !== OrganisationStatus.ACTIVE) {
        throw new ForbiddenException('Selected Club is disabled.');
      }

      if (
        existing.status !== EventStatus.DRAFT &&
        existing.status !== EventStatus.CHANGES_REQUESTED
      ) {
        throw new ConflictException({
          message: `Proposal in status ${existing.status} cannot be edited.`,
          code: 'EVENT_NOT_EDITABLE',
        });
      }

      const immutableErrors: FieldErrors = {};
      if ('clubId' in body && body.clubId !== existing.clubId) {
        immutableErrors.clubId = 'Club cannot be changed after creation.';
      }
      if (
        'approvalUnitId' in body &&
        body.approvalUnitId !== existing.approvalUnitId
      ) {
        immutableErrors.approvalUnitId =
          'Approval route cannot be changed after creation.';
      }
      if ('createdById' in body && body.createdById !== existing.createdById) {
        immutableErrors.createdById = 'Creator metadata cannot be changed.';
      }
      if ('status' in body && body.status !== existing.status) {
        immutableErrors.status = 'Status cannot be changed directly via edit.';
      }
      if (Object.keys(immutableErrors).length > 0) {
        throwValidationError(immutableErrors, 'IMMUTABLE_FIELD');
      }

      const pick = (key: string, fallback: unknown) =>
        key in body && body[key] !== undefined ? body[key] : fallback;
      const posterProvided = 'poster' in body && body.poster !== undefined;

      const validated = await validateEventFields(
        {
          title: pick('title', existing.title),
          description: pick('description', existing.description),
          eventStart: pick('eventStart', existing.eventStart),
          eventEnd: pick('eventEnd', existing.eventEnd),
          location: pick('location', existing.location),
          capacity: pick('capacity', existing.capacity),
          poster: pick('poster', existing.poster),
        },
        {
          allowTrustedSeedPoster:
            !posterProvided && TRUSTED_SEED_POSTERS.has(existing.poster),
        },
      );

      validateEditAgainstTickets(
        { capacity: validated.capacity, eventStart: validated.eventStart },
        existing.ticketTypes,
      );

      return tx.event.update({
        where: { id: existing.id },
        data: {
          title: validated.title,
          description: validated.description,
          eventStart: validated.eventStart,
          eventEnd: validated.eventEnd,
          location: validated.location,
          capacity: validated.capacity,
          poster: validated.poster,
        },
        include: eventDetailInclude,
      });
    });

    return serializeOrganiserEvent(updated, now);
  }

  async submitProposal(user: SessionUser, eventId: string) {
    const clubIds = this.assertOrganiserClubs(user);

    const { updatedEvent, now } = await this.prisma.$transaction(async (tx) => {
      const locked = await tx.$queryRaw<{ id: string }[]>`
        SELECT id FROM events WHERE id = ${eventId} FOR UPDATE
      `;
      if (locked.length === 0) {
        throw new NotFoundException('Proposal not found.');
      }

      await lockProposalRoute(tx, eventId);
      if (this.txHook?.onAfterLock) {
        await this.txHook.onAfterLock('submit', eventId, tx);
      }

      const existing = await tx.event.findUnique({
        where: { id: eventId },
        include: {
          club: { select: { status: true } },
          approvalUnit: { select: { id: true, type: true, status: true } },
          ticketTypes: { select: { quantity: true, salesEnd: true } },
          reviewRounds: {
            select: { roundNumber: true, decision: { select: { id: true } } },
            orderBy: { roundNumber: 'desc' },
          },
        },
      });
      if (!existing) {
        throw new NotFoundException('Proposal not found.');
      }
      if (!clubIds.includes(existing.clubId)) {
        throw new ForbiddenException();
      }
      if (existing.club.status !== OrganisationStatus.ACTIVE) {
        throw new ForbiddenException('Selected Club is disabled.');
      }

      if (existing.status === EventStatus.SUBMITTED) {
        throw new ConflictException({
          message: 'Proposal is already Submitted and awaiting review.',
          code: 'ALREADY_SUBMITTED',
        });
      }
      if (
        existing.status !== EventStatus.DRAFT &&
        existing.status !== EventStatus.CHANGES_REQUESTED
      ) {
        throw new ConflictException({
          message: `Proposal in status ${existing.status} cannot be submitted.`,
          code: 'EVENT_NOT_SUBMITTABLE',
        });
      }
      if (existing.reviewRounds.some((round) => round.decision === null)) {
        throw new ConflictException({
          message: 'Proposal already has a pending review round.',
          code: 'ALREADY_SUBMITTED',
        });
      }

      await validateEventFields(
        {
          title: existing.title,
          description: existing.description,
          eventStart: existing.eventStart,
          eventEnd: existing.eventEnd,
          location: existing.location,
          capacity: existing.capacity,
          poster: existing.poster,
        },
        { allowTrustedSeedPoster: TRUSTED_SEED_POSTERS.has(existing.poster) },
      );
      validateEditAgainstTickets(
        { capacity: existing.capacity, eventStart: existing.eventStart },
        existing.ticketTypes,
      );

      if (
        existing.approvalUnit.type !== OrganisationType.APPROVAL_UNIT ||
        existing.approvalUnit.status !== OrganisationStatus.ACTIVE
      ) {
        throw new BadRequestException({
          message: 'Original Approval Unit is missing or inactive.',
          code: 'INVALID_APPROVAL_ROUTE',
        });
      }

      const now = this.clock.now();
      if (existing.eventStart.getTime() <= now.getTime()) {
        throwValidationError(
          { eventStart: 'Event start time must be strictly in the future to submit.' },
          'INVALID_EVENT_START',
        );
      }

      const isResubmission = existing.status === EventStatus.CHANGES_REQUESTED;
      const nextRoundNumber =
        existing.reviewRounds.length === 0
          ? 1
          : existing.reviewRounds[0].roundNumber + 1;

      await tx.reviewRound.create({
        data: {
          eventId: existing.id,
          roundNumber: nextRoundNumber,
          submittedById: user.id,
          submittedAt: now,
        },
      });

      const updatedEvent = await tx.event.update({
        where: { id: existing.id },
        data: { status: EventStatus.SUBMITTED },
        include: eventDetailInclude,
      });

      await this.audit.record(tx, {
        actorId: user.id,
        action: isResubmission ? 'EVENT_RESUBMITTED' : 'EVENT_SUBMITTED',
        targetType: 'Event',
        targetId: existing.id,
        scopeType: ScopeType.CLUB,
        scopeId: existing.clubId,
        result: 'SUCCESS',
      });

      return { updatedEvent, now };
    });

    return serializeOrganiserEvent(updatedEvent, now);
  }

  async publishProposal(user: SessionUser, eventId: string) {
    const clubIds = this.assertOrganiserClubs(user);

    return this.prisma.$transaction(async (tx) => {
      const locked = await tx.$queryRaw<{ id: string }[]>`
        SELECT id FROM events WHERE id = ${eventId} FOR UPDATE
      `;
      if (locked.length === 0) {
        throw new NotFoundException('Proposal not found.');
      }

      await lockProposalRoute(tx, eventId);
      if (this.txHook?.onAfterLock) {
        await this.txHook.onAfterLock('publish', eventId, tx);
      }

      const now = this.clock.now();

      const existing = await tx.event.findUnique({
        where: { id: eventId },
        include: eventDetailInclude,
      });
      if (!existing) {
        throw new NotFoundException('Proposal not found.');
      }
      if (!clubIds.includes(existing.clubId)) {
        throw new ForbiddenException();
      }
      if (existing.club.status !== OrganisationStatus.ACTIVE) {
        throw new ForbiddenException('Selected Club is disabled.');
      }

      if (existing.status === EventStatus.PUBLISHED) {
        return {
          alreadyPublished: true,
          transitionCommitted: false,
          publicUrl: `/events/${existing.id}`,
          event: serializeOrganiserEvent(existing, now),
        };
      }

      if (existing.status !== EventStatus.APPROVED) {
        throw new ConflictException({
          message: `Only Approved proposals can be published (current status: ${existing.status}).`,
          code: 'EVENT_NOT_APPROVED',
        });
      }

      validateTicketsForPublication(
        { capacity: existing.capacity, eventStart: existing.eventStart },
        existing.ticketTypes,
      );

      const published = await tx.event.update({
        where: { id: existing.id },
        data: { status: EventStatus.PUBLISHED },
        include: eventDetailInclude,
      });

      return {
        alreadyPublished: false,
        transitionCommitted: true,
        publicUrl: `/events/${published.id}`,
        event: serializeOrganiserEvent(published, now),
      };
    });
  }
}
