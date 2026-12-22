import { ForbiddenException, Inject, Injectable } from '@nestjs/common';
import type { Prisma } from '../../generated/prisma/client.js';
import { AuditService } from '../audit.service.js';
import { isReceiptEligibleForConfirmedGross } from '../payments/br20-commit-evidence.policy.js';
import { PrismaService } from '../prisma.service.js';
import { csvFor } from './csv.js';

type Tx = Prisma.TransactionClient;
const snapshot = { isolationLevel: 'RepeatableRead' } as const;

type DashboardRow = {
  id: string;
  title: string;
  clubName: string;
  issued: bigint;
  checked: bigint;
  receipts: { amountVnd: number | null; evidence: Prisma.JsonValue }[];
};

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

  async dashboard(userId: string, eventId: string) {
    // Polling needs one consistent, authorised snapshot without serial database round trips.
    // Unqualified tables follow the request's search_path in either demo or public.
    const [row] = await this.db.$queryRaw<DashboardRow[]>`
      WITH authorised_event AS (
        SELECT e.id, e.title, o.name AS club_name
        FROM events e
        JOIN organisations o ON o.id = e.club_id
        WHERE e.id = ${eventId}
          AND EXISTS (
            SELECT 1
            FROM role_assignments ra
            JOIN users u ON u.id = ra.user_id
            WHERE u.id = ${userId} AND u.status = 'ACTIVE'
              AND u.email_verified_at IS NOT NULL AND u.demo_slot IS NULL
              AND ra.role = 'ORGANISER' AND ra.scope_type = 'CLUB'
              AND ra.scope_id = e.club_id AND ra.revoked_at IS NULL
          )
      ), event_reservations AS (
        SELECT r.id, r.price_vnd, r.status, r.confirming_payment_receipt_id
        FROM authorised_event e
        JOIN ticket_types tt ON tt.event_id = e.id
        JOIN reservations r ON r.ticket_type_id = tt.id
      ), attendance AS (
        SELECT count(*) AS issued, count(a.checked_in_at) AS checked
        FROM event_reservations r
        JOIN tickets t ON t.reservation_id = r.id
        LEFT JOIN attendance_records a ON a.ticket_id = t.id
      ), confirming_receipts AS (
        SELECT COALESCE(jsonb_agg(jsonb_build_object(
          'amountVnd', p.amount_vnd, 'evidence', p.evidence
        )), '[]'::jsonb) AS receipts
        FROM event_reservations r
        JOIN payment_receipts p ON p.id = r.confirming_payment_receipt_id
          AND p.reservation_id = r.id
        WHERE r.price_vnd > 0 AND r.status IN ('CONFIRMED', 'ISSUED')
      )
      SELECT e.id, e.title, e.club_name AS "clubName", a.issued, a.checked, p.receipts
      FROM authorised_event e
      CROSS JOIN attendance a
      CROSS JOIN confirming_receipts p
    `;
    if (!row) throw new ForbiddenException();

    // Keep BR-20 / BR-22 receipt eligibility shared with F06.
    let revenue = 0;
    for (const receipt of row.receipts) {
      if (receipt.amountVnd === null) throw new Error('Missing confirmed amount');
      if (isReceiptEligibleForConfirmedGross(receipt.evidence)) {
        revenue += receipt.amountVnd;
      }
    }
    const issued = Number(row.issued);
    return {
      id: row.id,
      title: row.title,
      club: { name: row.clubName },
      issued,
      revenue,
      rate: checkInRate(Number(row.checked), issued),
      at: new Date().toISOString(),
    };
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
