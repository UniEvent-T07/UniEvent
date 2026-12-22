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
import { useOptionalUniEvent } from "../../_unievent/shell";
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

const TRUSTED_SEPAY_HOSTS = new Set([
  "pay-sandbox.sepay.vn",
  "pay.sepay.vn",
]);

function isTrustedSePayCheckoutUrl(rawUrl: unknown): rawUrl is string {
  if (typeof rawUrl !== "string") return false;
  const trimmed = rawUrl.trim();
  if (!trimmed) return false;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== "https:") return false;
    if (parsed.username || parsed.password) return false;
    if (!TRUSTED_SEPAY_HOSTS.has(parsed.hostname.toLowerCase())) return false;
    if (parsed.pathname !== "/v1/checkout/init") return false;
    return true;
  } catch {
    return false;
  }
}

function crc16CcittFalse(input: string): string {
  let crc = 0xffff;
  for (let i = 0; i < input.length; i += 1) {
    crc ^= input.charCodeAt(i) << 8;
    for (let bit = 0; bit < 8; bit += 1) {
      crc =
        (crc & 0x8000) !== 0
          ? ((crc << 1) ^ 0x1021) & 0xffff
          : (crc << 1) & 0xffff;
    }
  }
  return crc.toString(16).toUpperCase().padStart(4, "0");
}

function isValidEmvCoQrPayload(payload: string | null): payload is string {
  if (typeof payload !== "string") return false;
  const trimmed = payload.trim();
  if (!trimmed.startsWith("000201") || trimmed.length < 24) return false;
  let idx = 0;
  let firstTag = "";
  let lastTag = "";
  let lastValue = "";
  let hasMerchantInfo = false;
  let hasCurrency = false;
  let hasCountry = false;
  while (idx < trimmed.length) {
    if (idx + 4 > trimmed.length) return false;
    const tag = trimmed.slice(idx, idx + 2);
    const lenStr = trimmed.slice(idx + 2, idx + 4);
    if (!/^\d{2}$/.test(tag) || !/^\d{2}$/.test(lenStr)) return false;
    const len = Number.parseInt(lenStr, 10);
    if (!Number.isInteger(len) || len <= 0 || idx + 4 + len > trimmed.length) {
      return false;
    }
    const value = trimmed.slice(idx + 4, idx + 4 + len);
    if (!firstTag) firstTag = tag;
    lastTag = tag;
    lastValue = value;
    const tagNum = Number.parseInt(tag, 10);
    if (tagNum >= 26 && tagNum <= 51) hasMerchantInfo = true;
    if (tag === "53") hasCurrency = true;
    if (tag === "58") hasCountry = true;
    idx += 4 + len;
  }
  if (
    firstTag !== "00" ||
    lastTag !== "63" ||
    !/^[0-9A-F]{4}$/.test(lastValue)
  ) {
    return false;
  }
  if (!hasMerchantInfo || !hasCurrency || !hasCountry) return false;
  return lastValue === crc16CcittFalse(trimmed.slice(0, -4));
}

function isValidPreparedCheckout(checkout: PreparedCheckout | null): checkout is PreparedCheckout {
  if (!checkout || typeof checkout !== "object") return false;
  if (checkout.mode === "MOCK") return true;
  if (checkout.mode !== "LIVE") return false;
  if (!isTrustedSePayCheckoutUrl(checkout.checkoutUrl)) return false;
  if (!checkout.signedFields || typeof checkout.signedFields !== "object") {
    return false;
  }
  const fields = checkout.signedFields;
  return (
    typeof fields.signature === "string" &&
    fields.signature.trim().length > 0 &&
    typeof fields.merchant === "string" &&
    fields.merchant.trim().length > 0 &&
    typeof fields.order_invoice_number === "string" &&
    fields.order_invoice_number.trim().length > 0 &&
    typeof fields.order_amount === "string" &&
    fields.order_amount.trim().length > 0
  );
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

function computeServerRemainingMs(order: ReservationDetail): number {
  if (order.status !== "HOLDING" || order.remainingSeconds <= 0) {
    return 0;
  }
  const remainingFromFieldMs = Math.max(0, order.remainingSeconds * 1_000);
  const parsedServerNow = Date.parse(order.serverNow);
  const parsedExpiresAt = order.expiresAt
    ? Date.parse(order.expiresAt)
    : Number.NaN;
  if (Number.isFinite(parsedServerNow) && Number.isFinite(parsedExpiresAt)) {
    const serverDiffMs = Math.max(0, parsedExpiresAt - parsedServerNow);
    return Math.min(serverDiffMs, remainingFromFieldMs);
  }
  return remainingFromFieldMs;
}

function effectiveServerStatus(
  order: ReservationDetail,
  expiredByClock: boolean,
): ReservationDetail["status"] {
  if (order.isRefundReleased) return "CONFIRMED";
  if (
    order.isPendingCommitEvidence ||
    order.status === "PENDING_COMMIT_EVIDENCE"
  ) {
    return "PENDING_COMMIT_EVIDENCE";
  }
  if (
    order.status === "HOLDING" &&
    (expiredByClock || order.remainingSeconds <= 0)
  ) {
    return "EXPIRED";
  }
  return order.status;
}

function isAllowedReservationTransition(
  current: { order: ReservationDetail; locallyExpired: boolean } | null,
  next: ReservationDetail,
  nextExpiredByClock: boolean,
  source: "load" | "refresh" | "checkout",
): boolean {
  const nextStatus = effectiveServerStatus(next, nextExpiredByClock);
  if (!current) return true;
  if (current.order.id !== next.id) return false;

  const cur = current.order;
  const curStatus = effectiveServerStatus(cur, current.locallyExpired);

  if (curStatus === "ISSUED" || cur.persistedStatus === "ISSUED") {
    return nextStatus === "ISSUED";
  }
  if (cur.isRefundReleased) {
    return Boolean(next.isRefundReleased);
  }
  if (cur.persistedStatus === "CONFIRMED") {
    if (
      nextStatus === "HOLDING" ||
      nextStatus === "EXPIRED" ||
      next.persistedStatus === "HOLDING" ||
      next.persistedStatus === "EXPIRED"
    ) {
      return false;
    }
    return true;
  }
  if (curStatus === "PENDING_COMMIT_EVIDENCE") {
    // Pre-commit BR-20 rollback (persisted HOLDING) may validly sweep to EXPIRED or settle to CONFIRMED/ISSUED/refund.
    // It must never regress back to payable HOLDING.
    return nextStatus !== "HOLDING";
  }
  if (curStatus === "EXPIRED") {
    // Expired reservation must never regress back to HOLDING, but may advance if IPN settled before deadline.
    return nextStatus !== "HOLDING";
  }
  if (source === "checkout" && current.locallyExpired && nextStatus === "HOLDING") {
    return false;
  }
  return true;
}

type CheckoutAuthority =
  | { status: "idle" }
  | { status: "active"; reservationId: string; data: PreparedCheckout }
  | {
      status: "revoked";
      reservationId: string;
      reason: "conflict" | "unauthorized" | "forbidden" | "expired" | "superseded";
    };

type ReconciliationState = "idle" | "reconciling" | "failed";

export default function OrderCheckoutView({
  reservationId,
  returnHint,
}: {
  reservationId: string;
  returnHint: string | null;
}) {
  return <OwnedOrderCheckout key={reservationId} reservationId={reservationId} returnHint={returnHint} />;
}

function OwnedOrderCheckout({
  reservationId,
  returnHint,
}: {
  reservationId: string;
  returnHint: string | null;
}) {
  const uniEvent = useOptionalUniEvent();
  const canMutate = !uniEvent || uniEvent.sessionAuthority === "verified";
  const canMutateRef = useRef(canMutate);
  useEffect(() => { canMutateRef.current = canMutate; }, [canMutate]);
  const [elapsedClock] = useState(() => ({ wall: Date.now(), elapsed: performance.now() }));
  const checkoutNow = useCallback(() => {
    return elapsedClock.wall + performance.now() - elapsedClock.elapsed;
  }, [elapsedClock]);
  const reportUnauthorizedRef = useRef(uniEvent?.reportUnauthorized);
  useEffect(() => {
    reportUnauthorizedRef.current = uniEvent?.reportUnauthorized;
  }, [uniEvent]);

  const [view, setView] = useState<ViewState>({ status: "loading" });
  const [checkoutAuthority, setCheckoutAuthority] = useState<CheckoutAuthority>({
    status: "idle",
  });
  const [reconciliationState, setReconciliationState] =
    useState<ReconciliationState>("idle");
  const [actionError, setActionError] = useState("");
  const [actionNotice, setActionNotice] = useState("");
  const [isPreparing, setIsPreparing] = useState(false);
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [deadlineState, setDeadlineState] = useState<{
    reservationId: string;
    ms: number;
  } | null>(null);
  const [nowMs, setNowMs] = useState<number>(() => checkoutNow());
  const autoRefreshedDeadlineRef = useRef<number | null>(null);
  const qrStageRef = useRef<HTMLElement | null>(null);
  const mountedRef = useRef(true);
  const activeReservationIdRef = useRef(reservationId);
  const requestSeqRef = useRef(0);
  const latestAuthoritativeSeqRef = useRef(0);
  const latestCommittedRef = useRef<{
    order: ReservationDetail;
    locallyExpired: boolean;
  } | null>(null);
  const lockedDeadlineRef = useRef<{
    reservationId: string;
    expiresAt: string | null;
    deadlineClientMs: number;
  } | null>(null);
  const permanentlyRevokedByServerRef = useRef<
    "conflict" | "forbidden" | "unauthorized" | null
  >(null);
  const pendingScrollToQrRef = useRef(false);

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
    latestCommittedRef.current = null;
    lockedDeadlineRef.current = null;
    permanentlyRevokedByServerRef.current = null;
    autoRefreshedDeadlineRef.current = null;
    pendingScrollToQrRef.current = false;
  }, [reservationId]);

  const applyViewState = useCallback(
    (
      next: ViewState,
      seq: number,
      source: "load" | "refresh" | "checkout",
      requestStartedAt: number,
    ): { accepted: boolean; holdingEligible: boolean } => {
      if (!mountedRef.current) {
        return { accepted: false, holdingEligible: false };
      }

      if (next.status !== "ready") {
        if (seq < latestAuthoritativeSeqRef.current) {
          return { accepted: false, holdingEligible: false };
        }
        latestAuthoritativeSeqRef.current = seq;
        if (next.status === "unauthorized") {
          setCheckoutAuthority({
            status: "revoked",
            reservationId: activeReservationIdRef.current,
            reason: "unauthorized",
          });
          setActionNotice("");
          reportUnauthorizedRef.current?.();
        } else if (next.status === "forbidden" || next.status === "not-found") {
          setCheckoutAuthority({
            status: "revoked",
            reservationId: activeReservationIdRef.current,
            reason: "forbidden",
          });
          setActionNotice("");
        }
        setView(next);
        setDeadlineState(null);
        return { accepted: true, holdingEligible: false };
      }

      const data = next.data;
      if (data.id !== activeReservationIdRef.current) {
        return { accepted: false, holdingEligible: false };
      }
      if (
        permanentlyRevokedByServerRef.current === "unauthorized" ||
        permanentlyRevokedByServerRef.current === "forbidden"
      ) {
        return { accepted: false, holdingEligible: false };
      }
      if (seq < latestAuthoritativeSeqRef.current) {
        return { accepted: false, holdingEligible: false };
      }

      const receivedAt = checkoutNow();
      const serverRemainingMs = computeServerRemainingMs(data);
      let effectiveDeadline: number | null = null;
      let expiredByClock = false;

      if (data.status === "HOLDING" && serverRemainingMs > 0) {
        // Anchor deadline to server-calculated remaining duration minus request elapsed time:
        // immune to client clock skew (+60s / -60s) and never extended by slow network responses.
        const candidateDeadline = Math.min(
          receivedAt + serverRemainingMs,
          requestStartedAt + serverRemainingMs,
        );
        const prevLocked = lockedDeadlineRef.current;
        if (
          prevLocked &&
          prevLocked.reservationId === data.id &&
          prevLocked.expiresAt === data.expiresAt
        ) {
          effectiveDeadline = Math.min(
            prevLocked.deadlineClientMs,
            candidateDeadline,
          );
        } else {
          effectiveDeadline = candidateDeadline;
        }
        lockedDeadlineRef.current = {
          reservationId: data.id,
          expiresAt: data.expiresAt,
          deadlineClientMs: effectiveDeadline,
        };
        if (receivedAt >= effectiveDeadline) {
          expiredByClock = true;
        }
      } else if (data.status === "HOLDING") {
        expiredByClock = true;
      }

      const allowed = isAllowedReservationTransition(
        latestCommittedRef.current,
        data,
        expiredByClock,
        source,
      );
      if (!allowed) {
        return { accepted: false, holdingEligible: false };
      }

      const nextEffectiveStatus = effectiveServerStatus(data, expiredByClock);

      if (source === "checkout") {
        if (
          nextEffectiveStatus !== "HOLDING" ||
          !data.canCheckout ||
          data.isRefundReleased ||
          data.isPendingCommitEvidence
        ) {
          latestAuthoritativeSeqRef.current = seq;
          latestCommittedRef.current = {
            order: data,
            locallyExpired: expiredByClock,
          };
          setView(next);
          setNowMs(receivedAt);
          setDeadlineState(
            effectiveDeadline !== null
              ? { reservationId: data.id, ms: effectiveDeadline }
              : null,
          );
          setCheckoutAuthority({
            status: "revoked",
            reservationId: data.id,
            reason: nextEffectiveStatus === "EXPIRED" ? "expired" : "superseded",
          });
          setActionNotice("");
          return { accepted: true, holdingEligible: false };
        }
      }

      latestAuthoritativeSeqRef.current = seq;
      latestCommittedRef.current = {
        order: data,
        locallyExpired: expiredByClock,
      };
      setView(next);
      setNowMs(receivedAt);

      if (nextEffectiveStatus === "HOLDING" && effectiveDeadline !== null) {
        setDeadlineState({ reservationId: data.id, ms: effectiveDeadline });
        autoRefreshedDeadlineRef.current = null;
        const eligible =
          permanentlyRevokedByServerRef.current === null &&
          data.canCheckout &&
          !data.isRefundReleased &&
          !data.isPendingCommitEvidence;
        if (!eligible) {
          setCheckoutAuthority({
            status: "revoked",
            reservationId: data.id,
            reason:
              permanentlyRevokedByServerRef.current === "conflict"
                ? "conflict"
                : "superseded",
          });
        }
        return { accepted: true, holdingEligible: eligible };
      }

      setDeadlineState(
        effectiveDeadline !== null
          ? { reservationId: data.id, ms: effectiveDeadline }
          : null,
      );
      setCheckoutAuthority({
        status: "revoked",
        reservationId: data.id,
        reason: nextEffectiveStatus === "EXPIRED" ? "expired" : "superseded",
      });
      if (nextEffectiveStatus !== "HOLDING") {
        setActionNotice("");
      }
      return { accepted: true, holdingEligible: false };
    },
    [checkoutNow],
  );

  useEffect(() => {
    const controller = new AbortController();
    const seq = ++requestSeqRef.current;
    const startedAt = checkoutNow();

    async function run() {
      const next = await loadOrderState(reservationId, controller.signal);
      if (next && !controller.signal.aborted) {
        applyViewState(next, seq, "load", startedAt);
      }
    }

    void run();
    return () => controller.abort();
  }, [applyViewState, reservationId, checkoutNow]);

  const liveSecondsForGuard =
    view.status === "ready"
      ? computeRemainingFromDeadline(
          deadlineClientMs,
          nowMs,
          view.data.remainingSeconds,
        )
      : 0;
  const checkoutRevokedOrReconciling =
    !canMutate ||
    reconciliationState !== "idle" ||
    (checkoutAuthority.status === "revoked" &&
      checkoutAuthority.reservationId === reservationId);
  const checkoutStillAllowed =
    view.status === "ready" &&
    !checkoutRevokedOrReconciling &&
    view.data.status === "HOLDING" &&
    view.data.canCheckout &&
    !view.data.isRefundReleased &&
    !view.data.isPendingCommitEvidence &&
    liveSecondsForGuard > 0;
  const activeCheckout =
    checkoutStillAllowed &&
    checkoutAuthority.status === "active" &&
    checkoutAuthority.reservationId === reservationId &&
    isValidPreparedCheckout(checkoutAuthority.data)
      ? checkoutAuthority.data
      : null;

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
    const startedAt = checkoutNow();
    const targetId = reservationId;
    setIsRefreshing(true);
    setActionError("");
    const next = await loadOrderState(targetId);
    if (!mountedRef.current || activeReservationIdRef.current !== targetId) {
      return;
    }
    if (next) {
      const outcome = applyViewState(next, seq, "refresh", startedAt);
      if (outcome.accepted) {
        setReconciliationState("idle");
        if (next.status === "ready") {
          setActionNotice("Đã cập nhật trạng thái chính thức từ máy chủ.");
          if (
            outcome.holdingEligible &&
            permanentlyRevokedByServerRef.current === null
          ) {
            setCheckoutAuthority((prev) =>
              prev.status === "revoked" ? { status: "idle" } : prev,
            );
          } else {
            setCheckoutAuthority({
              status: "revoked",
              reservationId: targetId,
              reason:
                permanentlyRevokedByServerRef.current === "conflict"
                  ? "conflict"
                  : "superseded",
            });
          }
        }
      } else {
        // Never leave the view stuck on loading after a manual retry if a stale transition is rejected.
        setView((prev) => {
          if (prev.status !== "loading") return prev;
          if (latestCommittedRef.current) {
            return { status: "ready", data: latestCommittedRef.current.order };
          }
          return {
            status: "error",
            message: "Không thể xác minh trạng thái mới nhất của đơn giữ vé.",
          };
        });
      }
    }
    setIsRefreshing(false);
  }, [applyViewState, reservationId, checkoutNow]);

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
      const current = checkoutNow();
      setNowMs(current);
      if (current >= deadlineClientMs) {
        stopTimer();
        if (latestCommittedRef.current) {
          latestCommittedRef.current = {
            ...latestCommittedRef.current,
            locallyExpired: true,
          };
        }
        setCheckoutAuthority({
          status: "revoked",
          reservationId: activeReservationIdRef.current,
          reason: "expired",
        });
        setActionNotice("");
        if (autoRefreshedDeadlineRef.current !== deadlineClientMs) {
          autoRefreshedDeadlineRef.current = deadlineClientMs;
          void refreshStatus();
        }
      }
    };

    syncClock();
    if (checkoutNow() < deadlineClientMs) {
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
  }, [deadlineClientMs, isHoldingWithDeadline, refreshStatus, checkoutNow]);

  async function handlePrepareCheckout() {
    if (!canMutateRef.current || checkoutRevokedOrReconciling || isPreparing) return;
    const seq = ++requestSeqRef.current;
    const startedAt = checkoutNow();
    const targetId = reservationId;
    setIsPreparing(true);
    setActionError("");
    setActionNotice("");
    try {
      const result = await prepareReservationCheckout(targetId);
      if (!mountedRef.current || activeReservationIdRef.current !== targetId) {
        return;
      }
      if (!canMutateRef.current) {
        setCheckoutAuthority({ status: "revoked", reservationId: targetId, reason: "superseded" });
        return;
      }
      const outcome = applyViewState(
        { status: "ready", data: result.reservation },
        seq,
        "checkout",
        startedAt,
      );
      if (!outcome.accepted || !outcome.holdingEligible) {
        setCheckoutAuthority({
          status: "revoked",
          reservationId: targetId,
          reason: "superseded",
        });
        return;
      }
      if (!isValidPreparedCheckout(result.checkout)) {
        setCheckoutAuthority({ status: "idle" });
        setActionNotice("");
        setActionError(
          "Cấu hình liên kết cổng thanh toán SePay từ máy chủ không hợp lệ. Vui lòng không chuyển khoản và liên hệ ban tổ chức.",
        );
        return;
      }
      pendingScrollToQrRef.current = true;
      setReconciliationState("idle");
      setCheckoutAuthority({
        status: "active",
        reservationId: targetId,
        data: result.checkout,
      });
      setActionNotice(
        `Đã khởi tạo phiên SePay VietQR cho đúng hóa đơn ${result.checkout.invoiceCode}.`,
      );
    } catch (error) {
      if (!mountedRef.current || activeReservationIdRef.current !== targetId) {
        return;
      }
      if (seq < latestAuthoritativeSeqRef.current &&
          !(error instanceof ReservationApiError && [401, 403, 409].includes(error.status))) {
        return;
      }
      if (error instanceof ReservationApiError) {
        if (error.status === 401) {
          permanentlyRevokedByServerRef.current = "unauthorized";
          latestAuthoritativeSeqRef.current = Math.max(
            latestAuthoritativeSeqRef.current,
            ++requestSeqRef.current,
          );
          setCheckoutAuthority({
            status: "revoked",
            reservationId: targetId,
            reason: "unauthorized",
          });
          setReconciliationState("idle");
          setActionNotice("");
          setActionError("");
          setView({ status: "unauthorized" });
          reportUnauthorizedRef.current?.();
          return;
        }
        if (error.status === 403) {
          permanentlyRevokedByServerRef.current = "forbidden";
          latestAuthoritativeSeqRef.current = Math.max(
            latestAuthoritativeSeqRef.current,
            ++requestSeqRef.current,
          );
          const msg =
            error.message.trim().toLowerCase() === "forbidden"
              ? "Bạn không có quyền mở thanh toán cho đơn đặt vé này."
              : error.message;
          setCheckoutAuthority({
            status: "revoked",
            reservationId: targetId,
            reason: "forbidden",
          });
          setReconciliationState("idle");
          setActionNotice("");
          setActionError("");
          setView({ status: "forbidden", message: msg });
          return;
        }
        if (error.status === 409) {
          // Immediately revoke old gateway, QR, copy fields, and instructions BEFORE waiting for GET reconciliation,
          // and advance authoritative sequence so any pre-refusal overlapping GET cannot un-revoke checkout.
          permanentlyRevokedByServerRef.current = "conflict";
          latestAuthoritativeSeqRef.current = Math.max(
            latestAuthoritativeSeqRef.current,
            ++requestSeqRef.current,
          );
          setCheckoutAuthority({
            status: "revoked",
            reservationId: targetId,
            reason: "conflict",
          });
          setReconciliationState("reconciling");
          setActionNotice("");
          setActionError(error.message);

          const refreshSeq = ++requestSeqRef.current;
          const refreshStartedAt = checkoutNow();
          const refreshed = await loadOrderState(targetId);
          if (
            refreshed &&
            mountedRef.current &&
            activeReservationIdRef.current === targetId
          ) {
            if (refreshed.status === "error") {
              setReconciliationState("failed");
            } else {
              const outcome = applyViewState(
                refreshed,
                refreshSeq,
                "refresh",
                refreshStartedAt,
              );
              if (outcome.accepted) {
                setReconciliationState("idle");
              } else {
                setReconciliationState("failed");
              }
            }
          }
          return;
        }
        setActionNotice("");
        setCheckoutAuthority((prev) =>
          prev.status === "active" ? { status: "idle" } : prev,
        );
        setActionError(error.message);
      } else {
        setActionNotice("");
        setCheckoutAuthority((prev) =>
          prev.status === "active" ? { status: "idle" } : prev,
        );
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
  const isHoldingRevokedOrReconciling =
    displayStatus === "HOLDING" &&
    (reconciliationState !== "idle" ||
      (checkoutAuthority.status === "revoked" &&
        checkoutAuthority.reservationId === reservationId &&
        checkoutAuthority.reason === "conflict"));

  const statusBadgeLabel = isHoldingRevokedOrReconciling
    ? reconciliationState === "reconciling"
      ? "Đang đối soát trạng thái đơn"
      : "Phiên thanh toán đã thu hồi"
    : order.isRefundReleased
      ? "Đã hoàn tiền ngoài hệ thống"
      : reservationStatusLabels[displayStatus];

  const badgeTone = isHoldingRevokedOrReconciling
    ? "ue-status-changes_requested"
    : order.isRefundReleased
      ? "ue-status-draft"
      : displayStatus === "ISSUED" || displayStatus === "CONFIRMED"
        ? "ue-status-published"
        : displayStatus === "EXPIRED"
          ? "ue-status-rejected"
          : "ue-status-changes_requested";

  const BadgeIcon = isHoldingRevokedOrReconciling
    ? Clock
    : order.isRefundReleased
      ? CheckCircle2
      : displayStatus === "ISSUED" || displayStatus === "CONFIRMED"
        ? CheckCircle2
        : displayStatus === "EXPIRED"
          ? XCircle
          : Clock;

  const hasQrAsideFirst =
    (Boolean(activeCheckout) &&
      !checkoutRevokedOrReconciling &&
      displayStatus === "HOLDING" &&
      order.canCheckout) ||
    (displayStatus === "ISSUED" && Boolean(order.ticket));

  const orderInfoPanel = (
    <section className="panel stack ue-checkout-info-col">
      <div className="ue-ticket-tier-head">
        <h2>Thông tin đơn giữ vé</h2>
        {!checkoutRevokedOrReconciling &&
          displayStatus === "HOLDING" &&
          order.expiresAt && (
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

      {checkoutRevokedOrReconciling && displayStatus === "HOLDING" && (
        <div className="stack">
          <AlertBanner kind="warning">
            {reconciliationState === "reconciling"
              ? "Phiên thanh toán trước đã bị thu hồi theo phản hồi từ máy chủ. Đang đối soát trạng thái đơn mới nhất — không chuyển khoản thêm."
              : "Phiên thanh toán trước đã bị thu hồi và chưa xác minh được trạng thái đơn mới nhất. Vui lòng kiểm tra trạng thái từ máy chủ trước khi thao tác."}
          </AlertBanner>
          <div className="form-actions">
            <button
              type="button"
              className="button-secondary"
              onClick={() => void refreshStatus()}
              disabled={isRefreshing || reconciliationState === "reconciling"}
            >
              <RefreshCw size={15} aria-hidden="true" />
              {isRefreshing || reconciliationState === "reconciling"
                ? "Đang đối soát…"
                : "Kiểm tra trạng thái từ máy chủ"}
            </button>
          </div>
        </div>
      )}

      {!checkoutRevokedOrReconciling &&
        displayStatus === "HOLDING" &&
        order.canCheckout && (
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

      {!checkoutRevokedOrReconciling &&
        displayStatus === "HOLDING" &&
        !order.canCheckout && (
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
      {activeCheckout &&
      !checkoutRevokedOrReconciling &&
      displayStatus === "HOLDING" &&
      order.canCheckout ? (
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
          ) : isValidEmvCoQrPayload(activeCheckout.qrPayload) ? (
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
          {activeCheckout.mode === "LIVE" &&
            isTrustedSePayCheckoutUrl(activeCheckout.checkoutUrl) && (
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
                  {Object.entries(activeCheckout.signedFields).map(
                    ([key, val]) => (
                      <input key={key} type="hidden" name={key} value={val} />
                    ),
                  )}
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
      ) : !checkoutRevokedOrReconciling &&
        displayStatus === "HOLDING" &&
        order.canCheckout ? (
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
