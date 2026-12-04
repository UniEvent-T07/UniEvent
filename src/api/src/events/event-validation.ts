import { BadRequestException } from '@nestjs/common';
import {
  ReservationStatus,
  type TicketType,
} from '../../generated/prisma/client.js';
import { validatePoster } from './poster.validator.js';

export type FieldErrors = Record<string, string>;

export type ValidatedEventFields = {
  title: string;
  description: string;
  eventStart: Date;
  eventEnd: Date;
  location: string;
  capacity: number;
  poster: string;
};

export type TicketTypeWithAvailabilityInput = Pick<
  TicketType,
  | 'id'
  | 'eventId'
  | 'name'
  | 'priceVnd'
  | 'quantity'
  | 'perAccountLimit'
  | 'salesStart'
  | 'salesEnd'
> & {
  reservations?: {
    status: ReservationStatus;
    expiresAt: Date | null;
    allocation: { id: string } | null;
  }[];
};

const MAX_TITLE_LENGTH = 200;
const MAX_LOCATION_LENGTH = 300;

export function throwValidationError(
  errors: FieldErrors,
  code = 'VALIDATION_ERROR',
): never {
  throw new BadRequestException({
    message: 'Validation failed',
    code,
    errors,
  });
}

function parseDate(value: unknown): Date | null {
  if (value instanceof Date) {
    return Number.isNaN(value.getTime()) ? null : value;
  }
  if (typeof value !== 'string' || value.trim().length === 0) {
    return null;
  }
  const parsed = new Date(value);
  return Number.isNaN(parsed.getTime()) ? null : parsed;
}

/**
 * Validates all required Event proposal fields under BR-07.
 */
export function validateEventFields(input: Record<string, unknown>): ValidatedEventFields {
  const errors: FieldErrors = {};

  const rawTitle = input.title;
  const title = typeof rawTitle === 'string' ? rawTitle.trim() : '';
  if (title.length === 0) {
    errors.title = 'Title is required.';
  } else if (title.length > MAX_TITLE_LENGTH) {
    errors.title = `Title must not exceed ${MAX_TITLE_LENGTH} characters.`;
  }

  const rawDescription = input.description;
  const description =
    typeof rawDescription === 'string' ? rawDescription.trim() : '';
  if (description.length === 0) {
    errors.description = 'Description is required.';
  }

  const eventStart = parseDate(input.eventStart);
  if (!eventStart) {
    errors.eventStart = 'Valid event start time is required.';
  }

  const eventEnd = parseDate(input.eventEnd);
  if (!eventEnd) {
    errors.eventEnd = 'Valid event end time is required.';
  } else if (eventStart && eventEnd.getTime() <= eventStart.getTime()) {
    errors.eventEnd = 'Event end time must be strictly after event start time.';
  }

  const rawLocation = input.location;
  const location = typeof rawLocation === 'string' ? rawLocation.trim() : '';
  if (location.length === 0) {
    errors.location = 'Location is required.';
  } else if (location.length > MAX_LOCATION_LENGTH) {
    errors.location = `Location must not exceed ${MAX_LOCATION_LENGTH} characters.`;
  }

  const rawCapacity = input.capacity;
  if (
    typeof rawCapacity !== 'number' ||
    !Number.isFinite(rawCapacity) ||
    !Number.isInteger(rawCapacity) ||
    rawCapacity <= 0
  ) {
    errors.capacity = 'Capacity must be a positive integer.';
  }

  const posterResult = validatePoster(input.poster);
  if (!posterResult.ok) {
    errors.poster = posterResult.error;
  }

  if (Object.keys(errors).length > 0) {
    throwValidationError(errors);
  }

  return {
    title,
    description,
    eventStart: eventStart!,
    eventEnd: eventEnd!,
    location,
    capacity: rawCapacity as number,
    poster: (posterResult as { ok: true; value: string }).value,
  };
}

/**
 * Validates Event edits against existing F04 Ticket Type constraints (BR-12).
 */
export function validateEditAgainstTickets(
  candidate: { capacity: number; eventStart: Date },
  ticketTypes: Pick<TicketType, 'quantity' | 'salesEnd'>[],
) {
  if (ticketTypes.length === 0) return;

  const errors: FieldErrors = {};
  const totalQuantity = ticketTypes.reduce((sum, tt) => sum + tt.quantity, 0);
  if (candidate.capacity < totalQuantity) {
    errors.capacity = `Capacity (${candidate.capacity}) cannot be less than configured ticket quantity (${totalQuantity}).`;
  }

  for (const tt of ticketTypes) {
    if (tt.salesEnd.getTime() > candidate.eventStart.getTime()) {
      errors.eventStart =
        'Event start time cannot be earlier than the latest configured ticket sales end time.';
      break;
    }
  }

  if (Object.keys(errors).length > 0) {
    throwValidationError(errors, 'TICKET_CONSTRAINT_VIOLATION');
  }
}

/**
 * Validates that an Approved Event has at least one valid Ticket Type under BR-12.
 * Note: BR-12 locks adding/editing ticket types at min(salesStart), NOT publishing
 * an already-valid Approved event at or after that lock timestamp.
 */
export function validateTicketsForPublication(
  event: { capacity: number; eventStart: Date },
  ticketTypes: Pick<
    TicketType,
    | 'name'
    | 'priceVnd'
    | 'quantity'
    | 'perAccountLimit'
    | 'salesStart'
    | 'salesEnd'
  >[],
) {
  if (ticketTypes.length === 0) {
    throwValidationError(
      { ticketTypes: 'At least one valid Ticket Type must be configured before publication.' },
      'MISSING_TICKET_TYPES',
    );
  }

  const errors: FieldErrors = {};
  let totalQuantity = 0;

  for (const tt of ticketTypes) {
    if (typeof tt.name !== 'string' || tt.name.trim().length === 0) {
      errors.ticketTypes = 'Every Ticket Type must have a non-empty name.';
      break;
    }
    if (!Number.isInteger(tt.priceVnd) || tt.priceVnd < 0) {
      errors.ticketTypes = 'Every Ticket Type price must be a non-negative integer in VND.';
      break;
    }
    if (!Number.isInteger(tt.quantity) || tt.quantity <= 0) {
      errors.ticketTypes = 'Every Ticket Type quantity must be a positive integer.';
      break;
    }
    if (!Number.isInteger(tt.perAccountLimit) || tt.perAccountLimit <= 0) {
      errors.ticketTypes = 'Every Ticket Type per-account limit must be a positive integer.';
      break;
    }
    if (tt.salesStart.getTime() >= tt.salesEnd.getTime()) {
      errors.ticketTypes = 'Every Ticket Type salesStart must be earlier than salesEnd.';
      break;
    }
    if (tt.salesEnd.getTime() > event.eventStart.getTime()) {
      errors.ticketTypes = 'Every Ticket Type salesEnd must not exceed eventStart.';
      break;
    }
    totalQuantity += tt.quantity;
  }

  if (!errors.ticketTypes && totalQuantity > event.capacity) {
    errors.ticketTypes = `Total configured ticket quantity (${totalQuantity}) exceeds Event capacity (${event.capacity}).`;
  }

  if (Object.keys(errors).length > 0) {
    throwValidationError(errors, 'INVALID_TICKET_CONFIGURATION');
  }
}

/**
 * Computes live available ticket count per ADR-002:
 * TicketType.quantity minus unexpired HOLDING, CONFIRMED with retained Allocation, and ISSUED.
 */
export function computeAvailableTicketCount(
  ticketType: TicketTypeWithAvailabilityInput,
  now: Date,
): number {
  const reservations = ticketType.reservations ?? [];
  const consumed = reservations.filter((reservation) => {
    if (reservation.status === ReservationStatus.ISSUED) {
      return true;
    }
    if (reservation.status === ReservationStatus.CONFIRMED) {
      return reservation.allocation !== null;
    }
    if (reservation.status === ReservationStatus.HOLDING) {
      return (
        reservation.expiresAt !== null &&
        reservation.expiresAt.getTime() > now.getTime()
      );
    }
    return false;
  }).length;
  return Math.max(0, ticketType.quantity - consumed);
}
