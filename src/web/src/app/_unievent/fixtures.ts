import type { RoleAssignment } from "../role-assignment";
import { createSalesFixtures } from "./sales-fixtures";
import type { SalesFixtures } from "./sales-fixtures";

export const fixtureMode = process.env.NODE_ENV === "development" ||
  process.env.NEXT_PUBLIC_UNIEVENT_FIXTURES === "1";

export type Session = { demo?: boolean; demoRun?: string; id: string; displayName: string; roles: RoleAssignment[] };
export type Account = Session & { email: string; locked: boolean; verified: boolean };
export type Organisation = {
  id: string; name: string; kind: "CLUB" | "APPROVAL_UNIT"; approvalUnitId?: string;
  active: boolean;
};
export type Decision = "Approved" | "Rejected" | "Changes Requested";
export type EventStatus = "Draft" | "Submitted" | Decision | "Published";
export type ReviewRound = { number: number; submittedAt: string; decision?: Decision; reason?: string };
export type TicketType = {
  id: string; name: string; price: number; quantity: number; limit: number;
  salesStart: string; salesEnd: string; allocated: number;
};
export type Event = {
  id: string; title: string; description: string; location: string; start: string;
  end: string; capacity: number; poster: string; clubId: string; unitId: string;
  status: EventStatus; rounds: ReviewRound[]; tickets: TicketType[]; checkerIds: string[];
};
export type AuditEntry = { id: string; at: string; actor: string; action: string; target: string };
export type Fixtures = {
  accounts: Account[]; organisations: Organisation[]; events: Event[]; audit: AuditEntry[]; sales: SalesFixtures;
};

export const clubA = "org_club_a";
export const unitA = "org_unit_a";

function hoursFrom(now: number, hours: number) {
  return new Date(now + hours * 3600000).toISOString();
}

export function createFixtures(now = Date.now()): Fixtures {
  const organisations: Organisation[] = [
    { id: clubA, name: "CLB Công nghệ", kind: "CLUB", approvalUnitId: unitA, active: true },
    { id: "org_club_b", name: "CLB Sáng tạo", kind: "CLUB", approvalUnitId: "org_unit_b", active: true },
    { id: unitA, name: "Đơn vị duyệt A", kind: "APPROVAL_UNIT", active: true },
    { id: "org_unit_b", name: "Đơn vị duyệt B", kind: "APPROVAL_UNIT", active: true },
    { id: "org_club_disabled", name: "CLB đã vô hiệu hóa", kind: "CLUB", approvalUnitId: unitA, active: false },
  ];
  const attendee: RoleAssignment = { role: "ATTENDEE", scopeType: null, scopeId: null };
  const organiser: RoleAssignment = { role: "ORGANISER", scopeType: "CLUB", scopeId: clubA };
  const approver: RoleAssignment = { role: "APPROVER", scopeType: "APPROVAL_UNIT", scopeId: unitA };
  function account(id: string, displayName: string, roles: RoleAssignment[],
    options: Partial<Pick<Account, "locked" | "verified">> = {}): Account {
    return { id, displayName, roles, email: id + "@student.hcmus.edu.vn", locked: false, verified: true, ...options };
  }
  const accounts = [
    account("usr_attendee", "Người tham dự mẫu", [attendee]),
    account("usr_attendee_new", "Người tham dự mới", [attendee]),
    account("usr_attendee_check_in", "Người tham dự đã check-in", [attendee]),
    account("usr_attendee_check_out", "Người tham dự đã check-out", [attendee]),
    account("usr_attendee_locked", "Tài khoản đã khóa", [attendee], { locked: true }),
    account("usr_attendee_unverified", "Tài khoản chưa xác minh", [attendee], { verified: false }),
    account("usr_organiser_club_a", "Người tổ chức CLB A", [organiser]),
    account("usr_organiser_club_b", "Người tổ chức CLB B", [{ ...organiser, scopeId: "org_club_b" }]),
    account("usr_approver_unit_a", "Người duyệt đơn vị A", [approver]),
    account("usr_organiser_approver_a", "Người tổ chức kiêm người duyệt", [organiser, approver]),
    account("usr_checker_evt", "Người soát vé mẫu", [{ role: "CHECKER", scopeType: "EVENT", scopeId: "evt_published_paid" }]),
    account("usr_checker_other_evt", "Người soát vé sự kiện khác", [{ role: "CHECKER", scopeType: "EVENT", scopeId: "evt_published_free" }]),
    account("usr_admin", "Quản trị viên mẫu", [{ role: "ADMINISTRATOR", scopeType: null, scopeId: null }]),
  ];
  const ticket = (id: string, price: number, start: number, end: number, allocated = 0): TicketType =>
    ({ id, name: price ? "Tiêu chuẩn" : "Miễn phí", price, quantity: 12, limit: 5, allocated,
      salesStart: hoursFrom(now, start), salesEnd: hoursFrom(now, end) });
  function event(id: string, title: string, status: EventStatus, details: Partial<Event> = {}): Event {
    const decision = status === "Published" ? "Approved" : (status === "Draft" || status === "Submitted") ? undefined : status;
    return {
      id, title, status, description: "Gặp gỡ cộng đồng sinh viên, chia sẻ kinh nghiệm và thực hành cùng nhau.",
      location: "Nhà điều hành, cơ sở Nguyễn Văn Cừ", start: hoursFrom(now, 72),
      end: hoursFrom(now, 74), capacity: 100, poster: "/fixtures/event-poster.png",
      clubId: clubA, unitId: unitA, tickets: [], checkerIds: [],
      rounds: status === "Draft" ? [] : [{ number: 1, submittedAt: hoursFrom(now, -12), decision,
        reason: status === "Changes Requested" ? "Bổ sung lịch trình và thông tin điều phối tại địa điểm." :
          status === "Rejected" ? "Địa điểm đề xuất chưa phù hợp với quy mô." : undefined }],
      ...details,
    };
  }
  return {
    accounts, organisations, sales: createSalesFixtures(now),
    events: [
      event("evt_published_paid", "Ngày hội Công nghệ", "Published", {
        poster: "/fixtures/poster-tech-festival.jpg",
        tickets: [ticket("tt_locked", 50000, -24, 48), ticket("tt_locked_future", 50000, 24, 48)],
        checkerIds: ["usr_checker_evt"],
      }),
      event("evt_published_free", "Xưởng sáng tạo sinh viên", "Published", {
        poster: "/fixtures/poster-innovation-workshop.jpg",
        tickets: [ticket("tt_free_open", 0, -24, 48)],
        checkerIds: ["usr_checker_other_evt"], location: "Không gian sáng tạo, cơ sở Linh Trung",
      }),
      event("evt_published_presale", "Gặp gỡ cộng đồng thiết kế", "Published", {
        poster: "/fixtures/poster-design-meetup.jpg",
        tickets: [ticket("tt_presale", 50000, 24, 48)], location: "Hội trường I",
      }),
      event("evt_published_sales_closed", "Ngày hội dữ liệu mở", "Published", {
        poster: "/fixtures/poster-open-data.jpg",
        tickets: [ticket("tt_sales_closed", 50000, -48, -24)], location: "Phòng thực hành",
      }),
      event("evt_draft", "Giao lưu lập trình", "Draft"),
      event("evt_submitted", "Tọa đàm nghề nghiệp", "Submitted"),
      event("evt_changes_requested", "Hội thảo làm việc nhóm", "Changes Requested"),
      event("evt_approved_no_tickets", "Ngày hội dự án sinh viên", "Approved"),
      event("evt_approved_ready", "Buổi hướng dẫn thiết kế", "Approved", { tickets: [ticket("tt_before_lock", 50000, 24, 48)] }),
      event("evt_rejected", "Gặp mặt mùa hè", "Rejected"),
    ],
    audit: [{ id: "audit_seed", at: hoursFrom(now, -12), actor: "Người tổ chức CLB A", action: "Gửi đề xuất", target: "Tọa đàm nghề nghiệp" }],
  };
}

export const eventLabels: Record<EventStatus, string> = {
  Draft: "Bản nháp", Submitted: "Chờ duyệt", "Changes Requested": "Cần chỉnh sửa",
  Approved: "Đã duyệt", Rejected: "Từ chối", Published: "Đã công bố",
};

const dateFormatter = new Intl.DateTimeFormat("vi-VN", {
  timeZone: "Asia/Ho_Chi_Minh",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
  hour12: false,
});
const timestampFormatter = new Intl.DateTimeFormat("vi-VN", {
  timeZone: "Asia/Ho_Chi_Minh",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
  second: "2-digit",
  hour12: false,
});
const numberFormatter = new Intl.NumberFormat("vi-VN");

export function formatDate(value: string) {
  return dateFormatter.format(new Date(value));
}
export function formatTimestamp(value: string) {
  return timestampFormatter.format(new Date(value));
}
export function formatMoney(value: number) {
  return value ? `${numberFormatter.format(value)} VND` : "Miễn phí";
}
export function localDate(value: string) {
  return new Date(Date.parse(value) + 7 * 3600000).toISOString().slice(0, 16);
}
export function readDate(value: string) {
  return new Date(value + "+07:00").toISOString();
}
export function hasRole(session: Session, role: RoleAssignment["role"], scope?: string) {
  return Array.isArray(session?.roles) && session.roles.some((grant) => grant && grant.role === role && (scope === undefined || grant.scopeId === scope));
}
export function editable(event: Event) {
  return event.status === "Draft" || event.status === "Changes Requested";
}
export function ticketLock(event: Event) {
  return event.tickets.some((ticket) => Date.parse(ticket.salesStart) <= Date.now());
}
export function ticketError(tickets: TicketType[], capacity: number, start: string) {
  if (tickets.reduce((sum, ticket) => sum + ticket.quantity, 0) > capacity) {
    return "Tổng số vé vượt sức chứa của sự kiện.";
  }
  if (tickets.some((ticket) => !(ticket.salesStart < ticket.salesEnd && ticket.salesEnd <= start))) {
    return "Giờ mở bán phải trước giờ đóng bán. Giờ đóng bán phải trước hoặc bằng giờ bắt đầu sự kiện.";
  }
  return "";
}
