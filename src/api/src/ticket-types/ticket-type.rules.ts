import { BadRequestException, ConflictException } from '@nestjs/common';
import type { ReservationStatus } from '../../generated/prisma/client.js';

import { parseStrictIsoDate } from '../events/event-validation.js';

export interface TicketTypeInputPayload {
  name: unknown;
  priceVnd: unknown;
  quantity: unknown;
  perAccountLimit: unknown;
  salesStart: unknown;
  salesEnd: unknown;
}

export interface ValidatedTicketTypeInput {
  name: string;
  priceVnd: number;
  quantity: number;
  perAccountLimit: number;
  salesStart: Date;
  salesEnd: Date;
}

export interface TicketTypeWindowSnapshot {
  id?: string;
  name?: string;
  priceVnd: number;
  quantity: number;
  perAccountLimit: number;
  salesStart: Date;
  salesEnd: Date;
}

export interface TicketTypeReservationSnapshot {
  status: ReservationStatus;
  expiresAt: Date | null;
  allocation: { id: string } | null;
}

export type TicketSalesState = 'UPCOMING' | 'ON_SALE' | 'SOLD_OUT' | 'ENDED';

export interface TicketTypeAvailabilitySummary {
  heldCount: number;
  confirmedUnissuedCount: number;
  issuedCount: number;
  committedCount: number;
  availableCount: number;
  salesState: TicketSalesState;
}

export interface PublishReadinessResult {
  ready: boolean;
  reasons: string[];
}

const MAX_TICKET_TYPE_NAME_LENGTH = 120;

function parseSafeInteger(value: unknown): number | null {
  if (typeof value !== 'number' || !Number.isInteger(value)) {
    return null;
  }
  if (!Number.isSafeInteger(value) || value > 2_147_483_647) {
    return null;
  }
  return value;
}

export function assertTicketTypeObjectPayload(
  payload: unknown,
): asserts payload is Record<string, unknown> {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
    throw new BadRequestException({
      code: 'INVALID_TICKET_TYPE',
      message: 'Ticket type configuration payload must be a JSON object.',
    });
  }
}

export function validateTicketTypeInput(
  payload: TicketTypeInputPayload,
  eventStart: Date,
): ValidatedTicketTypeInput {
  assertTicketTypeObjectPayload(payload);
  const fieldErrors: Record<string, string> = {};

  const rawName = typeof payload.name === 'string' ? payload.name.trim() : '';
  if (rawName.length === 0) {
    fieldErrors.name = 'Ticket type name is required.';
  } else if (rawName.length > MAX_TICKET_TYPE_NAME_LENGTH) {
    fieldErrors.name = `Ticket type name must be at most ${MAX_TICKET_TYPE_NAME_LENGTH} characters.`;
  }

  const priceVnd = parseSafeInteger(payload.priceVnd);
  if (priceVnd === null || priceVnd < 0) {
    fieldErrors.priceVnd = 'Price must be a non-negative integer in VND (0 for free tickets).';
  }

  const quantity = parseSafeInteger(payload.quantity);
  if (quantity === null || quantity < 1) {
    fieldErrors.quantity = 'Quantity must be a positive integer.';
  }

  const perAccountLimit = parseSafeInteger(payload.perAccountLimit);
  if (perAccountLimit === null || perAccountLimit < 1) {
    fieldErrors.perAccountLimit = 'Per-account limit must be a positive integer.';
  }

  const salesStart = parseStrictIsoDate(payload.salesStart);
  if (!salesStart) {
    fieldErrors.salesStart = 'Sales start must be a valid ISO-8601 date-time.';
  }

  const salesEnd = parseStrictIsoDate(payload.salesEnd);
  if (!salesEnd) {
    fieldErrors.salesEnd = 'Sales end must be a valid ISO-8601 date-time.';
  }

  if (salesStart && salesEnd && salesStart.getTime() >= salesEnd.getTime()) {
    fieldErrors.salesEnd = 'Sales end must be strictly later than sales start.';
  }

  if (salesEnd && salesEnd.getTime() > eventStart.getTime()) {
    fieldErrors.salesEnd = 'Sales end must be at or before the event start time.';
  }

  if (Object.keys(fieldErrors).length > 0) {
    throw new BadRequestException({
      code: 'INVALID_TICKET_TYPE',
      message: 'Ticket type configuration is invalid.',
      fieldErrors,
    });
  }

  return {
    name: rawName,
    priceVnd: priceVnd!,
    quantity: quantity!,
    perAccountLimit: perAccountLimit!,
    salesStart: salesStart!,
    salesEnd: salesEnd!,
  };
}

export function getEarliestSalesStart(
  ticketTypes: Pick<TicketTypeWindowSnapshot, 'salesStart'>[],
): Date | null {
  if (ticketTypes.length === 0) {
    return null;
  }
  let earliest = ticketTypes[0].salesStart;
  for (let i = 1; i < ticketTypes.length; i++) {
    if (ticketTypes[i].salesStart.getTime() < earliest.getTime()) {
      earliest = ticketTypes[i].salesStart;
    }
  }
  return earliest;
}

/**
 * BR-12: Adding or editing any ticket type is allowed only while server time
 * is strictly before the earliest currently configured sales_start of the event.
 */
export function isConfigurationLocked(
  existingTicketTypes: Pick<TicketTypeWindowSnapshot, 'salesStart'>[],
  now: Date,
): boolean {
  const earliest = getEarliestSalesStart(existingTicketTypes);
  return earliest !== null && now.getTime() >= earliest.getTime();
}

export function assertEventBeforeConfigurationLock(
  existingTicketTypes: Pick<TicketTypeWindowSnapshot, 'salesStart'>[],
  now: Date,
): void {
  const earliest = getEarliestSalesStart(existingTicketTypes);
  if (earliest !== null && now.getTime() >= earliest.getTime()) {
    throw new ConflictException({
      code: 'CONFIGURATION_LOCKED',
      message:
        'Ticket type configuration is locked because the earliest configured sales start time has been reached.',
      lockAt: earliest.toISOString(),
    });
  }
}

/**
 * BR-12: The first type must have a future sales_start; after any permitted change,
 * the earliest configured sales_start across the event must remain strictly in the future.
 */
export function assertEarliestSalesStartInFuture(
  resultingTicketTypes: Pick<TicketTypeWindowSnapshot, 'salesStart'>[],
  now: Date,
): void {
  const earliest = getEarliestSalesStart(resultingTicketTypes);
  if (earliest !== null && earliest.getTime() <= now.getTime()) {
    throw new BadRequestException({
      code: 'SALES_START_NOT_FUTURE',
      message:
        'The earliest sales start time across the event must be strictly in the future.',
      fieldErrors: {
        salesStart: 'Sales start must be strictly in the future.',
      },
    });
  }
}

/**
 * BR-12: Sum of configured ticket type quantities must not exceed Event.capacity.
 */
export function assertCapacityWithinLimit(
  resultingTicketTypes: Pick<TicketTypeWindowSnapshot, 'quantity'>[],
  eventCapacity: number,
): void {
  const totalQuantity = resultingTicketTypes.reduce((sum, item) => sum + item.quantity, 0);
  if (totalQuantity > eventCapacity) {
    throw new ConflictException({
      code: 'CAPACITY_EXCEEDED',
      message: `Total ticket type quantity (${totalQuantity}) exceeds event capacity (${eventCapacity}).`,
      capacity: eventCapacity,
      totalQuantity,
      fieldErrors: {
        quantity: `Total quantity (${totalQuantity}) exceeds event capacity (${eventCapacity}).`,
      },
    });
  }
}

/**
 * ADR-002 / BR-14:
 * Available inventory = TicketType.quantity minus:
 *  - unexpired HOLDING reservations (expires_at > now)
 *  - CONFIRMED reservations whose Allocation has not been released (allocation != null)
 *  - ISSUED reservations
 */
export function computeTicketTypeAvailability(
  ticketType: {
    quantity: number;
    salesStart: Date;
    salesEnd: Date;
    reservations: TicketTypeReservationSnapshot[];
  },
  now: Date,
): TicketTypeAvailabilitySummary {
  let heldCount = 0;
  let confirmedUnissuedCount = 0;
  let issuedCount = 0;

  const nowMs = now.getTime();
  for (const reservation of ticketType.reservations) {
    if (reservation.status === 'HOLDING') {
      if (reservation.expiresAt !== null && reservation.expiresAt.getTime() > nowMs) {
        heldCount += 1;
      }
    } else if (reservation.status === 'CONFIRMED') {
      if (reservation.allocation !== null) {
        confirmedUnissuedCount += 1;
      }
    } else if (reservation.status === 'ISSUED') {
      issuedCount += 1;
    }
  }

  const committedCount = heldCount + confirmedUnissuedCount + issuedCount;
  const availableCount = Math.max(0, ticketType.quantity - committedCount);

  let salesState: TicketSalesState;
  if (nowMs < ticketType.salesStart.getTime()) {
    salesState = 'UPCOMING';
  } else if (nowMs >= ticketType.salesEnd.getTime()) {
    salesState = 'ENDED';
  } else if (availableCount === 0) {
    salesState = 'SOLD_OUT';
  } else {
    salesState = 'ON_SALE';
  }

  return {
    heldCount,
    confirmedUnissuedCount,
    issuedCount,
    committedCount,
    availableCount,
    salesState,
  };
}

/**
 * Shared BR-12 validity check for F02 publication (FR-F02-06).
 * An Approved event with valid Ticket Types may be published even at or after Configuration Lock.
 */
export function validateTicketTypesForPublication(
  event: { capacity: number; eventStart: Date },
  ticketTypes: TicketTypeWindowSnapshot[],
): PublishReadinessResult {
  const reasons: string[] = [];

  if (ticketTypes.length === 0) {
    reasons.push('At least one valid ticket type is required before publishing.');
    return { ready: false, reasons };
  }

  let totalQuantity = 0;
  for (const tt of ticketTypes) {
    if (typeof tt.name !== 'string' || tt.name.trim().length === 0) {
      reasons.push('Ticket type name must not be blank.');
    }
    if (tt.priceVnd < 0 || !Number.isInteger(tt.priceVnd)) {
      reasons.push(`Ticket type "${tt.name ?? tt.id ?? 'unknown'}" has an invalid VND price.`);
    }
    if (tt.quantity < 1 || !Number.isInteger(tt.quantity)) {
      reasons.push(`Ticket type "${tt.name ?? tt.id ?? 'unknown'}" must have a positive quantity.`);
    }
    if (tt.perAccountLimit < 1 || !Number.isInteger(tt.perAccountLimit)) {
      reasons.push(
        `Ticket type "${tt.name ?? tt.id ?? 'unknown'}" must have a positive per-account limit.`,
      );
    }
    if (tt.salesStart.getTime() >= tt.salesEnd.getTime()) {
      reasons.push(
        `Ticket type "${tt.name ?? tt.id ?? 'unknown'}" has sales start at or after sales end.`,
      );
    }
    if (tt.salesEnd.getTime() > event.eventStart.getTime()) {
      reasons.push(
        `Ticket type "${tt.name ?? tt.id ?? 'unknown'}" has sales end after event start.`,
      );
    }
    totalQuantity += tt.quantity;
  }

  if (totalQuantity > event.capacity) {
    reasons.push(
      `Total ticket type quantity (${totalQuantity}) exceeds event capacity (${event.capacity}).`,
    );
  }

  return { ready: reasons.length === 0, reasons };
}
