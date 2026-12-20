export type ReservationStatus =
  | "HOLDING"
  | "CONFIRMED"
  | "ISSUED"
  | "EXPIRED"
  | "PENDING_COMMIT_EVIDENCE";

export interface ReservationDetail {
  id: string;
  attendeeId: string;
  ticketTypeId: string;
  requestCode: string;
  status: ReservationStatus;
  persistedStatus: Exclude<ReservationStatus, "PENDING_COMMIT_EVIDENCE">;
  priceVnd: number;
  invoiceCode: string | null;
  createdAt: string;
  expiresAt: string | null;
  serverNow: string;
  remainingSeconds: number;
  canCheckout: boolean;
  isRefundReleased: boolean;
  isPendingCommitEvidence?: boolean;
  hasAllocation: boolean;
  hasOpenPaymentException: boolean;
  event: {
    id: string;
    title: string;
    eventStart: string;
    eventEnd: string;
    location: string;
    clubName: string;
  };
  ticketType: {
    id: string;
    name: string;
    priceVnd: number;
    salesStart: string;
    salesEnd: string;
  };
  ticket: {
    id: string;
    issuedAt: string;
    qrToken: string;
  } | null;
}

export interface CreateReservationResponse {
  created: boolean;
  reservation: ReservationDetail;
}

export interface PreparedCheckout {
  provider: "SEPAY";
  mode: "LIVE" | "MOCK";
  paymentMethod: "BANK_TRANSFER";
  currency: "VND";
  invoiceCode: string;
  amountVnd: number;
  checkoutUrl: string;
  qrPayload: string | null;
  bankTransferNote: string;
  signedFields: Record<string, string>;
  returnUrls: {
    success: string;
    cancel: string;
    error: string;
  };
  preparedAt: string;
}

export interface PrepareCheckoutResponse {
  reservation: ReservationDetail;
  checkout: PreparedCheckout;
}

export class ReservationApiError extends Error {
  readonly status: number;
  readonly code?: string;
  readonly fieldErrors?: Record<string, string>;

  constructor(
    status: number,
    message: string,
    code?: string,
    fieldErrors?: Record<string, string>,
  ) {
    super(message);
    this.name = "ReservationApiError";
    this.status = status;
    this.code = code;
    this.fieldErrors = fieldErrors;
  }
}

export const reservationStatusLabels: Record<ReservationStatus, string> = {
  HOLDING: "Đang giữ chỗ (chờ thanh toán)",
  CONFIRMED: "Đã xác nhận thanh toán",
  ISSUED: "Đã phát hành vé",
  EXPIRED: "Đã hết hạn giữ chỗ",
  PENDING_COMMIT_EVIDENCE: "Chờ đối soát thanh toán (BR-20)",
};

export function formatCountdown(totalSeconds: number): string {
  const safe = Math.max(0, Math.floor(totalSeconds));
  const mins = Math.floor(safe / 60);
  const secs = safe % 60;
  return `${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")}`;
}

async function parseResponse<T>(response: Response): Promise<T> {
  const text = await response.text();
  let body: unknown = null;
  if (text) {
    try {
      body = JSON.parse(text);
    } catch {
      body = null;
    }
  }

  if (!response.ok) {
    const err =
      body && typeof body === "object"
        ? (body as {
            code?: string;
            message?: string | string[];
            fieldErrors?: Record<string, string>;
          })
        : null;
    const message = Array.isArray(err?.message)
      ? err.message.join("; ")
      : typeof err?.message === "string"
        ? err.message
        : `Yêu cầu thất bại (HTTP ${response.status}).`;
    throw new ReservationApiError(
      response.status,
      message,
      err?.code,
      err?.fieldErrors,
    );
  }

  return body as T;
}

export async function createReservation(input: {
  ticketTypeId: string;
  quantity: 1;
  requestCode: string;
}): Promise<CreateReservationResponse> {
  const response = await fetch("/api/reservations", {
    method: "POST",
    credentials: "include",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(input),
  });
  return parseResponse<CreateReservationResponse>(response);
}

export async function fetchReservation(
  reservationId: string,
  signal?: AbortSignal,
): Promise<ReservationDetail> {
  const response = await fetch(
    `/api/reservations/${encodeURIComponent(reservationId)}`,
    {
      cache: "no-store",
      credentials: "include",
      signal,
    },
  );
  return parseResponse<ReservationDetail>(response);
}

export async function prepareReservationCheckout(
  reservationId: string,
): Promise<PrepareCheckoutResponse> {
  const response = await fetch(
    `/api/reservations/${encodeURIComponent(reservationId)}/checkout`,
    {
      method: "POST",
      credentials: "include",
      headers: { "Content-Type": "application/json" },
    },
  );
  return parseResponse<PrepareCheckoutResponse>(response);
}
