import { BadRequestException } from '@nestjs/common';
import { describe, expect, it } from 'vitest';
import { ReservationStatus } from '../../generated/prisma/client.js';
import {
  computeAvailableTicketCount,
  validateEditAgainstTickets,
  validateEventFields,
  validateTicketsForPublication,
} from './event-validation.js';

const baseValidInput = () => {
  const start = new Date('2026-12-20T10:00:00.000Z');
  const end = new Date('2026-12-20T12:00:00.000Z');
  return {
    title: 'UniEvent Tech Talk',
    description: 'Detailed description',
    eventStart: start.toISOString(),
    eventEnd: end.toISOString(),
    location: 'Hall A',
    capacity: 50,
    poster: '/fixtures/event-poster.png',
  };
};

describe('event-validation', () => {
  it('accepts valid event fields and capacity=1 / end=start+1m boundaries (TC-F02-01, TC-F02-03)', () => {
    const start = new Date('2026-12-20T10:00:00.000Z');
    const end = new Date('2026-12-20T10:01:00.000Z');
    const result = validateEventFields({
      ...baseValidInput(),
      eventStart: start.toISOString(),
      eventEnd: end.toISOString(),
      capacity: 1,
    });
    expect(result.capacity).toBe(1);
    expect(result.eventEnd.getTime() - result.eventStart.getTime()).toBe(60_000);
  });

  it('rejects missing required fields and invalid capacity/time boundaries (TC-F02-02, TC-F02-03)', () => {
    for (const key of [
      'title',
      'description',
      'eventStart',
      'eventEnd',
      'location',
      'capacity',
      'poster',
    ] as const) {
      const payload: Record<string, unknown> = { ...baseValidInput() };
      delete payload[key];
      try {
        validateEventFields(payload);
        expect.unreachable(`Expected error for missing ${key}`);
      } catch (err) {
        expect(err).toBeInstanceOf(BadRequestException);
        const body = (err as BadRequestException).getResponse() as {
          errors: Record<string, string>;
        };
        expect(body.errors[key]).toBeTruthy();
      }
    }

    expect(() =>
      validateEventFields({ ...baseValidInput(), capacity: 1.5 }),
    ).toThrow(BadRequestException);
    expect(() =>
      validateEventFields({ ...baseValidInput(), capacity: 0 }),
    ).toThrow(BadRequestException);
    expect(() =>
      validateEventFields({ ...baseValidInput(), capacity: -1 }),
    ).toThrow(BadRequestException);
    expect(() =>
      validateEventFields({
        ...baseValidInput(),
        eventEnd: baseValidInput().eventStart,
      }),
    ).toThrow(BadRequestException);
  });

  it('enforces BR-12 ticket quantity and salesEnd boundaries on edit (TC-F02-06, TC-F02-19)', () => {
    const t0 = Date.parse('2026-12-20T00:00:00.000Z');
    const tickets = [
      { quantity: 20, salesEnd: new Date(t0 + 48 * 3_600_000) },
      { quantity: 30, salesEnd: new Date(t0 + 72 * 3_600_000) },
    ];

    expect(() =>
      validateEditAgainstTickets(
        { capacity: 50, eventStart: new Date(t0 + 72 * 3_600_000) },
        tickets,
      ),
    ).not.toThrow();

    expect(() =>
      validateEditAgainstTickets(
        { capacity: 49, eventStart: new Date(t0 + 72 * 3_600_000) },
        tickets,
      ),
    ).toThrow(BadRequestException);

    expect(() =>
      validateEditAgainstTickets(
        { capacity: 50, eventStart: new Date(t0 + 72 * 3_600_000 - 60_000) },
        tickets,
      ),
    ).toThrow(BadRequestException);
  });

  it('validates ticket configuration at publication regardless of salesStart lock (TC-F02-12, TC-F02-13)', () => {
    const eventStart = new Date('2026-12-23T00:00:00.000Z');
    const salesStart = new Date('2026-12-21T00:00:00.000Z');
    const salesEnd = new Date('2026-12-22T00:00:00.000Z');

    expect(() =>
      validateTicketsForPublication({ capacity: 60, eventStart }, []),
    ).toThrow(BadRequestException);

    expect(() =>
      validateTicketsForPublication({ capacity: 60, eventStart }, [
        {
          name: 'Standard',
          priceVnd: 50_000,
          quantity: 61,
          perAccountLimit: 2,
          salesStart,
          salesEnd,
        },
      ]),
    ).toThrow(BadRequestException);

    expect(() =>
      validateTicketsForPublication({ capacity: 60, eventStart }, [
        {
          name: 'Standard',
          priceVnd: 50_000,
          quantity: 30,
          perAccountLimit: 2,
          salesStart,
          salesEnd: new Date(eventStart.getTime() + 1_000),
        },
      ]),
    ).toThrow(BadRequestException);

    expect(() =>
      validateTicketsForPublication({ capacity: 60, eventStart }, [
        {
          name: 'Standard',
          priceVnd: 50_000,
          quantity: 60,
          perAccountLimit: 2,
          salesStart,
          salesEnd: eventStart,
        },
      ]),
    ).not.toThrow();
  });

  it('computes live available ticket counts excluding expired holds and refunded allocations', () => {
    const now = new Date('2026-12-10T10:00:00.000Z');
    const available = computeAvailableTicketCount(
      {
        id: 'tt_1',
        eventId: 'evt_1',
        name: 'Standard',
        priceVnd: 50_000,
        quantity: 12,
        perAccountLimit: 5,
        salesStart: new Date('2026-12-09T00:00:00.000Z'),
        salesEnd: new Date('2026-12-12T00:00:00.000Z'),
        reservations: [
          { status: ReservationStatus.ISSUED, expiresAt: null, allocation: { id: 'a1' } },
          { status: ReservationStatus.CONFIRMED, expiresAt: null, allocation: { id: 'a2' } },
          { status: ReservationStatus.CONFIRMED, expiresAt: null, allocation: null }, // refunded
          { status: ReservationStatus.HOLDING, expiresAt: new Date(now.getTime() + 60_000), allocation: { id: 'a3' } },
          { status: ReservationStatus.HOLDING, expiresAt: new Date(now.getTime() - 1_000), allocation: { id: 'a4' } }, // expired
          { status: ReservationStatus.EXPIRED, expiresAt: new Date(now.getTime() - 60_000), allocation: null },
        ],
      },
      now,
    );
    expect(available).toBe(9);
  });
});
