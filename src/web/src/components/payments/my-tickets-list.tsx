"use client";

import Link from "next/link";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { useOptionalUniEvent } from "../../app/_unievent/shell";
import {
  ArrowRight,
  Calendar,
  CheckCircle2,
  MapPin,
  QrCode,
  ShieldAlert,
  Ticket,
} from "lucide-react";
import {
  AlertBanner,
  EmptyState,
  ErrorState,
  formatTicketTypePriceLabel,
} from "../ui";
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
  const uniEvent = useOptionalUniEvent();
  const canMutate = !uniEvent || uniEvent.sessionAuthority === "verified";
  const reportUnauthorizedRef = useRef(uniEvent?.reportUnauthorized);
  useEffect(() => {
    reportUnauthorizedRef.current = uniEvent?.reportUnauthorized;
  }, [uniEvent]);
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
        if (controller.signal.aborted) return;
        setState({
          status: "ready",
          tickets: Array.isArray(data?.tickets) ? data.tickets : [],
          pendingReservations: Array.isArray(data?.pendingReservations)
            ? data.pendingReservations
            : [],
        });
      } catch (error) {
        if (controller.signal.aborted) return;
        if (error instanceof ApiError) {
          if (error.status === 401) {
            setState({ status: "unauthenticated" });
            reportUnauthorizedRef.current?.();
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
    if (!reportingId || reportBusy || !canMutate) return;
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
      if (error instanceof ApiError && error.status === 401) {
        setReportingId(null);
        setState({ status: "unauthenticated" });
        reportUnauthorizedRef.current?.();
        return;
      }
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
      <div className="stack">
        <AlertBanner kind="error">
          Bạn cần đăng nhập bằng tài khoản Người tham dự để xem vé đã phát.
        </AlertBanner>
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
      <div className="stack">
        <AlertBanner kind="error">
          Tài khoản hiện tại không có quyền Người tham dự để truy cập Vé của
          tôi.
        </AlertBanner>
        <div>
          <Link className="button secondary" href="/me">
            Xem quyền hiện tại
          </Link>
        </div>
      </div>
    );
  }

  if (state.status === "error") {
    return (
      <ErrorState
        title="Không thể tải danh sách vé"
        message={state.message}
        onRetry={handleRetry}
      />
    );
  }

  return (
    <div className="ue-workspace-section" data-screen="SC-F06-01">
      {reportFeedback && (
        <AlertBanner kind={reportFeedback.kind}>
          {reportFeedback.message}
        </AlertBanner>
      )}

      <section className="stack" aria-labelledby="issued-tickets-heading">
        <div className="ue-section-title-row">
          <h2 id="issued-tickets-heading" className="ue-subhead-title">
            Vé đã phát ({state.tickets.length})
          </h2>
        </div>

        {state.tickets.length === 0 ? (
          <EmptyState
            title="Bạn chưa có vé nào đã được phát hành"
            description="Khám phá các sự kiện đang mở bán và đặt vé để nhận mã QR tại đây."
            action={
              <Link className="button" href="/">
                Xem danh sách sự kiện
              </Link>
            }
          />
        ) : (
          <div className="ue-pass-grid">
            {state.tickets.map((ticket) => (
              <article className="ue-pass-card" key={ticket.id}>
                <div className="ue-pass-head">
                  <h3 className="ue-pass-title">{ticket.event.title}</h3>
                  <div className="ue-pass-badges">
                    <span className="ue-status-badge ue-status-published">
                      <CheckCircle2 size={13} aria-hidden="true" />
                      Đã phát vé
                    </span>
                  </div>
                </div>

                <div className="ue-pass-meta">
                  <span className="ue-ticket-tier-meta-row">
                    <Ticket size={14} aria-hidden="true" />
                    {formatTicketTypePriceLabel(
                      ticket.ticketType.name,
                      ticket.priceVnd,
                    )}
                  </span>
                  <span className="ue-ticket-tier-meta-row">
                    <Calendar size={14} aria-hidden="true" />
                    {formatDateTimeGmt7(ticket.event.eventStart)} (GMT+7)
                  </span>
                  <span className="ue-ticket-tier-meta-row">
                    <MapPin size={14} aria-hidden="true" />
                    {ticket.event.location}
                  </span>
                </div>

                <div className="ue-pass-foot">
                  <span className="ue-status-badge ue-status-draft">
                    {ATTENDANCE_LABELS[ticket.attendanceState]}
                  </span>
                  <Link className="button" href={`/my-tickets/${ticket.id}`}>
                    <QrCode size={15} aria-hidden="true" />
                    Mở QR vé
                  </Link>
                </div>
              </article>
            ))}
          </div>
        )}
      </section>

      <section className="stack" aria-labelledby="pending-reservations-heading">
        <div className="ue-section-title-row">
          <h2 id="pending-reservations-heading" className="ue-subhead-title">
            Đơn chưa phát vé ({state.pendingReservations.length})
          </h2>
        </div>

        {state.pendingReservations.length === 0 ? (
          <EmptyState
            title="Không có đơn giữ chỗ đang chờ hoặc hết hạn"
            description="Mọi đơn đặt vé đã hoàn tất hoặc chưa phát sinh đơn mới."
          />
        ) : (
          <div className="ue-order-list">
            {state.pendingReservations.map((order) => {
              const badgeTone = order.isRefundReleased
                ? "ue-status-draft"
                : order.effectiveStatus === "EXPIRED"
                  ? "ue-status-rejected"
                  : "ue-status-changes_requested";
              return (
                <article className="ue-order-row-card" key={order.id}>
                  <div className="ue-order-row-main">
                    <strong>
                      {order.event.title} · {order.ticketType.name}
                    </strong>
                    <span className="muted-meta">
                      Hóa đơn: <code>{order.invoiceCode ?? order.id}</code> ·{" "}
                      {formatVnd(order.priceVnd)}
                    </span>
                  </div>

                  <div className="ue-order-row-right">
                    <span className={`ue-status-badge ${badgeTone}`}>
                      {order.isRefundReleased
                        ? "Đã hoàn tiền ngoài hệ thống"
                        : RESERVATION_STATUS_LABELS[order.effectiveStatus]}
                    </span>
                    <Link
                      className={
                        order.effectiveStatus === "HOLDING" &&
                        !order.isRefundReleased
                          ? "button"
                          : "button secondary"
                      }
                      href={`/orders/${encodeURIComponent(order.id)}`}
                    >
                      {order.effectiveStatus === "HOLDING" &&
                      !order.isRefundReleased
                        ? "Tiếp tục thanh toán"
                        : "Xem đơn"}
                      <ArrowRight size={14} aria-hidden="true" />
                    </Link>
                    {order.isRefundReleased ? (
                      <span className="muted-meta">
                        Đã hoàn tiền &amp; giải phóng suất
                      </span>
                    ) : order.hasReportedPayment ? (
                      <span className="ue-status-badge ue-status-draft">
                        Đã báo đối soát
                      </span>
                    ) : order.effectiveStatus === "PENDING_COMMIT_EVIDENCE" ? (
                      <span className="muted-meta">
                        Chờ quản trị viên đối soát
                      </span>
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
                        <ShieldAlert size={15} aria-hidden="true" />
                        Báo đã chuyển khoản
                      </button>
                    ) : (
                      <span className="muted-meta">Đang chờ xử lý</span>
                    )}
                  </div>
                </article>
              );
            })}
          </div>
        )}
      </section>

      {reportingId && (
        <form className="ue-confirm-surface" onSubmit={handleReportSubmit}>
          <h3>Báo cáo đã thanh toán nhưng chưa nhận vé</h3>
          <AlertBanner kind="info">
            Báo cáo này chỉ lưu hồ sơ chờ quản trị viên đối soát với SePay,
            không tự động phát vé.
          </AlertBanner>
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
            <button type="submit" disabled={reportBusy || !canMutate}>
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
