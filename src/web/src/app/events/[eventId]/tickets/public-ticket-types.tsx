"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import {
  TicketTypeApiError,
  fetchPublicEventTicketTypes,
  formatVietnamDateTime,
  formatVnd,
  salesStateLabels,
  type PublicEventTicketTypesResponse,
} from "../../../../lib/ticket-types-api";

type ViewState =
  | { status: "loading" }
  | { status: "ready"; data: PublicEventTicketTypesResponse }
  | { status: "not-found" }
  | { status: "error"; message: string };

export default function PublicTicketTypes({ eventId }: { eventId: string }) {
  const [view, setView] = useState<ViewState>({ status: "loading" });

  useEffect(() => {
    const controller = new AbortController();

    async function load() {
      setView({ status: "loading" });
      try {
        const data = await fetchPublicEventTicketTypes(eventId, controller.signal);
        setView({ status: "ready", data });
      } catch (error) {
        if (controller.signal.aborted) return;
        if (error instanceof TicketTypeApiError && error.status === 404) {
          setView({ status: "not-found" });
          return;
        }
        setView({
          status: "error",
          message: "Không thể tải thông tin loại vé công khai. Vui lòng thử lại.",
        });
      }
    }

    void load();
    return () => controller.abort();
  }, [eventId]);

  if (view.status === "loading") {
    return (
      <section className="panel">
        <p role="status">Đang tải thông tin vé sự kiện…</p>
      </section>
    );
  }

  if (view.status === "not-found") {
    return (
      <section className="panel empty-state">
        <h2>Không tìm thấy sự kiện công khai</h2>
        <p>Sự kiện chưa được công bố hoặc không tồn tại.</p>
        <Link href="/">Quay lại danh sách sự kiện</Link>
      </section>
    );
  }

  if (view.status === "error") {
    return (
      <section className="panel">
        <h2>Tạm thời không tải được vé</h2>
        <p className="error-message" role="alert">
          {view.message}
        </p>
      </section>
    );
  }

  const { event, ticketTypes } = view.data;

  return (
    <div className="ticket-stack">
      <section className="panel ticket-summary">
        <h2>{event.title}</h2>
        <p>{event.description}</p>
        <p>
          Đơn vị tổ chức: <strong>{event.club.name}</strong> · Địa điểm:{" "}
          <strong>{event.location}</strong>
        </p>
        <p>
          Thời gian (+07:00): <strong>{formatVietnamDateTime(event.eventStart)}</strong> –{" "}
          <strong>{formatVietnamDateTime(event.eventEnd)}</strong>
        </p>
      </section>

      <section className="panel">
        <h2>Các loại vé hiện mở</h2>
        {ticketTypes.length === 0 ? (
          <div className="empty-state">
            <h3>Chưa có loại vé nào được cấu hình</h3>
          </div>
        ) : (
          <ul className="public-ticket-list">
            {ticketTypes.map((tt) => (
              <li key={tt.id} className="public-ticket-card">
                <div className="ticket-header-row">
                  <h3>{tt.name}</h3>
                  <span className="status-badge">{salesStateLabels[tt.salesState]}</span>
                </div>
                <p>
                  Giá: <strong>{formatVnd(tt.priceVnd)}</strong> · Còn lại:{" "}
                  <strong>
                    {tt.availableCount} / {tt.quantity}
                  </strong>{" "}
                  vé · Giới hạn: <strong>{tt.perAccountLimit}</strong> vé/tài khoản
                </p>
                <p>
                  Mở bán (+07:00): {formatVietnamDateTime(tt.salesStart)} –{" "}
                  {formatVietnamDateTime(tt.salesEnd)}
                </p>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
