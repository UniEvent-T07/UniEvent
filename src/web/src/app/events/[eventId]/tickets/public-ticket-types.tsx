"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import {
  ArrowLeft,
  ArrowRight,
  Building2,
  Calendar,
  CheckCircle2,
  Clock,
  MapPin,
  ShieldCheck,
  Ticket,
} from "lucide-react";
import {
  AlertBanner,
  EmptyState,
  ErrorState,
  PageHeader,
  computeTicketSalesState,
  isTicketTierBookable,
  readCurrentTimestampMs,
  useSalesWindowNow,
} from "../../../../components/ui";
import { authHref, authReturnTarget } from "../../../_unievent/auth-links";
import { useOptionalUniEvent } from "../../../_unievent/shell";
import {
  ReservationApiError,
  createReservation,
  type ReservationDetail,
} from "../../../../lib/reservations-api";
import {
  TicketTypeApiError,
  fetchPublicEventTicketTypes,
  formatVietnamDateTime,
  formatVnd,
  salesStateLabels,
  type PublicEventTicketTypesResponse,
  type PublicTicketTypeItem,
} from "../../../../lib/ticket-types-api";

type ViewState =
  | { status: "loading" }
  | {
      status: "ready";
      data: PublicEventTicketTypesResponse;
      serverOffsetMs: number;
    }
  | { status: "not-found" }
  | { status: "error"; message: string };

const salesBadgeTone: Record<PublicTicketTypeItem["salesState"], string> = {
  ON_SALE: "ue-status-published",
  UPCOMING: "ue-status-submitted",
  ENDED: "ue-status-draft",
  SOLD_OUT: "ue-status-rejected",
};

async function loadPublicTicketView(
  eventId: string,
  signal?: AbortSignal,
): Promise<ViewState | null> {
  try {
    const data = await fetchPublicEventTicketTypes(eventId, signal);
    const parsedServerTime = Date.parse(data.serverTime);
    const serverOffsetMs = Number.isFinite(parsedServerTime)
      ? parsedServerTime - Date.now()
      : 0;
    return { status: "ready", data, serverOffsetMs };
  } catch (error) {
    if (signal?.aborted) return null;
    if (error instanceof TicketTypeApiError && error.status === 404) {
      return { status: "not-found" };
    }
    return {
      status: "error",
      message: "Không thể tải thông tin loại vé công khai. Vui lòng thử lại.",
    };
  }
}

function generateRequestCode(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return `req_${crypto.randomUUID()}`;
  }
  return `req_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;
}

function translateBookingError(error: ReservationApiError): string {
  if (error.status === 403) {
    const lower = error.message.trim().toLowerCase();
    if (lower === "forbidden" || lower.includes("attendee")) {
      return "Tài khoản hiện tại không có quyền Người tham dự hoặc chưa được phép giữ vé.";
    }
    if (lower.includes("inactive") || lower.includes("deactivated")) {
      return "Không thể giữ vé vì CLB tổ chức hoặc tài khoản đang bị vô hiệu hóa.";
    }
    return error.message;
  }
  return error.message;
}

export default function PublicTicketTypes({ eventId }: { eventId: string }) {
  const uniEvent = useOptionalUniEvent();
  const isSessionDegraded = uniEvent?.sessionAuthority === "degraded";
  const [view, setView] = useState<ViewState>({ status: "loading" });
  const [selectedType, setSelectedType] = useState<PublicTicketTypeItem | null>(
    null,
  );
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [bookingError, setBookingError] = useState("");
  const [needsSignIn, setNeedsSignIn] = useState(false);
  const [createdOrder, setCreatedOrder] = useState<ReservationDetail | null>(
    null,
  );
  const requestCodeRef = useRef<string | null>(null);
  const confirmationRef = useRef<HTMLElement | null>(null);
  const createdOrderRef = useRef<HTMLElement | null>(null);
  const ticketWindows = view.status === "ready" ? view.data.ticketTypes : [];
  const serverOffsetMs = view.status === "ready" ? view.serverOffsetMs : 0;
  const effectiveNow = useSalesWindowNow(ticketWindows, serverOffsetMs);

  async function reloadPublicView() {
    setView({ status: "loading" });
    const next = await loadPublicTicketView(eventId);
    if (next) {
      setView(next);
    }
  }

  useEffect(() => {
    const controller = new AbortController();

    async function load() {
      const next = await loadPublicTicketView(eventId, controller.signal);
      if (next) {
        setView(next);
      }
    }

    void load();
    return () => controller.abort();
  }, [eventId]);

  useEffect(() => {
    if (!selectedType) return;
    const node = confirmationRef.current;
    if (!node) return;
    const prefersReducedMotion =
      typeof window.matchMedia === "function" &&
      window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    node.focus({ preventScroll: true });
    node.scrollIntoView?.({
      behavior: prefersReducedMotion ? "auto" : "smooth",
      block: "nearest",
    });
  }, [selectedType]);

  useEffect(() => {
    if (!createdOrder) return;
    const node = createdOrderRef.current;
    if (!node) return;
    const prefersReducedMotion =
      typeof window.matchMedia === "function" &&
      window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    node.focus({ preventScroll: true });
    node.scrollIntoView?.({
      behavior: prefersReducedMotion ? "auto" : "smooth",
      block: "nearest",
    });
  }, [createdOrder]);

  function openConfirmation(tt: PublicTicketTypeItem) {
    if (!isTicketTierBookable(tt, readCurrentTimestampMs(serverOffsetMs))) {
      return;
    }
    requestCodeRef.current = generateRequestCode();
    setSelectedType(tt);
    setBookingError("");
    setNeedsSignIn(false);
    setCreatedOrder(null);
  }

  function closeConfirmation() {
    setSelectedType(null);
    setBookingError("");
    setNeedsSignIn(false);
  }

  async function handleConfirmReservation() {
    if (!selectedType || isSubmitting) return;
    if (isSessionDegraded) {
      setBookingError(
        "Tạm thời chưa xác minh lại được phiên đăng nhập. Vui lòng bấm Thử lại ở thanh thông báo trước khi giữ vé.",
      );
      return;
    }
    const liveTier =
      (view.status === "ready"
        ? view.data.ticketTypes.find((t) => t.id === selectedType.id)
        : null) ?? selectedType;
    if (
      !isTicketTierBookable(liveTier, readCurrentTimestampMs(serverOffsetMs))
    ) {
      setBookingError(
        "Loại vé này đã đóng thời gian bán hoặc hết suất nên không thể gửi yêu cầu giữ vé.",
      );
      return;
    }
    setIsSubmitting(true);
    setBookingError("");
    setNeedsSignIn(false);

    const requestCode = requestCodeRef.current ?? generateRequestCode();
    requestCodeRef.current = requestCode;

    try {
      const result = await createReservation({
        ticketTypeId: selectedType.id,
        quantity: 1,
        requestCode,
      });
      setCreatedOrder(result.reservation);
      setSelectedType(null);
      const refreshed = await loadPublicTicketView(eventId);
      if (refreshed && refreshed.status === "ready") {
        setView(refreshed);
      }
    } catch (error) {
      if (error instanceof ReservationApiError) {
        if (error.status === 401) {
          if (uniEvent?.auth.state === "ready") {
            uniEvent.reportUnauthorized();
          }
          setNeedsSignIn(true);
          setBookingError(
            "Vui lòng đăng nhập bằng tài khoản Người tham dự đã xác minh để giữ vé.",
          );
        } else {
          setBookingError(translateBookingError(error));
        }
      } else {
        setBookingError("Không thể gửi yêu cầu giữ vé. Vui lòng thử lại.");
      }
    } finally {
      setIsSubmitting(false);
    }
  }

  if (view.status === "loading") {
    return (
      <section className="panel" data-screen="SC-F05-01">
        <p role="status">Đang tải thông tin vé sự kiện…</p>
      </section>
    );
  }

  if (view.status === "not-found") {
    return (
      <section className="stack" data-screen="SC-F05-01">
        <Link className="ue-breadcrumb-back" href="/">
          <ArrowLeft size={16} aria-hidden="true" />
          Danh sách sự kiện
        </Link>
        <EmptyState
          title="Không tìm thấy sự kiện công khai"
          description="Sự kiện chưa được công bố hoặc không tồn tại."
          action={
            <Link className="button" href="/">
              Quay lại danh sách sự kiện
            </Link>
          }
        />
      </section>
    );
  }

  if (view.status === "error") {
    return (
      <section className="stack" data-screen="SC-F05-01">
        <Link
          className="ue-breadcrumb-back"
          href={`/events/${encodeURIComponent(eventId)}`}
        >
          <ArrowLeft size={16} aria-hidden="true" />
          Chi tiết sự kiện
        </Link>
        <ErrorState
          title="Tạm thời không tải được vé"
          message={view.message}
          onRetry={() => void reloadPublicView()}
        />
      </section>
    );
  }

  const { event, ticketTypes } = view.data;
  const selectedLiveTier = selectedType
    ? (ticketTypes.find((tt) => tt.id === selectedType.id) ?? selectedType)
    : null;
  const selectedStillBookable = selectedLiveTier
    ? isTicketTierBookable(selectedLiveTier, effectiveNow)
    : false;

  return (
    <div className="ue-event-detail-shell" data-screen="SC-F05-01">
      <PageHeader
        backHref={`/events/${encodeURIComponent(event.id)}`}
        backLabel="Chi tiết sự kiện"
        eyebrow="Chọn & giữ vé trực tuyến"
        title={event.title}
        description={event.description}
      />

      <section className="ue-info-card" aria-label="Tóm tắt sự kiện">
        <dl className="ue-info-list">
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
                <MapPin size={18} />
              </span>
              <span>Địa điểm</span>
            </dt>
            <dd className="ue-info-value">{event.location}</dd>
          </div>
          <div className="ue-info-item">
            <dt className="ue-info-term">
              <span className="ue-info-icon" aria-hidden="true">
                <Calendar size={18} />
              </span>
              <span>Thời gian (GMT+7)</span>
            </dt>
            <dd className="ue-info-value">
              {formatVietnamDateTime(event.eventStart)} –{" "}
              {formatVietnamDateTime(event.eventEnd)}
            </dd>
          </div>
        </dl>
      </section>

      {createdOrder && (
        <section
          ref={createdOrderRef}
          tabIndex={-1}
          className="ue-confirm-surface"
          role="status"
        >
          <div className="ue-ticket-tier-head">
            <h2>
              <CheckCircle2
                size={18}
                aria-hidden="true"
                style={{ verticalAlign: "text-bottom", marginRight: "0.4rem", color: "var(--ue-success)" }}
              />
              {createdOrder.status === "ISSUED"
                ? "Đã phát hành vé miễn phí thành công!"
                : "Đã giữ 1 vé thành công (hạn thanh toán 15 phút)!"}
            </h2>
          </div>
          <dl className="ue-confirm-summary-grid">
            <div>
              <dt>Loại vé</dt>
              <dd>{createdOrder.ticketType.name}</dd>
            </div>
            <div>
              <dt>Giá vé</dt>
              <dd>{formatVnd(createdOrder.priceVnd)}</dd>
            </div>
            {createdOrder.invoiceCode && (
              <div>
                <dt>Mã hóa đơn</dt>
                <dd>
                  <code>{createdOrder.invoiceCode}</code>
                </dd>
              </div>
            )}
            {createdOrder.expiresAt && (
              <div>
                <dt>Hạn giữ chỗ (GMT+7)</dt>
                <dd>{formatVietnamDateTime(createdOrder.expiresAt)}</dd>
              </div>
            )}
          </dl>
          <div className="form-actions">
            <Link
              className="button"
              href={`/orders/${encodeURIComponent(createdOrder.id)}`}
            >
              {createdOrder.status === "ISSUED"
                ? "Mở vé QR đã phát hành →"
                : "Mở trang thanh toán SePay VietQR →"}
            </Link>
          </div>
        </section>
      )}

      {selectedType && (
        <section
          ref={confirmationRef}
          tabIndex={-1}
          className="ue-confirm-surface"
          aria-labelledby="confirm-reservation-heading"
        >
          <h2 id="confirm-reservation-heading">Xác nhận giữ 1 vé</h2>
          <dl className="ue-confirm-summary-grid">
            <div>
              <dt>Sự kiện</dt>
              <dd>{event.title}</dd>
            </div>
            <div>
              <dt>Loại vé</dt>
              <dd>{selectedType.name}</dd>
            </div>
            <div>
              <dt>Số lượng</dt>
              <dd>1 vé mỗi đơn</dd>
            </div>
            <div>
              <dt>Tổng thanh toán</dt>
              <dd>{formatVnd(selectedType.priceVnd)}</dd>
            </div>
          </dl>
          <p className="muted-meta">
            <ShieldCheck
              size={15}
              aria-hidden="true"
              style={{ verticalAlign: "text-bottom", marginRight: "0.35rem" }}
            />
            {selectedType.priceVnd === 0
              ? "Vé miễn phí sẽ được cấp ngay trong một giao dịch mà không qua cổng thanh toán."
              : "Đơn trả phí sẽ giữ suất trong đúng 15 phút theo giờ máy chủ và thanh toán qua SePay VietQR."}
          </p>
          {!selectedStillBookable && (
            <AlertBanner kind="warning">
              Loại vé này hiện đã đóng thời gian bán hoặc hết suất nên không thể
              tiếp tục giữ vé.
            </AlertBanner>
          )}
          {bookingError && <AlertBanner kind="error">{bookingError}</AlertBanner>}
          {needsSignIn && (
            <div>
              <Link
                className="button secondary"
                href={authHref(
                  "/login",
                  authReturnTarget(`/events/${eventId}/tickets`),
                )}
              >
                Đi tới trang đăng nhập
              </Link>
            </div>
          )}
          <div className="form-actions">
            <button
              type="button"
              onClick={() => void handleConfirmReservation()}
              disabled={isSubmitting || !selectedStillBookable}
            >
              {isSubmitting
                ? "Đang xử lý giữ vé…"
                : selectedType.priceVnd === 0
                  ? "Xác nhận nhận vé miễn phí"
                  : "Xác nhận giữ 1 vé & mở thanh toán"}
            </button>
            <button
              type="button"
              className="button-secondary"
              onClick={closeConfirmation}
              disabled={isSubmitting}
            >
              Hủy
            </button>
          </div>
        </section>
      )}

      <section className="ue-ticket-section" aria-labelledby="open-ticket-types-heading">
        <div className="ue-section-heading-group">
          <h2 id="open-ticket-types-heading" className="ue-section-title">
            Các loại vé hiện mở
          </h2>
          <p className="ue-section-subtitle">
            Mỗi lần giữ chỗ áp dụng cho 1 vé theo giới hạn của từng tài khoản.
          </p>
        </div>

        {ticketTypes.length === 0 ? (
          <EmptyState
            title="Chưa có loại vé nào được cấu hình"
            description="Vui lòng quay lại sau khi ban tổ chức mở bán vé."
          />
        ) : (
          <ul className="ue-ticket-tier-grid">
            {ticketTypes.map((tt) => {
              const liveSalesState = computeTicketSalesState(tt, effectiveNow);
              const canBook = liveSalesState === "ON_SALE";
              const pct =
                tt.quantity > 0
                  ? Math.min(100, Math.round((tt.availableCount / tt.quantity) * 100))
                  : 0;
              const isSelected = selectedType?.id === tt.id;
              return (
                <li
                  key={tt.id}
                  className={`public-ticket-card ue-ticket-tier-card ${isSelected ? "is-selected" : ""}`}
                >
                  <div className="ue-ticket-tier-head">
                    <h3 className="ue-ticket-tier-name">{tt.name}</h3>
                    <span
                      className={`ue-status-badge ${salesBadgeTone[liveSalesState]}`}
                    >
                      {salesStateLabels[liveSalesState]}
                    </span>
                  </div>
                  <div
                    className={`ue-ticket-tier-price ${tt.priceVnd === 0 ? "is-free" : ""}`}
                  >
                    {formatVnd(tt.priceVnd)}
                  </div>

                  <div className="ue-availability-bar">
                    <div className="ue-availability-labels">
                      <span>Còn lại</span>
                      <span>
                        {tt.availableCount} / {tt.quantity}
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
                      <Ticket size={14} aria-hidden="true" />
                      Giới hạn {tt.perAccountLimit} vé / tài khoản
                    </span>
                    <span className="ue-ticket-tier-meta-row">
                      <Clock size={14} aria-hidden="true" />
                      {formatVietnamDateTime(tt.salesStart)} –{" "}
                      {formatVietnamDateTime(tt.salesEnd)} (GMT+7)
                    </span>
                  </div>

                  {canBook && (
                    <div className="ue-ticket-tier-foot">
                      <button
                        type="button"
                        className="ue-full-cta"
                        onClick={() => openConfirmation(tt)}
                      >
                        {tt.priceVnd === 0
                          ? `Nhận 1 vé ${tt.name}`
                          : `Giữ 1 vé ${tt.name}`}
                        <ArrowRight size={15} aria-hidden="true" />
                      </button>
                    </div>
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </section>
    </div>
  );
}
