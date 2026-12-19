import {
  Inject,
  Injectable,
  ServiceUnavailableException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { Prisma } from '../../generated/prisma/client.js';
import { signTicketQrToken } from './reservation.rules.js';

export const TICKET_ISSUANCE_PORT = Symbol('UNIEVENT_TICKET_ISSUANCE_PORT');

export interface FreeTicketIssuanceInput {
  reservationId: string;
  eventId: string;
  ticketTypeId: string;
  issuedAt: Date;
}

export interface IssuedTicketSummary {
  id: string;
  issuedAt: Date;
  qrToken: string;
}

/**
 * F05 -> F06 seam for single-transaction 0 VND free ticket issuance (FR-F05-03, TC-F05-03, TC-F06-10).
 * Must execute inside the caller's Prisma transaction so any failure rolls back Reservation,
 * Allocation and Ticket atomically.
 *
 * Uses the same `UE1.<ticketId>.<eventId>.<sig>` signing convention and production fail-closed
 * `TICKET_QR_SECRET` policy as F06 `TicketsModule` (`TicketQrService`) so F05/F06/F07 stay
 * binary-compatible and can switch to importing `TicketsModule` once PR #142 merges.
 */
export interface TicketIssuancePort {
  issueFreeTicketInTransaction(
    tx: Prisma.TransactionClient,
    input: FreeTicketIssuanceInput,
  ): Promise<IssuedTicketSummary>;

  buildSignedQrToken(ticketId: string, eventId: string): string;

  /**
   * FR-F06-03 / ADR-003: Dispatches and logs the confirmation email strictly AFTER the 0 VND
   * free-ticket transaction commits. Mail errors are logged and never roll back the Ticket.
   */
  dispatchFreeTicketEmailAfterCommit?(ticketId: string): Promise<void>;
}

@Injectable()
export class DefaultFreeTicketIssuanceService implements TicketIssuancePort {
  constructor(
    @Inject(ConfigService) private readonly config: ConfigService,
  ) {}

  private signingSecret(): string {
    const dedicated = this.config.get<string>('TICKET_QR_SECRET')?.trim();
    if (dedicated) {
      return dedicated;
    }
    if (process.env.NODE_ENV === 'production') {
      throw new ServiceUnavailableException(
        'Ticket QR signing secret is not configured for production.',
      );
    }
    const fallback = this.config.get<string>('SESSION_SECRET')?.trim();
    if (!fallback) {
      throw new ServiceUnavailableException(
        'Ticket QR signing secret is not configured.',
      );
    }
    return fallback;
  }

  buildSignedQrToken(ticketId: string, eventId: string): string {
    return signTicketQrToken(ticketId, eventId, this.signingSecret());
  }

  async issueFreeTicketInTransaction(
    tx: Prisma.TransactionClient,
    input: FreeTicketIssuanceInput,
  ): Promise<IssuedTicketSummary> {
    const existing = await tx.ticket.findUnique({
      where: { reservationId: input.reservationId },
      select: { id: true, issuedAt: true },
    });
    if (existing) {
      return {
        id: existing.id,
        issuedAt: existing.issuedAt,
        qrToken: this.buildSignedQrToken(existing.id, input.eventId),
      };
    }

    const ticket = await tx.ticket.create({
      data: {
        reservationId: input.reservationId,
        issuedAt: input.issuedAt,
      },
      select: { id: true, issuedAt: true },
    });

    return {
      id: ticket.id,
      issuedAt: ticket.issuedAt,
      qrToken: this.buildSignedQrToken(ticket.id, input.eventId),
    };
  }
}
