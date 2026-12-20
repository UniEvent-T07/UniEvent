"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { authHref, authReturnTarget } from "../../../_unievent/auth-links";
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
  | { status: "ready"; data: PublicEventTicketTypesResponse }
  | { status: "not-found" }
  | { status: "error"; message: string };

async function loadPublicTicketView(
  eventId: string,
  signal?: AbortSignal,
): Promise<ViewState | null> {
  try {
    const data = await fetchPublicEventTicketTypes(eventId, signal);
    return { status: "ready", data };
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
    node.focus({ preventScroll: true });
    node.scrollIntoView?.({ behavior: "smooth", block: "nearest" });
  }, [selectedType]);

  useEffect(() => {
    if (!createdOrder) return;
    const node = createdOrderRef.current;
    if (!node) return;
    node.focus({ preventScroll: true });
    node.scrollIntoView?.({ behavior: "smooth", block: "nearest" });
  }, [createdOrder]);

  function openConfirmation(tt: PublicTicketTypeItem) {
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
      if (refreshed) {
        setView(refreshed);
      }
    } catch (error) {
      if (error instanceof ReservationApiError) {
        if (error.status === 401) {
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
      <section className="panel empty-state" data-screen="SC-F05-01">
        <h2>Không tìm thấy sự kiện công khai</h2>
        <p>Sự kiện chưa được công bố hoặc không tồn tại.</p>
        <Link href="/">Quay lại danh sách sự kiện</Link>
      </section>
    );
  }

  if (view.status === "error") {
    return (
      <section className="panel" data-screen="SC-F05-01">
        <h2>Tạm thời không tải được vé</h2>
        <p className="error-message" role="alert">
          {view.message}
        </p>
        <div className="form-actions">
          <button type="button" onClick={() => void reloadPublicView()}>
            Thử lại
          </button>
        </div>
      </section>
    );
  }

  const { event, ticketTypes } = view.data;

  return (
    <div className="ticket-stack" data-screen="SC-F05-01">
      <section className="panel ticket-summary">
        <h2>{event.title}</h2>
        <p>{event.description}</p>
        <p>
          Đơn vị tổ chức: <strong>{event.club.name}</strong> · Địa điểm:{" "}
          <strong>{event.location}</strong>
        </p>
        <p>
          Thời gian (+07:00):{" "}
          <strong>{formatVietnamDateTime(event.eventStart)}</strong> –{" "}
          <strong>{formatVietnamDateTime(event.eventEnd)}</strong>
        </p>
      </section>

      {createdOrder && (
        <section
          ref={createdOrderRef}
          tabIndex={-1}
          className="panel lock-banner lock-banner-open"
          role="status"
        >
          <h3>
            {createdOrder.status === "ISSUED"
              ? "Đã phát hành vé miễn phí thành công!"
              : "Đã giữ 1 vé thành công (hạn thanh toán 15 phút)!"}
          </h3>
          <p>
            Loại vé: <strong>{createdOrder.ticketType.name}</strong> · Giá:{" "}
            <strong>{formatVnd(createdOrder.priceVnd)}</strong>
            {createdOrder.invoiceCode && (
              <>
                {" "}
                · Mã hóa đơn: <code>{createdOrder.invoiceCode}</code>
              </>
            )}
          </p>
          {createdOrder.expiresAt && (
            <p>
              Hạn giữ chỗ (+07:00):{" "}
              <strong>{formatVietnamDateTime(createdOrder.expiresAt)}</strong>
            </p>
          )}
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
          className="panel ticket-summary"
          aria-labelledby="confirm-reservation-heading"
        >
          <h2 id="confirm-reservation-heading">Xác nhận giữ 1 vé</h2>
          <p>
            Sự kiện: <strong>{event.title}</strong> · Loại vé:{" "}
            <strong>{selectedType.name}</strong> · Số lượng:{" "}
            <strong>1 vé</strong> (BR-18) · Giá:{" "}
            <strong>{formatVnd(selectedType.priceVnd)}</strong>
          </p>
          <p>
            {selectedType.priceVnd === 0
              ? "Vé miễn phí (0 VND) sẽ được cấp ngay trong một giao dịch mà không qua cổng thanh toán."
              : "Đơn trả phí sẽ giữ suất trong đúng 15 phút theo giờ máy chủ và thanh toán qua SePay VietQR."}
          </p>
          {bookingError && (
            <p className="error-message" role="alert">
              {bookingError}
            </p>
          )}
          {needsSignIn && (
            <p>
              <Link
                href={authHref(
                  "/login",
                  authReturnTarget(`/events/${eventId}/tickets`),
                )}
              >
                Đi tới trang đăng nhập
              </Link>
            </p>
          )}
          <div className="form-actions">
            <button
              type="button"
              onClick={() => void handleConfirmReservation()}
              disabled={isSubmitting}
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

      <section className="panel">
        <h2>Các loại vé hiện mở</h2>
        {ticketTypes.length === 0 ? (
          <div className="empty-state">
            <h3>Chưa có loại vé nào được cấu hình</h3>
          </div>
        ) : (
          <ul className="public-ticket-list">
            {ticketTypes.map((tt) => {
              const canBook =
                tt.salesState === "ON_SALE" && tt.availableCount > 0;
              return (
                <li key={tt.id} className="public-ticket-card">
                  <div className="ticket-header-row">
                    <h3>{tt.name}</h3>
                    <span className="status-badge">
                      {salesStateLabels[tt.salesState]}
                    </span>
                  </div>
                  <p>
                    Giá: <strong>{formatVnd(tt.priceVnd)}</strong> · Còn lại:{" "}
                    <strong>
                      {tt.availableCount} / {tt.quantity}
                    </strong>{" "}
                    vé · Giới hạn: <strong>{tt.perAccountLimit}</strong>{" "}
                    vé/tài khoản
                  </p>
                  <p>
                    Mở bán (+07:00): {formatVietnamDateTime(tt.salesStart)} –{" "}
                    {formatVietnamDateTime(tt.salesEnd)}
                  </p>
                  {canBook && (
                    <div className="form-actions">
                      <button
                        type="button"
                        onClick={() => openConfirmation(tt)}
                      >
                        {tt.priceVnd === 0
                          ? `Nhận 1 vé ${tt.name}`
                          : `Giữ 1 vé ${tt.name}`}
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
