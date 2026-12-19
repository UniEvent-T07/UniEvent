export type AttendanceOperation = "CHECK_IN" | "CHECK_OUT";
export type AttendanceState = "NOT_CHECKED_IN" | "CHECKED_IN" | "CHECKED_OUT";
export type ScanOutcome = "VALID" | "ALREADY_USED" | "INVALID";
export type ScanNetworkOutcome = "OK" | "NETWORK_ERROR" | "SERVER_ERROR";

export type ScanReason =
  | "CHECKED_IN_OK"
  | "CHECKED_OUT_OK"
  | "ALREADY_CHECKED_IN"
  | "ALREADY_CHECKED_OUT"
  | "REENTRY_NOT_ALLOWED"
  | "NOT_CHECKED_IN_YET"
  | "INVALID_QR_SIGNATURE"
  | "TICKET_NOT_FOUND"
  | "WRONG_EVENT";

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

export interface AssignedScannerEventsResponse {
  serverNow: string;
  events: ScannerEventSummary[];
}

export interface ScannerEventDetailResponse {
  serverNow: string;
  event: ScannerEventSummary;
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

export interface ScanEvidenceRecord {
  scanId: string;
  serverTraceId: string | null;
  eventId: string;
  ticketId: string | null;
  operation: AttendanceOperation;
  displayedOperation: string | null;
  outcome: ScanOutcome | null;
  displayedOutcome: string | null;
  reason: ScanReason | null;
  state: AttendanceState | null;
  recordedAt: string | null;
  recordedTimeDisplayed: string | null;
  checkedInAt: string | null;
  checkedOutAt: string | null;
  t0Ms: number;
  t1Ms: number | null;
  elapsedMsRaw: number | null;
  t0Iso: string;
  t1Iso: string | null;
  networkOutcome: ScanNetworkOutcome;
  errorMessage: string | null;
}

export class AttendanceApiError extends Error {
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
    this.status = status;
    this.code = code;
    this.fieldErrors = fieldErrors;
  }
}

export function formatAttendanceForbiddenMessage(
  error: AttendanceApiError,
  context: "events" | "event" | "scan" | "reconcile",
): string {
  const raw = error.message.trim();
  if (error.status === 401) {
    return "Phiên đăng nhập đã hết hạn. Vui lòng đăng nhập lại bằng tài khoản Người soát vé.";
  }
  const isGenericGuardMessage =
    raw.length === 0 || /^forbidden$/i.test(raw) || /^forbidden resource$/i.test(raw);
  if (error.status === 403 && isGenericGuardMessage) {
    if (context === "events") {
      return "Tài khoản hiện tại không có quyền Người soát vé (Checker) hoặc phiên không hợp lệ.";
    }
    return "Bạn không có quyền soát vé hiện hành cho sự kiện này. Vui lòng chọn lại sự kiện được giao.";
  }
  return raw || "Bạn không có quyền thực hiện thao tác này.";
}

async function parseError(response: Response): Promise<AttendanceApiError> {
  try {
    const body = (await response.json()) as {
      message?: string | string[];
      code?: string;
      fieldErrors?: Record<string, string>;
    };
    const msg = Array.isArray(body.message)
      ? body.message.join("; ")
      : (body.message ?? `Yêu cầu thất bại với mã trạng thái ${response.status}.`);
    return new AttendanceApiError(response.status, msg, body.code, body.fieldErrors);
  } catch {
    return new AttendanceApiError(
      response.status,
      `Yêu cầu thất bại với mã trạng thái ${response.status}.`,
    );
  }
}

export async function listAssignedScannerEvents(
  signal?: AbortSignal,
): Promise<AssignedScannerEventsResponse> {
  const response = await fetch("/api/attendance/events", {
    cache: "no-store",
    credentials: "include",
    signal,
  });
  if (!response.ok) {
    throw await parseError(response);
  }
  return (await response.json()) as AssignedScannerEventsResponse;
}

export async function fetchScannerEvent(
  eventId: string,
  signal?: AbortSignal,
): Promise<ScannerEventDetailResponse> {
  const response = await fetch(
    `/api/attendance/events/${encodeURIComponent(eventId)}`,
    {
      cache: "no-store",
      credentials: "include",
      signal,
    },
  );
  if (!response.ok) {
    throw await parseError(response);
  }
  return (await response.json()) as ScannerEventDetailResponse;
}

export async function submitTicketScan(
  eventId: string,
  payload: {
    operation: AttendanceOperation;
    qrPayload: string;
    scanId: string;
  },
): Promise<ScanResultDto> {
  const response = await fetch(
    `/api/attendance/events/${encodeURIComponent(eventId)}/scan`,
    {
      method: "POST",
      credentials: "include",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    },
  );
  if (!response.ok) {
    throw await parseError(response);
  }
  return (await response.json()) as ScanResultDto;
}

export async function reconcileTicketScan(
  eventId: string,
  qrPayload: string,
): Promise<ReconcileResultDto> {
  const response = await fetch(
    `/api/attendance/events/${encodeURIComponent(eventId)}/reconcile`,
    {
      method: "POST",
      credentials: "include",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ qrPayload }),
    },
  );
  if (!response.ok) {
    throw await parseError(response);
  }
  return (await response.json()) as ReconcileResultDto;
}

export function formatVietnamTimestamp(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) {
    return iso;
  }
  return new Intl.DateTimeFormat("vi-VN", {
    timeZone: "Asia/Ho_Chi_Minh",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hour12: false,
  }).format(date);
}

/**
 * Formats an ISO-8601 instant into an explicit `+07:00` ISO-8601 timestamp
 * (`YYYY-MM-DDTHH:mm:ss.SSS+07:00`) compatible with `scripts/score-f07-nfr01.mjs`.
 */
export function formatVietnamIsoOffset(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) {
    return iso;
  }
  const shifted = new Date(date.getTime() + 7 * 60 * 60 * 1000);
  return `${shifted.toISOString().slice(0, 23)}+07:00`;
}

export const operationLabels: Record<AttendanceOperation, string> = {
  CHECK_IN: "Check-in",
  CHECK_OUT: "Check-out",
};

export const outcomeLabels: Record<ScanOutcome, string> = {
  VALID: "Hợp lệ",
  ALREADY_USED: "Đã dùng",
  INVALID: "Không hợp lệ",
};

export const attendanceStateLabels: Record<AttendanceState, string> = {
  NOT_CHECKED_IN: "Chưa check-in",
  CHECKED_IN: "Đã check-in",
  CHECKED_OUT: "Đã check-out",
};

export const scanReasonMessages: Record<ScanReason, string> = {
  CHECKED_IN_OK: "Đã ghi nhận check-in thành công.",
  CHECKED_OUT_OK: "Đã ghi nhận check-out thành công.",
  ALREADY_CHECKED_IN: "Vé này đã được check-in trước đó.",
  ALREADY_CHECKED_OUT: "Vé này đã được check-out trước đó.",
  REENTRY_NOT_ALLOWED: "Vé đã check-out và không hỗ trợ vào lại (no re-entry).",
  NOT_CHECKED_IN_YET: "Không thể check-out vì vé chưa được check-in.",
  INVALID_QR_SIGNATURE: "Mã QR không đúng định dạng hoặc chữ ký không hợp lệ.",
  TICKET_NOT_FOUND: "Không tìm thấy vé tương ứng trong hệ thống.",
  WRONG_EVENT: "Vé này thuộc sự kiện khác, không thuộc sự kiện đang soát.",
};
