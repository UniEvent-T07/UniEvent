import { randomUUID } from 'node:crypto';
import {
  BadRequestException,
  ForbiddenException,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
  Optional,
  ServiceUnavailableException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
  ReservationStatus,
  Role,
  ScopeType,
  UserStatus,
} from '../../generated/prisma/client.js';
import type { SessionRequest } from '../auth/session.service.js';
import { ClockService } from '../events/clock.service.js';
import { TX_HOOK, type TxHook } from '../events/tx-hook.js';
import { PrismaService } from '../prisma.service.js';
import {
  type AttendanceOperation,
  type AttendanceState,
  type ScanOutcome,
  type ScanReason,
  deriveAttendanceState,
  evaluateAttendanceTransition,
  signF07TicketQrToken,
  validateScanInput,
  verifyF07TicketQrToken,
} from './attendance.rules.js';

type SessionUser = NonNullable<SessionRequest['sessionUser']>;

export interface ScannerEventSummary {
  id: string;
  title: string;
  eventStart: string;
  eventEnd: string;
  location: string;
  clubName: string;
  status: string;
  counts: {
    issuedTickets: number;
    checkedInTickets: number;
    checkedOutTickets: number;
  };
}

export interface ScanResultDto {
  scanId: string;
  serverTraceId: string;
  eventId: string;
  ticketId: string | null;
  operation: AttendanceOperation;
  outcome: ScanOutcome;
  reason: ScanReason;
  state: AttendanceState | null;
  recordedAt: string | null;
  checkedInAt: string | null;
  checkedOutAt: string | null;
  serverNow: string;
}

export interface ReconcileResultDto {
  eventId: string;
  ticketId: string | null;
  validSignature: boolean;
  belongsToEvent: boolean;
  state: AttendanceState | null;
  checkedInAt: string | null;
  checkedOutAt: string | null;
  serverNow: string;
}

@Injectable()
export class AttendanceService {
  private readonly logger = new Logger(AttendanceService.name);

  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(ConfigService) private readonly config: ConfigService,
    @Inject(ClockService) private readonly clock: ClockService,
    @Optional() @Inject(TX_HOOK) private readonly txHook?: TxHook,
  ) {}

  /**
   * Structured server-side scan trace log for independent correlation with client
   * `scanId` / `serverTraceId` and `AttendanceRecord` snapshots (TC-F07-14 / NFR-01).
   * Intentionally logs zero PII and zero QR secrets/raw tokens (NFR-09).
   */
  private emitScanTraceLog(checkerUserId: string, result: ScanResultDto): void {
    this.logger.log(
      JSON.stringify({
        event: 'f07.scan.completed',
        checkerUserId,
        scanId: result.scanId,
        serverTraceId: result.serverTraceId,
        eventId: result.eventId,
        ticketId: result.ticketId,
        operation: result.operation,
        outcome: result.outcome,
        reason: result.reason,
        state: result.state,
        recordedAt: result.recordedAt,
        checkedInAt: result.checkedInAt,
        checkedOutAt: result.checkedOutAt,
        serverNow: result.serverNow,
      }),
    );
  }

  private resolveQrSecret(): string {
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

  signTicketQr(ticketId: string, eventId: string): string {
    return signF07TicketQrToken(ticketId, eventId, this.resolveQrSecret());
  }

  /**
   * FR-F07-01 & TC-F07-04: Live database verification of active account + current non-revoked
   * EVENT-scoped CHECKER RoleAssignment for `eventId`.
   */
  private async assertActiveCheckerForEvent(
    userId: string,
    eventId: string,
  ): Promise<void> {
    const assignment = await this.prisma.roleAssignment.findFirst({
      where: {
        userId,
        role: Role.CHECKER,
        scopeType: ScopeType.EVENT,
        scopeId: eventId,
        revokedAt: null,
        user: {
          status: UserStatus.ACTIVE,
          emailVerifiedAt: { not: null },
          demoSlot: null,
        },
      },
      select: { id: true },
    });
    if (!assignment) {
      throw new ForbiddenException({
        code: 'CHECKER_NOT_ASSIGNED',
        message:
          'Bạn không có quyền soát vé hiện hành cho sự kiện này. Vui lòng chọn lại sự kiện được giao.',
      });
    }
  }

  private async buildEventSummaries(
    eventIds: string[],
  ): Promise<ScannerEventSummary[]> {
    if (eventIds.length === 0) {
      return [];
    }

    const events = await this.prisma.event.findMany({
      where: { id: { in: eventIds } },
      select: {
        id: true,
        title: true,
        eventStart: true,
        eventEnd: true,
        location: true,
        status: true,
        club: { select: { name: true } },
      },
      orderBy: { eventStart: 'asc' },
    });
    if (events.length === 0) {
      return [];
    }

    const foundIds = events.map((ev) => ev.id);
    const countRows = await this.prisma.$queryRaw<
      {
        event_id: string;
        issued_tickets: number;
        checked_in_tickets: number;
        checked_out_tickets: number;
      }[]
    >`
      SELECT
        tt.event_id,
        COUNT(*)::int AS issued_tickets,
        COUNT(ar.checked_in_at)::int AS checked_in_tickets,
        COUNT(ar.checked_out_at)::int AS checked_out_tickets
      FROM tickets t
      JOIN reservations r ON r.id = t.reservation_id
      JOIN ticket_types tt ON tt.id = r.ticket_type_id
      LEFT JOIN attendance_records ar ON ar.ticket_id = t.id
      WHERE r.status = 'ISSUED'
        AND tt.event_id = ANY(${foundIds}::text[])
      GROUP BY tt.event_id
    `;

    const countsByEvent = new Map(
      countRows.map((row) => [
        row.event_id,
        {
          issuedTickets: Number(row.issued_tickets),
          checkedInTickets: Number(row.checked_in_tickets),
          checkedOutTickets: Number(row.checked_out_tickets),
        },
      ]),
    );

    return events.map((event) => ({
      id: event.id,
      title: event.title,
      eventStart: event.eventStart.toISOString(),
      eventEnd: event.eventEnd.toISOString(),
      location: event.location,
      clubName: event.club.name,
      status: event.status,
      counts: countsByEvent.get(event.id) ?? {
        issuedTickets: 0,
        checkedInTickets: 0,
        checkedOutTickets: 0,
      },
    }));
  }

  private async buildEventSummary(eventId: string): Promise<ScannerEventSummary> {
    const [summary] = await this.buildEventSummaries([eventId]);
    if (!summary) {
      throw new NotFoundException({
        code: 'EVENT_NOT_FOUND',
        message: 'Không tìm thấy sự kiện.',
      });
    }
    return summary;
  }

  async listAssignedEvents(user: SessionUser): Promise<{
    serverNow: string;
    events: ScannerEventSummary[];
  }> {
    const now = this.clock.now();
    const assignments = await this.prisma.roleAssignment.findMany({
      where: {
        userId: user.id,
        role: Role.CHECKER,
        scopeType: ScopeType.EVENT,
        scopeId: { not: null },
        revokedAt: null,
        user: {
          status: UserStatus.ACTIVE,
          emailVerifiedAt: { not: null },
          demoSlot: null,
        },
      },
      select: { scopeId: true },
    });

    const eventIds = [
      ...new Set(
        assignments
          .map((a) => a.scopeId)
          .filter((id): id is string => typeof id === 'string' && id.length > 0),
      ),
    ];

    const events = await this.buildEventSummaries(eventIds);

    return {
      serverNow: now.toISOString(),
      events,
    };
  }

  async getScannerEvent(
    user: SessionUser,
    eventId: string,
  ): Promise<{ serverNow: string; event: ScannerEventSummary }> {
    await this.assertActiveCheckerForEvent(user.id, eventId);
    const event = await this.buildEventSummary(eventId);
    return {
      serverNow: this.clock.now().toISOString(),
      event,
    };
  }

  /**
   * FR-F07-02, FR-F07-03, FR-F07-04, BR-21, TC-F07-01..TC-F07-14:
   * Validates Checker authority, QR HMAC signature, Ticket existence, Event scope,
   * and atomically applies the one-way AttendanceRecord transition under a parent
   * `SELECT id FROM tickets WHERE id = $1 FOR UPDATE` row lock so concurrent scans
   * (even when no AttendanceRecord exists yet) serialize cleanly without duplicate PK errors.
   */
  async scanTicket(
    user: SessionUser,
    eventId: string,
    rawBody: unknown,
  ): Promise<ScanResultDto> {
    await this.assertActiveCheckerForEvent(user.id, eventId);

    const parsed = validateScanInput(rawBody);
    if (!parsed.ok) {
      throw new BadRequestException({
        code: parsed.code,
        message: parsed.message,
        fieldErrors: parsed.fieldErrors,
      });
    }

    const { operation, qrPayload } = parsed.value;
    const scanId = parsed.value.scanId ?? `scan_${randomUUID()}`;
    const serverTraceId = `trc_${randomUUID()}`;

    // DT-F07-01 R2: verify HMAC-SHA256 QR signature (TC-F07-07)
    const claims = verifyF07TicketQrToken(qrPayload, this.resolveQrSecret());
    if (!claims) {
      const invalidSignatureResult: ScanResultDto = {
        scanId,
        serverTraceId,
        eventId,
        ticketId: null,
        operation,
        outcome: 'INVALID',
        reason: 'INVALID_QR_SIGNATURE',
        state: null,
        recordedAt: null,
        checkedInAt: null,
        checkedOutAt: null,
        serverNow: this.clock.now().toISOString(),
      };
      this.emitScanTraceLog(user.id, invalidSignatureResult);
      return invalidSignatureResult;
    }

    const result: ScanResultDto = await this.prisma.$transaction(
      async (tx): Promise<ScanResultDto> => {
      // Lock the parent Ticket row so two concurrent check-ins on a fresh ticket with NO
      // AttendanceRecord row yet serialize cleanly without hitting attendance_records_pkey.
      const lockedTicket = await tx.$queryRaw<{ id: string }[]>`
        SELECT id FROM tickets WHERE id = ${claims.ticketId} FOR UPDATE
      `;
      await this.txHook?.onAfterLock?.('scanTicket', claims.ticketId, tx);

      const now = this.clock.now();

      // DT-F07-01 R3: well-signed reference absent from storage (TC-F07-08)
      if (lockedTicket.length === 0) {
        return {
          scanId,
          serverTraceId,
          eventId,
          ticketId: claims.ticketId,
          operation,
          outcome: 'INVALID',
          reason: 'TICKET_NOT_FOUND',
          state: null,
          recordedAt: null,
          checkedInAt: null,
          checkedOutAt: null,
          serverNow: now.toISOString(),
        };
      }

      const ticket = await tx.ticket.findUnique({
        where: { id: claims.ticketId },
        select: {
          id: true,
          reservation: {
            select: {
              status: true,
              ticketType: { select: { eventId: true } },
            },
          },
          attendance: {
            select: {
              ticketId: true,
              checkedInAt: true,
              checkedOutAt: true,
            },
          },
        },
      });

      if (!ticket || ticket.reservation.status !== ReservationStatus.ISSUED) {
        return {
          scanId,
          serverTraceId,
          eventId,
          ticketId: claims.ticketId,
          operation,
          outcome: 'INVALID',
          reason: 'TICKET_NOT_FOUND',
          state: null,
          recordedAt: null,
          checkedInAt: null,
          checkedOutAt: null,
          serverNow: now.toISOString(),
        };
      }

      // DT-F07-01 R4: ticket belongs to another Event (TC-F07-02)
      const ticketEventId = ticket.reservation.ticketType.eventId;
      if (ticketEventId !== eventId || claims.eventId !== eventId) {
        return {
          scanId,
          serverTraceId,
          eventId,
          ticketId: ticket.id,
          operation,
          outcome: 'INVALID',
          reason: 'WRONG_EVENT',
          state: null,
          recordedAt: null,
          checkedInAt: null,
          checkedOutAt: null,
          serverNow: now.toISOString(),
        };
      }

      // DT-F07-02 R1–R6: atomic one-way transition (no time-only Event restriction per BR-21 / TC-F07-05)
      const decision = evaluateAttendanceTransition(
        operation,
        ticket.attendance,
        now,
      );

      if (decision.shouldPersist) {
        if (operation === 'CHECK_IN') {
          if (ticket.attendance === null) {
            // Standard F07 contract: create AttendanceRecord on the first valid check-in.
            await tx.attendanceRecord.create({
              data: {
                ticketId: ticket.id,
                checkedInAt: decision.nextCheckedInAt,
                checkedOutAt: null,
              },
            });
          } else {
            // Compatibility path for Setup v0 empty row fixture (e.g., tkt_issued_free).
            await tx.attendanceRecord.update({
              where: { ticketId: ticket.id },
              data: { checkedInAt: decision.nextCheckedInAt },
            });
          }
        } else {
          await tx.attendanceRecord.update({
            where: { ticketId: ticket.id },
            data: { checkedOutAt: decision.nextCheckedOutAt },
          });
        }

        // Hook for pre-commit server rollback testing (TC-F07-12)
        await this.txHook?.onAfterLock?.('beforeScanCommit', ticket.id, tx);
      }

      return {
        scanId,
        serverTraceId,
        eventId,
        ticketId: ticket.id,
        operation,
        outcome: decision.outcome,
        reason: decision.reason,
        state: decision.nextState,
        recordedAt: decision.recordedAt ? decision.recordedAt.toISOString() : null,
        checkedInAt: decision.nextCheckedInAt
          ? decision.nextCheckedInAt.toISOString()
          : null,
        checkedOutAt: decision.nextCheckedOutAt
          ? decision.nextCheckedOutAt.toISOString()
          : null,
        serverNow: now.toISOString(),
      };
    });

    this.emitScanTraceLog(user.id, result);
    return result;
  }

  /**
   * TC-F07-13: Read-only authoritative state lookup so the phone scanner can safely reconcile
   * durable server state after a lost network response before deciding whether to retry.
   */
  async reconcileTicketStatus(
    user: SessionUser,
    eventId: string,
    rawBody: unknown,
  ): Promise<ReconcileResultDto> {
    await this.assertActiveCheckerForEvent(user.id, eventId);

    const qrPayload =
      rawBody &&
      typeof rawBody === 'object' &&
      typeof (rawBody as Record<string, unknown>).qrPayload === 'string'
        ? ((rawBody as Record<string, unknown>).qrPayload as string).trim()
        : '';
    if (!qrPayload) {
      throw new BadRequestException({
        code: 'INVALID_RECONCILE_INPUT',
        message: 'Thiếu dữ liệu QR để đối soát trạng thái.',
      });
    }

    const now = this.clock.now();
    const claims = verifyF07TicketQrToken(qrPayload, this.resolveQrSecret());
    if (!claims) {
      return {
        eventId,
        ticketId: null,
        validSignature: false,
        belongsToEvent: false,
        state: null,
        checkedInAt: null,
        checkedOutAt: null,
        serverNow: now.toISOString(),
      };
    }

    const ticket = await this.prisma.ticket.findUnique({
      where: { id: claims.ticketId },
      select: {
        id: true,
        reservation: {
          select: {
            status: true,
            ticketType: { select: { eventId: true } },
          },
        },
        attendance: {
          select: { checkedInAt: true, checkedOutAt: true },
        },
      },
    });
    if (
      !ticket ||
      ticket.reservation.status !== ReservationStatus.ISSUED ||
      ticket.reservation.ticketType.eventId !== eventId ||
      claims.eventId !== eventId
    ) {
      return {
        eventId,
        ticketId: claims.ticketId,
        validSignature: true,
        belongsToEvent: false,
        state: null,
        checkedInAt: null,
        checkedOutAt: null,
        serverNow: now.toISOString(),
      };
    }

    const state = deriveAttendanceState(ticket.attendance);
    return {
      eventId,
      ticketId: ticket.id,
      validSignature: true,
      belongsToEvent: true,
      state,
      checkedInAt: ticket.attendance?.checkedInAt
        ? ticket.attendance.checkedInAt.toISOString()
        : null,
      checkedOutAt: ticket.attendance?.checkedOutAt
        ? ticket.attendance.checkedOutAt.toISOString()
        : null,
      serverNow: now.toISOString(),
    };
  }
}
