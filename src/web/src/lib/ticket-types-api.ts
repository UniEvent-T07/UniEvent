export type TicketSalesState = "UPCOMING" | "ON_SALE" | "SOLD_OUT" | "ENDED";

export interface PublicTicketTypeItem {
  id: string;
  eventId: string;
  name: string;
  priceVnd: number;
  quantity: number;
  perAccountLimit: number;
  salesStart: string;
  salesEnd: string;
  availableCount: number;
  salesState: TicketSalesState;
}

export interface OrganiserTicketTypeItem extends PublicTicketTypeItem {
  heldCount: number;
  confirmedUnissuedCount: number;
  issuedCount: number;
}

export interface PublicEventTicketTypesResponse {
  serverTime: string;
  event: {
    id: string;
    title: string;
    description: string;
    eventStart: string;
    eventEnd: string;
    location: string;
    capacity: number;
    poster: string;
    status: string;
    club: { id: string; name: string };
  };
  ticketTypes: PublicTicketTypeItem[];
}

export interface OrganiserEventTicketTypesResponse {
  serverTime: string;
  event: {
    id: string;
    clubId: string;
    title: string;
    eventStart: string;
    eventEnd: string;
    location: string;
    capacity: number;
    status: string;
    club: { id: string; name: string };
  };
  allocatedQuantity: number;
  remainingCapacity: number;
  configurationLocked: boolean;
  earliestSalesStart: string | null;
  publishReadiness: { ready: boolean; reasons: string[] };
  ticketTypes: OrganiserTicketTypeItem[];
}

export interface TicketTypeMutationInput {
  name: string;
  priceVnd: number;
  quantity: number;
  perAccountLimit: number;
  salesStart: string;
  salesEnd: string;
}

export class TicketTypeApiError extends Error {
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

async function parseError(response: Response): Promise<TicketTypeApiError> {
  try {
    const body = (await response.json()) as {
      message?: string | string[];
      code?: string;
      fieldErrors?: Record<string, string>;
    };
    const msg = Array.isArray(body.message)
      ? body.message.join("; ")
      : (body.message ?? `Request failed with status ${response.status}.`);
    return new TicketTypeApiError(response.status, msg, body.code, body.fieldErrors);
  } catch {
    return new TicketTypeApiError(
      response.status,
      `Request failed with status ${response.status}.`,
    );
  }
}

export async function fetchPublicEventTicketTypes(
  eventId: string,
  signal?: AbortSignal,
): Promise<PublicEventTicketTypesResponse> {
  const response = await fetch(
    `/api/events/${encodeURIComponent(eventId)}/ticket-types`,
    { cache: "no-store", signal },
  );
  if (!response.ok) {
    throw await parseError(response);
  }
  return (await response.json()) as PublicEventTicketTypesResponse;
}

export async function fetchOrganiserEventTicketTypes(
  eventId: string,
  signal?: AbortSignal,
): Promise<OrganiserEventTicketTypesResponse> {
  const response = await fetch(
    `/api/organiser/events/${encodeURIComponent(eventId)}/ticket-types`,
    { cache: "no-store", signal },
  );
  if (!response.ok) {
    throw await parseError(response);
  }
  return (await response.json()) as OrganiserEventTicketTypesResponse;
}

export async function createOrganiserTicketType(
  eventId: string,
  payload: TicketTypeMutationInput,
): Promise<void> {
  const response = await fetch(
    `/api/organiser/events/${encodeURIComponent(eventId)}/ticket-types`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    },
  );
  if (!response.ok) {
    throw await parseError(response);
  }
}

export async function updateOrganiserTicketType(
  eventId: string,
  ticketTypeId: string,
  payload: TicketTypeMutationInput,
): Promise<void> {
  const response = await fetch(
    `/api/organiser/events/${encodeURIComponent(eventId)}/ticket-types/${encodeURIComponent(ticketTypeId)}`,
    {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    },
  );
  if (!response.ok) {
    throw await parseError(response);
  }
}

export function formatVnd(priceVnd: number): string {
  if (priceVnd === 0) {
    return "Miễn phí (0 VND)";
  }
  return `${priceVnd.toLocaleString("vi-VN")} VND`;
}

export function formatVietnamDateTime(iso: string): string {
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
    hour12: false,
  }).format(date);
}

/**
 * Converts an ISO timestamp to `YYYY-MM-DDTHH:mm` in Asia/Ho_Chi_Minh (+07:00)
 * for `<input type="datetime-local">`.
 */
export function toVietnamLocalInput(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) {
    return "";
  }
  const shifted = new Date(date.getTime() + 7 * 60 * 60 * 1000);
  return shifted.toISOString().slice(0, 16);
}

/**
 * Converts `YYYY-MM-DDTHH:mm` entered in Vietnam time (+07:00) back to ISO-8601.
 * Returns `null` if the value cannot be parsed into a valid 4-digit-year timestamp.
 */
export function fromVietnamLocalInput(localValue: string): string | null {
  const trimmed = localValue.trim();
  if (!trimmed) {
    return null;
  }
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2})?$/.test(trimmed)) {
    return null;
  }
  const withSeconds = trimmed.length === 16 ? `${trimmed}:00` : trimmed;
  const parsed = new Date(`${withSeconds}+07:00`);
  if (Number.isNaN(parsed.getTime())) {
    return null;
  }
  return parsed.toISOString();
}

export const salesStateLabels: Record<TicketSalesState, string> = {
  UPCOMING: "Sắp mở bán",
  ON_SALE: "Đang mở bán",
  SOLD_OUT: "Hết vé",
  ENDED: "Đã đóng bán",
};

export const eventStatusLabels: Record<string, string> = {
  DRAFT: "Bản nháp",
  SUBMITTED: "Chờ duyệt",
  CHANGES_REQUESTED: "Cần chỉnh sửa",
  APPROVED: "Đã duyệt",
  REJECTED: "Bị từ chối",
  PUBLISHED: "Đã công bố",
};

export function translateEventStatus(status: string): string {
  return eventStatusLabels[status] ?? status;
}

export function translateTicketTypeError(error: TicketTypeApiError): string {
  switch (error.code) {
    case "CONFIGURATION_LOCKED":
      return "Đã khóa cấu hình vé vì đã đến mốc mở bán sớm nhất của sự kiện (BR-12).";
    case "CAPACITY_EXCEEDED":
      return "Tổng số lượng vé vượt quá sức chứa tối đa của sự kiện.";
    case "SALES_START_NOT_FUTURE":
      return "Giờ mở bán sớm nhất của sự kiện phải nằm trong tương lai.";
    case "INVALID_TICKET_TYPE":
      return "Thông tin cấu hình loại vé chưa hợp lệ. Vui lòng kiểm tra lại các trường bên dưới.";
    case "ALLOCATIONS_IN_USE":
      return "Không thể giảm số lượng vé xuống thấp hơn số suất đang được giữ hoặc đã phát hành.";
    default:
      break;
  }

  const lower = error.message.toLowerCase();
  if (error.status === 403) {
    if (lower.includes("inactive")) {
      return "Không thể cấu hình loại vé vì CLB tổ chức sự kiện đang bị vô hiệu hóa.";
    }
    if (lower.includes("organiser") || lower.includes("forbidden")) {
      return "Bạn không có quyền Người tổ chức của CLB quản lý sự kiện này.";
    }
    return "Bạn không có quyền thao tác với cấu hình loại vé của sự kiện này.";
  }
  if (error.status === 404) {
    return "Không tìm thấy sự kiện hoặc loại vé yêu cầu.";
  }
  if (error.status === 401) {
    return "Phiên đăng nhập đã hết hạn. Vui lòng đăng nhập lại.";
  }
  if (lower.includes("request failed with status")) {
    return `Yêu cầu thất bại (mã ${error.status}). Vui lòng thử lại.`;
  }
  return error.message;
}

export function translateTicketTypeFieldError(
  field: string,
  rawMessage: string,
): string {
  const lower = rawMessage.toLowerCase();
  if (field === "name") {
    if (lower.includes("required")) return "Tên loại vé không được để trống.";
    if (lower.includes("at most")) return "Tên loại vé tối đa 120 ký tự.";
  }
  if (field === "priceVnd") {
    if (lower.includes("non-negative")) {
      return "Giá vé phải là số nguyên VND không âm (0 cho vé miễn phí).";
    }
  }
  if (field === "quantity") {
    if (lower.includes("positive integer")) return "Số lượng vé phải là số nguyên dương.";
    if (lower.includes("exceeds event capacity")) {
      return "Tổng số lượng vé vượt quá sức chứa sự kiện.";
    }
  }
  if (field === "perAccountLimit") {
    if (lower.includes("positive integer")) {
      return "Giới hạn mỗi tài khoản phải là số nguyên dương.";
    }
  }
  if (field === "salesStart") {
    if (lower.includes("iso-8601")) return "Giờ mở bán chưa đúng định dạng thời gian hợp lệ.";
    if (lower.includes("strictly in the future")) {
      return "Giờ mở bán phải nằm trong tương lai.";
    }
  }
  if (field === "salesEnd") {
    if (lower.includes("iso-8601")) return "Giờ đóng bán chưa đúng định dạng thời gian hợp lệ.";
    if (lower.includes("strictly later")) {
      return "Giờ đóng bán phải muộn hơn giờ mở bán.";
    }
    if (lower.includes("at or before the event start")) {
      return "Giờ đóng bán không được sau giờ bắt đầu sự kiện.";
    }
  }
  return rawMessage;
}

export function translatePublishReadinessReason(reason: string): string {
  const lower = reason.toLowerCase();
  if (lower.includes("at least one valid ticket type")) {
    return "Cần cấu hình ít nhất một loại vé hợp lệ trước khi công bố sự kiện.";
  }
  if (lower.includes("name must not be blank")) {
    return "Tên loại vé không được để trống.";
  }
  if (lower.includes("invalid vnd price")) {
    return "Có loại vé có giá VND không hợp lệ.";
  }
  if (lower.includes("positive quantity")) {
    return "Mọi loại vé phải có số lượng lớn hơn 0.";
  }
  if (lower.includes("positive per-account limit")) {
    return "Mọi loại vé phải có giới hạn mỗi tài khoản lớn hơn 0.";
  }
  if (lower.includes("sales start before sales end")) {
    return "Giờ mở bán phải sớm hơn giờ đóng bán.";
  }
  if (lower.includes("cannot end after the event starts")) {
    return "Giờ đóng bán không được muộn hơn giờ bắt đầu sự kiện.";
  }
  if (lower.includes("exceeds event capacity")) {
    return "Tổng số lượng vé đã cấu hình vượt quá sức chứa của sự kiện.";
  }
  return reason;
}
