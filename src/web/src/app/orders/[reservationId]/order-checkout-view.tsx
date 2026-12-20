"use client";

import Image from "next/image";
import Link from "next/link";
import { useEffect, useMemo, useState } from "react";
import qrcode from "qrcode-generator";
import {
  ArrowLeft,
  Check,
  CheckCircle2,
  Clock,
  Copy,
  ExternalLink,
  QrCode,
  RefreshCw,
  ShieldAlert,
  XCircle,
} from "lucide-react";
import { AlertBanner, EmptyState, ErrorState, PageHeader } from "../../../components/ui";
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
        return { status: "forbidden", message: error.message };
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

function CopyFieldRow({
  label,
  value,
  copyText,
  mono = false,
}: {
  label: string;
  value: string;
  copyText: string;
  mono?: boolean;
}) {
  const [copied, setCopied] = useState(false);

  async function handleCopy() {
    try {
      await navigator.clipboard?.writeText(copyText);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    } catch {
      setCopied(false);
    }
  }

  return (
    <div className="ue-copy-row">
      <div className="ue-copy-meta">
        <span className="ue-copy-label">{label}</span>
        <span className={`ue-copy-value ${mono ? "mono" : ""}`}>{value}</span>
      </div>
      <button
        type="button"
        className="secondary ue-copy-btn"
        onClick={() => void handleCopy()}
        aria-label={`Sao chép ${label.toLowerCase()}`}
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
  const [elapsedSeconds, setElapsedSeconds] = useState(0);

  useEffect(() => {
    const controller = new AbortController();

    async function run() {
      const next = await loadOrderState(reservationId, controller.signal);
      if (next) {
        setView(next);
        setElapsedSeconds(0);
      }
    }

    void run();
    return () => controller.abort();
  }, [reservationId]);

  const isHolding =
    view.status === "ready" &&
    view.data.status === "HOLDING" &&
    view.data.remainingSeconds > 0;

  useEffect(() => {
    if (!isHolding) return;
    const timer = window.setInterval(() => {
      setElapsedSeconds((prev) => prev + 1);
    }, 1_000);
    return () => window.clearInterval(timer);
  }, [isHolding]);

  async function refreshStatus() {
    setIsRefreshing(true);
    setActionError("");
    const next = await loadOrderState(reservationId);
    if (next) {
      setView(next);
      setElapsedSeconds(0);
      if (next.status === "ready") {
        setActionNotice("Đã cập nhật trạng thái chính thức từ máy chủ.");
        if (!next.data.canCheckout) {
          setCheckout(null);
        }
      }
    }
    setIsRefreshing(false);
  }

  async function handlePrepareCheckout() {
    setIsPreparing(true);
    setActionError("");
    setActionNotice("");
    try {
      const result = await prepareReservationCheckout(reservationId);
      setView({ status: "ready", data: result.reservation });
      setElapsedSeconds(0);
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
            setView(refreshed);
            setElapsedSeconds(0);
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
  const liveRemainingSeconds = Math.max(
    0,
    order.remainingSeconds - elapsedSeconds,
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

        <aside className="stack">
          {checkout && displayStatus === "HOLDING" ? (
            <section
              className="ue-qr-stage"
              aria-labelledby="sepay-qr-heading"
            >
              <h2 id="sepay-qr-heading">
                Hướng dẫn chuyển khoản SePay VietQR (
                {checkout.mode === "LIVE" ? "Sandbox/Live" : "Mô phỏng CI"})
              </h2>
              <QrPreview
                value={checkout.qrPayload}
                alt={`Mã QR thanh toán SePay cho hóa đơn ${checkout.invoiceCode}`}
              />
              <div className="stack" style={{ width: "100%" }}>
                <CopyFieldRow
                  label="Số tiền chính xác"
                  value={formatVnd(checkout.amountVnd)}
                  copyText={String(checkout.amountVnd)}
                />
                <CopyFieldRow
                  label="Nội dung chuyển khoản / Mã hóa đơn"
                  value={checkout.bankTransferNote}
                  copyText={checkout.bankTransferNote}
                  mono
                />
              </div>
              <p className="muted-meta">
                Phương thức: <strong>{checkout.paymentMethod}</strong> · Tiền
                tệ: <strong>{checkout.currency}</strong>
              </p>
              {checkout.mode === "LIVE" && (
                <form
                  method="POST"
                  action={checkout.checkoutUrl}
                  style={{ width: "100%" }}
                >
                  {Object.entries(checkout.signedFields).map(([key, val]) => (
                    <input key={key} type="hidden" name={key} value={val} />
                  ))}
                  <button type="submit" className="ue-full-cta">
                    Chuyển tới cổng SePay
                    <ExternalLink size={15} aria-hidden="true" />
                  </button>
                </form>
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
          ) : (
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
          )}
        </aside>
      </div>
    </div>
  );
}
