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
 */
export function fromVietnamLocalInput(localValue: string): string {
  const trimmed = localValue.trim();
  if (!trimmed) {
    return "";
  }
  const withSeconds = trimmed.length === 16 ? `${trimmed}:00` : trimmed;
  return new Date(`${withSeconds}+07:00`).toISOString();
}

export const salesStateLabels: Record<TicketSalesState, string> = {
  UPCOMING: "Sắp mở bán",
  ON_SALE: "Đang mở bán",
  SOLD_OUT: "Hết vé",
  ENDED: "Đã đóng bán",
};
