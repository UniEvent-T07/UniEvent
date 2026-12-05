import { BadRequestException } from '@nestjs/common';
import { describe, expect, it } from 'vitest';
import { ReservationStatus } from '../../generated/prisma/client.js';
import {
  MAX_EVENT_CAPACITY,
  computeAvailableTicketCount,
  validateEditAgainstTickets,
  validateEventFields,
  validateTicketsForPublication,
} from './event-validation.js';
import { buildValidPngOfExactSize } from './test-image-fixtures.js';

const validPngUri = `data:image/png;base64,${buildValidPngOfExactSize(128).toString('base64')}`;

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
    poster: validPngUri,
  };
};

describe('event-validation', () => {
  it('accepts valid event fields, capacity=1, INT4 max capacity, and explicit +07:00 offsets', async () => {
    const start = new Date('2026-12-20T09:00:00+07:00');
    const end = new Date('2026-12-20T09:01:00+07:00');
    const result = await validateEventFields({
      ...baseValidInput(),
      eventStart: '2026-12-20T09:00:00+07:00',
      eventEnd: '2026-12-20T09:01:00+07:00',
      capacity: MAX_EVENT_CAPACITY,
    });
    expect(result.capacity).toBe(MAX_EVENT_CAPACITY);
    expect(result.eventStart.toISOString()).toBe(start.toISOString());
    expect(result.eventEnd.getTime() - result.eventStart.getTime()).toBe(
      end.getTime() - start.getTime(),
    );
  });

  it('rejects missing fields, INT4 overflow, impossible calendar dates, and offsetless datetimes', async () => {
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
        await validateEventFields(payload);
        expect.unreachable(`Expected error for missing ${key}`);
      } catch (err) {
        expect(err).toBeInstanceOf(BadRequestException);
        const body = (err as BadRequestException).getResponse() as {
          errors: Record<string, string>;
        };
        expect(body.errors[key]).toBeTruthy();
      }
    }

    await expect(
      validateEventFields({ ...baseValidInput(), capacity: MAX_EVENT_CAPACITY + 1 }),
    ).rejects.toThrow(BadRequestException);
    await expect(
      validateEventFields({ ...baseValidInput(), capacity: 1.5 }),
    ).rejects.toThrow(BadRequestException);
    await expect(
      validateEventFields({ ...baseValidInput(), capacity: 0 }),
    ).rejects.toThrow(BadRequestException);
    await expect(
      validateEventFields({ ...baseValidInput(), capacity: -1 }),
    ).rejects.toThrow(BadRequestException);
    await expect(
      validateEventFields({
        ...baseValidInput(),
        eventStart: '2026-02-30T10:00:00Z',
      }),
    ).rejects.toThrow(BadRequestException);
    await expect(
      validateEventFields({
        ...baseValidInput(),
        eventStart: '2026-12-20T10:00:00',
      }),
    ).rejects.toThrow(BadRequestException);
    await expect(
      validateEventFields({
        ...baseValidInput(),
        eventEnd: baseValidInput().eventStart,
      }),
    ).rejects.toThrow(BadRequestException);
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
          {
            status: ReservationStatus.ISSUED,
            expiresAt: null,
            allocation: { id: 'a1' },
          },
          {
            status: ReservationStatus.CONFIRMED,
            expiresAt: null,
            allocation: { id: 'a2' },
          },
          {
            status: ReservationStatus.CONFIRMED,
            expiresAt: null,
            allocation: null,
          },
          {
            status: ReservationStatus.HOLDING,
            expiresAt: new Date(now.getTime() + 60_000),
            allocation: { id: 'a3' },
          },
          {
            status: ReservationStatus.HOLDING,
            expiresAt: new Date(now.getTime() - 1_000),
            allocation: { id: 'a4' },
          },
          {
            status: ReservationStatus.EXPIRED,
            expiresAt: new Date(now.getTime() - 60_000),
            allocation: null,
          },
        ],
      },
      now,
    );
    expect(available).toBe(9);
  });
});
