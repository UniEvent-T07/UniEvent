import { ForbiddenException, Inject, Injectable } from '@nestjs/common';
import type { Prisma } from '../../generated/prisma/client.js';
import { AuditService } from '../audit.service.js';
import { isReceiptEligibleForConfirmedGross } from '../payments/br20-commit-evidence.policy.js';
import { PrismaService } from '../prisma.service.js';
import { csvFor } from './csv.js';

type Tx = Prisma.TransactionClient;
const snapshot = { isolationLevel: 'RepeatableRead' } as const;

async function clubs(tx: Tx, userId: string) {
  const assignments = await tx.roleAssignment.findMany({
    where: {
      userId,
      user: {
        status: 'ACTIVE',
        emailVerifiedAt: { not: null },
        demoSlot: null,
      },
      role: 'ORGANISER',
      scopeType: 'CLUB',
      revokedAt: null,
    },
    select: { scopeId: true },
  });
  return assignments.flatMap(({ scopeId }) => (scopeId ? [scopeId] : []));
}

async function authorisedEvent(tx: Tx, userId: string, id: string) {
  const event = await tx.event.findFirst({
    where: { id, clubId: { in: await clubs(tx, userId) } },
    select: { id: true, title: true, club: { select: { name: true } } },
  });
  if (!event) throw new ForbiddenException();
  return event;
}

export function checkInRate(checked: number, issued: number) {
  return issued ? Math.round((checked * 1000) / issued) / 10 : 0;
}

@Injectable()
export class ReportsService {
  constructor(
    @Inject(PrismaService) private readonly db: PrismaService,
    @Inject(AuditService) private readonly audit: AuditService,
  ) {}

  list(userId: string) {
    return this.db.$transaction(async (tx) => {
      const clubIds = await clubs(tx, userId);
      if (!clubIds.length) throw new ForbiddenException();
      return tx.event.findMany({
        where: { clubId: { in: clubIds } },
        select: { id: true, title: true },
        orderBy: [{ eventStart: 'desc' }, { id: 'asc' }],
      });
    }, snapshot);
  }

  dashboard(userId: string, eventId: string) {
    return this.db.$transaction(async (tx) => {
      const event = await authorisedEvent(tx, userId, eventId);
      const reservation = { ticketType: { eventId } };
      const issued = await tx.ticket.count({ where: { reservation } });
      const checked = await tx.ticket.count({
        where: { reservation, attendance: { checkedInAt: { not: null } } },
      });
      // Only the selected receipt counts, even after an external refund or before issuance.
      // BR-20 / BR-22: receipts without durable BEFORE_EXPIRY proof (in flight or pending
      // commit-time evidence) contribute 0 VND, so the shared policy filters them in code.
      const receipts = await tx.paymentReceipt.findMany({
        where: {
          confirmedBy: {
            ...reservation,
            priceVnd: { gt: 0 },
            status: { in: ['CONFIRMED', 'ISSUED'] },
          },
        },
        select: { amountVnd: true, evidence: true },
      });
      let revenue = 0;
      for (const receipt of receipts) {
        if (receipt.amountVnd === null)
          throw new Error('Missing confirmed amount');
        if (isReceiptEligibleForConfirmedGross(receipt.evidence))
          revenue += receipt.amountVnd;
      }
      return {
        ...event,
        issued,
        revenue,
        rate: checkInRate(checked, issued),
        at: new Date().toISOString(),
      };
    }, snapshot);
  }

  exportCsv(actorId: string, eventId: string) {
    return this.db.$transaction(async (tx) => {
      const event = await authorisedEvent(tx, actorId, eventId);
      const tickets = await tx.ticket.findMany({
        where: { reservation: { ticketType: { eventId } } },
        orderBy: { id: 'asc' },
        select: {
          id: true,
          issuedAt: true,
          attendance: { select: { checkedInAt: true, checkedOutAt: true } },
          reservation: {
            select: {
              priceVnd: true,
              confirmingPaymentReceipt: { select: { amountVnd: true } },
              ticketType: { select: { name: true } },
              attendee: { select: { displayName: true, email: true } },
            },
          },
        },
      });
      const bytes = csvFor(event.title, tickets);
      await this.audit.record(tx, {
        actorId,
        action: 'CSV_EXPORTED',
        targetType: 'Event',
        targetId: eventId,
        scopeType: 'EVENT',
        scopeId: eventId,
        result: 'SUCCESS',
      });
      return bytes;
    }, snapshot);
  }
}
