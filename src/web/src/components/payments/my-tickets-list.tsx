"use client";

import Link from "next/link";
import { useEffect, useState, type FormEvent } from "react";
import { ApiError, formatDateTimeGmt7, formatVnd } from "../../lib/events-api";
import {
  ATTENDANCE_LABELS,
  RESERVATION_STATUS_LABELS,
  fetchMyTickets,
  reportPaymentWithoutIpn,
  type MyPendingReservation,
  type MyTicketSummary,
} from "../../lib/payments-api";

type State =
  | { status: "loading" }
  | { status: "unauthenticated" }
  | { status: "forbidden" }
  | { status: "error"; message: string }
  | {
      status: "ready";
      tickets: MyTicketSummary[];
      pendingReservations: MyPendingReservation[];
    };

export default function MyTicketsList() {
  const [state, setState] = useState<State>({ status: "loading" });
  const [reloadCount, setReloadCount] = useState(0);
  const [reportingId, setReportingId] = useState<string | null>(null);
  const [reportNote, setReportNote] = useState("");
  const [reportEvidence, setReportEvidence] = useState("");
  const [reportBusy, setReportBusy] = useState(false);
  const [reportFeedback, setReportFeedback] = useState<{
    kind: "success" | "error";
    message: string;
  } | null>(null);

  useEffect(() => {
    const controller = new AbortController();

    async function run() {
      try {
        const data = await fetchMyTickets(controller.signal);
        setState({
          status: "ready",
          tickets: data.tickets,
          pendingReservations: data.pendingReservations,
        });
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
        }
        setState({
          status: "error",
          message: "Không thể tải danh sách vé của bạn. Vui lòng thử lại.",
        });
      }
    }

    void run();
    return () => controller.abort();
  }, [reloadCount]);

  function handleRetry() {
    setState({ status: "loading" });
    setReloadCount((n) => n + 1);
  }

  async function handleReportSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!reportingId || reportBusy) return;
    setReportBusy(true);
    setReportFeedback(null);
    try {
      const result = await reportPaymentWithoutIpn(reportingId, {
        note: reportNote,
        evidenceReference: reportEvidence,
      });
      setReportFeedback({
        kind: "success",
        message: result.alreadyReported
          ? `Đơn này đã được ghi nhận đối soát trước đó (${result.exceptionId}).`
          : `Đã ghi nhận báo cáo đối soát (${result.exceptionId}). Hệ thống chỉ phát vé sau khi có IPN SePay được xác thực.`,
      });
      setReportingId(null);
      setReportNote("");
      setReportEvidence("");
      setReloadCount((n) => n + 1);
    } catch (error) {
      setReportFeedback({
        kind: "error",
        message:
          error instanceof ApiError
            ? error.message
            : "Không thể gửi báo cáo đối soát. Vui lòng thử lại.",
      });
    } finally {
      setReportBusy(false);
    }
  }

  if (state.status === "loading") {
    return (
      <div className="panel">
        <p role="status">Đang tải danh sách vé của bạn…</p>
      </div>
    );
  }

  if (state.status === "unauthenticated") {
    return (
      <div className="panel stack">
        <p className="feedback error" role="alert">
          Bạn cần đăng nhập bằng tài khoản Người tham dự để xem vé đã phát.
        </p>
        <div className="actions">
          <Link className="button" href="/login?next=/my-tickets">
            Đăng nhập
          </Link>
        </div>
      </div>
    );
  }

  if (state.status === "forbidden") {
    return (
      <div className="panel stack">
        <p className="feedback error" role="alert">
          Tài khoản hiện tại không có quyền Người tham dự để truy cập Vé của tôi.
        </p>
        <Link href="/me">Xem quyền hiện tại</Link>
      </div>
    );
  }

  if (state.status === "error") {
    return (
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
    );
  }

  return (
    <div className="stack" data-screen="SC-F06-01">
      {reportFeedback && (
        <div
          className={`feedback ${reportFeedback.kind}`}
          role={reportFeedback.kind === "error" ? "alert" : "status"}
        >
          {reportFeedback.message}
        </div>
      )}

      <section className="stack" aria-labelledby="issued-tickets-heading">
        <h2 id="issued-tickets-heading">Vé đã phát ({state.tickets.length})</h2>
        {state.tickets.length === 0 ? (
          <div className="panel stack">
            <p>Bạn chưa có vé nào đã được phát hành.</p>
            <div>
              <Link className="button" href="/">
                Xem danh sách sự kiện
              </Link>
            </div>
          </div>
        ) : (
          <div className="table-region" tabIndex={0} role="region" aria-label="Danh sách vé đã phát">
            <table>
              <caption className="sr-only">Danh sách vé đã phát</caption>
              <thead>
                <tr>
                  <th scope="col">Sự kiện</th>
                  <th scope="col">Loại vé</th>
                  <th scope="col">Giá vé</th>
                  <th scope="col">Trạng thái</th>
                  <th scope="col">Tham dự</th>
                  <th scope="col">Thao tác</th>
                </tr>
              </thead>
              <tbody>
                {state.tickets.map((ticket) => (
                  <tr key={ticket.id}>
                    <td>
                      <span className="cell-label" aria-hidden="true">Sự kiện</span>
                      <strong>{ticket.event.title}</strong>
                      <div className="muted">
                        {formatDateTimeGmt7(ticket.event.eventStart)} (GMT+7) · {ticket.event.location}
                      </div>
                    </td>
                    <td>
                      <span className="cell-label" aria-hidden="true">Loại vé</span>
                      {ticket.ticketType.name}
                    </td>
                    <td>
                      <span className="cell-label" aria-hidden="true">Giá vé</span>
                      {formatVnd(ticket.priceVnd)}
                    </td>
                    <td>
                      <span className="cell-label" aria-hidden="true">Trạng thái</span>
                      <span className="badge success">Đã phát vé</span>
                    </td>
                    <td>
                      <span className="cell-label" aria-hidden="true">Tham dự</span>
                      {ATTENDANCE_LABELS[ticket.attendanceState]}
                    </td>
                    <td>
                      <span className="cell-label" aria-hidden="true">Thao tác</span>
                      <Link className="button" href={`/my-tickets/${ticket.id}`}>
                        Mở QR vé
                      </Link>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <section className="stack" aria-labelledby="pending-reservations-heading">
        <h2 id="pending-reservations-heading">
          Đơn chưa phát vé ({state.pendingReservations.length})
        </h2>
        {state.pendingReservations.length === 0 ? (
          <div className="panel">
            <p>Không có đơn giữ chỗ đang chờ hoặc hết hạn.</p>
          </div>
        ) : (
          <div className="table-region" tabIndex={0} role="region" aria-label="Danh sách đơn chưa phát vé">
            <table>
              <caption className="sr-only">Danh sách đơn chưa phát vé</caption>
              <thead>
                <tr>
                  <th scope="col">Hóa đơn</th>
                  <th scope="col">Sự kiện</th>
                  <th scope="col">Số tiền</th>
                  <th scope="col">Trạng thái</th>
                  <th scope="col">Hỗ trợ đối soát</th>
                </tr>
              </thead>
              <tbody>
                {state.pendingReservations.map((order) => (
                  <tr key={order.id}>
                    <td>
                      <span className="cell-label" aria-hidden="true">Hóa đơn</span>
                      <code>{order.invoiceCode ?? order.id}</code>
                    </td>
                    <td>
                      <span className="cell-label" aria-hidden="true">Sự kiện</span>
                      {order.event.title} · {order.ticketType.name}
                    </td>
                    <td>
                      <span className="cell-label" aria-hidden="true">Số tiền</span>
                      {formatVnd(order.priceVnd)}
                    </td>
                    <td>
                      <span className="cell-label" aria-hidden="true">Trạng thái</span>
                      <span
                        className={`badge ${
                          order.isRefundReleased
                            ? "neutral"
                            : order.effectiveStatus === "EXPIRED"
                              ? "error"
                              : "waiting"
                        }`}
                      >
                        {order.isRefundReleased
                          ? "Đã hoàn tiền ngoài hệ thống"
                          : RESERVATION_STATUS_LABELS[order.effectiveStatus]}
                      </span>
                    </td>
                    <td>
                      <span className="cell-label" aria-hidden="true">Hỗ trợ đối soát</span>
                      {order.isRefundReleased ? (
                        <span>Đã hoàn tiền &amp; giải phóng suất</span>
                      ) : order.hasReportedPayment ? (
                        <span className="badge neutral">Đã báo đối soát</span>
                      ) : order.effectiveStatus === "PENDING_COMMIT_EVIDENCE" ? (
                        <span>Chờ quản trị viên đối soát (BR-20)</span>
                      ) : order.priceVnd > 0 &&
                        order.effectiveStatus !== "CONFIRMED" ? (
                        <button
                          type="button"
                          className="secondary"
                          onClick={() => {
                            setReportingId(order.id);
                            setReportNote("");
                            setReportEvidence("");
                            setReportFeedback(null);
                          }}
                        >
                          Báo đã chuyển khoản
                        </button>
                      ) : (
                        <span>Đang chờ xử lý</span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {reportingId && (
        <form className="panel stack" onSubmit={handleReportSubmit}>
          <h3>Báo cáo đã thanh toán nhưng chưa nhận vé</h3>
          <p className="feedback info" role="status">
            Báo cáo này chỉ lưu hồ sơ chờ quản trị viên đối soát với SePay, không tự động phát vé.
          </p>
          <label className="stack">
            <span>Mã tham chiếu chuyển khoản hoặc ảnh biên lai</span>
            <input
              name="evidenceReference"
              value={reportEvidence}
              onChange={(e) => setReportEvidence(e.target.value)}
              placeholder="Ví dụ: VCB-FT26351-001 hoặc mã ảnh chuyển khoản"
              required
            />
          </label>
          <label className="stack">
            <span>Ghi chú thêm</span>
            <textarea
              name="note"
              rows={2}
              value={reportNote}
              onChange={(e) => setReportNote(e.target.value)}
              placeholder="Thời điểm chuyển khoản hoặc trạng thái quay về từ SePay"
            />
          </label>
          <div className="actions">
            <button type="submit" disabled={reportBusy}>
              {reportBusy ? "Đang gửi báo cáo…" : "Gửi báo cáo đối soát"}
            </button>
            <button
              type="button"
              className="secondary"
              disabled={reportBusy}
              onClick={() => {
                setReportingId(null);
                setReportNote("");
                setReportEvidence("");
              }}
            >
              Hủy
            </button>
          </div>
        </form>
      )}
    </div>
  );
}
