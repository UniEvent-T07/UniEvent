import type { Fixtures, TicketType } from "./fixtures";

export type Reservation = {
  id: string;
  requestId: string;
  attendeeId: string;
  eventId: string;
  ticketTypeId: string;
  amount: number;
  invoice: string;
  expiresAt: string;
  status: "HOLDING" | "CONFIRMED" | "ISSUED" | "EXPIRED";
  confirmedAt?: string;
  released?: boolean;
};
export type Ticket = {
  id: string;
  reservationId: string;
  qr: string;
  issuedAt: string;
  checkIn?: string;
  checkOut?: string;
};
export type PaymentException = {
  id: string;
  reservationId?: string;
  receipt: string;
  kind: "LATE_PAYMENT" | "MISMATCH" | "EXTRA_TRANSFER" | "ISSUANCE_FAILURE" | "EMAIL_FAILURE";
  amount: number;
  resolution?: string;
  refund?: { reference: string; at: string; amount: number; proof: string; reason: string; notified: string };
};
export type SalesFixtures = { reservations: Reservation[]; tickets: Ticket[]; exceptions: PaymentException[] };

export function createSalesFixtures(now = Date.now()): SalesFixtures {
  const time = (minutes: number) => new Date(now + minutes * 60000).toISOString();
  const rows: [string, Reservation["status"], number, string?, string?][] = [
    ["res_holding_fresh", "HOLDING", 10],
    ["res_expired", "EXPIRED", -100],
    ["res_confirmed_unissued", "CONFIRMED", -45],
    ["res_issued_paid", "ISSUED", -165],
    ["res_issued_free", "ISSUED", -105],
    ["res_issued_for_check_in", "ISSUED", -185, "usr_attendee_check_in"],
    ["res_confirmed_refunded", "CONFIRMED", -90],
    ["res_issued_for_check_out", "ISSUED", -225, "usr_attendee_check_out"],
  ];
  const reservations = rows.map(([id, status, minutes, owner], index): Reservation => {
    const free = id === "res_issued_free";
    return {
      id, requestId: id, status, attendeeId: owner ?? "usr_attendee",
      eventId: free ? "evt_published_free" : "evt_published_paid",
      ticketTypeId: free ? "tt_free_open" : "tt_locked", amount: free ? 0 : 50000,
      released: id === "res_confirmed_refunded",
      invoice: "DEMO-UE-" + (101 + index), expiresAt: time(minutes),
      confirmedAt: !free && (status === "CONFIRMED" || status === "ISSUED") ? time(minutes - 10) : undefined,
    };
  });
  const tickets: Ticket[] = [
    { id: "tkt_issued_unchecked", reservationId: "res_issued_paid", qr: "UE-DEMO-101", issuedAt: time(-175) },
    { id: "tkt_issued_free", reservationId: "res_issued_free", qr: "UE-DEMO-102", issuedAt: time(-120) },
    { id: "tkt_checked_in", reservationId: "res_issued_for_check_in", qr: "UE-DEMO-103", issuedAt: time(-197), checkIn: time(-50) },
    { id: "tkt_checked_out", reservationId: "res_issued_for_check_out", qr: "UE-DEMO-104", issuedAt: time(-237), checkIn: time(-100), checkOut: time(-50) },
  ];
  return { reservations, tickets, exceptions: [
    { id: "pex_late_payment", reservationId: "res_expired", receipt: "rcpt_late", kind: "LATE_PAYMENT", amount: 50000 },
    { id: "pex_mismatch", reservationId: "res_holding_fresh", receipt: "rcpt_mismatch", kind: "MISMATCH", amount: 49000 },
    { id: "pex_unmatched", receipt: "rcpt_unmatched", kind: "MISMATCH", amount: 72000 },
    { id: "pex_extra", reservationId: "res_issued_paid", receipt: "rcpt_extra", kind: "EXTRA_TRANSFER", amount: 50000 },
    { id: "pex_issuance_failure", reservationId: "res_confirmed_unissued", receipt: "rcpt_confirming", kind: "ISSUANCE_FAILURE", amount: 50000 },
    { id: "pex_email_failure", reservationId: "res_issued_paid", receipt: "rcpt_confirming_paid", kind: "EMAIL_FAILURE", amount: 50000 },
  ] };
}

export function reservationStatus(order: Reservation, now = Date.now()) {
  return order.status === "HOLDING" && Date.parse(order.expiresAt) <= now ? "EXPIRED" : order.status;
}

function occupiesSeat(order: Reservation, now: number) {
  return !order.released && reservationStatus(order, now) !== "EXPIRED";
}

export function remainingTickets(sales: SalesFixtures, ticket: TicketType, now = Date.now()) {
  const reserved = sales.reservations.filter((order) => order.ticketTypeId === ticket.id && occupiesSeat(order, now)).length;
  return Math.max(0, ticket.quantity - ticket.allocated - reserved);
}

export function reserve(data: Fixtures, attendeeId: string, eventId: string, typeId: string, requestId: string, now = Date.now()) {
  const account = data.accounts.find((item) => item.id === attendeeId);
  if (!account?.verified || account.locked || !account.roles.some(({ role }) => role === "ATTENDEE")) {
    throw new Error("Cần tài khoản Người tham dự đã xác minh để đặt vé.");
  }
  const prior = data.sales.reservations.find((order) => order.attendeeId === attendeeId && order.requestId === requestId);
  if (prior) return prior;

  const event = data.events.find((item) => item.id === eventId && item.status === "Published");
  const type = event?.tickets.find((item) => item.id === typeId);
  if (!type || now < Date.parse(type.salesStart) || now >= Date.parse(type.salesEnd)) {
    throw new Error("Loại vé hiện nằm ngoài giờ bán.");
  }
  if (remainingTickets(data.sales, type, now) === 0) throw new Error("Loại vé đã hết suất.");
  const used = data.sales.reservations.filter((order) => order.attendeeId === attendeeId &&
    order.ticketTypeId === typeId && occupiesSeat(order, now)).length;
  if (used >= type.limit) throw new Error("Bạn đã đạt giới hạn cho loại vé. Xem các đơn trong Vé của tôi.");

  const id = crypto.randomUUID();
  const order: Reservation = {
    id, requestId, attendeeId, eventId, ticketTypeId: typeId, amount: type.price,
    invoice: "DEMO-UE-" + id.slice(0, 8).toUpperCase(), expiresAt: new Date(now + 900000).toISOString(),
    status: type.price === 0 ? "ISSUED" : "HOLDING",
  };
  data.sales.reservations.unshift(order);
  if (type.price === 0) issue(data.sales, order, now);
  return order;
}

export function issue(sales: SalesFixtures, order: Reservation, now = Date.now()) {
  const existing = sales.tickets.find((ticket) => ticket.reservationId === order.id);
  if (existing) return existing;
  const eligible = order.amount === 0 ? order.status === "ISSUED" : order.status === "CONFIRMED" && order.confirmedAt;
  if (order.released || !eligible) throw new Error("Đơn chưa đủ điều kiện phát vé.");
  const id = crypto.randomUUID();
  const ticket = { id, reservationId: order.id, issuedAt: new Date(now).toISOString(), qr: "UE-DEMO-" + id };
  order.status = "ISSUED";
  sales.tickets.unshift(ticket);
  return ticket;
}

export const exceptionLabels: Record<PaymentException["kind"], string> = {
  LATE_PAYMENT: "Thanh toán trễ", MISMATCH: "Sai khớp hoặc chưa tìm thấy đơn",
  EXTRA_TRANSFER: "Khoản chuyển thêm", ISSUANCE_FAILURE: "Chưa phát được vé", EMAIL_FAILURE: "Email vé chưa gửi được",
};

export function orderLabel(order: Reservation, now = Date.now()) {
  if (order.released) return "Đã ghi nhận hoàn tiền";
  return {
    HOLDING: "Chờ xác nhận thanh toán", CONFIRMED: "Đã xác nhận · Đang phát vé",
    ISSUED: "Đã phát vé", EXPIRED: "Hết hạn giữ vé",
  }[reservationStatus(order, now)];
}
