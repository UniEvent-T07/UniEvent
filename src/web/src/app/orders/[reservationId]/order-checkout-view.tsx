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

function reservationAuthorityRank(order: ReservationDetail): number {
  if (order.status === "ISSUED") return 4;
  if (
    order.isRefundReleased ||
    order.status === "CONFIRMED" ||
    order.status === "PENDING_COMMIT_EVIDENCE" ||
    order.isPendingCommitEvidence
  ) {
    return 3;
  }
  if (order.status === "EXPIRED" || order.remainingSeconds <= 0) return 2;
  return 1;
}

export default function OrderCheckoutView({
  reservationId,
  returnHint,
}: {
  reservationId: string;
  returnHint: string | null;
}) {
  const [view, setView] = useState<ViewState>({ status: "loading" });
  const [checkoutState, setCheckoutState] = useState<{
    reservationId: string;
    data: PreparedCheckout;
  } | null>(null);
  const [actionError, setActionError] = useState("");
  const [actionNotice, setActionNotice] = useState("");
  const [isPreparing, setIsPreparing] = useState(false);
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [deadlineState, setDeadlineState] = useState<{
    reservationId: string;
    ms: number;
  } | null>(null);
  const [nowMs, setNowMs] = useState<number>(() => Date.now());
  const autoRefreshedDeadlineRef = useRef<number | null>(null);
  const qrStageRef = useRef<HTMLElement | null>(null);
  const mountedRef = useRef(true);
  const activeReservationIdRef = useRef(reservationId);
  const requestSeqRef = useRef(0);
  const latestAuthoritativeSeqRef = useRef(0);
  const latestAuthoritativeRankRef = useRef(0);
  const lockedDeadlineRef = useRef<{
    reservationId: string;
    expiresAt: string | null;
    deadlineClientMs: number;
  } | null>(null);
  const pendingScrollToQrRef = useRef(false);

  const checkout =
    checkoutState?.reservationId === reservationId ? checkoutState.data : null;
  const deadlineClientMs =
    deadlineState?.reservationId === reservationId ? deadlineState.ms : null;

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  useEffect(() => {
    activeReservationIdRef.current = reservationId;
    requestSeqRef.current = 0;
    latestAuthoritativeSeqRef.current = 0;
    latestAuthoritativeRankRef.current = 0;
    lockedDeadlineRef.current = null;
    autoRefreshedDeadlineRef.current = null;
    pendingScrollToQrRef.current = false;
  }, [reservationId]);

  const applyViewState = useCallback(
    (
      next: ViewState,
      seq: number,
      source: "load" | "refresh" | "checkout",
    ): { accepted: boolean; holdingEligible: boolean } => {
      if (!mountedRef.current) {
        return { accepted: false, holdingEligible: false };
      }

      if (next.status !== "ready") {
        if (seq < latestAuthoritativeSeqRef.current) {
          return { accepted: false, holdingEligible: false };
        }
        latestAuthoritativeSeqRef.current = seq;
        setView(next);
        setDeadlineState(null);
        return { accepted: true, holdingEligible: false };
      }

      const data = next.data;
      if (data.id !== activeReservationIdRef.current) {
        return { accepted: false, holdingEligible: false };
      }

      const syncedAt = Date.now();
      let effectiveDeadline: number | null = null;
      let expiredByClock = false;

      if (data.status === "HOLDING" && data.remainingSeconds > 0) {
        const computedFromRemaining = syncedAt + data.remainingSeconds * 1_000;
        const parsedExpiresAt = data.expiresAt
          ? Date.parse(data.expiresAt)
          : Number.NaN;
        const clockAligned =
          Number.isFinite(parsedExpiresAt) &&
          Math.abs(parsedExpiresAt - computedFromRemaining) <= 120_000;
        const candidateDeadline = clockAligned
          ? Math.min(parsedExpiresAt, computedFromRemaining)
          : computedFromRemaining;

        const prevLocked = lockedDeadlineRef.current;
        if (
          prevLocked &&
          prevLocked.reservationId === data.id &&
          prevLocked.expiresAt === data.expiresAt
        ) {
          // Never extend an existing reservation deadline forward from a delayed or stale response.
          effectiveDeadline = Math.min(
            prevLocked.deadlineClientMs,
            candidateDeadline,
          );
        } else {
          effectiveDeadline = candidateDeadline;
          lockedDeadlineRef.current = {
            reservationId: data.id,
            expiresAt: data.expiresAt,
            deadlineClientMs: effectiveDeadline,
          };
        }
        if (syncedAt >= effectiveDeadline) {
          expiredByClock = true;
        }
      }

      const rawRank = reservationAuthorityRank(data);
      const effectiveRank =
        rawRank === 1 && expiredByClock ? 2 : rawRank;

      if (source === "checkout") {
        // Reject stale checkout snapshots superseded by a newer refresh, higher authoritative state,
        // or a reservation whose deadline has already elapsed.
        if (
          seq < latestAuthoritativeSeqRef.current ||
          effectiveRank < latestAuthoritativeRankRef.current
        ) {
          return { accepted: false, holdingEligible: false };
        }
        if (
          effectiveRank >= 2 ||
          !data.canCheckout ||
          data.isRefundReleased ||
          data.isPendingCommitEvidence
        ) {
          latestAuthoritativeSeqRef.current = seq;
          latestAuthoritativeRankRef.current = Math.max(
            latestAuthoritativeRankRef.current,
            effectiveRank,
          );
          setView(next);
          setNowMs(syncedAt);
          setDeadlineState(
            effectiveDeadline !== null
              ? { reservationId: data.id, ms: effectiveDeadline }
              : null,
          );
          setCheckoutState(null);
          setActionNotice("");
          return { accepted: true, holdingEligible: false };
        }
      } else {
        if (seq < latestAuthoritativeSeqRef.current) {
          return { accepted: false, holdingEligible: false };
        }
        if (effectiveRank < latestAuthoritativeRankRef.current) {
          return { accepted: false, holdingEligible: false };
        }
      }

      latestAuthoritativeSeqRef.current = seq;
      latestAuthoritativeRankRef.current = Math.max(
        latestAuthoritativeRankRef.current,
        effectiveRank,
      );
      setView(next);
      setNowMs(syncedAt);

      if (effectiveRank === 1 && effectiveDeadline !== null) {
        setDeadlineState({ reservationId: data.id, ms: effectiveDeadline });
        autoRefreshedDeadlineRef.current = null;
        if (!data.canCheckout) {
          setCheckoutState(null);
        }
        return {
          accepted: true,
          holdingEligible:
            data.canCheckout &&
            !data.isRefundReleased &&
            !data.isPendingCommitEvidence,
        };
      }

      setDeadlineState(
        effectiveDeadline !== null
          ? { reservationId: data.id, ms: effectiveDeadline }
          : null,
      );
      setCheckoutState(null);
      if (effectiveRank >= 2 && source === "load") {
        setActionNotice("");
      }
      return { accepted: true, holdingEligible: false };
    },
    [],
  );

  useEffect(() => {
    const controller = new AbortController();
    const seq = ++requestSeqRef.current;

    async function run() {
      const next = await loadOrderState(reservationId, controller.signal);
      if (next && !controller.signal.aborted) {
        applyViewState(next, seq, "load");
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

  useEffect(() => {
    if (!activeCheckout || !pendingScrollToQrRef.current) return;
    pendingScrollToQrRef.current = false;
    let raf2 = 0;
    const raf1 = window.requestAnimationFrame(() => {
      raf2 = window.requestAnimationFrame(() => {
        const node = qrStageRef.current;
        if (!node) return;
        const headerHeight =
          document
            .querySelector("header.site-header")
            ?.getBoundingClientRect().height ?? 0;
        const targetTop = Math.max(
          0,
          Math.round(
            node.getBoundingClientRect().top +
              window.scrollY -
              headerHeight -
              12,
          ),
        );
        const prefersReducedMotion =
          typeof window.matchMedia === "function" &&
          window.matchMedia("(prefers-reduced-motion: reduce)").matches;
        window.scrollTo({
          top: targetTop,
          behavior: prefersReducedMotion ? "auto" : "smooth",
        });
      });
    });
    return () => {
      window.cancelAnimationFrame(raf1);
      if (raf2) window.cancelAnimationFrame(raf2);
    };
  }, [activeCheckout]);

  const refreshStatus = useCallback(async () => {
    const seq = ++requestSeqRef.current;
    const targetId = reservationId;
    setIsRefreshing(true);
    setActionError("");
    const next = await loadOrderState(targetId);
    if (!mountedRef.current || activeReservationIdRef.current !== targetId) {
      return;
    }
    if (next) {
      const outcome = applyViewState(next, seq, "refresh");
      if (outcome.accepted && next.status === "ready") {
        setActionNotice("Đã cập nhật trạng thái chính thức từ máy chủ.");
        if (!outcome.holdingEligible) {
          setCheckoutState(null);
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
        latestAuthoritativeRankRef.current = Math.max(
          latestAuthoritativeRankRef.current,
          2,
        );
        setCheckoutState(null);
        setActionNotice("");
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
    const seq = ++requestSeqRef.current;
    const targetId = reservationId;
    setIsPreparing(true);
    setActionError("");
    setActionNotice("");
    try {
      const result = await prepareReservationCheckout(targetId);
      if (!mountedRef.current || activeReservationIdRef.current !== targetId) {
        return;
      }
      const outcome = applyViewState(
        { status: "ready", data: result.reservation },
        seq,
        "checkout",
      );
      if (!outcome.accepted || !outcome.holdingEligible) {
        // Stale or already-expired snapshot: never resurrect QR or display checkout notice.
        setCheckoutState(null);
        return;
      }
      pendingScrollToQrRef.current = true;
      setCheckoutState({ reservationId: targetId, data: result.checkout });
      setActionNotice(
        `Đã khởi tạo phiên SePay VietQR cho đúng hóa đơn ${result.checkout.invoiceCode}.`,
      );
    } catch (error) {
      if (!mountedRef.current || activeReservationIdRef.current !== targetId) {
        return;
      }
      if (seq < latestAuthoritativeSeqRef.current) {
        return;
      }
      if (error instanceof ReservationApiError) {
        setActionError(error.message);
        if (error.status === 409) {
          const refreshSeq = ++requestSeqRef.current;
          const refreshed = await loadOrderState(targetId);
          if (
            refreshed &&
            mountedRef.current &&
            activeReservationIdRef.current === targetId
          ) {
            applyViewState(refreshed, refreshSeq, "refresh");
          }
          setCheckoutState(null);
        }
      } else {
        setActionError(
          "Không thể khởi tạo phiên thanh toán SePay. Vui lòng thử lại.",
        );
      }
    } finally {
      if (mountedRef.current && activeReservationIdRef.current === targetId) {
        setIsPreparing(false);
      }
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

  const hasQrAsideFirst =
    (Boolean(activeCheckout) && displayStatus === "HOLDING" && order.canCheckout) ||
    (displayStatus === "ISSUED" && Boolean(order.ticket));

  const orderInfoPanel = (
    <section className="panel stack ue-checkout-info-col">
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
  );

  const checkoutAside = (
    <aside
      className={`stack ue-checkout-qr-col ${
        hasQrAsideFirst ? "ue-checkout-qr-aside" : ""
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
            <div className="stack" style={{ justifyItems: "center", width: "100%" }}>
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
  );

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
        {hasQrAsideFirst ? (
          <>
            {checkoutAside}
            {orderInfoPanel}
          </>
        ) : (
          <>
            {orderInfoPanel}
            {checkoutAside}
          </>
        )}
      </div>
    </div>
  );
}
