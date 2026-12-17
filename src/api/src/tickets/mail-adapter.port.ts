import { Injectable } from '@nestjs/common';

export const MAIL_ADAPTER_PORT = Symbol('UNIEVENT_MAIL_ADAPTER_PORT');

export interface TicketEmailPayload {
  ticketId: string;
  reservationId: string;
  eventId: string;
  eventTitle: string;
  ticketTypeName: string;
  recipientEmail: string;
  recipientName: string;
  issuedAt: string;
  qrToken: string;
  triggeredBy: 'AUTO_ISSUANCE' | 'ADMIN_RESEND';
}

export interface MailDispatchResult {
  accepted: boolean;
  messageId?: string;
  errorCode?: string;
}

export interface RecordedMailDispatch {
  sequence: number;
  initiatedAt: string;
  ticketId: string;
  reservationId: string;
  eventId: string;
  recipientEmail: string;
  triggeredBy: 'AUTO_ISSUANCE' | 'ADMIN_RESEND';
  accepted: boolean;
  messageId?: string;
  errorCode?: string;
}

export interface MailAdapterPort {
  sendTicketEmail(payload: TicketEmailPayload): Promise<MailDispatchResult>;
}

/**
 * Deterministic local/test mail adapter (FR-F06-03, TC-F06-11, NFR-04).
 * Never sends real outbound emails; records initiation timestamps and supports
 * controlled fault injection in automated tests.
 */
@Injectable()
export class LocalMailAdapter implements MailAdapterPort {
  private dispatches: RecordedMailDispatch[] = [];
  private nextFailures = 0;
  private failureCode = 'MAIL_ADAPTER_UNAVAILABLE';
  private alwaysFail = false;

  reset(): void {
    this.dispatches = [];
    this.nextFailures = 0;
    this.alwaysFail = false;
    this.failureCode = 'MAIL_ADAPTER_UNAVAILABLE';
  }

  failNext(count = 1, errorCode = 'MAIL_ADAPTER_UNAVAILABLE'): void {
    this.nextFailures = count;
    this.failureCode = errorCode;
  }

  setAlwaysFail(enabled: boolean, errorCode = 'MAIL_ADAPTER_UNAVAILABLE'): void {
    this.alwaysFail = enabled;
    this.failureCode = errorCode;
  }

  getDispatches(): readonly RecordedMailDispatch[] {
    return [...this.dispatches];
  }

  getDispatchesForTicket(ticketId: string): RecordedMailDispatch[] {
    return this.dispatches.filter((entry) => entry.ticketId === ticketId);
  }

  async sendTicketEmail(
    payload: TicketEmailPayload,
  ): Promise<MailDispatchResult> {
    const initiatedAt = new Date().toISOString();
    const shouldFail = this.alwaysFail || this.nextFailures > 0;
    if (!this.alwaysFail && this.nextFailures > 0) {
      this.nextFailures -= 1;
    }

    const sequence = this.dispatches.length + 1;
    if (shouldFail) {
      this.dispatches.push({
        sequence,
        initiatedAt,
        ticketId: payload.ticketId,
        reservationId: payload.reservationId,
        eventId: payload.eventId,
        recipientEmail: payload.recipientEmail,
        triggeredBy: payload.triggeredBy,
        accepted: false,
        errorCode: this.failureCode,
      });
      return {
        accepted: false,
        errorCode: this.failureCode,
      };
    }

    const messageId = `local-mail-${sequence}-${payload.ticketId}`;
    this.dispatches.push({
      sequence,
      initiatedAt,
      ticketId: payload.ticketId,
      reservationId: payload.reservationId,
      eventId: payload.eventId,
      recipientEmail: payload.recipientEmail,
      triggeredBy: payload.triggeredBy,
      accepted: true,
      messageId,
    });
    return {
      accepted: true,
      messageId,
    };
  }
}
