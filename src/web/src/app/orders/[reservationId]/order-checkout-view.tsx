"use client";

import Image from "next/image";
import Link from "next/link";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import qrcode from "qrcode-generator";
import {
  ArrowLeft,
  CheckCircle2,
  Clock,
  ExternalLink,
  QrCode,
  RefreshCw,
  ShieldAlert,
  Ticket,
  XCircle,
} from "lucide-react";
import {
  AlertBanner,
  CopyFieldRow,
  EmptyState,
  ErrorState,
  PageHeader,
} from "../../../components/ui";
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
      message:
        "Không thể đọc trạng thái đơn giữ vé từ máy chủ. Vui lòng thử lại.",
    };
  }
}

function QrPreview({ value, alt }: { value: string; alt: string }) {
  const dataUrl = useMemo(() => {
    const qr = qrcode(0, "M");
    qr.addData(value);
    qr.make();
    return qr.createDataURL(6, 24);
  }, [value]);

  return (
    <div className="ue-qr-frame">
      <Image
        className="sample-qr"
        src={dataUrl}
        alt={alt}
        width={220}
        height={220}
        unoptimized
      />
    </div>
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
  const qrStageRef = useRef<HTMLElement | null>(null);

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

  const liveSecondsForGuard =
    view.status === "ready"
      ? computeRemainingFromDeadline(
          deadlineClientMs,
          nowMs,
          view.data.remainingSeconds,
        )
      : 0;
  const checkoutStillAllowed =
    view.status === "ready" &&
    view.data.status === "HOLDING" &&
    view.data.canCheckout &&
    !view.data.isRefundReleased &&
    !view.data.isPendingCommitEvidence &&
    liveSecondsForGuard > 0;
  const activeCheckout = checkoutStillAllowed ? checkout : null;

  const refreshStatus = useCallback(async () => {
    setIsRefreshing(true);
    setActionError("");
    const next = await loadOrderState(reservationId);
    if (next) {
      applyViewState(next);
      if (next.status === "ready") {
        setActionNotice("Đã cập nhật trạng thái chính thức từ máy chủ.");
        if (!next.data.canCheckout || next.data.status !== "HOLDING") {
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
      window.requestAnimationFrame(() => {
        const prefersReducedMotion =
          typeof window.matchMedia === "function" &&
          window.matchMedia("(prefers-reduced-motion: reduce)").matches;
        qrStageRef.current?.scrollIntoView?.({
          behavior: prefersReducedMotion ? "auto" : "smooth",
          block: "start",
        });
      });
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
        setActionError(
          "Không thể khởi tạo phiên thanh toán SePay. Vui lòng thử lại.",
        );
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
        <div>
          <Link
            className="button"
            href={authHref(
              "/login",
              authReturnTarget(`/orders/${reservationId}`),
            )}
          >
            Đi tới trang đăng nhập
          </Link>
        </div>
      </section>
    );
  }

  if (view.status === "forbidden") {
    return (
      <section className="stack" data-screen="SC-F05-02">
        <ErrorState
          title="Không có quyền truy cập đơn đặt vé"
          message={view.message}
        />
        <div>
          <Link className="button secondary" href="/">
            Quay lại danh sách sự kiện
          </Link>
        </div>
      </section>
    );
  }

  if (view.status === "not-found") {
    return (
      <section className="stack" data-screen="SC-F05-02">
        <EmptyState
          title="Không tìm thấy đơn đặt vé"
          description="Đơn giữ vé không tồn tại hoặc không khả dụng."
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
      <section className="stack" data-screen="SC-F05-02">
        <ErrorState
          title="Chưa đọc được trạng thái đơn"
          message={view.message}
          onRetry={() => {
            setView({ status: "loading" });
            void refreshStatus();
          }}
        />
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

  const badgeTone = order.isRefundReleased
    ? "ue-status-draft"
    : displayStatus === "ISSUED" || displayStatus === "CONFIRMED"
      ? "ue-status-published"
      : displayStatus === "EXPIRED"
        ? "ue-status-rejected"
        : "ue-status-changes_requested";

  const BadgeIcon = order.isRefundReleased
    ? CheckCircle2
    : displayStatus === "ISSUED" || displayStatus === "CONFIRMED"
      ? CheckCircle2
      : displayStatus === "EXPIRED"
        ? XCircle
        : Clock;

  return (
    <div className="ue-event-detail-shell" data-screen="SC-F05-02">
      <PageHeader
        backHref="/my-tickets"
        backLabel="Vé của tôi"
        eyebrow="Thanh toán VietQR"
        title={order.event.title}
        description={`Loại vé: ${order.ticketType.name} · 1 vé · ${order.event.clubName}`}
        actions={
          <span className={`ue-status-badge ${badgeTone}`}>
            <BadgeIcon size={14} aria-hidden="true" />
            {statusBadgeLabel}
          </span>
        }
      />

      {returnNotice && (
        <AlertBanner kind="warning">
          <strong>Thông báo quay về từ cổng thanh toán:</strong> {returnNotice}
        </AlertBanner>
      )}

      {order.hasOpenPaymentException && (
        <AlertBanner kind="warning">
          Đơn này đang có khoản thanh toán cần đối soát. Vui lòng giữ mã hóa đơn{" "}
          <code>{order.invoiceCode ?? order.id}</code> khi liên hệ ban tổ chức.
        </AlertBanner>
      )}

      <div className="ue-checkout-layout">
        <section className="panel stack">
          <div className="ue-ticket-tier-head">
            <h2>Thông tin đơn giữ vé</h2>
            {displayStatus === "HOLDING" && order.expiresAt && (
              <span className="ue-countdown-pill" aria-live="off">
                <Clock size={15} aria-hidden="true" />
                Còn lại {formatCountdown(liveRemainingSeconds)}
              </span>
            )}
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
                <dt>Hạn giữ gốc từ máy chủ (GMT+7)</dt>
                <dd>
                  <time dateTime={order.expiresAt}>
                    {formatVietnamDateTime(order.expiresAt)}
                  </time>
                </dd>
              </div>
            )}
          </dl>

          {displayStatus === "HOLDING" && order.canCheckout && (
            <div className="stack">
              <p>
                Thanh toán qua kênh{" "}
                <strong>SePay VietQR (BANK_TRANSFER · VND)</strong> trước hạn
                giữ máy chủ. Khi tạo lại phiên, hệ thống luôn tái sử dụng đúng
                mã hóa đơn đã lưu.
              </p>
              <div className="form-actions">
                <button
                  type="button"
                  onClick={() => void handlePrepareCheckout()}
                  disabled={isPreparing}
                >
                  <QrCode size={16} aria-hidden="true" />
                  {isPreparing
                    ? "Đang ký phiên SePay…"
                    : activeCheckout
                      ? "Tạo lại phiên SePay VietQR (cùng hóa đơn)"
                      : "Mở thanh toán SePay VietQR"}
                </button>
                <button
                  type="button"
                  className="button-secondary"
                  onClick={() => void refreshStatus()}
                  disabled={isRefreshing}
                >
                  <RefreshCw size={15} aria-hidden="true" />
                  {isRefreshing
                    ? "Đang kiểm tra…"
                    : "Kiểm tra trạng thái từ máy chủ"}
                </button>
              </div>
            </div>
          )}

          {displayStatus === "HOLDING" && !order.canCheckout && (
            <div className="stack">
              <AlertBanner kind="warning">
                {order.hasOpenPaymentException
                  ? "Đơn này đang có khoản thanh toán chờ đối soát nên tạm khóa khởi tạo phiên VietQR mới. Không chuyển khoản thêm khi chưa có kết quả đối soát."
                  : "Đơn giữ vé hiện không đủ điều kiện khởi tạo phiên thanh toán theo trạng thái máy chủ. Không chuyển khoản thêm; hãy kiểm tra lại trạng thái từ máy chủ."}
              </AlertBanner>
              <div className="form-actions">
                <button
                  type="button"
                  className="button-secondary"
                  onClick={() => void refreshStatus()}
                  disabled={isRefreshing}
                >
                  <RefreshCw size={15} aria-hidden="true" />
                  {isRefreshing
                    ? "Đang kiểm tra…"
                    : "Kiểm tra trạng thái từ máy chủ"}
                </button>
              </div>
            </div>
          )}

          {displayStatus === "PENDING_COMMIT_EVIDENCE" && (
            <AlertBanner kind="warning">
              Hệ thống đã lưu biên nhận thanh toán nhưng chưa xác minh được mốc
              xác nhận trước hạn theo BR-20. Đơn đang chờ quản trị viên đối
              soát; vé chưa được phát hành tự động và chưa ghi nhận thanh toán
              hợp lệ.
            </AlertBanner>
          )}

          {displayStatus === "CONFIRMED" && (
            <AlertBanner kind="success">
              {order.isRefundReleased
                ? "Đơn đã được ghi nhận hoàn tiền ngoài hệ thống và đã giải phóng suất giữ vé."
                : "Máy chủ đã xác nhận thanh toán hợp lệ. Vé QR sẽ hiển thị ngay khi bước phát hành hoàn tất."}
            </AlertBanner>
          )}

          {displayStatus === "EXPIRED" && (
            <AlertBanner kind="error">
              Đơn giữ chỗ đã hết hạn sau 15 phút và không thể tiếp tục thanh
              toán. Bạn có thể quay lại trang vé để đặt đơn mới nếu sự kiện còn
              suất.
            </AlertBanner>
          )}

          {displayStatus !== "HOLDING" && (
            <div className="form-actions">
              <button
                type="button"
                className="button-secondary"
                onClick={() => void refreshStatus()}
                disabled={isRefreshing}
              >
                <RefreshCw size={15} aria-hidden="true" />
                {isRefreshing
                  ? "Đang kiểm tra…"
                  : "Kiểm tra trạng thái từ máy chủ"}
              </button>
              <Link
                className="button secondary"
                href={`/events/${encodeURIComponent(order.event.id)}/tickets`}
              >
                <ArrowLeft size={15} aria-hidden="true" />
                Quay lại trang vé sự kiện
              </Link>
            </div>
          )}

          {actionError && <AlertBanner kind="error">{actionError}</AlertBanner>}
          {actionNotice && (
            <AlertBanner kind="success">{actionNotice}</AlertBanner>
          )}
        </section>

        <aside
          className={`stack ${
            (activeCheckout && displayStatus === "HOLDING" && order.canCheckout) ||
            (displayStatus === "ISSUED" && order.ticket)
              ? "ue-checkout-qr-aside"
              : ""
          }`}
        >
          {activeCheckout && displayStatus === "HOLDING" && order.canCheckout ? (
            <section
              ref={qrStageRef}
              className="ue-qr-stage"
              aria-labelledby="sepay-qr-heading"
            >
              <div className="ue-qr-stage-head">
                <h2 id="sepay-qr-heading">
                  Hướng dẫn chuyển khoản SePay VietQR (
                  {activeCheckout.mode === "LIVE" ? "Sandbox/Live" : "Mô phỏng CI"})
                </h2>
                {order.expiresAt && (
                  <span className="ue-countdown-pill" aria-live="off">
                    <Clock size={14} aria-hidden="true" />
                    Còn lại {formatCountdown(liveRemainingSeconds)}
                  </span>
                )}
              </div>
              {activeCheckout.mode === "MOCK" && activeCheckout.qrPayload ? (
                <div className="stack" style={{ alignItems: "center" }}>
                  <QrPreview
                    value={activeCheckout.qrPayload}
                    alt={`Mã QR thanh toán SePay cho hóa đơn ${activeCheckout.invoiceCode}`}
                  />
                  <small className="muted-meta">
                    Mã QR mô phỏng (chỉ dùng cho kiểm thử tự động CI/local).
                  </small>
                </div>
              ) : isEmvCoQrPayload(activeCheckout.qrPayload) ? (
                <QrPreview
                  value={activeCheckout.qrPayload}
                  alt={`Mã QR thanh toán SePay cho hóa đơn ${activeCheckout.invoiceCode}`}
                />
              ) : null}
              <div className="stack" style={{ width: "100%" }}>
                <CopyFieldRow
                  label="Số tiền chính xác"
                  value={formatVnd(activeCheckout.amountVnd)}
                  copyText={String(activeCheckout.amountVnd)}
                />
                <CopyFieldRow
                  label="Nội dung chuyển khoản / Mã hóa đơn"
                  value={activeCheckout.bankTransferNote}
                  copyText={activeCheckout.bankTransferNote}
                  mono
                />
              </div>
              <p className="muted-meta">
                Phương thức: <strong>{activeCheckout.paymentMethod}</strong> · Tiền
                tệ: <strong>{activeCheckout.currency}</strong>
              </p>
              {activeCheckout.mode === "LIVE" && (
                <>
                  <p className="muted-meta">
                    Bấm nút bên dưới để chuyển tới cổng thanh toán SePay và quét
                    mã VietQR chính thức từ ngân hàng.
                  </p>
                  <form
                    method="POST"
                    action={activeCheckout.checkoutUrl}
                    style={{ width: "100%" }}
                  >
                    {Object.entries(activeCheckout.signedFields).map(([key, val]) => (
                      <input key={key} type="hidden" name={key} value={val} />
                    ))}
                    <button type="submit" className="ue-full-cta">
                      Chuyển tới cổng SePay
                      <ExternalLink size={15} aria-hidden="true" />
                    </button>
                  </form>
                </>
              )}
            </section>
          ) : displayStatus === "ISSUED" && order.ticket ? (
            <section
              className="ue-qr-stage"
              aria-labelledby="issued-ticket-heading"
            >
              <h2 id="issued-ticket-heading">Vé QR đã phát hành</h2>
              <QrPreview
                value={order.ticket.qrToken}
                alt={`Mã QR vé ${order.ticket.id}`}
              />
              <div className="stack" style={{ width: "100%" }}>
                <CopyFieldRow
                  label="Mã vé"
                  value={order.ticket.id}
                  copyText={order.ticket.id}
                  mono
                />
                <p className="muted-meta">
                  Phát hành lúc (GMT+7):{" "}
                  <strong>{formatVietnamDateTime(order.ticket.issuedAt)}</strong>
                </p>
                <p className="muted-meta">
                  Mã QR được ký số và không chứa thông tin cá nhân của người
                  tham dự. Xuất trình mã này tại cổng check-in.
                </p>
              </div>
            </section>
          ) : displayStatus === "HOLDING" && order.canCheckout ? (
            <section className="ue-info-card">
              <h3>Hướng dẫn thanh toán an toàn</h3>
              <ol className="ue-step-list">
                <li>
                  <span className="ue-step-num">1</span>
                  <span>
                    Bấm <strong>Mở thanh toán SePay VietQR</strong> để tạo mã
                    QR cố định cho đúng mã hóa đơn của bạn.
                  </span>
                </li>
                <li>
                  <span className="ue-step-num">2</span>
                  <span>
                    Quét VietQR bằng ứng dụng ngân hàng, giữ nguyên số tiền và
                    nội dung chuyển khoản.
                  </span>
                </li>
                <li>
                  <span className="ue-step-num">3</span>
                  <span>
                    Bấm <strong>Kiểm tra trạng thái từ máy chủ</strong> sau khi
                    chuyển khoản; vé chỉ phát khi máy chủ xác nhận IPN hợp lệ.
                  </span>
                </li>
              </ol>
              <p className="muted-meta">
                <ShieldAlert
                  size={14}
                  aria-hidden="true"
                  style={{ verticalAlign: "text-bottom", marginRight: "0.3rem" }}
                />
                Hệ thống không tự động đánh dấu đã thanh toán chỉ từ tham số
                trình duyệt.
              </p>
            </section>
          ) : (
            <section className="ue-info-card">
              <h3>
                {displayStatus === "EXPIRED"
                  ? "Đơn giữ vé đã hết hạn"
                  : order.isRefundReleased
                    ? "Đơn đã hoàn tiền ngoài hệ thống"
                    : displayStatus === "CONFIRMED"
                      ? "Thanh toán đã được xác nhận"
                      : displayStatus === "PENDING_COMMIT_EVIDENCE"
                        ? "Đơn đang chờ đối soát"
                        : "Thanh toán tạm thời không khả dụng"}
              </h3>
              <p className="muted-meta">
                {displayStatus === "EXPIRED"
                  ? "Không chuyển khoản cho mã hóa đơn đã hết hạn. Nếu sự kiện vẫn còn suất mở bán, hãy tạo đơn giữ chỗ mới từ trang vé sự kiện."
                  : order.isRefundReleased
                    ? "Đơn này đã được ghi nhận hoàn tiền ngoài hệ thống và suất vé đã được giải phóng. Không chuyển khoản lại cho mã hóa đơn này."
                    : displayStatus === "CONFIRMED"
                      ? "Máy chủ đã ghi nhận thanh toán hợp lệ — không chuyển khoản thêm. Kiểm tra lại trạng thái hoặc mở Vé của tôi để xem mã QR sau khi phát hành."
                      : displayStatus === "PENDING_COMMIT_EVIDENCE"
                        ? "Không chuyển khoản thêm cho mã hóa đơn này. Giữ lại mã hóa đơn để theo dõi kết quả đối soát từ quản trị viên."
                        : "Trạng thái hiện tại không cho phép tạo phiên thanh toán mới. Không chuyển khoản thêm cho đến khi máy chủ xác nhận lại."}
              </p>
              <div className="form-actions">
                {displayStatus === "EXPIRED" ? (
                  <Link
                    className="button"
                    href={`/events/${encodeURIComponent(order.event.id)}/tickets`}
                  >
                    <Ticket size={15} aria-hidden="true" />
                    Chọn vé tạo đơn mới
                  </Link>
                ) : (
                  <Link className="button secondary" href="/my-tickets">
                    <Ticket size={15} aria-hidden="true" />
                    Mở Vé của tôi
                  </Link>
                )}
              </div>
            </section>
          )}
        </aside>
      </div>
    </div>
  );
}
