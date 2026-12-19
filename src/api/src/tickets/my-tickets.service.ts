import { createHash } from 'node:crypto';
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Inject,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import {
  PaymentExceptionKind,
  PaymentExceptionStatus,
  ReservationStatus,
} from '../../generated/prisma/client.js';
import type { SessionRequest } from '../auth/session.service.js';
import { ClockService } from '../events/clock.service.js';
import { PrismaService } from '../prisma.service.js';
import {
  isReservationPendingCommitEvidence,
  isReservationRefundReleased,
} from '../payments/br20-commit-evidence.policy.js';
import { TicketQrService } from './ticket-qr.service.js';

type SessionUser = NonNullable<SessionRequest['sessionUser']>;

export interface MyTicketSummaryDto {
  id: string;
  reservationId: string;
  issuedAt: string;
  status: 'ISSUED';
  attendanceState: 'NOT_CHECKED_IN' | 'CHECKED_IN' | 'CHECKED_OUT';
  checkedInAt: string | null;
  checkedOutAt: string | null;
  priceVnd: number;
  event: {
    id: string;
    title: string;
    eventStart: string;
    eventEnd: string;
    location: string;
    clubName: string;
    clubStatus: string;
  };
  ticketType: {
    id: string;
    name: string;
    priceVnd: number;
  };
  latestEmailDispatch: {
    status: string;
    initiatedAt: string;
  } | null;
}

export interface MyTicketDetailDto extends MyTicketSummaryDto {
  qrToken: string;
  invoiceCode: string | null;
}

export interface MyPendingReservationDto {
  id: string;
  status: ReservationStatus;
  effectiveStatus: ReservationStatus | 'PENDING_COMMIT_EVIDENCE';
  isPendingCommitEvidence: boolean;
  isRefundReleased: boolean;
  priceVnd: number;
  invoiceCode: string | null;
  createdAt: string;
  expiresAt: string | null;
  hasAllocation: boolean;
  hasOpenException: boolean;
  hasReportedPayment: boolean;
  event: {
    id: string;
    title: string;
    eventStart: string;
    location: string;
  };
  ticketType: {
    id: string;
    name: string;
  };
}

function deriveAttendanceState(
  attendance: { checkedInAt: Date | null; checkedOutAt: Date | null } | null,
): 'NOT_CHECKED_IN' | 'CHECKED_IN' | 'CHECKED_OUT' {
  if (!attendance?.checkedInAt) return 'NOT_CHECKED_IN';
  if (attendance.checkedOutAt) return 'CHECKED_OUT';
  return 'CHECKED_IN';
}

@Injectable()
export class MyTicketsService {
  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(ClockService) private readonly clock: ClockService,
    @Inject(TicketQrService) private readonly qr: TicketQrService,
  ) {}

  async listMyTickets(user: SessionUser): Promise<{
    serverNow: string;
    tickets: MyTicketSummaryDto[];
    pendingReservations: MyPendingReservationDto[];
  }> {
    const now = this.clock.now();
    const reservations = await this.prisma.reservation.findMany({
      where: { attendeeId: user.id },
      orderBy: { createdAt: 'desc' },
      include: {
        allocation: { select: { id: true } },
        confirmingPaymentReceipt: {
          select: {
            evidence: true,
            externalRefund: { select: { id: true } },
          },
        },
        paymentExceptions: {
          where: { status: PaymentExceptionStatus.OPEN },
          select: { id: true, kind: true, dedupKey: true, evidence: true },
        },
        ticket: {
          include: {
            attendance: true,
            emailDispatches: {
              orderBy: [{ initiatedAt: 'desc' }, { id: 'desc' }],
              take: 1,
              select: { status: true, initiatedAt: true },
            },
          },
        },
        ticketType: {
          select: {
            id: true,
            name: true,
            priceVnd: true,
            event: {
              select: {
                id: true,
                title: true,
                eventStart: true,
                eventEnd: true,
                location: true,
                club: { select: { name: true, status: true } },
              },
            },
          },
        },
      },
    });

    const tickets: MyTicketSummaryDto[] = [];
    const pendingReservations: MyPendingReservationDto[] = [];

    for (const res of reservations) {
      const event = res.ticketType.event;
      if (res.status === ReservationStatus.ISSUED && res.ticket) {
        const latest = res.ticket.emailDispatches[0] ?? null;
        tickets.push({
          id: res.ticket.id,
          reservationId: res.id,
          issuedAt: res.ticket.issuedAt.toISOString(),
          status: 'ISSUED',
          attendanceState: deriveAttendanceState(res.ticket.attendance),
          checkedInAt: res.ticket.attendance?.checkedInAt?.toISOString() ?? null,
          checkedOutAt:
            res.ticket.attendance?.checkedOutAt?.toISOString() ?? null,
          priceVnd: res.priceVnd,
          event: {
            id: event.id,
            title: event.title,
            eventStart: event.eventStart.toISOString(),
            eventEnd: event.eventEnd.toISOString(),
            location: event.location,
            clubName: event.club.name,
            clubStatus: event.club.status,
          },
          ticketType: {
            id: res.ticketType.id,
            name: res.ticketType.name,
            priceVnd: res.ticketType.priceVnd,
          },
          latestEmailDispatch: latest
            ? {
                status: latest.status,
                initiatedAt: latest.initiatedAt.toISOString(),
              }
            : null,
        });
      } else {
        const hasAllocation = res.allocation !== null;
        const isRefundReleased = isReservationRefundReleased({
          status: res.status,
          priceVnd: res.priceVnd,
          hasAllocation,
          hasTicket: Boolean(res.ticket),
          confirmingPaymentReceipt: res.confirmingPaymentReceipt,
        });
        const isPendingCommitEvidence = isReservationPendingCommitEvidence({
          status: res.status,
          priceVnd: res.priceVnd,
          hasAllocation,
          hasTicket: Boolean(res.ticket),
          confirmingPaymentReceipt: res.confirmingPaymentReceipt,
          paymentExceptions: res.paymentExceptions,
        });
        const isExpiredNow =
          res.status === ReservationStatus.HOLDING &&
          res.expiresAt !== null &&
          res.expiresAt.getTime() <= now.getTime();
        pendingReservations.push({
          id: res.id,
          status: res.status,
          effectiveStatus: isPendingCommitEvidence
            ? 'PENDING_COMMIT_EVIDENCE'
            : isExpiredNow
              ? ReservationStatus.EXPIRED
              : res.status,
          isPendingCommitEvidence,
          isRefundReleased,
          priceVnd: res.priceVnd,
          invoiceCode: res.invoiceCode,
          createdAt: res.createdAt.toISOString(),
          expiresAt: res.expiresAt?.toISOString() ?? null,
          hasAllocation,
          hasOpenException: res.paymentExceptions.length > 0,
          hasReportedPayment: res.paymentExceptions.some(
            (ex) => ex.kind === PaymentExceptionKind.REPORTED_NO_IPN,
          ),
          event: {
            id: event.id,
            title: event.title,
            eventStart: event.eventStart.toISOString(),
            location: event.location,
          },
          ticketType: {
            id: res.ticketType.id,
            name: res.ticketType.name,
          },
        });
      }
    }

    return {
      serverNow: now.toISOString(),
      tickets,
      pendingReservations,
    };
  }

  /**
   * FR-F06-04, TC-F06-12: Only the owning Attendee can view an issued Ticket and its signed QR.
   * Remains accessible even after the organising Club/Organisation is deactivated.
   */
  async getMyTicket(
    user: SessionUser,
    ticketId: string,
  ): Promise<MyTicketDetailDto> {
    const ticket = await this.prisma.ticket.findUnique({
      where: { id: ticketId },
      include: {
        attendance: true,
        emailDispatches: {
          orderBy: [{ initiatedAt: 'desc' }, { id: 'desc' }],
          take: 1,
          select: { status: true, initiatedAt: true },
        },
        reservation: {
          include: {
            ticketType: {
              select: {
                id: true,
                name: true,
                priceVnd: true,
                event: {
                  select: {
                    id: true,
                    title: true,
                    eventStart: true,
                    eventEnd: true,
                    location: true,
                    club: { select: { name: true, status: true } },
                  },
                },
              },
            },
          },
        },
      },
    });

    if (!ticket) {
      throw new NotFoundException({
        code: 'TICKET_NOT_FOUND',
        message: 'Không tìm thấy vé đã phát.',
      });
    }

    if (ticket.reservation.attendeeId !== user.id) {
      throw new ForbiddenException({
        code: 'TICKET_FORBIDDEN',
        message: 'Bạn không có quyền xem vé này.',
      });
    }

    if (ticket.reservation.status !== ReservationStatus.ISSUED) {
      throw new ConflictException({
        code: 'TICKET_NOT_ISSUED',
        message: 'Đơn đặt vé chưa ở trạng thái đã phát vé.',
      });
    }

    const event = ticket.reservation.ticketType.event;
    const latest = ticket.emailDispatches[0] ?? null;

    return {
      id: ticket.id,
      reservationId: ticket.reservationId,
      issuedAt: ticket.issuedAt.toISOString(),
      status: 'ISSUED',
      attendanceState: deriveAttendanceState(ticket.attendance),
      checkedInAt: ticket.attendance?.checkedInAt?.toISOString() ?? null,
      checkedOutAt: ticket.attendance?.checkedOutAt?.toISOString() ?? null,
      priceVnd: ticket.reservation.priceVnd,
      invoiceCode: ticket.reservation.invoiceCode,
      qrToken: this.qr.sign(ticket.id, event.id),
      event: {
        id: event.id,
        title: event.title,
        eventStart: event.eventStart.toISOString(),
        eventEnd: event.eventEnd.toISOString(),
        location: event.location,
        clubName: event.club.name,
        clubStatus: event.club.status,
      },
      ticketType: {
        id: ticket.reservation.ticketType.id,
        name: ticket.reservation.ticketType.name,
        priceVnd: ticket.reservation.ticketType.priceVnd,
      },
      latestEmailDispatch: latest
        ? {
            status: latest.status,
            initiatedAt: latest.initiatedAt.toISOString(),
          }
        : null,
    };
  }

  /**
   * FR-F06-05, AC-F06-05.3, TC-F06-13: Owning Attendee reports a payment when no authenticated IPN arrived.
   * Never creates a PaymentReceipt, Confirming Receipt link, or Ticket; stores an OPEN REPORTED_NO_IPN exception for Admin review.
   */
  async reportPaymentWithoutIpn(
    user: SessionUser,
    reservationId: string,
    rawBody: unknown,
  ): Promise<{
    exceptionId: string;
    reservationId: string;
    status: PaymentExceptionStatus;
    kind: PaymentExceptionKind;
    alreadyReported: boolean;
  }> {
    const body =
      rawBody && typeof rawBody === 'object' && !Array.isArray(rawBody)
        ? (rawBody as Record<string, unknown>)
        : {};
    const note =
      typeof body.note === 'string' ? body.note.trim().slice(0, 500) : '';
    const evidenceReference =
      typeof body.evidenceReference === 'string'
        ? body.evidenceReference.trim().slice(0, 300)
        : '';
    const returnStatus =
      typeof body.returnStatus === 'string'
        ? body.returnStatus.trim().slice(0, 64)
        : '';

    if (!note && !evidenceReference && !returnStatus) {
      throw new BadRequestException({
        code: 'REPORT_EVIDENCE_REQUIRED',
        message:
          'Vui lòng cung cấp ghi chú, mã tham chiếu ảnh/chứng từ hoặc trạng thái quay về để đối soát.',
      });
    }

    const reservation = await this.prisma.reservation.findUnique({
      where: { id: reservationId },
      select: {
        id: true,
        attendeeId: true,
        status: true,
        priceVnd: true,
        invoiceCode: true,
        confirmingPaymentReceiptId: true,
      },
    });
    if (!reservation) {
      throw new NotFoundException({
        code: 'RESERVATION_NOT_FOUND',
        message: 'Không tìm thấy đơn đặt vé.',
      });
    }
    if (reservation.attendeeId !== user.id) {
      throw new ForbiddenException({
        code: 'RESERVATION_FORBIDDEN',
        message: 'Bạn không có quyền báo cáo thanh toán cho đơn này.',
      });
    }
    if (reservation.priceVnd <= 0) {
      throw new ConflictException({
        code: 'FREE_RESERVATION_REPORT_INVALID',
        message: 'Đơn vé miễn phí không áp dụng báo cáo chuyển khoản.',
      });
    }
    if (
      reservation.status === ReservationStatus.ISSUED ||
      reservation.confirmingPaymentReceiptId !== null
    ) {
      throw new ConflictException({
        code: 'RESERVATION_ALREADY_CONFIRMED',
        message: 'Đơn đặt vé này đã có biên nhận xác nhận từ hệ thống.',
      });
    }

    const existing = await this.prisma.paymentException.findFirst({
      where: {
        reservationId: reservation.id,
        kind: PaymentExceptionKind.REPORTED_NO_IPN,
        status: PaymentExceptionStatus.OPEN,
      },
      select: { id: true, status: true, kind: true },
    });
    if (existing) {
      return {
        exceptionId: existing.id,
        reservationId: reservation.id,
        status: existing.status,
        kind: existing.kind,
        alreadyReported: true,
      };
    }

    const fingerprint = createHash('sha256')
      .update(
        JSON.stringify({
          reservationId: reservation.id,
          kind: 'REPORTED_NO_IPN',
          note,
          evidenceReference,
          returnStatus,
        }),
      )
      .digest('hex');

    const created = await this.prisma.paymentException.create({
      data: {
        reservationId: reservation.id,
        paymentReceiptId: null,
        kind: PaymentExceptionKind.REPORTED_NO_IPN,
        status: PaymentExceptionStatus.OPEN,
        dedupKey: `reported:${reservation.id}:${fingerprint.slice(0, 24)}`,
        reason:
          'Người tham dự báo đã thanh toán nhưng chưa có thông báo IPN được xác thực từ SePay.',
        evidence: {
          reportedByUserId: user.id,
          reportedAt: this.clock.now().toISOString(),
          invoiceCode: reservation.invoiceCode,
          note: note || null,
          evidenceReference: evidenceReference || null,
          returnStatus: returnStatus || null,
          credibleServerSettlement: false,
        },
      },
      select: { id: true, status: true, kind: true },
    });

    return {
      exceptionId: created.id,
      reservationId: reservation.id,
      status: created.status,
      kind: created.kind,
      alreadyReported: false,
    };
  }
}
