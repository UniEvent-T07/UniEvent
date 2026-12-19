import { fetchApiJson } from "./events-api";

export type AttendanceState = "NOT_CHECKED_IN" | "CHECKED_IN" | "CHECKED_OUT";
export type ReservationStatus = "HOLDING" | "CONFIRMED" | "ISSUED" | "EXPIRED";
export type ReservationEffectiveStatus =
  | ReservationStatus
  | "PENDING_COMMIT_EVIDENCE";
export type PaymentExceptionKind =
  | "LATE_PAYMENT"
  | "MISMATCH"
  | "EXTRA_TRANSFER"
  | "ISSUANCE_FAILURE"
  | "REPORTED_NO_IPN";
export type PaymentExceptionStatus = "OPEN" | "RESOLVED";

export type MyTicketSummary = {
  id: string;
  reservationId: string;
  issuedAt: string;
  status: "ISSUED";
  attendanceState: AttendanceState;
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
};

export type MyTicketDetail = MyTicketSummary & {
  qrToken: string;
  invoiceCode: string | null;
};

export type MyPendingReservation = {
  id: string;
  status: ReservationStatus;
  effectiveStatus: ReservationEffectiveStatus;
  isPendingCommitEvidence?: boolean;
  isRefundReleased?: boolean;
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
};

export type MyTicketsResponse = {
  serverNow: string;
  tickets: MyTicketSummary[];
  pendingReservations: MyPendingReservation[];
};

export type PaymentExceptionSummary = {
  id: string;
  kind: PaymentExceptionKind;
  status: PaymentExceptionStatus;
  reason: string | null;
  resolutionNote: string | null;
  createdAt: string;
  resolvedAt: string | null;
  reservationId: string | null;
  paymentReceiptId: string | null;
  invoiceCode: string | null;
  providerReference: string | null;
  amountVnd: number | null;
  currency: string | null;
  reconciliationStatus: string | null;
  reservationStatus: ReservationStatus | null;
  allocationRetained: boolean;
  isSelectedConfirmingReceipt: boolean;
  hasIssuedTicket: boolean;
  ticketId: string | null;
  hasExternalRefund: boolean;
  policyReviewCount: number;
  eventTitle: string | null;
  ticketTypeName: string | null;
  canRetryIssuance: boolean;
  canRecordExternalRefund: boolean;
  canResendEmail: boolean;
};

export type PaymentAnomalyEvidenceItem = {
  id: string;
  kind: string;
  status: string;
  providerReference: string | null;
  invoiceCode: string | null;
  reservationId: string | null;
  existingReceiptId: string | null;
  reason: string;
  evidence: unknown;
  createdAt: string;
};

export type PolicyReviewItem = {
  id: string;
  policyStatus: string;
  reasonCode: string;
  paymentReceiptId?: string | null;
  paymentExceptionId?: string | null;
  reservationId?: string | null;
  ticketId?: string | null;
  amountVnd: number;
  transferReference: string;
  refundedAt: string;
  reason: string;
  transferEvidence: string;
  payerNotificationEvidence: string;
  createdAt: string;
};

export type FailedEmailDispatchItem = {
  dispatchId: string;
  ticketId: string;
  reservationId: string;
  invoiceCode: string | null;
  eventTitle: string;
  ticketTypeName: string;
  recipientEmail: string;
  errorCode: string | null;
  initiatedAt: string;
};

export type PaymentExceptionsListResponse = {
  exceptions: PaymentExceptionSummary[];
  anomalyEvidences: PaymentAnomalyEvidenceItem[];
  policyReviews: PolicyReviewItem[];
  failedEmailDispatches?: FailedEmailDispatchItem[];
};

export type PaymentExceptionDetail = PaymentExceptionSummary & {
  evidence: unknown;
  receipt: {
    id: string;
    providerReference: string;
    invoiceCode: string | null;
    amountVnd: number | null;
    currency: string | null;
    reconciliationStatus: string | null;
    receivedAt: string;
    evidence: unknown;
  } | null;
  reservation: {
    id: string;
    status: ReservationStatus;
    priceVnd: number;
    invoiceCode: string | null;
    expiresAt: string | null;
    confirmingPaymentReceiptId: string | null;
    allocationRetained: boolean;
    attendee: { id: string; displayName: string; email: string };
    event: { id: string; title: string };
    ticketType: { id: string; name: string; priceVnd: number };
    ticket: {
      id: string;
      issuedAt: string;
      checkedInAt: string | null;
      checkedOutAt: string | null;
      emailDispatches: {
        id: string;
        status: string;
        triggeredBy: string;
        initiatedAt: string;
        errorCode: string | null;
      }[];
    } | null;
  } | null;
  externalRefund: {
    id: string;
    paymentReceiptId: string;
    recordedById: string;
    transferReference: string;
    amountVnd: number;
    refundedAt: string;
    reason: string;
    transferEvidence: string;
    payerNotificationEvidence: string;
  } | null;
  policyReviews: PolicyReviewItem[];
  auditEntries: {
    id: string;
    actorId: string;
    action: string;
    targetType: string;
    targetId: string;
    result: string;
    occurredAt: string;
  }[];
};

export type ExternalRefundPayload = {
  amountVnd: number;
  transferReference: string;
  refundedAt: string;
  reason: string;
  transferEvidence: string;
  payerNotificationEvidence: string;
  isSplitTransfer?: boolean;
};

export const EXCEPTION_KIND_LABELS: Record<PaymentExceptionKind, string> = {
  LATE_PAYMENT: "Thanh toán trễ hạn",
  MISMATCH: "Sai khớp / Chưa khớp đơn",
  EXTRA_TRANSFER: "Khoản chuyển thêm",
  ISSUANCE_FAILURE: "Lỗi phát hành vé",
  REPORTED_NO_IPN: "Báo đã trả nhưng thiếu IPN",
};

export const EXCEPTION_STATUS_LABELS: Record<PaymentExceptionStatus, string> = {
  OPEN: "Chờ xử lý",
  RESOLVED: "Đã xử lý",
};

export const RESERVATION_STATUS_LABELS: Record<
  ReservationEffectiveStatus,
  string
> = {
  HOLDING: "Đang giữ suất",
  CONFIRMED: "Đã xác nhận, chờ phát vé",
  ISSUED: "Đã phát vé",
  EXPIRED: "Đã hết hạn",
  PENDING_COMMIT_EVIDENCE: "Chờ đối soát thanh toán (BR-20)",
};

export const ATTENDANCE_LABELS: Record<AttendanceState, string> = {
  NOT_CHECKED_IN: "Chưa check-in",
  CHECKED_IN: "Đã check-in",
  CHECKED_OUT: "Đã check-out",
};

export function fetchMyTickets(signal?: AbortSignal) {
  return fetchApiJson<MyTicketsResponse>("/api/my-tickets", {
    cache: "no-store",
    signal,
  });
}

export function fetchMyTicketDetail(ticketId: string, signal?: AbortSignal) {
  return fetchApiJson<MyTicketDetail>(
    `/api/my-tickets/${encodeURIComponent(ticketId)}`,
    {
      cache: "no-store",
      signal,
    },
  );
}

export function reportPaymentWithoutIpn(
  reservationId: string,
  payload: { note?: string; evidenceReference?: string; returnStatus?: string },
) {
  return fetchApiJson<{
    exceptionId: string;
    reservationId: string;
    status: PaymentExceptionStatus;
    kind: PaymentExceptionKind;
    alreadyReported: boolean;
  }>(
    `/api/my-tickets/reservations/${encodeURIComponent(reservationId)}/report-payment`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    },
  );
}

export function fetchPaymentExceptions(
  filters: {
    status?: string;
    kind?: string;
    providerReference?: string;
    invoiceCode?: string;
  } = {},
  signal?: AbortSignal,
) {
  const params = new URLSearchParams();
  if (filters.status) params.set("status", filters.status);
  if (filters.kind) params.set("kind", filters.kind);
  if (filters.providerReference?.trim()) {
    params.set("providerReference", filters.providerReference.trim());
  }
  if (filters.invoiceCode?.trim()) {
    params.set("invoiceCode", filters.invoiceCode.trim());
  }
  const qs = params.toString();
  return fetchApiJson<PaymentExceptionsListResponse>(
    `/api/payment-exceptions${qs ? `?${qs}` : ""}`,
    {
      cache: "no-store",
      signal,
    },
  );
}

export function fetchPaymentExceptionDetail(id: string, signal?: AbortSignal) {
  return fetchApiJson<PaymentExceptionDetail>(
    `/api/payment-exceptions/${encodeURIComponent(id)}`,
    {
      cache: "no-store",
      signal,
    },
  );
}

export function retryTicketIssuance(exceptionId: string) {
  return fetchApiJson<{
    status: string;
    exceptionId: string;
    ticket: { id: string; issuedAt: string; qrToken: string } | null;
    emailDispatch?: { initiatedAt: string; accepted: boolean; errorCode?: string | null };
  }>(`/api/payment-exceptions/${encodeURIComponent(exceptionId)}/retry-issuance`, {
    method: "POST",
  });
}

export function resendTicketEmail(exceptionId: string) {
  return fetchApiJson<{
    ticketId: string;
    reservationId: string;
    recipientEmail: string;
    initiatedAt: string;
    accepted: boolean;
    errorCode: string | null;
  }>(`/api/payment-exceptions/${encodeURIComponent(exceptionId)}/resend-email`, {
    method: "POST",
  });
}

export function resendTicketEmailByTicketId(ticketId: string) {
  return fetchApiJson<{
    ticketId: string;
    reservationId: string;
    recipientEmail: string;
    initiatedAt: string;
    accepted: boolean;
    errorCode: string | null;
  }>(
    `/api/payment-exceptions/tickets/${encodeURIComponent(ticketId)}/resend-email`,
    {
      method: "POST",
    },
  );
}

export function recordIssuedTicketPolicyReview(
  ticketId: string,
  payload: ExternalRefundPayload,
) {
  return fetchApiJson<{
    id: string;
    policyStatus: string;
    reasonCode: string;
    ticketId: string;
    reservationId: string;
    paymentReceiptId: string | null;
    createdAt: string;
  }>(
    `/api/payment-exceptions/tickets/${encodeURIComponent(ticketId)}/policy-review`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    },
  );
}

export function recordExternalRefund(
  exceptionId: string,
  payload: ExternalRefundPayload,
) {
  return fetchApiJson<{
    exceptionId: string;
    status: PaymentExceptionStatus;
    externalRefundId: string;
    paymentReceiptId: string;
    amountVnd: number;
    transferReference: string;
    allocationReleased: boolean;
    reservationStatus: ReservationStatus | null;
    auditId: string;
  }>(`/api/payment-exceptions/${encodeURIComponent(exceptionId)}/refund`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
}
