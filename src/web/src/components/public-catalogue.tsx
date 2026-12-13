"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import {
  EVENT_STATUS_LABELS,
  fetchApiJson,
  formatDateTimeGmt7,
  formatVnd,
  type EventStatus,
  type PublicEventItem,
} from "../lib/events-api";

type State =
  | { status: "loading" }
  | { status: "error"; message: string }
  | { status: "ready"; events: PublicEventItem[] };

export function StatusBadge({ status }: { status: EventStatus }) {
  return (
    <span className={`status-badge status-${status.toLowerCase()}`}>
      {EVENT_STATUS_LABELS[status]}
    </span>
  );
}

export default function PublicCatalogue() {
  const [state, setState] = useState<State>({ status: "loading" });
  const [reloadCount, setReloadCount] = useState(0);

  useEffect(() => {
    const controller = new AbortController();

    async function run() {
      try {
        const events = await fetchApiJson<PublicEventItem[]>("/api/events", {
          signal: controller.signal,
        });
        setState({ status: "ready", events });
      } catch {
        if (!controller.signal.aborted) {
          setState({
            status: "error",
            message: "Không thể tải danh sách sự kiện công khai.",
          });
        }
      }
    }

    void run();
    return () => controller.abort();
  }, [reloadCount]);

  function handleRetry() {
    setState({ status: "loading" });
    setReloadCount((n) => n + 1);
  }

  if (state.status === "loading") {
    return (
      <div className="panel">
        <p role="status">Đang tải danh sách sự kiện…</p>
      </div>
    );
  }

  if (state.status === "error") {
    return (
      <div className="panel stack">
        <p className="error-message" role="alert">
          {state.message}
        </p>
        <button type="button" onClick={handleRetry}>
          Thử lại
        </button>
      </div>
    );
  }

  if (state.events.length === 0) {
    return (
      <div className="panel empty-state">
        <h2>Chưa có sự kiện công khai</h2>
        <p>Các sự kiện đã công bố sẽ xuất hiện tại đây.</p>
      </div>
    );
  }

  return (
    <ul className="event-grid">
      {state.events.map((event) => {
        const prices = event.ticketTypes.map((tt) => tt.priceVnd);
        const minPrice = prices.length > 0 ? Math.min(...prices) : null;
        return (
          <li key={event.id} className="panel event-card">
            <div className="event-card-media">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src={event.poster}
                alt={`Poster ${event.title}`}
                className="poster-thumb"
              />
            </div>
            <div className="stack">
              <p className="muted-meta">{event.club.name}</p>
              <h2>
                <Link href={`/events/${event.id}`}>{event.title}</Link>
              </h2>
              <p className="muted-meta">
                {formatDateTimeGmt7(event.eventStart)} (GMT+7) · {event.location}
              </p>
              <p className="muted-meta">
                {minPrice !== null ? `Từ ${formatVnd(minPrice)}` : "Chưa mở vé"}
              </p>
            </div>
          </li>
        );
      })}
    </ul>
  );
}
