export type EventStatus =
  | "DRAFT"
  | "SUBMITTED"
  | "CHANGES_REQUESTED"
  | "APPROVED"
  | "REJECTED"
  | "PUBLISHED";

export type ReviewOutcome = "APPROVED" | "REJECTED" | "CHANGES_REQUESTED";

export type OrganisationSummary = {
  id: string;
  code: string;
  name: string;
  status?: string;
};

export type OrganiserClub = OrganisationSummary & {
  approvalUnitId: string | null;
  approvalUnit: OrganisationSummary | null;
};

export type TicketTypeSummary = {
  id: string;
  eventId: string;
  name: string;
  priceVnd: number;
  quantity: number;
  perAccountLimit: number;
  salesStart: string;
  salesEnd: string;
  availableCount: number;
};

export type UserSummary = {
  id: string;
  code: string;
  displayName: string;
};

export type ReviewDecisionItem = {
  id: string;
  decision: ReviewOutcome;
  reason: string | null;
  approverId: string;
  approver: UserSummary;
  decidedAt: string;
};

export type ReviewRoundItem = {
  id: string;
  roundNumber: number;
  submittedById: string;
  submittedBy: UserSummary;
  submittedAt: string;
  approvalUnit: OrganisationSummary;
  decision: ReviewDecisionItem | null;
};

export type PublicEventItem = {
  id: string;
  title: string;
  description: string;
  eventStart: string;
  eventEnd: string;
  location: string;
  capacity: number;
  poster: string;
  status: EventStatus;
  club: { id: string; name: string };
  ticketTypes: TicketTypeSummary[];
};

export type ProposalItem = {
  id: string;
  clubId: string;
  approvalUnitId: string;
  club: OrganisationSummary;
  approvalUnit: OrganisationSummary;
  title: string;
  description: string;
  eventStart: string;
  eventEnd: string;
  location: string;
  capacity: number;
  poster: string;
  status: EventStatus;
  createdById: string | null;
  createdBy: UserSummary | null;
  createdAt: string;
  ticketTypes: TicketTypeSummary[];
  reviewRounds: ReviewRoundItem[];
};

export type ReviewQueueItem = {
  eventId: string;
  title: string;
  eventStart: string;
  eventEnd: string;
  location: string;
  capacity: number;
  status: EventStatus;
  club: OrganisationSummary;
  approvalUnit: OrganisationSummary;
  canDecide: boolean;
  currentRound: {
    id: string;
    roundNumber: number;
    submittedAt: string;
    submittedBy: UserSummary;
  };
};

export type ReviewDetailItem = {
  id: string;
  clubId: string;
  approvalUnitId: string;
  club: OrganisationSummary;
  approvalUnit: OrganisationSummary;
  title: string;
  description: string;
  eventStart: string;
  eventEnd: string;
  location: string;
  capacity: number;
  poster: string;
  status: EventStatus;
  canDecide: boolean;
  currentPendingRound: ReviewRoundItem | null;
  ticketTypes: TicketTypeSummary[];
  reviewRounds: ReviewRoundItem[];
};

export type ReviewHistorySearchItem = {
  id: string;
  decision: ReviewOutcome;
  reason: string | null;
  decidedAt: string;
  approver: UserSummary;
  roundId: string;
  roundNumber: number;
  submittedAt: string;
  submittedBy: UserSummary;
  eventId: string;
  eventTitle: string;
  eventStatus: EventStatus;
  club: OrganisationSummary;
  approvalUnit: OrganisationSummary;
};

export type PublishResult = {
  alreadyPublished: boolean;
  transitionCommitted: boolean;
  publicUrl: string;
  event: ProposalItem;
};

export const MAX_POSTER_BYTES = 5 * 1024 * 1024;

export const EVENT_STATUS_LABELS: Record<EventStatus, string> = {
  DRAFT: "Bản nháp",
  SUBMITTED: "Chờ duyệt",
  CHANGES_REQUESTED: "Cần chỉnh sửa",
  APPROVED: "Đã duyệt",
  REJECTED: "Từ chối",
  PUBLISHED: "Đã công bố",
};

export const REVIEW_OUTCOME_LABELS: Record<ReviewOutcome, string> = {
  APPROVED: "Phê duyệt",
  REJECTED: "Từ chối",
  CHANGES_REQUESTED: "Yêu cầu chỉnh sửa",
};

export class ApiError extends Error {
  readonly status: number;
  readonly code?: string;
  readonly fieldErrors: Record<string, string>;

  constructor(
    status: number,
    message: string,
    code?: string,
    fieldErrors: Record<string, string> = {},
  ) {
    super(message);
    this.status = status;
    this.code = code;
    this.fieldErrors = fieldErrors;
  }
}

export async function fetchApiJson<T>(
  url: string,
  init?: RequestInit,
): Promise<T> {
  const response = await fetch(url, init);
  if (!response.ok) {
    let payload: {
      message?: string | string[];
      code?: string;
      errors?: Record<string, string>;
    } = {};
    try {
      payload = (await response.json()) as typeof payload;
    } catch {
      payload = {};
    }
    const message = Array.isArray(payload.message)
      ? payload.message.join("; ")
      : (payload.message ?? `Yêu cầu thất bại (${response.status}).`);
    throw new ApiError(
      response.status,
      message,
      payload.code,
      payload.errors ?? {},
    );
  }
  return (await response.json()) as T;
}

export function formatDateTimeGmt7(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  return new Intl.DateTimeFormat("vi-VN", {
    timeZone: "Asia/Ho_Chi_Minh",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  }).format(date);
}

export function formatVnd(amount: number): string {
  if (amount === 0) return "Miễn phí";
  return `${new Intl.NumberFormat("vi-VN").format(amount)} VND`;
}

const GMT7_OFFSET_MS = 7 * 3_600_000;
const LOCAL_DATETIME_RE =
  /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2})(?:\.(\d{1,3}))?)?$/;

export function toDateTimeLocalInput(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "";
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Ho_Chi_Minh",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).formatToParts(date);
  const pick = (type: Intl.DateTimeFormatPartTypes) =>
    parts.find((part) => part.type === type)?.value ?? "";
  return `${pick("year")}-${pick("month")}-${pick("day")}T${pick("hour")}:${pick("minute")}`;
}

export function fromDateTimeLocalInput(value: string): string {
  const trimmed = value.trim();
  if (!trimmed) return "";
  const match = LOCAL_DATETIME_RE.exec(trimmed);
  if (!match) return "";

  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const hour = Number(match[4]);
  const minute = Number(match[5]);
  const second = match[6] ? Number(match[6]) : 0;
  const millisecond = match[7] ? Number(match[7].padEnd(3, "0")) : 0;

  if (
    month < 1 ||
    month > 12 ||
    day < 1 ||
    day > 31 ||
    hour > 23 ||
    minute > 59 ||
    second > 59
  ) {
    return "";
  }

  const utcWall = new Date(
    Date.UTC(year, month - 1, day, hour, minute, second, millisecond),
  );
  if (
    utcWall.getUTCFullYear() !== year ||
    utcWall.getUTCMonth() !== month - 1 ||
    utcWall.getUTCDate() !== day
  ) {
    return "";
  }

  return new Date(utcWall.getTime() - GMT7_OFFSET_MS).toISOString();
}

export function readPosterFile(
  file: File,
): Promise<{ ok: true; dataUrl: string } | { ok: false; error: string }> {
  if (file.type !== "image/png" && file.type !== "image/jpeg") {
    return Promise.resolve({
      ok: false,
      error: "Poster phải là ảnh PNG hoặc JPEG hợp lệ.",
    });
  }
  if (file.size > MAX_POSTER_BYTES) {
    return Promise.resolve({
      ok: false,
      error: "Poster không được vượt quá 5 MiB (5.242.880 byte).",
    });
  }
  return new Promise((resolve) => {
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === "string") {
        resolve({ ok: true, dataUrl: reader.result });
      } else {
        resolve({ ok: false, error: "Không thể đọc tệp ảnh poster." });
      }
    };
    reader.onerror = () => {
      resolve({ ok: false, error: "Không thể đọc tệp ảnh poster." });
    };
    reader.readAsDataURL(file);
  });
}
