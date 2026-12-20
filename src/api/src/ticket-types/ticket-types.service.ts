import {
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
  Role,
  ScopeType,
  type Prisma,
} from '../../generated/prisma/client.js';
import type { SessionRequest } from '../auth/session.service.js';
import { PrismaService } from '../prisma.service.js';
import {
  assertCapacityWithinLimit,
  assertEarliestSalesStartInFuture,
  assertEventBeforeConfigurationLock,
  assertTicketTypeObjectPayload,
  computeTicketTypeAvailability,
  getEarliestSalesStart,
  isConfigurationLocked,
  validateTicketTypeInput,
  validateTicketTypesForPublication,
  type TicketTypeInputPayload,
} from './ticket-type.rules.js';
import {
  TICKET_TYPES_TX_HOOK,
  TicketTypesClock,
  type TicketTypesTxHook,
} from './ticket-types.clock.js';

type SessionUser = NonNullable<SessionRequest['sessionUser']>;

const ALLOCATION_INSERT_BATCH_SIZE = 5_000;

const ticketTypeWithReservationsSelect = {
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
} as const;

@Injectable()
export class TicketTypesService {
  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(TicketTypesClock) private readonly clock: TicketTypesClock,
    @Optional()
    @Inject(TICKET_TYPES_TX_HOOK)
    private readonly txHook?: TicketTypesTxHook,
  ) {}

  private hasActiveClubOrganiserGrant(user: SessionUser, clubId: string): boolean {
    return user.roles.some(
      (assignment) =>
        assignment.role === Role.ORGANISER &&
        assignment.scopeType === ScopeType.CLUB &&
        assignment.scopeId === clubId,
    );
  }

  private assertOrganiserCanManageEvent(
    user: SessionUser,
    event: { clubId: string; club: { status: OrganisationStatus } },
  ): void {
    if (!this.hasActiveClubOrganiserGrant(user, event.clubId)) {
      throw new ForbiddenException('Organiser role for this club is required.');
    }
    if (event.club.status !== OrganisationStatus.ACTIVE) {
      throw new ForbiddenException(
        'Cannot manage ticket types because the organising club is inactive.',
      );
    }
  }

  /**
   * FR-F04-03: Public read of a Published Event's Ticket Types with price,
   * Sales Window and live availability, without exposing protected admin data.
   */
  async getPublicEventTicketTypes(eventId: string) {
    const now = this.clock.now();
    const event = await this.prisma.event.findFirst({
      where: {
        id: eventId,
        status: EventStatus.PUBLISHED,
      },
      select: {
        id: true,
        title: true,
        description: true,
        eventStart: true,
        eventEnd: true,
        location: true,
        capacity: true,
        poster: true,
        status: true,
        club: {
          select: {
            id: true,
            name: true,
          },
        },
        ticketTypes: {
          orderBy: [{ salesStart: 'asc' }, { id: 'asc' }],
          select: ticketTypeWithReservationsSelect,
        },
      },
    });

    if (!event) {
      throw new NotFoundException('Published event not found.');
    }

    return {
      serverTime: now.toISOString(),
      event: {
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
      },
      ticketTypes: event.ticketTypes.map(({ reservations, ...tt }) => {
        const availability = computeTicketTypeAvailability({ ...tt, reservations }, now);
        return {
          id: tt.id,
          eventId: tt.eventId,
          name: tt.name,
          priceVnd: tt.priceVnd,
          quantity: tt.quantity,
          perAccountLimit: tt.perAccountLimit,
          salesStart: tt.salesStart.toISOString(),
          salesEnd: tt.salesEnd.toISOString(),
          availableCount: availability.availableCount,
          salesState: availability.salesState,
        };
      }),
    };
  }

  /**
   * Organiser overview for F04 configuration (SC-F04-01).
   */
  async listOrganiserEventTicketTypes(user: SessionUser, eventId: string) {
    const now = this.clock.now();
    const event = await this.prisma.event.findUnique({
      where: { id: eventId },
      select: {
        id: true,
        clubId: true,
        title: true,
        eventStart: true,
        eventEnd: true,
        location: true,
        capacity: true,
        status: true,
        club: { select: { id: true, name: true, status: true } },
        ticketTypes: {
          orderBy: [{ salesStart: 'asc' }, { id: 'asc' }],
          select: ticketTypeWithReservationsSelect,
        },
      },
    });

    if (!event) {
      throw new NotFoundException('Event not found.');
    }
    this.assertOrganiserCanManageEvent(user, event);

    const earliest = getEarliestSalesStart(event.ticketTypes);
    const locked = isConfigurationLocked(event.ticketTypes, now);
    const allocatedQuantity = event.ticketTypes.reduce((sum, tt) => sum + tt.quantity, 0);
    const publishReadiness = validateTicketTypesForPublication(
      { capacity: event.capacity, eventStart: event.eventStart },
      event.ticketTypes,
    );

    return {
      serverTime: now.toISOString(),
      event: {
        id: event.id,
        clubId: event.clubId,
        title: event.title,
        eventStart: event.eventStart.toISOString(),
        eventEnd: event.eventEnd.toISOString(),
        location: event.location,
        capacity: event.capacity,
        status: event.status,
        club: { id: event.club.id, name: event.club.name },
      },
      allocatedQuantity,
      remainingCapacity: Math.max(0, event.capacity - allocatedQuantity),
      configurationLocked: locked,
      earliestSalesStart: earliest ? earliest.toISOString() : null,
      publishReadiness,
      ticketTypes: event.ticketTypes.map(({ reservations, ...tt }) => {
        const availability = computeTicketTypeAvailability({ ...tt, reservations }, now);
        return {
          id: tt.id,
          eventId: tt.eventId,
          name: tt.name,
          priceVnd: tt.priceVnd,
          quantity: tt.quantity,
          perAccountLimit: tt.perAccountLimit,
          salesStart: tt.salesStart.toISOString(),
          salesEnd: tt.salesEnd.toISOString(),
          heldCount: availability.heldCount,
          confirmedUnissuedCount: availability.confirmedUnissuedCount,
          issuedCount: availability.issuedCount,
          availableCount: availability.availableCount,
          salesState: availability.salesState,
        };
      }),
    };
  }

  /**
   * FR-F04-01 + BR-12: Create a Ticket Type under Event row-level lock
   * and create matching unallocated Allocation pool atomically.
   */
  async createTicketType(
    user: SessionUser,
    eventId: string,
    payload: TicketTypeInputPayload,
  ) {
    return this.prisma.$transaction(async (tx) => {
      const lockedRows = await tx.$queryRaw<{ id: string; club_id: string }[]>`
        SELECT id, club_id FROM events WHERE id = ${eventId} FOR UPDATE
      `;
      if (lockedRows.length === 0) {
        throw new NotFoundException('Event not found.');
      }

      await tx.$queryRaw<{ id: string }[]>`
        SELECT id FROM organisations WHERE id = ${lockedRows[0].club_id} FOR SHARE
      `;

      if (this.txHook?.onAfterEventLock) {
        await this.txHook.onAfterEventLock('create', eventId, tx);
      }

      const event = await tx.event.findUnique({
        where: { id: eventId },
        select: {
          id: true,
          clubId: true,
          capacity: true,
          eventStart: true,
          club: { select: { status: true } },
          ticketTypes: {
            select: {
              id: true,
              name: true,
              priceVnd: true,
              quantity: true,
              perAccountLimit: true,
              salesStart: true,
              salesEnd: true,
            },
          },
        },
      });
      if (!event) {
        throw new NotFoundException('Event not found.');
      }

      this.assertOrganiserCanManageEvent(user, event);

      const now = this.clock.now();
      assertEventBeforeConfigurationLock(event.ticketTypes, now);
      const validated = validateTicketTypeInput(payload, event.eventStart);

      const resultingTypes = [...event.ticketTypes, validated];
      assertEarliestSalesStartInFuture(resultingTypes, now);
      assertCapacityWithinLimit(resultingTypes, event.capacity);

      const created = await tx.ticketType.create({
        data: {
          eventId: event.id,
          name: validated.name,
          priceVnd: validated.priceVnd,
          quantity: validated.quantity,
          perAccountLimit: validated.perAccountLimit,
          salesStart: validated.salesStart,
          salesEnd: validated.salesEnd,
        },
      });

      await this.createUnallocatedAllocations(tx, created.id, validated.quantity);

      const allocatedQuantity = resultingTypes.reduce((sum, item) => sum + item.quantity, 0);

      return {
        ticketType: {
          id: created.id,
          eventId: created.eventId,
          name: created.name,
          priceVnd: created.priceVnd,
          quantity: created.quantity,
          perAccountLimit: created.perAccountLimit,
          salesStart: created.salesStart.toISOString(),
          salesEnd: created.salesEnd.toISOString(),
        },
        allocatedQuantity,
        remainingCapacity: Math.max(0, event.capacity - allocatedQuantity),
      };
    });
  }

  /**
   * FR-F04-02 + BR-12: Edit a Ticket Type strictly before Event Configuration Lock,
   * synchronizing unallocated Allocations and preserving any existing Reservation prices.
   */
  async updateTicketType(
    user: SessionUser,
    eventId: string,
    ticketTypeId: string,
    payload: Partial<TicketTypeInputPayload>,
  ) {
    return this.prisma.$transaction(async (tx) => {
      const lockedRows = await tx.$queryRaw<{ id: string; club_id: string }[]>`
        SELECT id, club_id FROM events WHERE id = ${eventId} FOR UPDATE
      `;
      if (lockedRows.length === 0) {
        throw new NotFoundException('Event not found.');
      }

      await tx.$queryRaw<{ id: string }[]>`
        SELECT id FROM organisations WHERE id = ${lockedRows[0].club_id} FOR SHARE
      `;

      if (this.txHook?.onAfterEventLock) {
        await this.txHook.onAfterEventLock('update', eventId, tx);
      }

      const event = await tx.event.findUnique({
        where: { id: eventId },
        select: {
          id: true,
          clubId: true,
          capacity: true,
          eventStart: true,
          club: { select: { status: true } },
          ticketTypes: {
            select: {
              id: true,
              name: true,
              priceVnd: true,
              quantity: true,
              perAccountLimit: true,
              salesStart: true,
              salesEnd: true,
            },
          },
        },
      });
      if (!event) {
        throw new NotFoundException('Event not found.');
      }

      this.assertOrganiserCanManageEvent(user, event);

      const existing = event.ticketTypes.find((tt) => tt.id === ticketTypeId);
      if (!existing) {
        throw new NotFoundException('Ticket type not found for this event.');
      }

      const now = this.clock.now();
      assertEventBeforeConfigurationLock(event.ticketTypes, now);
      assertTicketTypeObjectPayload(payload);

      const mergedPayload: TicketTypeInputPayload = {
        name: payload.name !== undefined ? payload.name : existing.name,
        priceVnd: payload.priceVnd !== undefined ? payload.priceVnd : existing.priceVnd,
        quantity: payload.quantity !== undefined ? payload.quantity : existing.quantity,
        perAccountLimit:
          payload.perAccountLimit !== undefined
            ? payload.perAccountLimit
            : existing.perAccountLimit,
        salesStart: payload.salesStart !== undefined ? payload.salesStart : existing.salesStart,
        salesEnd: payload.salesEnd !== undefined ? payload.salesEnd : existing.salesEnd,
      };

      const validated = validateTicketTypeInput(mergedPayload, event.eventStart);

      const resultingTypes = event.ticketTypes.map((tt) =>
        tt.id === ticketTypeId ? { ...tt, ...validated } : tt,
      );
      assertEarliestSalesStartInFuture(resultingTypes, now);
      assertCapacityWithinLimit(resultingTypes, event.capacity);

      const updated = await tx.ticketType.update({
        where: { id: existing.id },
        data: {
          name: validated.name,
          priceVnd: validated.priceVnd,
          quantity: validated.quantity,
          perAccountLimit: validated.perAccountLimit,
          salesStart: validated.salesStart,
          salesEnd: validated.salesEnd,
        },
      });

      await this.syncAllocations(tx, existing.id, existing.quantity, validated.quantity);

      const allocatedQuantity = resultingTypes.reduce((sum, item) => sum + item.quantity, 0);

      return {
        ticketType: {
          id: updated.id,
          eventId: updated.eventId,
          name: updated.name,
          priceVnd: updated.priceVnd,
          quantity: updated.quantity,
          perAccountLimit: updated.perAccountLimit,
          salesStart: updated.salesStart.toISOString(),
          salesEnd: updated.salesEnd.toISOString(),
        },
        allocatedQuantity,
        remainingCapacity: Math.max(0, event.capacity - allocatedQuantity),
      };
    });
  }

  private async createUnallocatedAllocations(
    tx: Prisma.TransactionClient,
    ticketTypeId: string,
    count: number,
  ): Promise<void> {
    let remaining = count;
    while (remaining > 0) {
      const batchSize = Math.min(remaining, ALLOCATION_INSERT_BATCH_SIZE);
      await tx.allocation.createMany({
        data: Array.from({ length: batchSize }, () => ({
          ticketTypeId,
          reservationId: null,
        })),
      });
      remaining -= batchSize;
    }
  }

  private async syncAllocations(
    tx: Prisma.TransactionClient,
    ticketTypeId: string,
    previousQuantity: number,
    nextQuantity: number,
  ): Promise<void> {
    const delta = nextQuantity - previousQuantity;
    if (delta > 0) {
      await this.createUnallocatedAllocations(tx, ticketTypeId, delta);
      return;
    }

    if (delta < 0) {
      const toRemove = -delta;
      const removable = await tx.allocation.findMany({
        where: { ticketTypeId, reservationId: null },
        select: { id: true },
        orderBy: { id: 'desc' },
        take: toRemove,
      });
      if (removable.length < toRemove) {
        throw new ConflictException({
          code: 'ALLOCATIONS_IN_USE',
          message:
            'Cannot reduce ticket type quantity below the number of currently bound allocations.',
        });
      }
      await tx.allocation.deleteMany({
        where: { id: { in: removable.map((row) => row.id) } },
      });
    }
  }
}
