"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useId, useState } from "react";
import type { FormEvent } from "react";
import {
  AlertTriangle,
  ArrowRight,
  Calendar,
  CheckCircle2,
  ExternalLink,
  Globe,
  Lock,
  MapPin,
  Pencil,
  Plus,
  Send,
  Ticket,
  UserCheck,
  UserMinus,
  UserPlus,
  Users,
  XCircle,
} from "lucide-react";
import {
  AlertBanner,
  EmptyState,
  EventStatusBadge,
  PageHeader,
  ProposalListView,
  SearchInput,
  type NormalizedEventStatus,
  type ProposalListRow,
} from "../../components/ui";
import {
  editable,
  eventLabels,
  formatDate,
  formatMoney,
  hasRole,
  localDate,
  readDate,
  ticketError,
  ticketLock,
} from "./fixtures";
import type { Decision, Event, Fixtures, Session, TicketType } from "./fixtures";
import { EventPoster } from "./public";
import { Feedback, useUniEvent } from "./shell";
import {
  Confirm,
  FieldError,
  Forbidden,
  StateError,
  fieldError,
  useFieldErrors,
} from "./ui";

const proposalPath = "/workspace/proposals";
const reviewPath = "/workspace/reviews";

const FIXTURE_STATUS_TO_NORMALIZED: Record<Event["status"], NormalizedEventStatus> = {
  Draft: "DRAFT",
  Submitted: "SUBMITTED",
  "Changes Requested": "CHANGES_REQUESTED",
  Approved: "APPROVED",
  Published: "PUBLISHED",
  Rejected: "REJECTED",
};

function scopedEvent(
  fixtures: Fixtures,
  id: string,
  session: Session,
  role: "ORGANISER" | "APPROVER",
) {
  const event = fixtures.events.find((item) => item.id === id);
  if (
    !event ||
    !hasRole(session, role, role === "ORGANISER" ? event.clubId : event.unitId)
  ) {
    throw new Error("Không còn quyền hoặc phạm vi để thực hiện thao tác.");
  }
  return event;
}

export function ScopeLabel({
  fixtures,
  event,
  role,
}: {
  fixtures: Fixtures;
  event: Event;
  role: "Organiser" | "Approver";
}) {
  const id = role === "Organiser" ? event.clubId : event.unitId;
  const scope = fixtures.organisations.find((item) => item.id === id);
  return (
    <p className="scope-label">
      {role === "Organiser" ? "Người tổ chức" : "Người duyệt"} ·{" "}
      {scope?.name ?? id}
    </p>
  );
}

function EventSummary({ event }: { event: Event }) {
  return (
    <section className="ue-detail-overview-grid" aria-label="Tổng quan sự kiện">
      <div className="ue-detail-overview-poster">
        <EventPoster event={event} />
      </div>
      <div className="stack">
        <p className="ue-detail-desc">{event.description}</p>
        <dl className="ue-info-list">
          <div className="ue-info-item">
            <dt className="ue-info-term">
              <span className="ue-info-icon" aria-hidden="true">
                <Calendar size={17} />
              </span>
              <span>Thời gian (GMT+7)</span>
            </dt>
            <dd className="ue-info-value">
              {formatDate(event.start)} – {formatDate(event.end)}
            </dd>
          </div>
          <div className="ue-info-item">
            <dt className="ue-info-term">
              <span className="ue-info-icon" aria-hidden="true">
                <MapPin size={17} />
              </span>
              <span>Địa điểm</span>
            </dt>
            <dd className="ue-info-value">{event.location}</dd>
          </div>
          <div className="ue-info-item">
            <dt className="ue-info-term">
              <span className="ue-info-icon" aria-hidden="true">
                <Users size={17} />
              </span>
              <span>Sức chứa</span>
            </dt>
            <dd className="ue-info-value">{event.capacity} chỗ</dd>
          </div>
        </dl>
      </div>
    </section>
  );
}

function History({ event }: { event: Event }) {
  return (
    <section className="stack" aria-labelledby="fixture-history-heading">
      <div className="ue-section-title-row">
        <h2 id="fixture-history-heading" className="ue-subhead-title">
          Lịch sử vòng duyệt
        </h2>
        <span className="ue-count-pill">{event.rounds.length} vòng</span>
      </div>
      {event.rounds.length === 0 ? (
        <div className="panel">
          <p className="muted-meta">Đề xuất chưa có vòng duyệt nào.</p>
        </div>
      ) : (
        <ol className="ue-timeline">
          {event.rounds.toReversed().map((round) => {
            const statusKey = round.decision ?? "Submitted";
            const tone =
              round.decision === "Approved"
                ? "is-approved"
                : round.decision === "Changes Requested"
                  ? "is-changes"
                  : round.decision === "Rejected"
                    ? "is-rejected"
                    : "is-pending";
            return (
              <li key={round.number} className={`ue-timeline-item ${tone}`}>
                <div className="ue-timeline-head">
                  <span className="ue-timeline-round">Vòng {round.number}</span>
                  <EventStatusBadge
                    status={FIXTURE_STATUS_TO_NORMALIZED[statusKey]}
                    label={eventLabels[statusKey]}
                  />
                </div>
                <div className="ue-timeline-meta">
                  <span>Gửi lúc: {formatDate(round.submittedAt)} (GMT+7)</span>
                </div>
                {round.reason && (
                  <div className="ue-timeline-reason">{round.reason}</div>
                )}
              </li>
            );
          })}
        </ol>
      )}
    </section>
  );
}

function ScopeSelect({
  label,
  choices,
  value,
  onChange,
}: {
  label: string;
  choices: Fixtures["organisations"];
  value: string;
  onChange: (value: string) => void;
}) {
  const id = useId();
  return (
    <div className="ue-select-field">
      <label className="ue-field-label" htmlFor={id}>
        {label}
      </label>
      <select
        id={id}
        value={value}
        onChange={(event) => onChange(event.target.value)}
      >
        {choices.map((scope) => (
          <option key={scope.id} value={scope.id}>
            {scope.name}
          </option>
        ))}
      </select>
    </div>
  );
}

export function ProposalList({
  fixtures,
  session,
}: {
  fixtures: Fixtures;
  session: Session;
}) {
  const clubs = fixtures.organisations.filter(
    (item) => item.kind === "CLUB" && hasRole(session, "ORGANISER", item.id),
  );
  const [club, setClub] = useState(clubs[0]?.id ?? "");
  const events = fixtures.events.filter(
    (event) =>
      event.clubId === club && hasRole(session, "ORGANISER", event.clubId),
  );
  const canCreate = clubs.some((item) => item.id === club && item.active);

  const rows: ProposalListRow[] = events.map((event) => ({
    id: event.id,
    title: event.title,
    href: proposalPath + "/" + event.id,
    editHref: editable(event) ? proposalPath + "/" + event.id + "/edit" : undefined,
    startLabel: formatDate(event.start),
    status: FIXTURE_STATUS_TO_NORMALIZED[event.status],
    statusLabel: eventLabels[event.status],
    location: event.location,
  }));

  return (
    <ProposalListView
      clubs={clubs.map((item) => ({ id: item.id, name: item.name }))}
      clubLabel="CLB"
      selectedClub={club}
      onSelectClub={setClub}
      createHref={
        canCreate
          ? proposalPath + "/new?club=" + encodeURIComponent(club)
          : undefined
      }
      createLabel="Tạo đề xuất"
      proposals={rows}
    />
  );
}

async function previewImage(file: File) {
  const bitmap = await createImageBitmap(file);
  try {
    const scale = Math.min(1, 960 / Math.max(bitmap.width, bitmap.height));
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(bitmap.width * scale));
    canvas.height = Math.max(1, Math.round(bitmap.height * scale));
    const context = canvas.getContext("2d");
    if (!context) throw new Error();
    context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    return canvas.toDataURL("image/webp", 0.8);
  } finally {
    bitmap.close();
  }
}

export function ProposalEditor({
  fixtures,
  session,
  event,
  initialClub,
}: {
  fixtures: Fixtures;
  session: Session;
  event?: Event;
  initialClub?: string;
}) {
  const router = useRouter();
  const { update } = useUniEvent();
  const { errors, show } = useFieldErrors();
  const [generalError, setGeneralError] = useState("");
  const [saving, setSaving] = useState(false);
  const clubs = fixtures.organisations.filter(
    (item) =>
      item.kind === "CLUB" &&
      item.active &&
      hasRole(session, "ORGANISER", item.id),
  );
  const [club, setClub] = useState(
    event?.clubId ??
      clubs.find((item) => item.id === initialClub)?.id ??
      clubs[0]?.id ??
      "",
  );
  if (event && !editable(event))
    return (
      <Feedback kind="error">
        Trạng thái hiện tại không cho phép sửa nội dung.{" "}
        <Link href={proposalPath + "/" + event.id}>Về chi tiết đề xuất</Link>
      </Feedback>
    );
  if (!clubs.length || !clubs.some((item) => item.id === club))
    return <Forbidden />;

  async function save(submission: FormEvent<HTMLFormElement>) {
    submission.preventDefault();
    if (saving) return;
    const form = submission.currentTarget;
    const data = new FormData(form);
    const title = String(data.get("title") ?? "").trim();
    const description = String(data.get("description") ?? "").trim();
    const location = String(data.get("location") ?? "").trim();
    const capacity = Number(data.get("capacity"));
    const start = readDate(String(data.get("start")));
    const end = readDate(String(data.get("end")));
    const file = data.get("poster") as File;
    const picked = Boolean(file.size);
    const next: Record<string, string> = {};
    if (!title) next.title = "Nhập tiêu đề.";
    if (!description) next.description = "Nhập mô tả.";
    if (!location) next.location = "Nhập địa điểm.";
    if (start >= end) next.end = "Giờ kết thúc phải sau giờ bắt đầu.";
    if (!Number.isSafeInteger(capacity) || capacity <= 0)
      next.capacity = "Sức chứa phải là số nguyên dương.";
    if (
      picked &&
      (!["image/png", "image/jpeg"].includes(file.type) ||
        file.size > 5 * 1024 * 1024)
    ) {
      next.poster = "Chọn poster PNG hoặc JPEG tối đa 5 MiB.";
    } else if (!picked && !event) next.poster = "Chọn poster cho đề xuất.";
    const conflict = event ? ticketError(event.tickets, capacity, start) : "";
    if (conflict) {
      const configuredQuantity =
        event?.tickets.reduce((sum, ticket) => sum + ticket.quantity, 0) ?? 0;
      next[configuredQuantity > capacity ? "capacity" : "start"] ??= conflict;
    }
    setGeneralError("");
    if (show(form, next)) return;
    setSaving(true);
    let poster = event?.poster ?? "";
    try {
      if (picked) poster = await previewImage(file);
    } catch {
      show(form, {
        poster: "Không thể đọc ảnh. Hãy chọn tệp PNG hoặc JPEG hợp lệ.",
      });
      setSaving(false);
      return;
    }
    const id = event?.id ?? crypto.randomUUID();
    const error = update(
      event ? "Sửa đề xuất" : "Tạo đề xuất",
      title,
      (current) => {
        const organisation = current.organisations.find(
          (item) => item.id === club && item.active,
        );
        if (
          !organisation?.approvalUnitId ||
          !hasRole(session, "ORGANISER", club)
        )
          throw new Error("CLB hoặc tuyến duyệt không khả dụng.");
        const changes = {
          title,
          description,
          location,
          capacity,
          start,
          end,
          poster,
        };
        if (event) {
          const stored = scopedEvent(current, id, session, "ORGANISER");
          if (!editable(stored))
            throw new Error(
              "Đề xuất vừa đổi trạng thái và không còn sửa được.",
            );
          const reason = ticketError(stored.tickets, capacity, start);
          if (reason) throw new Error(reason);
          Object.assign(stored, changes);
        } else {
          current.events.unshift({
            id,
            ...changes,
            clubId: club,
            unitId: organisation.approvalUnitId,
            status: "Draft",
            rounds: [],
            tickets: [],
            checkerIds: [],
          });
        }
      },
    );
    if (error) {
      setGeneralError(error);
      setSaving(false);
    } else router.push(proposalPath + "/" + id);
  }

  return (
    <section className="ue-workspace-section" data-screen="SC-F02-01">
      <PageHeader
        backHref={event ? proposalPath + "/" + event.id : proposalPath}
        backLabel="Đề xuất và sự kiện"
        eyebrow="Người tổ chức"
        title={event ? "Sửa đề xuất" : "Tạo đề xuất"}
        description={
          event
            ? "Cập nhật nội dung đề xuất trước khi gửi duyệt lại."
            : "Điền đầy đủ thông tin sự kiện, thời gian, địa điểm và poster để lưu bản nháp."
        }
      />

      <form className="ue-form-shell" onSubmit={save}>
        <section className="ue-form-section">
          <div className="ue-form-section-head">
            <h2>Thông tin sự kiện</h2>
            <p>Xác định câu lạc bộ, tên sự kiện và mô tả công khai.</p>
          </div>
          {event ? (
            <ScopeLabel fixtures={fixtures} event={event} role="Organiser" />
          ) : (
            <ScopeSelect
              label="CLB"
              choices={clubs}
              value={club}
              onChange={setClub}
            />
          )}
          <label>
            Tiêu đề
            <input
              name="title"
              defaultValue={event?.title}
              required
              {...fieldError(errors, "title")}
            />
            <FieldError errors={errors} name="title" />
          </label>
          <label>
            Mô tả
            <textarea
              name="description"
              rows={4}
              defaultValue={event?.description}
              required
              {...fieldError(errors, "description")}
            />
            <FieldError errors={errors} name="description" />
          </label>
        </section>

        <section className="ue-form-section">
          <div className="ue-form-section-head">
            <h2>Thời gian, địa điểm và sức chứa</h2>
            <p>Mọi mốc thời gian sử dụng múi giờ Việt Nam (GMT+7).</p>
          </div>
          <div className="form-grid">
            <label>
              Bắt đầu (GMT+7)
              <input
                name="start"
                type="datetime-local"
                defaultValue={event && localDate(event.start)}
                required
                {...fieldError(errors, "start")}
              />
              <FieldError errors={errors} name="start" />
            </label>
            <label>
              Kết thúc (GMT+7)
              <input
                name="end"
                type="datetime-local"
                defaultValue={event && localDate(event.end)}
                required
                {...fieldError(errors, "end")}
              />
              <FieldError errors={errors} name="end" />
            </label>
            <label>
              Địa điểm
              <input
                name="location"
                defaultValue={event?.location}
                required
                {...fieldError(errors, "location")}
              />
              <FieldError errors={errors} name="location" />
            </label>
            <label>
              Sức chứa
              <input
                name="capacity"
                type="number"
                min={1}
                step={1}
                defaultValue={event?.capacity}
                required
                {...fieldError(errors, "capacity")}
              />
              <FieldError errors={errors} name="capacity" />
            </label>
          </div>
        </section>

        <section className="ue-form-section">
          <div className="ue-form-section-head">
            <h2>Poster sự kiện</h2>
            <p>PNG hoặc JPEG tối đa 5 MiB, tỷ lệ ngang 16:9.</p>
          </div>
          {event && (
            <div className="current-poster">
              <EventPoster event={event} />
            </div>
          )}
          <div className="field-group">
            <label htmlFor="proposal-poster">Poster</label>
            <input
              id="proposal-poster"
              name="poster"
              type="file"
              accept="image/png,image/jpeg"
              required={!event}
              aria-describedby={
                errors.poster ? "poster-help poster-error" : "poster-help"
              }
              aria-invalid={Boolean(errors.poster)}
            />
            <small id="poster-help">PNG hoặc JPEG, tối đa 5 MiB.</small>
            <FieldError errors={errors} name="poster" />
          </div>
        </section>

        <StateError message={generalError} />

        <div className="ue-action-bar">
          <div className="ue-action-bar-copy">
            <strong>{event ? "Lưu chỉnh sửa đề xuất" : "Lưu bản nháp"}</strong>
            <span>Bạn có thể cấu hình vé và gửi duyệt ngay sau khi lưu.</span>
          </div>
          <div className="actions">
            <Link
              className="button secondary"
              href={event ? proposalPath + "/" + event.id : proposalPath}
            >
              Hủy
            </Link>
            <button disabled={saving}>
              {saving ? "Đang lưu…" : event ? "Lưu thay đổi" : "Lưu bản nháp"}
            </button>
          </div>
        </div>
      </form>
    </section>
  );
}

export function ProposalDetail({
  event,
  fixtures,
  session,
  tab,
}: {
  event: Event;
  fixtures: Fixtures;
  session: Session;
  tab?: string;
}) {
  const { update } = useUniEvent();
  const [intent, setIntent] = useState<"submit" | "publish" | null>(null);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const href = proposalPath + "/" + event.id;
  const clubName = fixtures.organisations.find(
    (item) => item.id === event.clubId,
  )?.name;
  const unitName = fixtures.organisations.find(
    (item) => item.id === event.unitId,
  )?.name;
  const nextRound = event.rounds.length + 1;
  const submitLabel =
    event.status === "Changes Requested" ? "Gửi lại đề xuất" : "Gửi duyệt";
  const publishBlock =
    event.tickets.length === 0
      ? "Cần ít nhất một loại vé hợp lệ trước khi công bố."
      : ticketError(event.tickets, event.capacity, event.start);

  function commit() {
    if (!intent) return;
    const action = intent === "submit" ? submitLabel : "Công bố sự kiện";
    const result = update(
      intent === "submit" ? submitLabel : null,
      event.title,
      (current) => {
        const stored = scopedEvent(current, event.id, session, "ORGANISER");
        const clubOrg = current.organisations.find(
          (item) => item.id === stored.clubId,
        );
        const unitOrg = current.organisations.find(
          (item) => item.id === stored.unitId,
        );
        if (!clubOrg?.active) {
          throw new Error("CLB tổ chức đã ngừng hoạt động.");
        }
        if (intent === "submit") {
          if (!unitOrg?.active) {
            throw new Error("Đơn vị duyệt theo tuyến gốc không còn hoạt động.");
          }
          if (!editable(stored) || stored.rounds.length + 1 !== nextRound)
            throw new Error(
              "Đề xuất đã đổi trạng thái. Hãy xem lại vòng hiện tại.",
            );
          if (Date.parse(stored.start) <= Date.now())
            throw new Error("Giờ bắt đầu phải ở tương lai khi gửi duyệt.");
          stored.status = "Submitted";
          stored.rounds.push({
            number: nextRound,
            submittedAt: new Date().toISOString(),
          });
        } else {
          if (
            stored.status !== "Approved" ||
            !stored.tickets.length ||
            ticketError(stored.tickets, stored.capacity, stored.start)
          ) {
            throw new Error("Đề xuất chưa được duyệt hoặc chưa có loại vé hợp lệ.");
          }
          stored.status = "Published";
        }
      },
    );
    setIntent(null);
    setError(result);
    setMessage(result ? "" : "Đã " + action.toLocaleLowerCase("vi") + ".");
  }

  return (
    <section className="ue-workspace-section" data-screen="SC-F02-03">
      <PageHeader
        backHref={proposalPath}
        backLabel="Đề xuất và sự kiện"
        eyebrow={`Người tổ chức · ${clubName ?? event.clubId}`}
        title={event.title}
        description={
          unitName ? `Tuyến duyệt: ${unitName}` : undefined
        }
        actions={
          <EventStatusBadge
            status={FIXTURE_STATUS_TO_NORMALIZED[event.status]}
            label={eventLabels[event.status]}
          />
        }
      />

      <nav className="tabs" aria-label="Chi tiết sự kiện">
        <Link href={href} aria-current={!tab ? "page" : undefined}>
          Thông tin
        </Link>
        <Link
          href={href + "/tickets"}
          aria-current={tab === "tickets" ? "page" : undefined}
        >
          Cấu hình vé
        </Link>
        <Link
          href={href + "/staff"}
          aria-current={tab === "staff" ? "page" : undefined}
        >
          Phân công soát vé
        </Link>
        {event.status === "Published" && (
          <Link href={"/workspace/reports/" + event.id}>Báo cáo</Link>
        )}
      </nav>

      {tab === "tickets" ? (
        <TicketConfiguration event={event} session={session} />
      ) : tab === "staff" ? (
        <Staff event={event} fixtures={fixtures} session={session} />
      ) : (
        <>
          <StateError message={error} />
          {message && <AlertBanner kind="success">{message}</AlertBanner>}
          {event.status === "Changes Requested" && (
            <AlertBanner kind="warning">
              <strong>Lý do yêu cầu sửa:</strong> {event.rounds.at(-1)?.reason}
            </AlertBanner>
          )}

          {editable(event) && (
            <section className="ue-action-bar" data-screen="SC-F02-02">
              <div className="ue-action-bar-copy">
                <strong>Sẵn sàng gửi duyệt</strong>
                <span>
                  {event.status === "Changes Requested"
                    ? "Hoàn tất chỉnh sửa theo góp ý và gửi lại vòng duyệt mới."
                    : "Kiểm tra thông tin sự kiện trước khi gửi lên đơn vị duyệt."}
                </span>
              </div>
              <div className="actions">
                <Link className="button secondary" href={href + "/edit"}>
                  <Pencil size={15} aria-hidden="true" />
                  Sửa đề xuất
                </Link>
                <button
                  onClick={() => {
                    setError("");
                    setIntent("submit");
                  }}
                >
                  <Send size={15} aria-hidden="true" />
                  {submitLabel}
                </button>
              </div>
            </section>
          )}

          {(event.status === "Approved" || event.status === "Published") && (
            <section className="ue-action-bar" data-screen="SC-F02-04">
              <div className="ue-action-bar-copy">
                <strong>Công bố sự kiện</strong>
                <span>
                  {event.status === "Published"
                    ? "Sự kiện đã xuất hiện trên danh mục công khai."
                    : publishBlock || "Đề xuất đủ điều kiện công bố công khai."}
                </span>
              </div>
              <div className="actions">
                {event.status === "Published" ? (
                  <Link className="button" href={"/events/" + event.id}>
                    <ExternalLink size={15} aria-hidden="true" />
                    Xem chi tiết công khai
                  </Link>
                ) : publishBlock ? (
                  <Link className="button secondary" href={href + "/tickets"}>
                    <Ticket size={15} aria-hidden="true" />
                    Mở cấu hình vé
                  </Link>
                ) : (
                  <button
                    onClick={() => {
                      setError("");
                      setIntent("publish");
                    }}
                  >
                    <Globe size={15} aria-hidden="true" />
                    Công bố sự kiện
                  </button>
                )}
              </div>
            </section>
          )}

          <EventSummary event={event} />
          <History event={event} />
        </>
      )}

      {intent && (
        <Confirm
          title={intent === "submit" ? submitLabel : "Xác nhận công bố"}
          label={intent === "submit" ? submitLabel : "Công bố"}
          onClose={() => setIntent(null)}
          onConfirm={commit}
        >
          <p>
            <strong>{event.title}</strong>
          </p>
          {intent === "submit" ? (
            <p>
              Vòng {nextRound} sẽ gửi đến {unitName ?? event.unitId}.
            </p>
          ) : (
            <p>Sự kiện và các loại vé sẽ xuất hiện trên catalogue công khai.</p>
          )}
        </Confirm>
      )}
    </section>
  );
}

export function ReviewList({
  fixtures,
  session,
  history,
}: {
  fixtures: Fixtures;
  session: Session;
  history: boolean;
}) {
  const units = fixtures.organisations.filter(
    (item) =>
      item.kind === "APPROVAL_UNIT" && hasRole(session, "APPROVER", item.id),
  );
  const [unit, setUnit] = useState(units[0]?.id ?? "");
  const [search, setSearch] = useState("");
  const events = fixtures.events.filter(
    (event) =>
      event.unitId === unit &&
      hasRole(session, "APPROVER", event.unitId) &&
      (history
        ? event.rounds.some((round) => round.decision) &&
          event.title
            .toLocaleLowerCase("vi")
            .includes(search.trim().toLocaleLowerCase("vi"))
        : event.status === "Submitted"),
  );

  return (
    <section
      className="ue-workspace-section"
      data-screen={history ? "SC-F03-03" : "SC-F03-01"}
    >
      <PageHeader
        eyebrow="Người duyệt"
        title="Duyệt đề xuất"
        description={
          history
            ? "Tra cứu kết quả các vòng duyệt đã xử lý trong đơn vị của bạn."
            : "Xem xét các đề xuất đang chờ quyết định thuộc đơn vị được phân công."
        }
      />

      <nav className="tabs" aria-label="Duyệt đề xuất">
        <Link href={reviewPath} aria-current={!history ? "page" : undefined}>
          Hàng đợi
        </Link>
        <Link
          href={reviewPath + "/history"}
          aria-current={history ? "page" : undefined}
        >
          Lịch sử
        </Link>
      </nav>

      <div className="ue-filter-surface">
        <div className="ue-filter-row">
          <ScopeSelect
            label="Đơn vị duyệt"
            choices={units}
            value={unit}
            onChange={setUnit}
          />
          {history && (
            <SearchInput
              label="Tìm theo tiêu đề"
              placeholder="Nhập tên sự kiện…"
              value={search}
              onChange={setSearch}
            />
          )}
        </div>
      </div>

      {events.length === 0 ? (
        <EmptyState
          title={
            history
              ? "Không có lịch sử phù hợp"
              : "Chưa có đề xuất nào chờ duyệt"
          }
          description={
            history
              ? "Thử xóa từ khóa tìm kiếm hoặc chọn đơn vị duyệt khác."
              : "Tất cả đề xuất thuộc đơn vị này đã được xử lý."
          }
        />
      ) : (
        <div className="ue-table-card">
          <table className="ue-proposal-table">
            <thead>
              <tr>
                <th scope="col">Đề xuất</th>
                <th scope="col">Gửi lúc (GMT+7)</th>
                <th scope="col">Trạng thái</th>
                <th scope="col" className="ue-col-action">
                  Thao tác
                </th>
              </tr>
            </thead>
            <tbody>
              {events.map((event) => {
                const round = history
                  ? event.rounds.findLast((item) => item.decision)
                  : event.rounds.at(-1);
                const statusKey = round?.decision ?? event.status;
                const detailHref =
                  reviewPath + "/" + event.id + (history ? "/history" : "");
                const clubName = fixtures.organisations.find(
                  (o) => o.id === event.clubId,
                )?.name;
                return (
                  <tr key={event.id} className="ue-proposal-row">
                    <td className="ue-cell-title">
                      <Link className="ue-row-title-link" href={detailHref}>
                        {event.title}
                      </Link>
                      <span className="ue-row-sub">
                        Vòng {round?.number ?? "—"}
                        {clubName ? ` · ${clubName}` : ""}
                      </span>
                    </td>
                    <td className="ue-cell-date">
                      <span className="ue-inline-date">
                        <Calendar size={14} aria-hidden="true" />
                        {round ? formatDate(round.submittedAt) : "—"}
                      </span>
                    </td>
                    <td className="ue-cell-status">
                      <EventStatusBadge
                        status={FIXTURE_STATUS_TO_NORMALIZED[statusKey]}
                        label={eventLabels[statusKey]}
                      />
                    </td>
                    <td className="ue-cell-actions">
                      <div className="ue-row-actions">
                        <Link className="ue-row-action-link" href={detailHref}>
                          {history ? "Chi tiết" : "Xem & duyệt"}
                          <ArrowRight size={14} aria-hidden="true" />
                        </Link>
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}

export function ReviewDetail({
  event,
  fixtures,
  session,
  history,
}: {
  event: Event;
  fixtures: Fixtures;
  session: Session;
  history: boolean;
}) {
  const { update } = useUniEvent();
  const [decision, setDecision] = useState<Decision>("Approved");
  const [reason, setReason] = useState("");
  const [reasonError, setReasonError] = useState("");
  const [confirm, setConfirm] = useState(false);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const round = event.rounds.at(-1);
  const self = hasRole(session, "ORGANISER", event.clubId);
  const reasonLabel =
    decision === "Rejected" ? "Lý do từ chối" : "Nội dung yêu cầu sửa";
  const unitName = fixtures.organisations.find(
    (item) => item.id === event.unitId,
  )?.name;
  const clubName = fixtures.organisations.find(
    (item) => item.id === event.clubId,
  )?.name;

  return (
    <section className="ue-workspace-section" data-screen="SC-F03-02">
      <PageHeader
        backHref={reviewPath + (history ? "/history" : "")}
        backLabel={history ? "Lịch sử duyệt" : "Hàng đợi duyệt"}
        eyebrow={`Người duyệt · ${unitName ?? event.unitId}`}
        title={event.title}
        description={clubName ? `CLB gửi: ${clubName}` : undefined}
        actions={
          <EventStatusBadge
            status={FIXTURE_STATUS_TO_NORMALIZED[event.status]}
            label={eventLabels[event.status]}
          />
        }
      />

      <StateError message={error} />
      {message && <AlertBanner kind="success">{message}</AlertBanner>}

      <EventSummary event={event} />

      {event.tickets.length > 0 && (
        <AlertBanner kind="info">
          Loại vé đã cấu hình:{" "}
          <strong>{event.tickets.map((ticket) => ticket.name).join(", ")}</strong>.
        </AlertBanner>
      )}

      {!history &&
        event.status === "Submitted" &&
        round &&
        (self ? (
          <AlertBanner kind="error">
            Bạn có quyền tổ chức tại CLB gửi đề xuất này nên không thể ghi quyết
            định.
          </AlertBanner>
        ) : (
          <form
            className="ue-decision-panel"
            onSubmit={(submission) => {
              submission.preventDefault();
              if (decision !== "Approved" && !reason.trim()) {
                setReasonError(
                  "Nhập " + reasonLabel.toLocaleLowerCase("vi") + ".",
                );
                const field = submission.currentTarget.elements.namedItem("reason");
                if (field instanceof HTMLElement) field.focus();
                return;
              }
              setReasonError("");
              setError("");
              setConfirm(true);
            }}
          >
            <div className="ue-form-section-head">
              <h2>Quyết định vòng {round.number}</h2>
              <p>
                Chọn kết quả duyệt. Yêu cầu chỉnh sửa hoặc từ chối bắt buộc có
                lý do rõ ràng.
              </p>
            </div>

            <div className="ue-decision-options" role="group" aria-label="Chọn quyết định duyệt">
              <button
                type="button"
                aria-pressed={decision === "Approved"}
                className={`ue-decision-chip is-approve ${decision === "Approved" ? "is-selected" : ""}`}
                onClick={() => {
                  setDecision("Approved");
                  setReasonError("");
                }}
              >
                <CheckCircle2 size={16} aria-hidden="true" />
                Phê duyệt
              </button>
              <button
                type="button"
                aria-pressed={decision === "Changes Requested"}
                className={`ue-decision-chip is-changes ${decision === "Changes Requested" ? "is-selected" : ""}`}
                onClick={() => {
                  setDecision("Changes Requested");
                  setReasonError("");
                }}
              >
                <AlertTriangle size={16} aria-hidden="true" />
                Cần chỉnh sửa
              </button>
              <button
                type="button"
                aria-pressed={decision === "Rejected"}
                className={`ue-decision-chip is-reject ${decision === "Rejected" ? "is-selected" : ""}`}
                onClick={() => {
                  setDecision("Rejected");
                  setReasonError("");
                }}
              >
                <XCircle size={16} aria-hidden="true" />
                Từ chối
              </button>
            </div>

            {decision !== "Approved" && (
              <div className="field-group">
                <label htmlFor="review-reason">{reasonLabel}</label>
                <textarea
                  id="review-reason"
                  name="reason"
                  rows={3}
                  value={reason}
                  placeholder="Nêu cụ thể điểm cần bổ sung hoặc lý do từ chối…"
                  aria-invalid={Boolean(reasonError)}
                  aria-describedby={
                    reasonError ? "review-reason-error" : undefined
                  }
                  onChange={(change) => setReason(change.target.value)}
                />
                {reasonError && (
                  <small
                    id="review-reason-error"
                    className="field-error"
                    role="alert"
                  >
                    {reasonError}
                  </small>
                )}
              </div>
            )}

            <div className="actions">
              <button
                type="submit"
                className={
                  decision === "Rejected"
                    ? "button-danger"
                    : decision === "Changes Requested"
                      ? "ue-btn-warning"
                      : undefined
                }
              >
                Xem xác nhận
              </button>
            </div>
          </form>
        ))}

      <History event={event} />

      {confirm && round && (
        <Confirm
          title="Xác nhận quyết định"
          label="Ghi quyết định"
          onClose={() => setConfirm(false)}
          onConfirm={() => {
            const result = update(
              "Ghi quyết định duyệt",
              event.title,
              (current) => {
                const stored = scopedEvent(
                  current,
                  event.id,
                  session,
                  "APPROVER",
                );
                const unitOrg = current.organisations.find(
                  (item) => item.id === stored.unitId,
                );
                if (!unitOrg?.active) {
                  throw new Error("Đơn vị duyệt không còn hoạt động.");
                }
                const activeRound = stored.rounds.at(-1);
                if (hasRole(session, "ORGANISER", stored.clubId))
                  throw new Error(
                    "Bạn không thể duyệt đề xuất của CLB mình tổ chức.",
                  );
                if (
                  !activeRound ||
                  activeRound.number !== round.number ||
                  stored.status !== "Submitted" ||
                  activeRound.decision
                ) {
                  throw new Error(
                    "Vòng này đã được xử lý. Hãy xem kết quả trong lịch sử.",
                  );
                }
                activeRound.decision = decision;
                activeRound.reason =
                  decision === "Approved" ? undefined : reason.trim();
                stored.status = decision;
              },
            );
            setConfirm(false);
            setError(result);
            setMessage(
              result ? "" : "Đã ghi quyết định cho vòng " + round.number + ".",
            );
          }}
        >
          <p>
            <strong>{event.title}</strong> · Vòng {round.number} ·{" "}
            {eventLabels[decision]}
          </p>
          {decision !== "Approved" && <p>{reason}</p>}
        </Confirm>
      )}
    </section>
  );
}

function TicketConfiguration({
  event,
  session,
}: {
  event: Event;
  session: Session;
}) {
  const { update, fixtures } = useUniEvent();
  const { errors, show, clear } = useFieldErrors();
  const [selection, setSelection] = useState<TicketType | "new" | null>(null);
  const [error, setError] = useState("");
  const locked = ticketLock(event);
  const available = fixtures?.organisations.some(
    (club) => club.id === event.clubId && club.active,
  );
  const ticket = typeof selection === "object" ? selection : null;
  const allocated = event.tickets.reduce((sum, item) => sum + item.quantity, 0);
  const pct =
    event.capacity > 0
      ? Math.min(100, Math.round((allocated / event.capacity) * 100))
      : 0;

  function select(next: TicketType | "new" | null) {
    setSelection(next);
    setError("");
    clear();
  }

  function save(submission: FormEvent<HTMLFormElement>) {
    submission.preventDefault();
    const form = submission.currentTarget;
    const data = new FormData(form);
    const name = String(data.get("name") ?? "").trim();
    function saleTime(field: "salesStart" | "salesEnd") {
      const input = String(data.get(field));
      return ticket && input === localDate(ticket[field])
        ? ticket[field]
        : readDate(input);
    }
    const next: TicketType = {
      id: ticket?.id ?? crypto.randomUUID(),
      name,
      price: Number(data.get("price")),
      quantity: Number(data.get("quantity")),
      limit: Number(data.get("limit")),
      allocated: ticket?.allocated ?? 0,
      salesStart: saleTime("salesStart"),
      salesEnd: saleTime("salesEnd"),
    };
    const issues: Record<string, string> = {};
    if (!name) issues.name = "Nhập tên loại vé.";
    const configuredQuantity = event.tickets
      .filter((item) => item.id !== next.id)
      .reduce((sum, item) => sum + item.quantity, next.quantity);
    if (configuredQuantity > event.capacity)
      issues.quantity = "Tổng số vé vượt sức chứa của sự kiện.";
    if (Date.parse(next.salesStart) <= Date.now())
      issues.salesStart = "Giờ mở bán phải ở tương lai.";
    if (!(next.salesStart < next.salesEnd && next.salesEnd <= event.start)) {
      issues.salesEnd =
        "Giờ mở bán phải trước giờ đóng bán. Giờ đóng bán phải trước hoặc bằng giờ bắt đầu sự kiện.";
    }
    setError("");
    if (show(form, issues)) return;
    const result = update(
      ticket ? "Sửa loại vé" : "Thêm loại vé",
      event.title,
      (current) => {
        const stored = scopedEvent(current, event.id, session, "ORGANISER");
        if (ticketLock(stored))
          throw new Error(
            "Cấu hình đã khóa từ giờ mở bán sớm nhất của sự kiện.",
          );
        if (
          !current.organisations.some(
            (club) => club.id === stored.clubId && club.active,
          )
        )
          throw new Error("CLB đã ngừng hoạt động.");
        if (
          !name ||
          !Number.isSafeInteger(next.price) ||
          next.price < 0 ||
          !Number.isSafeInteger(next.quantity) ||
          next.quantity <= 0 ||
          !Number.isSafeInteger(next.limit) ||
          next.limit <= 0
        ) {
          throw new Error(
            "Nhập tên, giá nguyên không âm, số lượng và giới hạn nguyên dương.",
          );
        }
        const tickets = ticket
          ? stored.tickets.map((item) => (item.id === ticket.id ? next : item))
          : [...stored.tickets, next];
        const issue = ticketError(tickets, stored.capacity, stored.start);
        if (issue) throw new Error(issue);
        if (tickets.some((item) => Date.parse(item.salesStart) <= Date.now()))
          throw new Error("Giờ mở bán sớm nhất phải ở tương lai.");
        stored.tickets = tickets;
      },
    );
    setError(result);
    if (!result) setSelection(null);
  }

  return (
    <section className="stack" data-screen="SC-F04-01">
      <div className="ue-capacity-panel">
        <div className="ue-subhead-row">
          <div>
            <h2 className="ue-subhead-title">Phân bổ sức chứa &amp; Cấu hình vé</h2>
            <p className="muted-meta">
              Giờ bán theo GMT+7. Tổng số lượng các loại vé không vượt sức chứa (
              {event.capacity}).
            </p>
          </div>
          {available && !locked && (
            <button type="button" onClick={() => select("new")}>
              <Plus size={16} aria-hidden="true" />
              Thêm loại vé
            </button>
          )}
        </div>

        <div className="capacity-block">
          <div className="capacity-labels">
            <span>
              Đã phân bổ: <strong>{allocated}</strong> / {event.capacity} vé
            </span>
            <span>
              Còn lại: <strong>{Math.max(0, event.capacity - allocated)}</strong>{" "}
              chỗ
            </span>
          </div>
          <div className="capacity-track" aria-hidden="true">
            <div className="capacity-fill" style={{ width: `${pct}%` }} />
          </div>
        </div>

        {locked ? (
          <AlertBanner kind="error">
            <Lock
              size={14}
              aria-hidden="true"
              style={{ verticalAlign: "text-bottom", marginRight: "0.35rem" }}
            />
            Cấu hình đã khóa từ giờ mở bán sớm nhất của sự kiện.
          </AlertBanner>
        ) : !available ? (
          <AlertBanner kind="warning">
            CLB đã ngừng hoạt động. Không thể cấu hình vé.
          </AlertBanner>
        ) : null}
      </div>

      {available && !locked && selection && (
        <form
          className="ue-form-section"
          key={ticket?.id ?? "new"}
          onSubmit={save}
        >
          <div className="ue-form-section-head">
            <h3>{ticket ? "Sửa loại vé" : "Thêm loại vé"}</h3>
            <p>Thiết lập giá VND, số lượng, giới hạn và khung giờ mở bán.</p>
          </div>
          <div className="field-group">
            <label htmlFor="ticket-name">Tên loại vé</label>
            <input
              id="ticket-name"
              name="name"
              defaultValue={ticket?.name}
              required
              {...fieldError(errors, "name")}
            />
            <FieldError errors={errors} name="name" />
          </div>
          <div className="form-grid">
            <label>
              Giá (VND)
              <input
                name="price"
                type="number"
                min={0}
                step={1}
                defaultValue={ticket?.price ?? 0}
                required
              />
            </label>
            <div className="field-group">
              <label htmlFor="ticket-quantity">Số lượng</label>
              <input
                id="ticket-quantity"
                name="quantity"
                type="number"
                min={1}
                step={1}
                defaultValue={ticket?.quantity}
                required
                {...fieldError(errors, "quantity")}
              />
              <FieldError errors={errors} name="quantity" />
            </div>
            <label>
              Giới hạn mỗi tài khoản
              <input
                name="limit"
                type="number"
                min={1}
                step={1}
                defaultValue={ticket?.limit ?? 1}
                required
              />
            </label>
            <div className="field-group">
              <label htmlFor="ticket-start">Mở bán (GMT+7)</label>
              <input
                id="ticket-start"
                name="salesStart"
                type="datetime-local"
                defaultValue={ticket ? localDate(ticket.salesStart) : undefined}
                required
                {...fieldError(errors, "salesStart")}
              />
              <FieldError errors={errors} name="salesStart" />
            </div>
            <div className="field-group">
              <label htmlFor="ticket-end">Đóng bán (GMT+7)</label>
              <input
                id="ticket-end"
                name="salesEnd"
                type="datetime-local"
                defaultValue={ticket ? localDate(ticket.salesEnd) : undefined}
                required
                {...fieldError(errors, "salesEnd")}
              />
              <FieldError errors={errors} name="salesEnd" />
            </div>
          </div>
          <StateError message={error} />
          <div className="actions">
            <button type="submit">Lưu loại vé</button>
            <button
              type="button"
              className="secondary"
              onClick={() => select(null)}
            >
              Hủy
            </button>
          </div>
        </form>
      )}

      {event.tickets.length === 0 ? (
        <EmptyState
          title="Chưa có loại vé nào"
          description="Cần ít nhất một loại vé hợp lệ trước khi công bố sự kiện."
        />
      ) : (
        <div className="ue-ticket-tier-grid">
          {event.tickets.map((item) => (
            <article key={item.id} className="ue-ticket-tier-card">
              <div className="ue-ticket-tier-head">
                <h3 className="ue-ticket-tier-name">{item.name}</h3>
                {available && !locked ? (
                  <button
                    type="button"
                    className="secondary"
                    aria-label={"Sửa " + item.name}
                    onClick={() => select(item)}
                  >
                    <Pencil size={14} aria-hidden="true" />
                    Sửa
                  </button>
                ) : (
                  <span className="ue-status-badge ue-status-draft">Chỉ đọc</span>
                )}
              </div>
              <div
                className={`ue-ticket-tier-price ${item.price === 0 ? "is-free" : ""}`}
              >
                {formatMoney(item.price)}
              </div>
              <div className="ue-ticket-tier-meta">
                <span className="ue-ticket-tier-meta-row">
                  <Ticket size={14} aria-hidden="true" />
                  Số lượng: <strong>{item.quantity}</strong> · Giới hạn{" "}
                  <strong>{item.limit}</strong> vé/tài khoản
                </span>
                <span className="ue-ticket-tier-meta-row">
                  <Calendar size={14} aria-hidden="true" />
                  {formatDate(item.salesStart)} – {formatDate(item.salesEnd)}{" "}
                  (GMT+7)
                </span>
              </div>
            </article>
          ))}
        </div>
      )}
    </section>
  );
}

function Staff({
  event,
  fixtures,
  session,
}: {
  event: Event;
  fixtures: Fixtures;
  session: Session;
}) {
  const { update } = useUniEvent();
  const [account, setAccount] = useState("");
  const [intent, setIntent] = useState<{ id: string; remove: boolean } | null>(
    null,
  );
  const [feedback, setFeedback] = useState({ error: "", message: "" });
  const eligible = fixtures.accounts.filter(
    (user) =>
      user.verified &&
      !user.locked &&
      !event.checkerIds.includes(user.id),
  );

  return (
    <section className="stack" data-screen="SC-F01-07">
      <StateError message={feedback.error} />
      {feedback.message && (
        <AlertBanner kind="success">{feedback.message}</AlertBanner>
      )}

      <section className="panel stack">
        <div className="ue-section-title-row">
          <h2 className="ue-subhead-title">Người soát vé được giao</h2>
          <span className="ue-count-pill">{event.checkerIds.length} người</span>
        </div>

        {event.checkerIds.length === 0 ? (
          <EmptyState
            title="Chưa gán người soát vé"
            description="Chọn tài khoản đủ điều kiện bên dưới để gán quyền soát vé cho sự kiện này."
          />
        ) : (
          <div className="ue-member-list">
            {event.checkerIds.map((id) => {
              const user = fixtures.accounts.find((u) => u.id === id);
              return (
                <div key={id} className="ue-member-row">
                  <div className="ue-member-info">
                    <span className="ue-avatar-md" aria-hidden="true">
                      <UserCheck size={16} />
                    </span>
                    <div className="ue-member-meta">
                      <strong>{user?.displayName ?? id}</strong>
                      <span>
                        <code>{id}</code> · Người soát vé sự kiện
                      </span>
                    </div>
                  </div>
                  <button
                    type="button"
                    className="secondary"
                    onClick={() => setIntent({ id, remove: true })}
                  >
                    <UserMinus size={15} aria-hidden="true" />
                    Gỡ quyền
                  </button>
                </div>
              );
            })}
          </div>
        )}
      </section>

      <form
        className="ue-form-section"
        onSubmit={(submission) => {
          submission.preventDefault();
          if (account) setIntent({ id: account, remove: false });
        }}
      >
        <div className="ue-form-section-head">
          <h3>Gán người soát vé mới</h3>
          <p>Chỉ tài khoản đã xác minh, đang hoạt động và không phải quản trị viên.</p>
        </div>
        <div className="ue-filter-row">
          <div className="ue-select-field" style={{ flex: "1 1 18rem" }}>
            <label className="ue-field-label" htmlFor="staff-account">
              Tài khoản được gán
            </label>
            <select
              id="staff-account"
              value={account}
              required
              onChange={(change) => setAccount(change.target.value)}
            >
              <option value="">Chọn tài khoản</option>
              {eligible.map((user) => (
                <option key={user.id} value={user.id}>
                  {user.displayName}
                </option>
              ))}
            </select>
          </div>
          <button type="submit" disabled={!account}>
            <UserPlus size={15} aria-hidden="true" />
            Gán người soát vé
          </button>
        </div>
      </form>

      {intent && (
        <Confirm
          title={intent.remove ? "Gỡ quyền soát vé" : "Gán người soát vé"}
          label="Xác nhận"
          onClose={() => setIntent(null)}
          onConfirm={() => {
            const label = intent.remove
              ? "Gỡ quyền soát vé"
              : "Gán người soát vé";
            const result = update(label, event.title, (current) => {
              const stored = scopedEvent(
                current,
                event.id,
                session,
                "ORGANISER",
              );
              const target = current.accounts.find(
                (item) => item.id === intent.id,
              );
              if (
                !target ||
                (!intent.remove && (!target.verified || target.locked))
              )
                throw new Error("Tài khoản không đủ điều kiện.");
              if (intent.remove) {
                if (!stored.checkerIds.includes(target.id))
                  throw new Error("Quyền đã được gỡ.");
                stored.checkerIds = stored.checkerIds.filter(
                  (id) => id !== target.id,
                );
                target.roles = target.roles.filter(
                  (role) =>
                    !(role.role === "CHECKER" && role.scopeId === stored.id),
                );
              } else {
                if (stored.checkerIds.includes(target.id))
                  throw new Error("Tài khoản đã có quyền.");
                stored.checkerIds.push(target.id);
                target.roles.push({
                  role: "CHECKER",
                  scopeType: "EVENT",
                  scopeId: stored.id,
                });
              }
            });
            setIntent(null);
            if (!result) setAccount("");
            setFeedback({
              error: result,
              message: result ? "" : "Đã cập nhật phân công.",
            });
          }}
        >
          <p>
            {fixtures.accounts.find((user) => user.id === intent.id)
              ?.displayName}{" "}
            · Người soát vé · {event.title}
          </p>
        </Confirm>
      )}
    </section>
  );
}
