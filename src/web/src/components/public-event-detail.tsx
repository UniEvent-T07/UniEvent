"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import {
  ArrowLeft,
  ArrowRight,
  Building2,
  Calendar,
  Clock,
  MapPin,
  Ticket,
  Users,
} from "lucide-react";
import {
  EmptyState,
  ErrorState,
  formatEventPriceRange,
  formatVndAmount,
  summarizePublicTicketAvailability,
} from "./ui";
import {
  ApiError,
  fetchApiJson,
  formatDateTimeGmt7,
  type PublicEventItem,
} from "../lib/events-api";

type State =
  | { status: "loading" }
  | { status: "not-found" }
  | { status: "error"; message: string }
  | { status: "ready"; event: PublicEventItem };

function getTicketStatus(
  tt: PublicEventItem["ticketTypes"][number],
  now: number,
) {
  const start = Date.parse(tt.salesStart);
  const end = Date.parse(tt.salesEnd);
  if (Number.isFinite(start) && start > now) {
    return { label: "Sắp mở bán", tone: "ue-status-submitted" };
  }
  if (Number.isFinite(end) && end <= now) {
    return { label: "Đã đóng bán", tone: "ue-status-draft" };
  }
  if (tt.availableCount <= 0) {
    return { label: "Hết vé", tone: "ue-status-rejected" };
  }
  return { label: "Đang mở bán", tone: "ue-status-published" };
}

export default function PublicEventDetail({ eventId }: { eventId: string }) {
  const [state, setState] = useState<State>({ status: "loading" });
  const [reloadCount, setReloadCount] = useState(0);
  const [now, setNow] = useState<number>(() => Date.now());

  useEffect(() => {
    if (state.status !== "ready") return;
    let nextBoundary: number | null = null;
    for (const tt of state.event.ticketTypes) {
      for (const raw of [tt.salesStart, tt.salesEnd]) {
        const ts = Date.parse(raw);
        if (Number.isFinite(ts) && ts > now) {
          if (nextBoundary === null || ts < nextBoundary) {
            nextBoundary = ts;
          }
        }
      }
    }
    const syncNow = () => setNow(Date.now());
    const handleVisibility = () => {
      if (document.visibilityState === "visible") syncNow();
    };
    document.addEventListener("visibilitychange", handleVisibility);
    window.addEventListener("focus", syncNow);

    let timer: number | null = null;
    if (nextBoundary !== null) {
      const delayMs = Math.min(2_147_483_647, Math.max(50, nextBoundary - now + 50));
      timer = window.setTimeout(syncNow, delayMs);
    }

    return () => {
      if (timer !== null) window.clearTimeout(timer);
      document.removeEventListener("visibilitychange", handleVisibility);
      window.removeEventListener("focus", syncNow);
    };
  }, [state, now]);

  useEffect(() => {
    const controller = new AbortController();

    async function run() {
      try {
        const event = await fetchApiJson<PublicEventItem>(
          `/api/events/${encodeURIComponent(eventId)}`,
          { signal: controller.signal },
        );
        setState({ status: "ready", event });
      } catch (error) {
        if (controller.signal.aborted) return;
        if (error instanceof ApiError && error.status === 404) {
          setState({ status: "not-found" });
          return;
        }
        setState({
          status: "error",
          message: "Không thể tải thông tin sự kiện.",
        });
      }
    }

    void run();
    return () => controller.abort();
  }, [eventId, reloadCount]);

  function handleRetry() {
    setState({ status: "loading" });
    setReloadCount((n) => n + 1);
  }

  if (state.status === "loading") {
    return (
      <div className="ue-event-detail-shell" role="status" aria-label="Đang tải thông tin sự kiện">
        <span className="sr-only">Đang tải thông tin sự kiện…</span>
        <div className="ue-event-detail-grid">
          <div className="ue-detail-main">
            <div className="ue-skeleton-card">
              <div className="ue-skeleton-media" />
              <div className="ue-skeleton-body">
                <div className="ue-skeleton-line ue-w-35" />
                <div className="ue-skeleton-line ue-h-xl ue-w-75" />
                <div className="ue-skeleton-line ue-w-85" />
              </div>
            </div>
          </div>
          <div className="ue-skeleton-card">
            <div className="ue-skeleton-body">
              <div className="ue-skeleton-line ue-w-45" />
              <div className="ue-skeleton-line ue-w-75" />
              <div className="ue-skeleton-line ue-w-65" />
            </div>
          </div>
        </div>
      </div>
    );
  }

  if (state.status === "not-found") {
    return (
      <div className="ue-event-detail-shell">
        <Link className="ue-breadcrumb-back" href="/">
          <ArrowLeft size={16} aria-hidden="true" />
          Danh sách sự kiện công khai
        </Link>
        <EmptyState
          title="Không tìm thấy sự kiện công khai"
          description="Sự kiện không tồn tại hoặc chưa được công bố."
          action={
            <Link className="button" href="/">
              Quay lại danh sách sự kiện
            </Link>
          }
        />
      </div>
    );
  }

  if (state.status === "error") {
    return (
      <div className="ue-event-detail-shell">
        <Link className="ue-breadcrumb-back" href="/">
          <ArrowLeft size={16} aria-hidden="true" />
          Danh sách sự kiện công khai
        </Link>
        <ErrorState
          title="Tạm thời không tải được sự kiện"
          message={state.message}
          onRetry={handleRetry}
        />
      </div>
    );
  }

  const { event } = state;
  const prices = event.ticketTypes.map((tt) => tt.priceVnd);
  const hasFreeOnly =
    prices.length > 0 && prices.every((price) => price === 0);
  const priceSummary = formatEventPriceRange(prices);
  const availability = summarizePublicTicketAvailability(event.ticketTypes, now);
  const ticketsHref = `/events/${encodeURIComponent(event.id)}/tickets`;

  return (
    <div className="ue-event-detail-shell" data-screen="SC-F01-03">
      <div className="ue-detail-topbar">
        <Link className="ue-breadcrumb-back" href="/">
          <ArrowLeft size={16} aria-hidden="true" />
          Danh sách sự kiện công khai
        </Link>
      </div>

      <div className="ue-event-detail-grid">
        <div className="ue-detail-main">
          <div className="ue-detail-poster-frame">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src={event.poster}
              alt={`Poster ${event.title}`}
              className="ue-detail-poster-img"
            />
          </div>

          <article className="ue-detail-body-card">
            <span className="ue-detail-org-pill">
              <Building2 size={14} aria-hidden="true" />
              {event.club.name}
            </span>
            <h1 className="ue-detail-title">{event.title}</h1>

            <div className="ue-mobile-quick-meta">
              <span>
                <Calendar size={14} aria-hidden="true" />
                {formatDateTimeGmt7(event.eventStart)} (GMT+7)
              </span>
              <span>
                <MapPin size={14} aria-hidden="true" />
                {event.location}
              </span>
            </div>

            {event.ticketTypes.length > 0 && (
              <div className="ue-mobile-quick-cta">
                <div className="ue-mobile-quick-cta-copy">
                  <span
                    className={`ue-price-summary-val ${hasFreeOnly ? "is-free" : ""}`}
                  >
                    {priceSummary}
                  </span>
                  <span className="muted-meta">{availability.summaryText}</span>
                </div>
                {availability.hasBookableSeats ? (
                  <Link className="button ue-full-cta" href={ticketsHref}>
                    <Ticket size={16} aria-hidden="true" />
                    Chọn &amp; giữ vé
                    <ArrowRight size={15} aria-hidden="true" />
                  </Link>
                ) : (
                  <Link
                    className="button secondary ue-full-cta"
                    href={ticketsHref}
                  >
                    <Ticket size={16} aria-hidden="true" />
                    Xem thông tin loại vé
                    <ArrowRight size={15} aria-hidden="true" />
                  </Link>
                )}
              </div>
            )}

            <p className="ue-detail-desc">{event.description}</p>
          </article>
        </div>

        <aside className="ue-detail-aside" aria-label="Thông tin và đặt vé">
          <div className="ue-info-card">
            <dl className="ue-info-list">
              <div className="ue-info-item">
                <dt className="ue-info-term">
                  <span className="ue-info-icon" aria-hidden="true">
                    <Calendar size={18} />
                  </span>
                  <span>Thời gian (GMT+7)</span>
                </dt>
                <dd className="ue-info-value">
                  {formatDateTimeGmt7(event.eventStart)} –{" "}
                  {formatDateTimeGmt7(event.eventEnd)}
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
              <div className="ue-info-item">
                <dt className="ue-info-term">
                  <span className="ue-info-icon" aria-hidden="true">
                    <Building2 size={18} />
                  </span>
                  <span>Đơn vị tổ chức</span>
                </dt>
                <dd className="ue-info-value">{event.club.name}</dd>
              </div>
              <div className="ue-info-item">
                <dt className="ue-info-term">
                  <span className="ue-info-icon" aria-hidden="true">
                    <Users size={18} />
                  </span>
                  <span>Sức chứa</span>
                </dt>
                <dd className="ue-info-value">{event.capacity} chỗ</dd>
              </div>
            </dl>

            <div className="ue-booking-cta-box">
              <div className="ue-price-summary-row">
                <span className="ue-price-summary-label">Giá vé</span>
                <span
                  className={`ue-price-summary-val ${hasFreeOnly ? "is-free" : ""}`}
                >
                  {priceSummary}
                </span>
              </div>
              {event.ticketTypes.length > 0 ? (
                <>
                  <p className="muted-meta">{availability.summaryText}</p>
                  {availability.hasBookableSeats ? (
                    <Link className="button ue-full-cta" href={ticketsHref}>
                      <Ticket size={16} aria-hidden="true" />
                      Chọn &amp; giữ vé
                      <ArrowRight size={15} aria-hidden="true" />
                    </Link>
                  ) : (
                    <Link
                      className="button secondary ue-full-cta"
                      href={ticketsHref}
                    >
                      <Ticket size={16} aria-hidden="true" />
                      Xem thông tin loại vé
                      <ArrowRight size={15} aria-hidden="true" />
                    </Link>
                  )}
                </>
              ) : (
                <p className="muted-meta">{availability.summaryText}</p>
              )}
            </div>
          </div>
        </aside>
      </div>

      <section
        className="ue-ticket-section"
        aria-labelledby="public-tickets-heading"
      >
        <div className="ue-section-toolbar">
          <div className="ue-section-heading-group">
            <h2 id="public-tickets-heading" className="ue-section-title">
              Loại vé
            </h2>
            <p className="ue-section-subtitle">
              Kiểm tra giá vé, thời gian mở bán và số suất còn lại trước khi giữ chỗ.
            </p>
          </div>
          {event.ticketTypes.length > 0 && (
            <Link className="button secondary" href={ticketsHref}>
              {availability.hasBookableSeats
                ? "Chọn & giữ vé"
                : "Xem thông tin loại vé"}
              <ArrowRight size={15} aria-hidden="true" />
            </Link>
          )}
        </div>

        {event.ticketTypes.length === 0 ? (
          <EmptyState
            title="Sự kiện chưa có loại vé khả dụng"
            description="Ban tổ chức chưa công bố đợt mở bán cho sự kiện này."
          />
        ) : (
          <ul className="ue-ticket-tier-grid">
            {event.ticketTypes.map((tt) => {
              const badge = getTicketStatus(tt, now);
              const pct =
                tt.quantity > 0
                  ? Math.min(100, Math.round((tt.availableCount / tt.quantity) * 100))
                  : 0;
              return (
                <li key={tt.id} className="ue-ticket-tier-card">
                  <div className="ue-ticket-tier-head">
                    <h3 className="ue-ticket-tier-name">{tt.name}</h3>
                    <span className={`ue-status-badge ${badge.tone}`}>
                      {badge.label}
                    </span>
                  </div>
                  <div
                    className={`ue-ticket-tier-price ${tt.priceVnd === 0 ? "is-free" : ""}`}
                  >
                    {formatVndAmount(tt.priceVnd)}
                  </div>
                  <div className="ue-availability-bar">
                    <div className="ue-availability-labels">
                      <span>Còn lại</span>
                      <span>
                        {tt.availableCount} / {tt.quantity} vé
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
                      <Clock size={14} aria-hidden="true" />
                      {formatDateTimeGmt7(tt.salesStart)} –{" "}
                      {formatDateTimeGmt7(tt.salesEnd)} (GMT+7)
                    </span>
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </section>
    </div>
  );
}
