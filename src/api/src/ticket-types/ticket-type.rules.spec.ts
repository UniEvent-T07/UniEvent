import { BadRequestException, ConflictException } from '@nestjs/common';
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
} from './ticket-type.rules.js';

describe('F04 ticket-type domain rules (BR-12, ADR-002)', () => {
  const now = new Date('2026-12-10T10:00:00.000Z');
  const eventStart = new Date('2026-12-15T10:00:00.000Z');
  const validStart = '2026-12-12T10:00:00.000Z';
  const validEnd = '2026-12-14T10:00:00.000Z';

  describe('validateTicketTypeInput', () => {
    it.each([undefined, null, 'text', 42, []])(
      'rejects non-object payload %j with 400 INVALID_TICKET_TYPE',
      (raw) => {
        expect(() => assertTicketTypeObjectPayload(raw)).toThrow(
          BadRequestException,
        );
        expect(() =>
          validateTicketTypeInput(raw as never, eventStart),
        ).toThrow(BadRequestException);
      },
    );

    it.each([
      { priceVnd: 2147483648 }, { quantity: 2147483648 }, { perAccountLimit: 2147483648 },
      { salesStart: '2026-12-12T10:00:00' },
      { salesStart: '2026-02-30T10:00:00Z' },
    ])('rejects invalid API boundary %j', (overrides) => {
      expect(() => validateTicketTypeInput({
        name: 'Standard', priceVnd: 0, quantity: 1, perAccountLimit: 1,
        salesStart: validStart, salesEnd: validEnd, ...overrides,
      }, eventStart)).toThrow();
    });
    it('accepts free (0 VND) and paid boundary values including salesEnd === eventStart', () => {
      const free = validateTicketTypeInput(
        {
          name: '  Free Pass  ',
          priceVnd: 0,
          quantity: 1,
          perAccountLimit: 1,
          salesStart: validStart,
          salesEnd: eventStart.toISOString(),
        },
        eventStart,
      );
      expect(free.name).toBe('Free Pass');
      expect(free.priceVnd).toBe(0);
      expect(free.quantity).toBe(1);
      expect(free.salesEnd.getTime()).toBe(eventStart.getTime());

      const paid = validateTicketTypeInput(
        {
          name: 'Standard',
          priceVnd: 1,
          quantity: 50,
          perAccountLimit: 5,
          salesStart: validStart,
          salesEnd: validEnd,
        },
        eventStart,
      );
      expect(paid.priceVnd).toBe(1);
    });

    it.each([
      ['empty name', { name: '   ' }, 'name'],
      ['negative price', { priceVnd: -1 }, 'priceVnd'],
      ['decimal price', { priceVnd: 12.5 }, 'priceVnd'],
      ['zero quantity', { quantity: 0 }, 'quantity'],
      ['negative quantity', { quantity: -5 }, 'quantity'],
      ['zero limit', { perAccountLimit: 0 }, 'perAccountLimit'],
      ['salesStart === salesEnd', { salesStart: validEnd, salesEnd: validEnd }, 'salesEnd'],
      ['salesStart > salesEnd', { salesStart: '2026-12-14T12:00:00.000Z', salesEnd: validEnd }, 'salesEnd'],
      ['salesEnd > eventStart', { salesEnd: '2026-12-15T10:00:01.000Z' }, 'salesEnd'],
    ])('rejects %s', (_label, overrides, expectedField) => {
      const base = {
        name: 'Standard',
        priceVnd: 50_000,
        quantity: 20,
        perAccountLimit: 2,
        salesStart: validStart,
        salesEnd: validEnd,
        ...overrides,
      };
      try {
        validateTicketTypeInput(base, eventStart);
        expect.unreachable('Expected BadRequestException');
      } catch (error) {
        expect(error).toBeInstanceOf(BadRequestException);
        const response = (error as BadRequestException).getResponse() as {
          fieldErrors?: Record<string, string>;
        };
        expect(response.fieldErrors?.[expectedField]).toBeTruthy();
      }
    });
  });

  describe('Configuration Lock boundaries (BR-12)', () => {
    const tLock = new Date('2026-12-12T10:00:00.000Z');
    const types = [
      { salesStart: tLock },
      { salesStart: new Date('2026-12-13T10:00:00.000Z') },
    ];

    it('unlocks strictly before t_lock and locks at and after t_lock', () => {
      const before = new Date(tLock.getTime() - 1000);
      const after = new Date(tLock.getTime() + 1000);

      expect(getEarliestSalesStart(types)?.getTime()).toBe(tLock.getTime());
      expect(isConfigurationLocked(types, before)).toBe(false);
      expect(() => assertEventBeforeConfigurationLock(types, before)).not.toThrow();

      expect(isConfigurationLocked(types, tLock)).toBe(true);
      expect(() => assertEventBeforeConfigurationLock(types, tLock)).toThrow(ConflictException);

      expect(isConfigurationLocked(types, after)).toBe(true);
      expect(() => assertEventBeforeConfigurationLock(types, after)).toThrow(ConflictException);
    });

    it('rejects non-future resulting earliest sales_start', () => {
      expect(() =>
        assertEarliestSalesStartInFuture([{ salesStart: now }], now),
      ).toThrow(BadRequestException);
      expect(() =>
        assertEarliestSalesStartInFuture([{ salesStart: new Date(now.getTime() + 1000) }], now),
      ).not.toThrow();
    });
  });

  describe('Event capacity sum (BR-12)', () => {
    it('accepts total quantity equal to capacity and rejects capacity + 1', () => {
      expect(() =>
        assertCapacityWithinLimit([{ quantity: 60 }, { quantity: 40 }], 100),
      ).not.toThrow();
      expect(() =>
        assertCapacityWithinLimit([{ quantity: 60 }, { quantity: 41 }], 100),
      ).toThrow(ConflictException);
    });
  });

  describe('ADR-002 availability calculation', () => {
    it('subtracts unexpired HOLDING, CONFIRMED with retained Allocation, and ISSUED only', () => {
      const summary = computeTicketTypeAvailability(
        {
          quantity: 12,
          salesStart: new Date(now.getTime() - 60_000),
          salesEnd: new Date(now.getTime() + 60_000),
          reservations: [
            // Unexpired holding -> counts (1)
            { status: 'HOLDING', expiresAt: new Date(now.getTime() + 10_000), allocation: { id: 'a1' } },
            // Expired holding (not yet swept) -> excluded
            { status: 'HOLDING', expiresAt: new Date(now.getTime() - 1_000), allocation: { id: 'a2' } },
            // Exact expiry boundary -> excluded
            { status: 'HOLDING', expiresAt: now, allocation: { id: 'a3' } },
            // EXPIRED -> excluded
            { status: 'EXPIRED', expiresAt: new Date(now.getTime() - 60_000), allocation: null },
            // CONFIRMED with retained Allocation -> counts (2)
            { status: 'CONFIRMED', expiresAt: new Date(now.getTime() - 60_000), allocation: { id: 'a4' } },
            // CONFIRMED after External Refund released Allocation -> excluded
            { status: 'CONFIRMED', expiresAt: new Date(now.getTime() - 60_000), allocation: null },
            // ISSUED -> counts (3, 4, 5)
            { status: 'ISSUED', expiresAt: null, allocation: { id: 'a5' } },
            { status: 'ISSUED', expiresAt: null, allocation: { id: 'a6' } },
            { status: 'ISSUED', expiresAt: null, allocation: { id: 'a7' } },
          ],
        },
        now,
      );

      expect(summary).toEqual({
        heldCount: 1,
        confirmedUnissuedCount: 1,
        issuedCount: 3,
        committedCount: 5,
        availableCount: 7,
        salesState: 'ON_SALE',
      });
    });

    it('derives UPCOMING, SOLD_OUT, and ENDED sales states accurately', () => {
      const upcoming = computeTicketTypeAvailability(
        {
          quantity: 10,
          salesStart: new Date(now.getTime() + 1000),
          salesEnd: new Date(now.getTime() + 60_000),
          reservations: [],
        },
        now,
      );
      expect(upcoming.salesState).toBe('UPCOMING');

      const ended = computeTicketTypeAvailability(
        {
          quantity: 10,
          salesStart: new Date(now.getTime() - 60_000),
          salesEnd: now,
          reservations: [],
        },
        now,
      );
      expect(ended.salesState).toBe('ENDED');

      const soldOut = computeTicketTypeAvailability(
        {
          quantity: 1,
          salesStart: new Date(now.getTime() - 60_000),
          salesEnd: new Date(now.getTime() + 60_000),
          reservations: [{ status: 'ISSUED', expiresAt: null, allocation: { id: 'a1' } }],
        },
        now,
      );
      expect(soldOut.availableCount).toBe(0);
      expect(soldOut.salesState).toBe('SOLD_OUT');
    });
  });

  describe('validateTicketTypesForPublication', () => {
    it.each(['', '   ', undefined])('rejects unpublished ticket configuration with blank name %s', (name) => {
      const result = validateTicketTypesForPublication({ capacity: 100, eventStart }, [{
        name, priceVnd: 0, quantity: 1, perAccountLimit: 1,
        salesStart: now, salesEnd: eventStart,
      }]);
      expect(result.ready).toBe(false);
      expect(result.reasons.join(' ')).toMatch(/name/i);
    });
    it('requires at least one valid ticket type and permits publication after Configuration Lock', () => {
      expect(
        validateTicketTypesForPublication({ capacity: 100, eventStart }, []).ready,
      ).toBe(false);

      const pastLockType = {
        name: 'Already Open',
        priceVnd: 50_000,
        quantity: 50,
        perAccountLimit: 2,
        salesStart: new Date(now.getTime() - 3_600_000),
        salesEnd: eventStart,
      };
      expect(
        validateTicketTypesForPublication({ capacity: 100, eventStart }, [pastLockType]),
      ).toEqual({ ready: true, reasons: [] });
    });
  });
});
