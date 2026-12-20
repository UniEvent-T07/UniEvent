"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { useOptionalUniEvent } from "../../app/_unievent/shell";
import {
  Building2,
  Calendar,
  CheckCircle2,
  Clock,
  Mail,
  MapPin,
  Ticket,
} from "lucide-react";
import {
  AlertBanner,
  CopyFieldRow,
  EmptyState,
  ErrorState,
  PageHeader,
  formatTicketTypePriceLabel,
} from "../ui";
import { ApiError, formatDateTimeGmt7 } from "../../lib/events-api";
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
  return <OwnedMyTicketDetail key={ticketId} ticketId={ticketId} />;
}

function OwnedMyTicketDetail({ ticketId }: { ticketId: string }) {
  const uniEvent = useOptionalUniEvent();
  const reportUnauthorizedRef = useRef(uniEvent?.reportUnauthorized);
  useEffect(() => {
    reportUnauthorizedRef.current = uniEvent?.reportUnauthorized;
  }, [uniEvent]);
  const [state, setState] = useState<State>({ status: "loading" });
  const [reloadCount, setReloadCount] = useState(0);

  useEffect(() => {
    const controller = new AbortController();

    async function run() {
      try {
        const ticket = await fetchMyTicketDetail(ticketId, controller.signal);
        if (controller.signal.aborted) return;
        setState({ status: "ready", ticket });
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
              <div style={{ width: "100%" }}>
                <CopyFieldRow
                  label="Mã vé"
                  value={state.ticket.id}
                  copyText={state.ticket.id}
                  mono
                  ariaLabel="Sao chép mã vé"
                />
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
                  <dt className="ue-info-term">
                    <span className="ue-info-icon" aria-hidden="true">
                      <Ticket size={18} />
                    </span>
                    <span>Loại vé &amp; Giá vé đã chốt</span>
                  </dt>
                  <dd className="ue-info-value">
                    {formatTicketTypePriceLabel(
                      state.ticket.ticketType.name,
                      state.ticket.priceVnd,
                    )}
                  </dd>
                </div>
                <div className="ue-info-item">
                  <dt className="ue-info-term">
                    <span className="ue-info-icon" aria-hidden="true">
                      <Calendar size={18} />
                    </span>
                    <span>Thời gian sự kiện (GMT+7)</span>
                  </dt>
                  <dd className="ue-info-value">
                    {formatDateTimeGmt7(state.ticket.event.eventStart)} –{" "}
                    {formatDateTimeGmt7(state.ticket.event.eventEnd)}
                  </dd>
                </div>
                <div className="ue-info-item">
                  <dt className="ue-info-term">
                    <span className="ue-info-icon" aria-hidden="true">
                      <MapPin size={18} />
                    </span>
                    <span>Địa điểm</span>
                  </dt>
                  <dd className="ue-info-value">
                    {state.ticket.event.location}
                  </dd>
                </div>
                <div className="ue-info-item">
                  <dt className="ue-info-term">
                    <span className="ue-info-icon" aria-hidden="true">
                      <Building2 size={18} />
                    </span>
                    <span>CLB tổ chức</span>
                  </dt>
                  <dd className="ue-info-value">
                    {state.ticket.event.clubName}
                  </dd>
                </div>
                <div className="ue-info-item">
                  <dt className="ue-info-term">
                    <span className="ue-info-icon" aria-hidden="true">
                      <Clock size={18} />
                    </span>
                    <span>Phát hành &amp; Tham dự (GMT+7)</span>
                  </dt>
                  <dd className="ue-info-value">
                    {formatDateTimeGmt7(state.ticket.issuedAt)} ·{" "}
                    {ATTENDANCE_LABELS[state.ticket.attendanceState]}
                  </dd>
                </div>
                {state.ticket.latestEmailDispatch && (
                  <div className="ue-info-item">
                    <dt className="ue-info-term">
                      <span className="ue-info-icon" aria-hidden="true">
                        <Mail size={18} />
                      </span>
                      <span>Trạng thái gửi email</span>
                    </dt>
                    <dd className="ue-info-value">
                      {state.ticket.latestEmailDispatch.status === "ACCEPTED"
                        ? "Đã khởi tạo gửi email"
                        : "Gửi email thất bại (vé vẫn hợp lệ trong Vé của tôi)"}
                    </dd>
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
