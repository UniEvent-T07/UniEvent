"use client";

import Image from "next/image";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import qrcode from "qrcode-generator";
import {
  ArrowLeft,
  ArrowRight,
  Building2,
  Calendar,
  CheckCircle2,
  Clock,
  FlaskConical,
  MapPin,
  QrCode,
  RefreshCw,
  Ticket as TicketIcon,
  XCircle,
} from "lucide-react";
import {
  AlertBanner,
  CopyFieldRow,
  EmptyState,
  PageHeader,
  computeTicketSalesState,
  isTicketTierBookable,
  readCurrentTimestampMs,
} from "../../components/ui";
import { formatDate, formatMoney, formatTimestamp, hasRole } from "./fixtures";
import type { Event, Fixtures, Session } from "./fixtures";
import { issue, orderLabel, remainingTickets, reservationStatus, reserve } from "./sales-fixtures";
import type { Reservation, Ticket } from "./sales-fixtures";
import { useUniEvent } from "./shell";
import { Confirm, Forbidden, StateError } from "./ui";

export const myTicketsPath = "/workspace/my-tickets";
const orderPath = "/workspace/orders/";

export function useClock() {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const sync = () => setNow(Date.now());
    const handleVisibility = () => {
      if (document.visibilityState === "visible") sync();
    };
    const timer = window.setInterval(sync, 1000);
    document.addEventListener("visibilitychange", handleVisibility);
    window.addEventListener("focus", sync);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", handleVisibility);
      window.removeEventListener("focus", sync);
    };
  }, []);
  return now;
}

export function SampleQr({ value, alt }: { value: string; alt: string }) {
  const qr = qrcode(0, "M");
  qr.addData(value);
  qr.make();
  return (
    <div className="ue-qr-frame">
      <Image
        className="sample-qr"
        src={qr.createDataURL(6, 24)}
        alt={alt}
        width={220}
        height={220}
        unoptimized
      />
    </div>
  );
}

export function EventTickets({
  event,
  fixtures,
  initialTicket,
}: {
  event: Event;
  fixtures: Fixtures;
  initialTicket?: string;
}) {
  const { auth, update } = useUniEvent();
  const router = useRouter();
  const now = useClock();
  const [selected, setSelected] = useState(initialTicket ?? "");
  const [error, setError] = useState("");
  const request = useRef<string | null>(null);
  const pending = useRef(false);
  const attendee =
    auth.state === "ready" && hasRole(auth.session, "ATTENDEE")
      ? auth.session
      : null;
  const ticket = event.tickets.find((item) => item.id === selected);

  function remaining(type: Event["tickets"][number]) {
    return remainingTickets(fixtures.sales, type, now);
  }
  function status(type: Event["tickets"][number]) {
    const computed = computeTicketSalesState(
      {
        salesStart: type.salesStart,
        salesEnd: type.salesEnd,
        availableCount: remaining(type),
      },
      now,
    );
    if (computed === "UPCOMING") {
      return { label: "Sắp mở bán", tone: "ue-status-submitted" };
    }
    if (computed === "ENDED") {
      return { label: "Đã đóng bán", tone: "ue-status-draft" };
    }
    if (computed === "SOLD_OUT") {
      return { label: "Hết vé", tone: "ue-status-rejected" };
    }
    return { label: "Đang mở bán", tone: "ue-status-published" };
  }

  const selectedBookable = ticket
    ? isTicketTierBookable(
        {
          salesStart: ticket.salesStart,
          salesEnd: ticket.salesEnd,
          availableCount: remaining(ticket),
        },
        now,
      )
    : false;
  const unavailableSelectedTicket = Boolean(selected && ticket && !selectedBookable);

  function book() {
    if (!ticket || !attendee || pending.current) return;
    const liveNow = readCurrentTimestampMs();
    if (
      !isTicketTierBookable(
        {
          salesStart: ticket.salesStart,
          salesEnd: ticket.salesEnd,
          availableCount: remainingTickets(fixtures.sales, ticket, liveNow),
        },
        liveNow,
      )
    ) {
      setError("Loại vé hiện nằm ngoài giờ bán hoặc đã hết suất.");
      return;
    }
    pending.current = true;
    const requestId = request.current ?? crypto.randomUUID();
    request.current = requestId;
    let destination = "";
    const err = update(null, event.title, (data) => {
      const order = reserve(data, attendee.id, event.id, ticket.id, requestId);
      const issued = data.sales.tickets.find(
        (item) => item.reservationId === order.id,
      );
      destination = issued
        ? myTicketsPath + "/" + issued.id
        : orderPath + order.id;
    });
    if (err) {
      setError(err);
      pending.current = false;
      return;
    }
    router.push(destination);
  }

  return (
    <section
      id="event-tickets"
      className="ue-ticket-section"
      data-screen="SC-F05-01"
      aria-labelledby="fixture-tickets-heading"
    >
      <div className="ue-section-heading-group">
        <h2 id="fixture-tickets-heading" className="ue-section-title">
          Loại vé
        </h2>
        <p className="ue-section-subtitle">
          Chọn loại vé đang mở bán để giữ suất hoặc nhận vé miễn phí ngay.
        </p>
      </div>

      {event.tickets.length === 0 ? (
        <EmptyState
          title="Chưa có loại vé để hiển thị"
          description="Ban tổ chức chưa cấu hình loại vé cho sự kiện này."
        />
      ) : (
        <ul className="ue-ticket-tier-grid">
          {event.tickets.map((type) => {
            const state = status(type);
            const left = remaining(type);
            const pct =
              type.quantity > 0
                ? Math.min(100, Math.round((left / type.quantity) * 100))
                : 0;
            const next =
              "/events/" + event.id + "?ticket=" + encodeURIComponent(type.id);
            return (
              <li
                className={`ue-ticket-tier-card ${selected === type.id ? "is-selected" : ""}`}
                key={type.id}
              >
                <div className="ue-ticket-tier-head">
                  <h3 className="ue-ticket-tier-name">{type.name}</h3>
                  <span className={`ue-status-badge ${state.tone}`}>
                    {state.label}
                  </span>
                </div>
                <div
                  className={`ue-ticket-tier-price ${type.price === 0 ? "is-free" : ""}`}
                >
                  {formatMoney(type.price)}
                </div>

                <div className="ue-availability-bar">
                  <div className="ue-availability-labels">
                    <span>Còn lại</span>
                    <span>
                      {left} / {type.quantity} vé
                    </span>
                  </div>
                  <div className="ue-availability-track" aria-hidden="true">
                    <div
                      className="ue-availability-fill"
                      style={{ width: `${pct}%` }}
                    />
                  </div>
                </div>

                <div className="ue-ticket-tier-meta">
                  <span className="ue-ticket-tier-meta-row">
                    <TicketIcon size={14} aria-hidden="true" />
                    Giới hạn {type.limit} vé mỗi tài khoản
                  </span>
                  <span className="ue-ticket-tier-meta-row">
                    <Clock size={14} aria-hidden="true" />
                    {formatDate(type.salesStart)} – {formatDate(type.salesEnd)}{" "}
                    (GMT+7)
                  </span>
                </div>

                {state.label === "Đang mở bán" && (
                  <div className="ue-ticket-tier-foot">
                    {attendee ? (
                      <button
                        type="button"
                        className="ue-full-cta"
                        onClick={() => {
                          request.current = null;
                          setError("");
                          setSelected(type.id);
                        }}
                      >
                        Chọn vé {type.name}
                        <ArrowRight size={15} aria-hidden="true" />
                      </button>
                    ) : auth.state === "ready" ? (
                      <AlertBanner kind="info">
                        Cần quyền Người tham dự để giữ vé.
                      </AlertBanner>
                    ) : (
                      <Link
                        className="button ue-full-cta"
                        href={"/login?" + new URLSearchParams({ next })}
                      >
                        Đăng nhập để giữ vé
                        <ArrowRight size={15} aria-hidden="true" />
                      </Link>
                    )}
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      )}

      {unavailableSelectedTicket && ticket && (
        <AlertBanner kind="warning">
          Loại vé <strong>{ticket.name}</strong> hiện nằm ngoài thời gian mở bán
          hoặc đã hết suất nên không thể mở hộp xác nhận giữ vé.
        </AlertBanner>
      )}

      {ticket && attendee && selectedBookable && (
        <Confirm
          title="Xác nhận giữ một vé"
          label={
            ticket.price === 0 ? "Nhận vé miễn phí" : "Giữ vé và mở VietQR"
          }
          onConfirm={book}
          onClose={() => {
            setSelected("");
            setError("");
          }}
        >
          <p>
            <strong>{event.title}</strong> · {ticket.name} · 1 vé
          </p>
          <p>
            Tổng thanh toán: <strong>{formatMoney(ticket.price)}</strong>
          </p>
          {ticket.price > 0 && (
            <p className="muted-meta">
              Đơn trả phí giữ suất 15 phút kể từ khi tạo.
            </p>
          )}
          <StateError message={error} />
        </Confirm>
      )}
    </section>
  );
}

export function Checkout({
  fixtures,
  session,
  orderId,
}: {
  fixtures: Fixtures;
  session: Session;
  orderId: string;
}) {
  const { update } = useUniEvent();
  const now = useClock();
  const [error, setError] = useState("");
  const [unavailable, setUnavailable] = useState(false);
  const [message, setMessage] = useState("");
  const order = fixtures.sales.reservations.find(
    (item) => item.id === orderId && item.attendeeId === session.id,
  );
  if (!order) return <Forbidden />;
  const status = reservationStatus(order, now);
  const event = fixtures.events.find((item) => item.id === order.eventId);
  const ticketType = event?.tickets.find((t) => t.id === order.ticketTypeId);
  const ticket = fixtures.sales.tickets.find(
    (item) => item.reservationId === order.id,
  );
  const exceptions = fixtures.sales.exceptions.filter(
    (item) => item.reservationId === order.id && !item.resolution,
  );
  const seconds = Math.max(
    0,
    Math.ceil((Date.parse(order.expiresAt) - now) / 1000),
  );
  const countdown =
    Math.floor(seconds / 60) + ":" + String(seconds % 60).padStart(2, "0");

  function simulate(action: "confirm" | "expire" | "issue") {
    const result = update(null, orderId, (data) => {
      const current = data.sales.reservations.find(
        (item) => item.id === orderId && item.attendeeId === session.id,
      );
      if (!current) throw new Error("Đơn không khả dụng.");
      if (action === "issue") {
        issue(data.sales, current);
        const exception = data.sales.exceptions.find(
          (item) =>
            item.reservationId === current.id &&
            item.kind === "ISSUANCE_FAILURE" &&
            !item.resolution,
        );
        if (exception) exception.resolution = "Đã phát vé mẫu.";
      } else {
        if (reservationStatus(current) !== "HOLDING")
          throw new Error("Đơn đã đổi trạng thái.");
        current.status = action === "confirm" ? "CONFIRMED" : "EXPIRED";
        if (action === "confirm") current.confirmedAt = new Date().toISOString();
      }
    });
    setError(result);
    setMessage("");
  }

  const badgeTone = order.released
    ? "ue-status-draft"
    : status === "ISSUED"
      ? "ue-status-published"
      : status === "EXPIRED"
        ? "ue-status-rejected"
        : "ue-status-changes_requested";
  const BadgeIcon =
    status === "ISSUED" || order.released
      ? CheckCircle2
      : status === "EXPIRED"
        ? XCircle
        : Clock;

  return (
    <section className="ue-workspace-section" data-screen="SC-F05-02">
      <PageHeader
        backHref={myTicketsPath}
        backLabel="Vé của tôi"
        eyebrow="Người tham dự · Dữ liệu mẫu"
        title="Thanh toán VietQR"
        description={`${event?.title ?? "Đơn đặt vé"}${ticketType ? ` · ${ticketType.name}` : ""}`}
        actions={
          !unavailable ? (
            <span className={`ue-status-badge ${badgeTone}`}>
              <BadgeIcon size={14} aria-hidden="true" />
              {orderLabel(order, now)}
            </span>
          ) : undefined
        }
      />

      {!unavailable && exceptions.length > 0 && (
        <AlertBanner kind="warning">
          Đơn có khoản cần đối soát. Hãy giữ mã hóa đơn{" "}
          <code>{order.invoice}</code> khi liên hệ hỗ trợ.
        </AlertBanner>
      )}

      <div className="ue-checkout-layout">
        <section className="panel stack">
          <div className="ue-ticket-tier-head">
            <h2>{event?.title ?? "Đơn đặt vé"}</h2>
            {order.amount > 0 && status === "HOLDING" && !unavailable && (
              <span className="ue-countdown-pill">
                <Clock size={15} aria-hidden="true" />
                Còn lại {countdown}
              </span>
            )}
          </div>

          <dl className="facts settlement">
            <div>
              <dt>Mã hóa đơn</dt>
              <dd>
                <code>{order.invoice}</code>
              </dd>
            </div>
            <div>
              <dt>Số tiền đã lưu</dt>
              <dd>
                <strong>{formatMoney(order.amount)}</strong>
              </dd>
            </div>
            {order.amount > 0 && (
              <div>
                <dt>Hạn giữ gốc (GMT+7)</dt>
                <dd>
                  <time dateTime={order.expiresAt}>
                    {formatTimestamp(order.expiresAt)}
                  </time>
                </dd>
              </div>
            )}
          </dl>

          {unavailable ? (
            <AlertBanner kind="error">
              Chưa đọc được trạng thái của hóa đơn {order.invoice}. Hãy kiểm tra
              lại trước khi thao tác.
            </AlertBanner>
          ) : order.released ? (
            <AlertBanner kind="info">
              Đã ghi nhận khoản hoàn ngoài hệ thống.
            </AlertBanner>
          ) : status === "CONFIRMED" ? (
            <AlertBanner kind="success">
              Đã xác nhận thanh toán mẫu. Vé sẽ hiện trong Vé của tôi sau khi
              phát hành.
            </AlertBanner>
          ) : status === "EXPIRED" ? (
            <AlertBanner kind="error">
              Hạn giữ đã qua. Có thể quay lại sự kiện để tạo đơn mới nếu còn vé.
            </AlertBanner>
          ) : status === "ISSUED" && ticket ? (
            <div>
              <Link className="button" href={myTicketsPath + "/" + ticket.id}>
                <QrCode size={16} aria-hidden="true" />
                Mở vé đã phát
              </Link>
            </div>
          ) : (
            <ol className="ue-step-list">
              <li>
                <span className="ue-step-num">1</span>
                <span>
                  Quét mã VietQR minh họa bên cạnh (chế độ dữ liệu mẫu, không
                  dùng chuyển khoản thật).
                </span>
              </li>
              <li>
                <span className="ue-step-num">2</span>
                <span>
                  Giữ đúng mã hóa đơn <code>{order.invoice}</code> và kiểm tra
                  trạng thái sau khi hoàn tất.
                </span>
              </li>
            </ol>
          )}

          <div className="actions">
            <button
              type="button"
              className="secondary"
              onClick={() => {
                setUnavailable(false);
                setMessage(
                  "Đã đọc lại trạng thái mẫu của " + order.invoice + ".",
                );
              }}
            >
              <RefreshCw size={15} aria-hidden="true" />
              {unavailable ? "Thử lại" : "Kiểm tra trạng thái"}
            </button>
            {event && status === "EXPIRED" && (
              <Link className="button secondary" href={"/events/" + event.id}>
                <ArrowLeft size={15} aria-hidden="true" />
                Về sự kiện
              </Link>
            )}
          </div>
          <StateError message={error} />
          {message && <AlertBanner kind="success">{message}</AlertBanner>}
        </section>

        {!unavailable && status === "HOLDING" && (
          <aside
            className="ue-qr-stage ue-checkout-qr-aside"
            aria-label="Mã QR thanh toán mẫu"
          >
            <span className="ue-mode-pill">
              <FlaskConical size={13} aria-hidden="true" />
              VietQR minh họa · Dữ liệu mẫu
            </span>
            <SampleQr
              value={"UNIEVENT-DEMO:" + order.invoice + ":" + order.amount}
              alt="Mã QR checkout mẫu, không dùng để chuyển khoản"
            />
            <div className="stack" style={{ width: "100%" }}>
              <CopyFieldRow
                label="Số tiền chuyển khoản"
                value={formatMoney(order.amount)}
                copyText={String(order.amount)}
              />
              <CopyFieldRow
                label="Nội dung chuyển khoản"
                value={order.invoice}
                copyText={order.invoice}
                mono
              />
            </div>
            <p className="muted-meta">
              SePay VietQR · Chuyển khoản VND (mã minh họa, không dùng chuyển
              khoản thật).
            </p>
          </aside>
        )}
      </div>

      <details className="panel demo-tools">
        <summary>Điều khiển dữ liệu mẫu</summary>
        <div className="actions">
          {status === "HOLDING" && (
            <>
              <button
                type="button"
                className="secondary"
                onClick={() => simulate("confirm")}
              >
                Mô phỏng xác nhận thanh toán
              </button>
              <button
                type="button"
                className="secondary"
                onClick={() => simulate("expire")}
              >
                Mô phỏng hết hạn
              </button>
            </>
          )}
          {status === "CONFIRMED" &&
            !order.released &&
            !exceptions.some((item) => item.kind === "ISSUANCE_FAILURE") && (
              <button
                type="button"
                className="secondary"
                onClick={() => simulate("issue")}
              >
                Mô phỏng phát vé
              </button>
            )}
          <button
            type="button"
            className="secondary"
            onClick={() => {
              setUnavailable(true);
              setMessage("");
            }}
          >
            Mô phỏng lỗi đọc trạng thái
          </button>
        </div>
      </details>
    </section>
  );
}

export function MyTickets({
  fixtures,
  session,
  ticketId,
}: {
  fixtures: Fixtures;
  session: Session;
  ticketId?: string;
}) {
  const now = useClock();
  const orders = fixtures.sales.reservations.filter(
    (order) => order.attendeeId === session.id,
  );
  const owned = fixtures.sales.tickets.filter((ticket) =>
    orders.some((order) => order.id === ticket.reservationId),
  );
  function eventFor(order: Reservation) {
    return fixtures.events.find((event) => event.id === order.eventId);
  }
  if (ticketId) {
    const ticket = owned.find((item) => item.id === ticketId);
    const order = orders.find((item) => item.id === ticket?.reservationId);
    if (!ticket || !order) return <Forbidden />;
    return (
      <TicketDetail
        ticket={ticket}
        order={order}
        event={eventFor(order)}
        clubName={
          fixtures.organisations.find(
            (org) => org.id === eventFor(order)?.clubId,
          )?.name
        }
      />
    );
  }
  const pending = orders.filter((order) => order.status !== "ISSUED");
  return (
    <section className="ue-workspace-section" data-screen="SC-F06-01">
      <PageHeader
        eyebrow="Người tham dự"
        title="Vé của tôi"
        description="Xem vé QR đã phát hành và trạng thái các đơn giữ chỗ của bạn."
      />

      <section className="stack" aria-labelledby="fixture-issued-heading">
        <div className="ue-section-title-row">
          <h2 id="fixture-issued-heading" className="ue-subhead-title">
            Vé đã phát
          </h2>
          <span className="ue-count-pill">{owned.length} vé</span>
        </div>

        {owned.length ? (
          <div className="ue-pass-grid">
            {owned.map((ticket) => {
              const order = orders.find(
                (item) => item.id === ticket.reservationId,
              )!;
              const event = eventFor(order);
              const typeName =
                event?.tickets.find((type) => type.id === order.ticketTypeId)
                  ?.name ?? "—";
              return (
                <article className="ue-pass-card" key={ticket.id}>
                  <div className="ue-pass-head">
                    <h3 className="ue-pass-title">
                      {event?.title ?? ticket.id}
                    </h3>
                    <span className="ue-status-badge ue-status-published">
                      <CheckCircle2 size={13} aria-hidden="true" />
                      Đã phát vé
                    </span>
                  </div>
                  <div className="ue-pass-meta">
                    <span className="ue-ticket-tier-meta-row">
                      <TicketIcon size={14} aria-hidden="true" />
                      {typeName.toLowerCase() ===
                      formatMoney(order.amount).toLowerCase()
                        ? typeName
                        : `${typeName} · ${formatMoney(order.amount)}`}
                    </span>
                    {event && (
                      <>
                        <span className="ue-ticket-tier-meta-row">
                          <Calendar size={14} aria-hidden="true" />
                          {formatDate(event.start)} (GMT+7)
                        </span>
                        <span className="ue-ticket-tier-meta-row">
                          <MapPin size={14} aria-hidden="true" />
                          {event.location}
                        </span>
                      </>
                    )}
                  </div>
                  <div className="ue-pass-foot">
                    <code className="mono">{ticket.qr}</code>
                    <Link
                      className="button"
                      href={myTicketsPath + "/" + ticket.id}
                    >
                      <QrCode size={15} aria-hidden="true" />
                      Mở QR vé
                    </Link>
                  </div>
                </article>
              );
            })}
          </div>
        ) : (
          <EmptyState
            title="Bạn chưa có vé đã phát"
            description="Khám phá danh mục sự kiện để đặt vé miễn phí hoặc thanh toán qua VietQR."
            action={
              <Link className="button" href="/">
                Xem sự kiện
              </Link>
            }
          />
        )}
      </section>

      <section className="stack" aria-labelledby="fixture-pending-heading">
        <div className="ue-section-title-row">
          <h2 id="fixture-pending-heading" className="ue-subhead-title">
            Đơn đang xử lý và đã hết hạn
          </h2>
          <span className="ue-count-pill">{pending.length} đơn</span>
        </div>

        {pending.length === 0 ? (
          <EmptyState
            title="Không có đơn đang chờ"
            description="Tất cả đơn giữ chỗ của bạn đã hoàn tất."
          />
        ) : (
          <div className="ue-order-list">
            {pending.map((order) => {
              const st = reservationStatus(order, now);
              const tone = order.released
                ? "ue-status-draft"
                : st === "EXPIRED"
                  ? "ue-status-rejected"
                  : "ue-status-changes_requested";
              return (
                <article className="ue-order-row-card" key={order.id}>
                  <div className="ue-order-row-main">
                    <strong>{eventFor(order)?.title ?? "Đơn đặt vé"}</strong>
                    <span className="muted-meta">
                      Mã hóa đơn: <code>{order.invoice}</code> ·{" "}
                      {formatMoney(order.amount)}
                    </span>
                  </div>
                  <div className="ue-order-row-right">
                    <span className={`ue-status-badge ${tone}`}>
                      {orderLabel(order, now)}
                    </span>
                    <Link
                      className="button secondary"
                      href={orderPath + order.id}
                    >
                      Xem đơn
                      <ArrowRight size={14} aria-hidden="true" />
                    </Link>
                  </div>
                </article>
              );
            })}
          </div>
        )}
      </section>
    </section>
  );
}

function TicketDetail({
  ticket,
  order,
  event,
  clubName,
}: {
  ticket: Ticket;
  order: Reservation;
  event?: Event;
  clubName?: string;
}) {
  const typeName =
    event?.tickets.find((type) => type.id === order.ticketTypeId)?.name ?? "—";
  return (
    <section className="ue-workspace-section" data-screen="SC-F06-01">
      <PageHeader
        backHref={myTicketsPath}
        backLabel="Vé của tôi"
        eyebrow="Vé điện tử · Dữ liệu mẫu"
        title={event?.title ?? "Chi tiết vé"}
        actions={
          <span className="ue-status-badge ue-status-published">
            <CheckCircle2 size={14} aria-hidden="true" />
            Đã phát vé
          </span>
        }
      />

      <article className="ue-pass-detail-card">
        <div className="ue-pass-qr-col">
          <SampleQr value={ticket.qr} alt="QR vé đã phát" />
          <div style={{ width: "100%" }}>
            <CopyFieldRow
              label="Mã quét mẫu"
              value={ticket.qr}
              copyText={ticket.qr}
              mono
            />
          </div>
          <p className="muted-meta">
            Xuất trình QR khi đến cổng. Mã này dùng cho lượt quét dữ liệu mẫu.
          </p>
        </div>

        <div className="ue-pass-info-col">
          <h2>Thông tin vé</h2>
          <dl className="ue-info-list">
            <div className="ue-info-item">
              <dt className="ue-info-term">
                <span className="ue-info-icon" aria-hidden="true">
                  <TicketIcon size={18} />
                </span>
                <span>Loại vé &amp; Giá chốt</span>
              </dt>
              <dd className="ue-info-value">
                {typeName.toLowerCase() ===
                formatMoney(order.amount).toLowerCase()
                  ? typeName
                  : `${typeName} · ${formatMoney(order.amount)}`}
              </dd>
            </div>
            {event && (
              <>
                <div className="ue-info-item">
                  <dt className="ue-info-term">
                    <span className="ue-info-icon" aria-hidden="true">
                      <Calendar size={18} />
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
                      <MapPin size={18} />
                    </span>
                    <span>Địa điểm</span>
                  </dt>
                  <dd className="ue-info-value">{event.location}</dd>
                </div>
              </>
            )}
            {clubName && (
              <div className="ue-info-item">
                <dt className="ue-info-term">
                  <span className="ue-info-icon" aria-hidden="true">
                    <Building2 size={18} />
                  </span>
                  <span>CLB tổ chức</span>
                </dt>
                <dd className="ue-info-value">{clubName}</dd>
              </div>
            )}
          </dl>
        </div>
      </article>
    </section>
  );
}
