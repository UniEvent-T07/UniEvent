"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { ApiError, formatDateTimeGmt7, formatVnd } from "../../lib/events-api";
import {
  ATTENDANCE_LABELS,
  fetchMyTicketDetail,
  type MyTicketDetail,
} from "../../lib/payments-api";
import { TicketQr } from "./ticket-qr";

type State =
  | { status: "loading" }
  | { status: "unauthenticated" }
  | { status: "forbidden" }
  | { status: "not_found" }
  | { status: "error"; message: string }
  | { status: "ready"; ticket: MyTicketDetail };

export default function MyTicketDetailView({ ticketId }: { ticketId: string }) {
  const [state, setState] = useState<State>({ status: "loading" });
  const [reloadCount, setReloadCount] = useState(0);

  useEffect(() => {
    const controller = new AbortController();

    async function run() {
      try {
        const ticket = await fetchMyTicketDetail(ticketId, controller.signal);
        setState({ status: "ready", ticket });
      } catch (error) {
        if (controller.signal.aborted) return;
        if (error instanceof ApiError) {
          if (error.status === 401) {
            setState({ status: "unauthenticated" });
            return;
          }
          if (error.status === 403) {
            setState({ status: "forbidden" });
            return;
          }
          if (error.status === 404 || error.status === 409) {
            setState({ status: "not_found" });
            return;
          }
        }
        setState({
          status: "error",
          message: "Không thể tải chi tiết vé. Vui lòng thử lại.",
        });
      }
    }

    void run();
    return () => controller.abort();
  }, [ticketId, reloadCount]);

  function handleRetry() {
    setState({ status: "loading" });
    setReloadCount((n) => n + 1);
  }

  return (
    <section className="stack" data-screen="SC-F06-01">
      <Link className="back-link" href="/my-tickets">
        ← Vé của tôi
      </Link>

      {state.status === "loading" && (
        <div className="panel">
          <p role="status">Đang tải thông tin vé…</p>
        </div>
      )}

      {state.status === "unauthenticated" && (
        <div className="panel stack">
          <p className="feedback error" role="alert">
            Bạn cần đăng nhập để xem chi tiết vé.
          </p>
          <div>
            <Link
              className="button"
              href={`/login?next=${encodeURIComponent(`/my-tickets/${ticketId}`)}`}
            >
              Đăng nhập
            </Link>
          </div>
        </div>
      )}

      {state.status === "forbidden" && (
        <div className="panel stack">
          <p className="feedback error" role="alert">
            Bạn không có quyền xem vé này. Chỉ chủ sở hữu vé mới có thể truy cập.
          </p>
          <Link href="/my-tickets">Quay lại Vé của tôi</Link>
        </div>
      )}

      {state.status === "not_found" && (
        <div className="panel stack">
          <p className="feedback error" role="alert">
            Không tìm thấy vé đã phát hoặc đơn chưa hoàn tất phát vé.
          </p>
          <Link href="/my-tickets">Quay lại Vé của tôi</Link>
        </div>
      )}

      {state.status === "error" && (
        <div className="panel stack">
          <p className="feedback error" role="alert">
            {state.message}
          </p>
          <div>
            <button type="button" onClick={handleRetry}>
              Thử lại
            </button>
          </div>
        </div>
      )}

      {state.status === "ready" && (
        <div className="stack">
          <div className="list-heading">
            <div>
              <p className="scope-label">Vé đã phát</p>
              <h1>{state.ticket.event.title}</h1>
            </div>
            <span className="badge success">Đã phát vé</span>
          </div>

          {state.ticket.event.clubStatus !== "ACTIVE" && (
            <div className="feedback info" role="status">
              Tổ chức {state.ticket.event.clubName} hiện không còn hoạt động, nhưng vé đã phát của bạn vẫn được giữ nguyên để tra cứu.
            </div>
          )}

          <div className="panel payment-qr">
            <TicketQr
              value={state.ticket.qrToken}
              alt={`Mã QR vé ${state.ticket.id} cho sự kiện ${state.ticket.event.title}`}
            />
            <div className="stack">
              <dl className="facts">
                <div>
                  <dt>Mã vé</dt>
                  <dd>
                    <code>{state.ticket.id}</code>
                  </dd>
                </div>
                <div>
                  <dt>Loại vé</dt>
                  <dd>{state.ticket.ticketType.name}</dd>
                </div>
                <div>
                  <dt>Giá vé đã chốt</dt>
                  <dd>{formatVnd(state.ticket.priceVnd)}</dd>
                </div>
                <div>
                  <dt>Thời gian sự kiện (GMT+7)</dt>
                  <dd>
                    {formatDateTimeGmt7(state.ticket.event.eventStart)} –{" "}
                    {formatDateTimeGmt7(state.ticket.event.eventEnd)}
                  </dd>
                </div>
                <div>
                  <dt>Địa điểm</dt>
                  <dd>{state.ticket.event.location}</dd>
                </div>
                <div>
                  <dt>CLB tổ chức</dt>
                  <dd>{state.ticket.event.clubName}</dd>
                </div>
                <div>
                  <dt>Thời điểm phát hành (GMT+7)</dt>
                  <dd>{formatDateTimeGmt7(state.ticket.issuedAt)}</dd>
                </div>
                <div>
                  <dt>Trạng thái tham dự</dt>
                  <dd>{ATTENDANCE_LABELS[state.ticket.attendanceState]}</dd>
                </div>
                {state.ticket.latestEmailDispatch && (
                  <div>
                    <dt>Trạng thái gửi email</dt>
                    <dd>
                      {state.ticket.latestEmailDispatch.status === "ACCEPTED"
                        ? "Đã khởi tạo gửi email"
                        : "Gửi email thất bại (vé vẫn hợp lệ trong Vé của tôi)"}
                    </dd>
                  </div>
                )}
              </dl>
              <p>
                Xuất trình mã QR này cho người soát vé tại cổng. Mã QR chỉ chứa thông tin vé đã ký số, không chứa dữ liệu cá nhân.
              </p>
            </div>
          </div>
        </div>
      )}
    </section>
  );
}
