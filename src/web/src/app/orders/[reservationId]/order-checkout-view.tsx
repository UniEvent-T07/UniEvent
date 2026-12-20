"use client";

import Image from "next/image";
import Link from "next/link";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import qrcode from "qrcode-generator";
import { authHref, authReturnTarget } from "../../_unievent/auth-links";
import {
  ReservationApiError,
  fetchReservation,
  formatCountdown,
  prepareReservationCheckout,
  reservationStatusLabels,
  type PreparedCheckout,
  type ReservationDetail,
} from "../../../lib/reservations-api";
import {
  formatVietnamDateTime,
  formatVnd,
} from "../../../lib/ticket-types-api";

type ViewState =
  | { status: "loading" }
  | { status: "ready"; data: ReservationDetail }
  | { status: "unauthorized" }
  | { status: "forbidden"; message: string }
  | { status: "not-found" }
  | { status: "error"; message: string };

async function loadOrderState(
  reservationId: string,
  signal?: AbortSignal,
): Promise<ViewState | null> {
  try {
    const data = await fetchReservation(reservationId, signal);
    return { status: "ready", data };
  } catch (error) {
    if (signal?.aborted) return null;
    if (error instanceof ReservationApiError) {
      if (error.status === 401) return { status: "unauthorized" };
      if (error.status === 403) {
        const msg =
          error.message.trim().toLowerCase() === "forbidden"
            ? "Bạn không có quyền xem đơn đặt vé này."
            : error.message;
        return { status: "forbidden", message: msg };
      }
      if (error.status === 404) return { status: "not-found" };
      return { status: "error", message: error.message };
    }
    return {
      status: "error",
      message: "Không thể đọc trạng thái đơn giữ vé từ máy chủ. Vui lòng thử lại.",
    };
  }
}

function QrPreview({ value, alt }: { value: string; alt: string }) {
  const dataUrl = useMemo(() => {
    const qr = qrcode(0, "M");
    qr.addData(value);
    qr.make();
    return qr.createDataURL(6, 16);
  }, [value]);

  return (
    <Image
      className="sample-qr"
      src={dataUrl}
      alt={alt}
      width={220}
      height={220}
      unoptimized
    />
  );
}

function returnNoticeText(returnHint: string | null): string | null {
  if (!returnHint) return null;
  const normalized = returnHint.toLowerCase();
  if (normalized === "success") {
    return "Bạn vừa quay về từ cổng SePay (success). Tham số trình duyệt không phải xác nhận thanh toán; trạng thái bên dưới là trạng thái chính thức từ máy chủ UniEvent.";
  }
  if (normalized === "cancel") {
    return "Bạn vừa quay về từ cổng SePay (cancel). Thao tác hủy trên trình duyệt không tự động hủy giao dịch đã xác nhận; trạng thái bên dưới là trạng thái chính thức từ máy chủ.";
  }
  if (normalized === "error") {
    return "Cổng thanh toán trả về trạng thái lỗi trên trình duyệt. Vui lòng kiểm tra trạng thái chính thức từ máy chủ bên dưới trước khi thử lại.";
  }
  return "Trạng thái đơn dưới đây luôn được đọc trực tiếp từ máy chủ UniEvent, không dựa vào tham số chuyển hướng trình duyệt.";
}

function isEmvCoQrPayload(payload: string | null): payload is string {
  return typeof payload === "string" && payload.startsWith("000201");
}

function computeRemainingFromDeadline(
  deadlineClientMs: number | null,
  nowMs: number,
  fallbackSeconds: number,
): number {
  if (deadlineClientMs === null) {
    return Math.max(0, fallbackSeconds);
  }
  return Math.max(0, Math.ceil((deadlineClientMs - nowMs) / 1_000));
}

export default function OrderCheckoutView({
  reservationId,
  returnHint,
}: {
  reservationId: string;
  returnHint: string | null;
}) {
  const [view, setView] = useState<ViewState>({ status: "loading" });
  const [checkout, setCheckout] = useState<PreparedCheckout | null>(null);
  const [actionError, setActionError] = useState("");
  const [actionNotice, setActionNotice] = useState("");
  const [isPreparing, setIsPreparing] = useState(false);
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [deadlineClientMs, setDeadlineClientMs] = useState<number | null>(null);
  const [nowMs, setNowMs] = useState<number>(() => Date.now());
  const autoRefreshedDeadlineRef = useRef<number | null>(null);

  const applyViewState = useCallback((next: ViewState) => {
    setView(next);
    const syncedAt = Date.now();
    setNowMs(syncedAt);
    if (
      next.status === "ready" &&
      next.data.status === "HOLDING" &&
      next.data.remainingSeconds > 0
    ) {
      setDeadlineClientMs(syncedAt + next.data.remainingSeconds * 1_000);
      autoRefreshedDeadlineRef.current = null;
    } else {
      setDeadlineClientMs(null);
    }
  }, []);

  useEffect(() => {
    const controller = new AbortController();

    async function run() {
      const next = await loadOrderState(reservationId, controller.signal);
      if (next) {
        applyViewState(next);
      }
    }

    void run();
    return () => controller.abort();
  }, [applyViewState, reservationId]);

  const refreshStatus = useCallback(async () => {
    setIsRefreshing(true);
    setActionError("");
    const next = await loadOrderState(reservationId);
    if (next) {
      applyViewState(next);
      if (next.status === "ready") {
        setActionNotice("Đã cập nhật trạng thái chính thức từ máy chủ.");
        if (!next.data.canCheckout) {
          setCheckout(null);
        }
      }
    }
    setIsRefreshing(false);
  }, [applyViewState, reservationId]);

  const isHoldingWithDeadline =
    view.status === "ready" &&
    view.data.status === "HOLDING" &&
    deadlineClientMs !== null;

  useEffect(() => {
    if (!isHoldingWithDeadline || deadlineClientMs === null) return;

    let timer: number | null = null;
    const stopTimer = () => {
      if (timer !== null) {
        window.clearInterval(timer);
        timer = null;
      }
    };

    const syncClock = () => {
      const current = Date.now();
      setNowMs(current);
      if (current >= deadlineClientMs) {
        stopTimer();
        if (autoRefreshedDeadlineRef.current !== deadlineClientMs) {
          autoRefreshedDeadlineRef.current = deadlineClientMs;
          void refreshStatus();
        }
      }
    };

    syncClock();
    if (Date.now() < deadlineClientMs) {
      timer = window.setInterval(syncClock, 1_000);
    }

    const handleVisibility = () => {
      if (document.visibilityState === "visible") {
        syncClock();
      }
    };

    document.addEventListener("visibilitychange", handleVisibility);
    window.addEventListener("focus", syncClock);
    return () => {
      stopTimer();
      document.removeEventListener("visibilitychange", handleVisibility);
      window.removeEventListener("focus", syncClock);
    };
  }, [deadlineClientMs, isHoldingWithDeadline, refreshStatus]);

  async function handlePrepareCheckout() {
    setIsPreparing(true);
    setActionError("");
    setActionNotice("");
    try {
      const result = await prepareReservationCheckout(reservationId);
      applyViewState({ status: "ready", data: result.reservation });
      setCheckout(result.checkout);
      setActionNotice(
        `Đã khởi tạo phiên SePay VietQR cho đúng hóa đơn ${result.checkout.invoiceCode}.`,
      );
    } catch (error) {
      if (error instanceof ReservationApiError) {
        setActionError(error.message);
        if (error.status === 409) {
          const refreshed = await loadOrderState(reservationId);
          if (refreshed) {
            applyViewState(refreshed);
          }
          setCheckout(null);
        }
      } else {
        setActionError("Không thể khởi tạo phiên thanh toán SePay. Vui lòng thử lại.");
      }
    } finally {
      setIsPreparing(false);
    }
  }

  const returnNotice = returnNoticeText(returnHint);

  if (view.status === "loading") {
    return (
      <section className="panel" data-screen="SC-F05-02">
        <p role="status">Đang tải trạng thái đơn giữ vé từ máy chủ…</p>
      </section>
    );
  }

  if (view.status === "unauthorized") {
    return (
      <section className="panel signed-out" data-screen="SC-F05-02">
        <h2>Cần đăng nhập để xem đơn đặt vé</h2>
        <p>Vui lòng đăng nhập bằng tài khoản Người tham dự đã tạo đơn này.</p>
        <Link
          href={authHref(
            "/login",
            authReturnTarget(`/orders/${reservationId}`),
          )}
        >
          Đi tới trang đăng nhập
        </Link>
      </section>
    );
  }

  if (view.status === "forbidden") {
    return (
      <section className="panel" data-screen="SC-F05-02">
        <h2>Không có quyền truy cập đơn đặt vé</h2>
        <p className="error-message" role="alert">
          {view.message}
        </p>
        <Link href="/">Quay lại danh sách sự kiện</Link>
      </section>
    );
  }

  if (view.status === "not-found") {
    return (
      <section className="panel empty-state" data-screen="SC-F05-02">
        <h2>Không tìm thấy đơn đặt vé</h2>
        <p>Đơn giữ vé không tồn tại hoặc không khả dụng.</p>
        <Link href="/">Quay lại danh sách sự kiện</Link>
      </section>
    );
  }

  if (view.status === "error") {
    return (
      <section className="panel" data-screen="SC-F05-02">
        <h2>Chưa đọc được trạng thái đơn</h2>
        <p className="error-message" role="alert">
          {view.message}
        </p>
        <button
          type="button"
          onClick={() => {
            setView({ status: "loading" });
            void refreshStatus();
          }}
        >
          Thử lại
        </button>
      </section>
    );
  }

  const order = view.data;
  const liveRemainingSeconds = computeRemainingFromDeadline(
    deadlineClientMs,
    nowMs,
    order.remainingSeconds,
  );
  const displayStatus = order.isRefundReleased
    ? "CONFIRMED"
    : order.isPendingCommitEvidence || order.status === "PENDING_COMMIT_EVIDENCE"
      ? "PENDING_COMMIT_EVIDENCE"
      : order.status === "HOLDING" && liveRemainingSeconds === 0
        ? "EXPIRED"
        : order.status;
  const statusBadgeLabel = order.isRefundReleased
    ? "Đã hoàn tiền ngoài hệ thống"
    : reservationStatusLabels[displayStatus];

  return (
    <div className="ticket-stack" data-screen="SC-F05-02">
      {returnNotice && (
        <section className="panel readiness-box" role="status">
          <strong>Thông báo quay về từ cổng thanh toán:</strong> {returnNotice}
        </section>
      )}

      <section className="panel ticket-summary">
        <div className="ticket-header-row">
          <div>
            <h2>{order.event.title}</h2>
            <p>
              Loại vé: <strong>{order.ticketType.name}</strong> · Số lượng:{" "}
              <strong>1 vé</strong> · CLB:{" "}
              <strong>{order.event.clubName}</strong>
            </p>
          </div>
          <span className="status-badge">
            {statusBadgeLabel}
          </span>
        </div>

        <dl className="facts-grid">
          <div>
            <dt>Mã đơn giữ vé</dt>
            <dd>
              <code>{order.id}</code>
            </dd>
          </div>
          <div>
            <dt>Số tiền cố định (VND)</dt>
            <dd>
              <strong>{formatVnd(order.priceVnd)}</strong>
            </dd>
          </div>
          {order.invoiceCode && (
            <div>
              <dt>Mã hóa đơn SePay</dt>
              <dd>
                <code>{order.invoiceCode}</code>
              </dd>
            </div>
          )}
          {order.expiresAt && (
            <div>
              <dt>Hạn giữ gốc từ máy chủ (+07:00)</dt>
              <dd>
                <time dateTime={order.expiresAt}>
                  {formatVietnamDateTime(order.expiresAt)}
                </time>
                {displayStatus === "HOLDING" && (
                  <> · Còn lại {formatCountdown(liveRemainingSeconds)}</>
                )}
              </dd>
            </div>
          )}
        </dl>

        {order.hasOpenPaymentException && (
          <div className="readiness-box" role="status">
            Đơn này đang có khoản thanh toán cần đối soát. Vui lòng giữ mã hóa
            đơn <code>{order.invoiceCode ?? order.id}</code> khi liên hệ ban tổ
            chức.
          </div>
        )}

        {displayStatus === "HOLDING" && order.canCheckout && (
          <div className="stack">
            <p>
              Vui lòng thanh toán qua kênh{" "}
              <strong>SePay VietQR (BANK_TRANSFER · VND)</strong> trước hạn giữ
              máy chủ. Nếu thử lại, hệ thống luôn tái sử dụng đúng mã hóa đơn đã
              lưu.
            </p>
            <div className="form-actions">
              <button
                type="button"
                onClick={() => void handlePrepareCheckout()}
                disabled={isPreparing}
              >
                {isPreparing
                  ? "Đang ký phiên SePay…"
                  : checkout
                    ? "Tạo lại phiên SePay VietQR (cùng hóa đơn)"
                    : "Mở thanh toán SePay VietQR"}
              </button>
              <button
                type="button"
                className="button-secondary"
                onClick={() => void refreshStatus()}
                disabled={isRefreshing}
              >
                {isRefreshing ? "Đang kiểm tra…" : "Kiểm tra trạng thái từ máy chủ"}
              </button>
            </div>
          </div>
        )}

        {displayStatus === "PENDING_COMMIT_EVIDENCE" && (
          <div className="lock-banner lock-banner-locked" role="status">
            Hệ thống đã lưu biên nhận thanh toán nhưng chưa xác minh được mốc
            xác nhận trước hạn theo BR-20. Đơn đang chờ quản trị viên đối soát;
            vé chưa được phát hành tự động và chưa ghi nhận thanh toán hợp lệ.
          </div>
        )}

        {displayStatus === "CONFIRMED" && (
          <div className="lock-banner lock-banner-open" role="status">
            {order.isRefundReleased
              ? "Đơn đã được ghi nhận hoàn tiền ngoài hệ thống và đã giải phóng suất giữ vé."
              : "Máy chủ đã xác nhận thanh toán hợp lệ. Vé QR sẽ hiển thị ngay khi bước phát hành hoàn tất."}
          </div>
        )}

        {displayStatus === "EXPIRED" && (
          <div className="lock-banner lock-banner-locked" role="status">
            Đơn giữ chỗ đã hết hạn sau 15 phút và không thể tiếp tục thanh toán.
            Bạn có thể quay lại trang vé để đặt đơn mới nếu sự kiện còn suất.
          </div>
        )}

        {displayStatus !== "HOLDING" && (
          <div className="form-actions">
            <button
              type="button"
              className="button-secondary"
              onClick={() => void refreshStatus()}
              disabled={isRefreshing}
            >
              {isRefreshing ? "Đang kiểm tra…" : "Kiểm tra trạng thái từ máy chủ"}
            </button>
            <Link href={`/events/${encodeURIComponent(order.event.id)}/tickets`}>
              Quay lại trang vé sự kiện
            </Link>
          </div>
        )}

        {actionError && (
          <p className="error-message" role="alert">
            {actionError}
          </p>
        )}
        {actionNotice && (
          <p className="success-message" role="status">
            {actionNotice}
          </p>
        )}
      </section>

      {checkout && displayStatus === "HOLDING" && (
        <section className="panel ticket-summary" aria-labelledby="sepay-qr-heading">
          <h2 id="sepay-qr-heading">
            Hướng dẫn chuyển khoản SePay VietQR ({checkout.mode === "LIVE" ? "Sandbox/Live" : "Mô phỏng CI"})
          </h2>
          <div className="payment-qr">
            {checkout.mode === "MOCK" && checkout.qrPayload ? (
              <div className="stack">
                <QrPreview
                  value={checkout.qrPayload}
                  alt={`Mã QR thanh toán SePay cho hóa đơn ${checkout.invoiceCode}`}
                />
                <small>Mã QR mô phỏng (chỉ dùng cho kiểm thử tự động CI/local).</small>
              </div>
            ) : isEmvCoQrPayload(checkout.qrPayload) ? (
              <QrPreview
                value={checkout.qrPayload}
                alt={`Mã QR thanh toán SePay cho hóa đơn ${checkout.invoiceCode}`}
              />
            ) : null}
            <div className="stack">
              <p>
                Phương thức: <strong>{checkout.paymentMethod}</strong> · Tiền tệ:{" "}
                <strong>{checkout.currency}</strong>
              </p>
              <p>
                Số tiền chính xác: <strong>{formatVnd(checkout.amountVnd)}</strong>
              </p>
              <p>
                Nội dung chuyển khoản / Mã hóa đơn:{" "}
                <code>{checkout.bankTransferNote}</code>
              </p>
              {checkout.mode === "LIVE" && (
                <>
                  <p>
                    Bấm nút bên dưới để chuyển tới cổng thanh toán SePay và quét
                    mã VietQR chính thức từ ngân hàng.
                  </p>
                  <form method="POST" action={checkout.checkoutUrl}>
                    {Object.entries(checkout.signedFields).map(([key, val]) => (
                      <input key={key} type="hidden" name={key} value={val} />
                    ))}
                    <button type="submit">Chuyển tới cổng SePay</button>
                  </form>
                </>
              )}
            </div>
          </div>
        </section>
      )}

      {displayStatus === "ISSUED" && order.ticket && (
        <section className="panel ticket-summary" aria-labelledby="issued-ticket-heading">
          <h2 id="issued-ticket-heading">Vé QR đã phát hành</h2>
          <div className="payment-qr">
            <QrPreview
              value={order.ticket.qrToken}
              alt={`Mã QR vé ${order.ticket.id}`}
            />
            <div className="stack">
              <p>
                Mã vé: <code>{order.ticket.id}</code>
              </p>
              <p>
                Phát hành lúc (+07:00):{" "}
                <strong>{formatVietnamDateTime(order.ticket.issuedAt)}</strong>
              </p>
              <p>
                Mã QR được ký số và không chứa thông tin cá nhân của người tham
                dự. Xuất trình mã này tại cổng check-in.
              </p>
            </div>
          </div>
        </section>
      )}
    </div>
  );
}
