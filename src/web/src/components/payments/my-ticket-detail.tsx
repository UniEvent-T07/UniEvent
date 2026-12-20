"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import {
  Building2,
  Calendar,
  Check,
  CheckCircle2,
  Clock,
  Copy,
  Mail,
  MapPin,
  Ticket,
} from "lucide-react";
import { AlertBanner, EmptyState, ErrorState, PageHeader } from "../ui";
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
  const [copied, setCopied] = useState(false);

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

  async function handleCopyId(id: string) {
    try {
      await navigator.clipboard?.writeText(id);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    } catch {
      setCopied(false);
    }
  }

  return (
    <section className="ue-event-detail-shell" data-screen="SC-F06-01">
      {state.status === "loading" && (
        <div className="panel">
          <p role="status">Đang tải thông tin vé…</p>
        </div>
      )}

      {state.status === "unauthenticated" && (
        <div className="stack">
          <PageHeader backHref="/my-tickets" backLabel="Vé của tôi" title="Chi tiết vé" />
          <AlertBanner kind="error">
            Bạn cần đăng nhập để xem chi tiết vé.
          </AlertBanner>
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
        <div className="stack">
          <PageHeader backHref="/my-tickets" backLabel="Vé của tôi" title="Chi tiết vé" />
          <AlertBanner kind="error">
            Bạn không có quyền xem vé này. Chỉ chủ sở hữu vé mới có thể truy
            cập.
          </AlertBanner>
          <div>
            <Link className="button secondary" href="/my-tickets">
              Quay lại Vé của tôi
            </Link>
          </div>
        </div>
      )}

      {state.status === "not_found" && (
        <div className="stack">
          <PageHeader backHref="/my-tickets" backLabel="Vé của tôi" title="Chi tiết vé" />
          <EmptyState
            title="Không tìm thấy vé đã phát"
            description="Không tìm thấy vé đã phát hoặc đơn chưa hoàn tất phát vé."
            action={
              <Link className="button" href="/my-tickets">
                Quay lại Vé của tôi
              </Link>
            }
          />
        </div>
      )}

      {state.status === "error" && (
        <div className="stack">
          <PageHeader backHref="/my-tickets" backLabel="Vé của tôi" title="Chi tiết vé" />
          <ErrorState
            title="Không thể tải chi tiết vé"
            message={state.message}
            onRetry={handleRetry}
          />
        </div>
      )}

      {state.status === "ready" && (
        <>
          <PageHeader
            backHref="/my-tickets"
            backLabel="Vé của tôi"
            eyebrow="Vé đã phát"
            title={state.ticket.event.title}
            actions={
              <span className="ue-status-badge ue-status-published">
                <CheckCircle2 size={14} aria-hidden="true" />
                Đã phát vé
              </span>
            }
          />

          {state.ticket.event.clubStatus !== "ACTIVE" && (
            <AlertBanner kind="info">
              Tổ chức {state.ticket.event.clubName} hiện không còn hoạt động,
              nhưng vé đã phát của bạn vẫn được giữ nguyên để tra cứu.
            </AlertBanner>
          )}

          <article className="ue-pass-detail-card">
            <div className="ue-pass-qr-col">
              <div className="ue-qr-frame">
                <TicketQr
                  value={state.ticket.qrToken}
                  alt={`Mã QR vé ${state.ticket.id} cho sự kiện ${state.ticket.event.title}`}
                />
              </div>
              <div className="ue-copy-row" style={{ width: "100%" }}>
                <div className="ue-copy-meta">
                  <span className="ue-copy-label">Mã vé</span>
                  <span className="ue-copy-value mono">{state.ticket.id}</span>
                </div>
                <button
                  type="button"
                  className="secondary ue-copy-btn"
                  onClick={() => void handleCopyId(state.ticket.id)}
                  aria-label="Sao chép mã vé"
                >
                  {copied ? (
                    <>
                      <Check size={14} aria-hidden="true" />
                      Đã chép
                    </>
                  ) : (
                    <>
                      <Copy size={14} aria-hidden="true" />
                      Sao chép
                    </>
                  )}
                </button>
              </div>
              <p className="muted-meta">
                Xuất trình mã QR này cho người soát vé tại cổng. Mã QR chỉ chứa
                thông tin vé đã ký số, không chứa dữ liệu cá nhân.
              </p>
            </div>

            <div className="ue-pass-info-col">
              <h2>Thông tin vé điện tử</h2>
              <dl className="ue-info-list">
                <div className="ue-info-item">
                  <span className="ue-info-icon" aria-hidden="true">
                    <Ticket size={18} />
                  </span>
                  <div>
                    <dt>Loại vé &amp; Giá vé đã chốt</dt>
                    <dd>
                      {state.ticket.ticketType.name} ·{" "}
                      {formatVnd(state.ticket.priceVnd)}
                    </dd>
                  </div>
                </div>
                <div className="ue-info-item">
                  <span className="ue-info-icon" aria-hidden="true">
                    <Calendar size={18} />
                  </span>
                  <div>
                    <dt>Thời gian sự kiện (GMT+7)</dt>
                    <dd>
                      {formatDateTimeGmt7(state.ticket.event.eventStart)} –{" "}
                      {formatDateTimeGmt7(state.ticket.event.eventEnd)}
                    </dd>
                  </div>
                </div>
                <div className="ue-info-item">
                  <span className="ue-info-icon" aria-hidden="true">
                    <MapPin size={18} />
                  </span>
                  <div>
                    <dt>Địa điểm</dt>
                    <dd>{state.ticket.event.location}</dd>
                  </div>
                </div>
                <div className="ue-info-item">
                  <span className="ue-info-icon" aria-hidden="true">
                    <Building2 size={18} />
                  </span>
                  <div>
                    <dt>CLB tổ chức</dt>
                    <dd>{state.ticket.event.clubName}</dd>
                  </div>
                </div>
                <div className="ue-info-item">
                  <span className="ue-info-icon" aria-hidden="true">
                    <Clock size={18} />
                  </span>
                  <div>
                    <dt>Phát hành &amp; Tham dự (GMT+7)</dt>
                    <dd>
                      {formatDateTimeGmt7(state.ticket.issuedAt)} ·{" "}
                      {ATTENDANCE_LABELS[state.ticket.attendanceState]}
                    </dd>
                  </div>
                </div>
                {state.ticket.latestEmailDispatch && (
                  <div className="ue-info-item">
                    <span className="ue-info-icon" aria-hidden="true">
                      <Mail size={18} />
                    </span>
                    <div>
                      <dt>Trạng thái gửi email</dt>
                      <dd>
                        {state.ticket.latestEmailDispatch.status === "ACCEPTED"
                          ? "Đã khởi tạo gửi email"
                          : "Gửi email thất bại (vé vẫn hợp lệ trong Vé của tôi)"}
                      </dd>
                    </div>
                  </div>
                )}
              </dl>
            </div>
          </article>
        </>
      )}
    </section>
  );
}
