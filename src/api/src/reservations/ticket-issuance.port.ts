import { Inject, Injectable } from '@nestjs/common';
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
 */
export interface TicketIssuancePort {
  issueFreeTicketInTransaction(
    tx: Prisma.TransactionClient,
    input: FreeTicketIssuanceInput,
  ): Promise<IssuedTicketSummary>;

  buildSignedQrToken(ticketId: string, eventId: string): string;
}

@Injectable()
export class DefaultFreeTicketIssuanceService implements TicketIssuancePort {
  constructor(
    @Inject(ConfigService) private readonly config: ConfigService,
  ) {}

  private signingSecret(): string {
    return (
      this.config.get<string>('TICKET_QR_SECRET')?.trim() ||
      this.config.getOrThrow<string>('SESSION_SECRET')
    );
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
