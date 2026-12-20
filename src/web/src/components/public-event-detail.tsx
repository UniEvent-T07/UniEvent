"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import {
  ApiError,
  fetchApiJson,
  formatDateTimeGmt7,
  formatVnd,
  type PublicEventItem,
} from "../lib/events-api";

type State =
  | { status: "loading" }
  | { status: "not-found" }
  | { status: "error"; message: string }
  | { status: "ready"; event: PublicEventItem };

export default function PublicEventDetail({ eventId }: { eventId: string }) {
  const [state, setState] = useState<State>({ status: "loading" });
  const [reloadCount, setReloadCount] = useState(0);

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
      <div className="panel">
        <p role="status">Đang tải thông tin sự kiện…</p>
      </div>
    );
  }

  if (state.status === "not-found") {
    return (
      <div className="panel stack">
        <h1>Không tìm thấy sự kiện công khai</h1>
        <p>Sự kiện không tồn tại hoặc chưa được công bố.</p>
        <Link href="/">Quay lại danh sách sự kiện</Link>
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

  const { event } = state;

  return (
    <div className="stack">
      <Link className="back-link" href="/">← Danh sách sự kiện công khai</Link>
      <div className="panel stack">
        <p className="muted-meta">{event.club.name}</p>
        <h1>{event.title}</h1>
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img
          src={event.poster}
          alt={`Poster ${event.title}`}
          className="poster-preview"
        />
        <p>{event.description}</p>
        <dl className="facts-grid">
          <div>
            <dt>Thời gian</dt>
            <dd>
              {formatDateTimeGmt7(event.eventStart)} –{" "}
              {formatDateTimeGmt7(event.eventEnd)} (GMT+7)
            </dd>
          </div>
          <div>
            <dt>Địa điểm</dt>
            <dd>{event.location}</dd>
          </div>
          <div>
            <dt>Sức chứa</dt>
            <dd>{event.capacity}</dd>
          </div>
        </dl>
      </div>

      <section className="panel stack" aria-labelledby="public-tickets-heading">
        <div className="ticket-header-row">
          <h2 id="public-tickets-heading">Loại vé</h2>
          {event.ticketTypes.length > 0 && (
            <Link
              className="button-link"
              href={`/events/${encodeURIComponent(event.id)}/tickets`}
            >
              Chọn &amp; giữ vé →
            </Link>
          )}
        </div>
        {event.ticketTypes.length === 0 ? (
          <p>Sự kiện chưa có loại vé khả dụng.</p>
        ) : (
          <div
            className="table-wrap"
            tabIndex={0}
            role="region"
            aria-label="Danh sách loại vé sự kiện"
          >
            <table className="data-table">
              <thead>
                <tr>
                  <th>Tên loại vé</th>
                  <th>Giá</th>
                  <th>Mở bán</th>
                  <th>Kết thúc bán</th>
                  <th>Còn lại</th>
                </tr>
              </thead>
              <tbody>
                {event.ticketTypes.map((tt) => (
                  <tr key={tt.id}>
                    <td>{tt.name}</td>
                    <td>{formatVnd(tt.priceVnd)}</td>
                    <td>{formatDateTimeGmt7(tt.salesStart)}</td>
                    <td>{formatDateTimeGmt7(tt.salesEnd)}</td>
                    <td>
                      {tt.availableCount} / {tt.quantity}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}
