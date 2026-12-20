"use client";

import Link from "next/link";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { ArrowLeft, Mail, Receipt, RefreshCw } from "lucide-react";
import { useOptionalUniEvent } from "../../app/_unievent/shell";
import {
  ApiError,
  formatDateTimeGmt7,
  formatVnd,
  fromDateTimeLocalInput,
} from "../../lib/events-api";
import {
  EXCEPTION_KIND_LABELS,
  EXCEPTION_STATUS_LABELS,
  RESERVATION_STATUS_LABELS,
  fetchPaymentExceptionDetail,
  recordExternalRefund,
  recordIssuedTicketPolicyReview,
  resendTicketEmail,
  retryTicketIssuance,
  type PaymentExceptionDetail,
} from "../../lib/payments-api";
import ConfirmModal from "../confirm-modal";

function toDateTimeLocalWithSeconds(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "";
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Ho_Chi_Minh",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hourCycle: "h23",
  }).formatToParts(date);
  const pick = (type: Intl.DateTimeFormatPartTypes) =>
    parts.find((part) => part.type === type)?.value ?? "";
  return `${pick("year")}-${pick("month")}-${pick("day")}T${pick("hour")}:${pick("minute")}:${pick("second")}`;
}

function defaultRefundTimestampLocal(receivedAtIso?: string): string {
  const nowMs = Date.now();
  const receivedMs = receivedAtIso ? Date.parse(receivedAtIso) : NaN;
  if (!Number.isNaN(receivedMs) && receivedMs < nowMs) {
    const targetMs = Math.min(nowMs, Math.max(receivedMs + 1_000, nowMs - 60_000));
    return toDateTimeLocalWithSeconds(new Date(targetMs).toISOString());
  }
  return toDateTimeLocalWithSeconds(new Date(nowMs).toISOString());
}

function extractRedactedDiagnostics(detail: PaymentExceptionDetail): {
  failedChecks: string[];
  br20: Record<string, string | boolean | number | null> | null;
} {
  const exEv =
    detail.evidence &&
    typeof detail.evidence === "object" &&
    !Array.isArray(detail.evidence)
      ? (detail.evidence as Record<string, unknown>)
      : null;
  const rcptEv =
    detail.receipt?.evidence &&
    typeof detail.receipt.evidence === "object" &&
    !Array.isArray(detail.receipt.evidence)
      ? (detail.receipt.evidence as Record<string, unknown>)
      : null;

  const rawChecks = exEv?.failedChecks ?? rcptEv?.failedChecks;
  const failedChecks = Array.isArray(rawChecks)
    ? rawChecks.filter((c): c is string => typeof c === "string")
    : [];

  const rawBr20 = exEv?.br20Evidence ?? rcptEv?.br20Evidence;
  const br20 =
    rawBr20 && typeof rawBr20 === "object" && !Array.isArray(rawBr20)
      ? {
          verdict:
            typeof (rawBr20 as Record<string, unknown>).verdict === "string"
              ? ((rawBr20 as Record<string, unknown>).verdict as string)
              : null,
          originalExpiresAt:
            typeof (rawBr20 as Record<string, unknown>).originalExpiresAt === "string"
              ? ((rawBr20 as Record<string, unknown>).originalExpiresAt as string)
              : null,
          commitLowerBoundAt:
            typeof (rawBr20 as Record<string, unknown>).commitLowerBoundAt === "string"
              ? ((rawBr20 as Record<string, unknown>).commitLowerBoundAt as string)
              : null,
          commitUpperBoundAt:
            typeof (rawBr20 as Record<string, unknown>).commitUpperBoundAt === "string"
              ? ((rawBr20 as Record<string, unknown>).commitUpperBoundAt as string)
              : null,
          rolledBack: Boolean((rawBr20 as Record<string, unknown>).rolledBack),
        }
      : null;

  return { failedChecks, br20 };
}

type State =
  | { status: "loading" }
  | { status: "unauthenticated" }
  | { status: "forbidden" }
  | { status: "not_found" }
  | { status: "error"; message: string }
  | { status: "ready"; detail: PaymentExceptionDetail };

export default function PaymentExceptionDetailView({
  exceptionId,
}: {
  exceptionId: string;
}) {
  return (
    <OwnedPaymentExceptionDetail
      key={exceptionId}
      exceptionId={exceptionId}
    />
  );
}

function OwnedPaymentExceptionDetail({
  exceptionId,
}: {
  exceptionId: string;
}) {
  const uniEvent = useOptionalUniEvent();
  const canMutate = !uniEvent || uniEvent.sessionAuthority === "verified";
  const reportUnauthorizedRef = useRef(uniEvent?.reportUnauthorized);
  useEffect(() => {
    reportUnauthorizedRef.current = uniEvent?.reportUnauthorized;
  }, [uniEvent]);

  const [state, setState] = useState<State>({ status: "loading" });
  const [reloadCount, setReloadCount] = useState(0);
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState<{
    kind: "success" | "error";
    message: string;
  } | null>(null);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [confirmAction, setConfirmAction] = useState<
    "retry-issuance" | "resend-email" | null
  >(null);
  const [showRefundForm, setShowRefundForm] = useState(false);
  const [refundMode, setRefundMode] = useState<"refund" | "policy-review">(
    "refund",
  );
  const retryButtonRef = useRef<HTMLButtonElement | null>(null);
  const resendButtonRef = useRef<HTMLButtonElement | null>(null);
  const headingRef = useRef<HTMLHeadingElement | null>(null);

  const [amountVnd, setAmountVnd] = useState("");
  const [transferReference, setTransferReference] = useState("");
  const [refundedAtLocal, setRefundedAtLocal] = useState("");
  const [transferEvidence, setTransferEvidence] = useState("");
  const [payerNotificationEvidence, setPayerNotificationEvidence] = useState("");
  const [reason, setReason] = useState("");

  useEffect(() => {
    const controller = new AbortController();

    async function run() {
      try {
        const detail = await fetchPaymentExceptionDetail(
          exceptionId,
          controller.signal,
        );
        setState({ status: "ready", detail });
        setAmountVnd((prev) =>
          prev ? prev : detail.amountVnd !== null ? String(detail.amountVnd) : "",
        );
        setRefundedAtLocal((prev) =>
          prev ? prev : defaultRefundTimestampLocal(detail.receipt?.receivedAt),
        );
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
          if (error.status === 404) {
            setState({ status: "not_found" });
            return;
          }
        }
        setState({
          status: "error",
          message: "Không thể tải chi tiết ngoại lệ thanh toán. Vui lòng thử lại.",
        });
      }
    }

    void run();
    return () => controller.abort();
  }, [exceptionId, reloadCount]);

  function handleRetryLoad() {
    setState({ status: "loading" });
    setReloadCount((n) => n + 1);
  }

  async function executeConfirmAction() {
    if (!confirmAction || busy || !canMutate) return;
    setBusy(true);
    setFeedback(null);
    try {
      if (confirmAction === "retry-issuance") {
        const result = await retryTicketIssuance(exceptionId);
        setFeedback({
          kind: "success",
          message: result.ticket
            ? `Đã phát/trả lại vé ${result.ticket.id} thành công.`
            : "Đã hoàn tất thao tác thử phát vé.",
        });
      } else {
        const result = await resendTicketEmail(exceptionId);
        setFeedback({
          kind: result.accepted ? "success" : "error",
          message: result.accepted
            ? `Đã khởi tạo gửi lại email cho vé ${result.ticketId} tới ${result.recipientEmail}.`
            : `Gửi lại email thất bại (${result.errorCode ?? "MAIL_ERROR"}), vé ${result.ticketId} vẫn được giữ nguyên.`,
        });
      }
      setConfirmAction(null);
      setReloadCount((n) => n + 1);
    } catch (error) {
      setConfirmAction(null);
      if (error instanceof ApiError && error.status === 401) {
        setShowRefundForm(false);
        setState({ status: "unauthenticated" });
        reportUnauthorizedRef.current?.();
        return;
      }
      setFeedback({
        kind: "error",
        message:
          error instanceof ApiError
            ? error.message
            : "Thao tác thất bại. Vui lòng thử lại.",
      });
    } finally {
      setBusy(false);
    }
  }

  async function handleRefundSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy || !canMutate) return;
    setBusy(true);
    setFeedback(null);
    setFieldErrors({});
    try {
      const refundedAtIso = fromDateTimeLocalInput(refundedAtLocal);
      const payload = {
        amountVnd: Number(amountVnd),
        transferReference,
        refundedAt: refundedAtIso,
        reason,
        transferEvidence,
        payerNotificationEvidence,
      };
      if (
        refundMode === "policy-review" &&
        state.status === "ready" &&
        state.detail.ticketId
      ) {
        const review = await recordIssuedTicketPolicyReview(
          state.detail.ticketId,
          payload,
        );
        setShowRefundForm(false);
        setFeedback({
          kind: "success",
          message: `Đã lưu chứng từ hoàn ngoài chờ xem xét chính sách (${review.id}, trạng thái ${review.policyStatus}). Vé và quyền tham dự giữ nguyên.`,
        });
      } else {
        const result = await recordExternalRefund(exceptionId, payload);
        setShowRefundForm(false);
        setFeedback({
          kind: "success",
          message: `Đã ghi nhận hoàn tiền ngoài hệ thống (${result.transferReference}). ${
            result.allocationReleased
              ? "Đã nhả đúng 1 suất giữ chỗ."
              : "Không thay đổi suất giữ chỗ."
          }`,
        });
      }
      setReloadCount((n) => n + 1);
    } catch (error) {
      if (error instanceof ApiError) {
        if (error.status === 401) {
          setShowRefundForm(false);
          setState({ status: "unauthenticated" });
          reportUnauthorizedRef.current?.();
          return;
        }
        setFieldErrors(error.fieldErrors);
        setFeedback({ kind: "error", message: error.message });
        // Reload if policy review evidence was stored on 409
        if (error.status === 409) {
          setReloadCount((n) => n + 1);
        }
      } else {
        setFeedback({
          kind: "error",
          message: "Không thể lưu hồ sơ hoàn tiền. Vui lòng thử lại.",
        });
      }
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="ue-workspace-section" data-screen="SC-F06-02">
      <Link className="ue-breadcrumb-back" href="/payment-exceptions">
        <ArrowLeft size={16} aria-hidden="true" />
        <span>Danh sách ngoại lệ thanh toán</span>
      </Link>

      {state.status === "loading" && (
        <div className="ue-form-section">
          <p role="status">Đang tải chi tiết ngoại lệ thanh toán…</p>
        </div>
      )}

      {state.status === "unauthenticated" && (
        <div className="ue-form-section">
          <p className="feedback error" role="alert">
            Bạn cần đăng nhập bằng tài khoản Quản trị viên để xem hồ sơ này.
          </p>
          <div>
            <Link
              className="button"
              href={`/login?next=${encodeURIComponent(`/payment-exceptions/${exceptionId}`)}`}
            >
              Đăng nhập
            </Link>
          </div>
        </div>
      )}

      {state.status === "forbidden" && (
        <div className="ue-form-section">
          <p className="feedback error" role="alert">
            Chỉ tài khoản Quản trị viên đang hoạt động mới có quyền truy cập hồ
            sơ ngoại lệ.
          </p>
          <div>
            <Link className="button secondary" href="/me">
              Xem quyền hiện tại
            </Link>
          </div>
        </div>
      )}

      {state.status === "not_found" && (
        <div className="ue-form-section">
          <p className="feedback error" role="alert">
            Không tìm thấy hồ sơ ngoại lệ thanh toán.
          </p>
          <div>
            <Link className="button secondary" href="/payment-exceptions">
              Quay lại danh sách
            </Link>
          </div>
        </div>
      )}

      {state.status === "error" && (
        <div className="ue-form-section">
          <p className="feedback error" role="alert">
            {state.message}
          </p>
          <div>
            <button type="button" onClick={handleRetryLoad}>
              Thử lại
            </button>
          </div>
        </div>
      )}

      {state.status === "ready" && (
        <div className="ue-workspace-section">
          <header className="ue-page-header">
            <div className="ue-page-header-row">
              <div className="ue-page-header-copy">
                <p className="ue-eyebrow">Quản trị viên · Đối soát thanh toán</p>
                <h1 ref={headingRef} tabIndex={-1} className="ue-page-title">
                  {EXCEPTION_KIND_LABELS[state.detail.kind]}
                </h1>
              </div>
              <div className="ue-page-actions">
                <span
                  className={`badge ${
                    state.detail.status === "RESOLVED" ? "success" : "waiting"
                  }`}
                >
                  {EXCEPTION_STATUS_LABELS[state.detail.status]}
                </span>
              </div>
            </div>
          </header>

          {feedback && (
            <div
              className={`feedback ${feedback.kind}`}
              role={feedback.kind === "error" ? "alert" : "status"}
            >
              {feedback.message}
            </div>
          )}

          <section className="ue-form-section">
            <div className="ue-form-section-head">
              <h2>Thông tin hồ sơ và bằng chứng</h2>
              <p>Đối chiếu mã biên nhận, đơn đặt vé liên kết và bằng chứng đối soát.</p>
            </div>
            <dl className="facts settlement">
              <div>
                <dt>Mã hồ sơ</dt>
                <dd>
                  <code>{state.detail.id}</code>
                </dd>
              </div>
              <div>
                <dt>Biên nhận thanh toán</dt>
                <dd>
                  {state.detail.receipt ? (
                    <>
                      <code>{state.detail.receipt.id}</code> ·{" "}
                      <code>{state.detail.receipt.providerReference}</code> (
                      {state.detail.receipt.reconciliationStatus ?? "—"})
                    </>
                  ) : (
                    "Không có biên nhận đã xác thực"
                  )}
                </dd>
              </div>
              <div>
                <dt>Đơn đặt vé liên kết</dt>
                <dd>
                  {state.detail.reservation ? (
                    <>
                      <code>{state.detail.reservation.id}</code> ·{" "}
                      {
                        RESERVATION_STATUS_LABELS[
                          state.detail.reservation.status
                        ]
                      }{" "}
                      ·{" "}
                      {state.detail.reservation.allocationRetained
                        ? "Đang giữ suất"
                        : "Không còn giữ suất"}
                    </>
                  ) : (
                    "Chưa khớp với đơn đặt vé"
                  )}
                </dd>
              </div>
              <div>
                <dt>Số tiền</dt>
                <dd>
                  {state.detail.amountVnd !== null
                    ? formatVnd(state.detail.amountVnd)
                    : "—"}
                </dd>
              </div>
              <div>
                <dt>Hóa đơn</dt>
                <dd>{state.detail.invoiceCode ?? "Không có"}</dd>
              </div>
              {state.detail.reason && (
                <div>
                  <dt>Lý do phân loại</dt>
                  <dd>{state.detail.reason}</dd>
                </div>
              )}
              {state.detail.resolutionNote && (
                <div>
                  <dt>Kết quả xử lý</dt>
                  <dd>{state.detail.resolutionNote}</dd>
                </div>
              )}
              {(() => {
                const diag = extractRedactedDiagnostics(state.detail);
                return (
                  <>
                    {diag.failedChecks.length > 0 && (
                      <div>
                        <dt>Điều kiện đối soát không khớp</dt>
                        <dd>
                          <code>{diag.failedChecks.join(", ")}</code>
                        </dd>
                      </div>
                    )}
                    {diag.br20 && (
                      <div>
                        <dt>Bằng chứng mốc thời gian thanh toán</dt>
                        <dd>
                          Kết luận:{" "}
                          <code>{String(diag.br20.verdict ?? "—")}</code>
                          {diag.br20.originalExpiresAt && (
                            <>
                              {" "}
                              · Hạn gốc:{" "}
                              {formatDateTimeGmt7(
                                String(diag.br20.originalExpiresAt),
                              )}
                            </>
                          )}
                          {diag.br20.commitLowerBoundAt && (
                            <>
                              {" "}
                              · Cận dưới:{" "}
                              {formatDateTimeGmt7(
                                String(diag.br20.commitLowerBoundAt),
                              )}
                            </>
                          )}
                          {diag.br20.commitUpperBoundAt && (
                            <>
                              {" "}
                              · Cận trên:{" "}
                              {formatDateTimeGmt7(
                                String(diag.br20.commitUpperBoundAt),
                              )}
                            </>
                          )}
                        </dd>
                      </div>
                    )}
                  </>
                );
              })()}
            </dl>

            <div className="actions">
              {state.detail.canRetryIssuance && (
                <button
                  ref={retryButtonRef}
                  type="button"
                  disabled={busy || !canMutate}
                  onClick={() => {
                    if (!canMutate) return;
                    setConfirmAction("retry-issuance");
                  }}
                >
                  <RefreshCw size={15} aria-hidden="true" />
                  <span>Thử phát lại vé</span>
                </button>
              )}
              {state.detail.canResendEmail && (
                <button
                  ref={resendButtonRef}
                  type="button"
                  className="secondary"
                  disabled={busy || !canMutate}
                  onClick={() => {
                    if (!canMutate) return;
                    setConfirmAction("resend-email");
                  }}
                >
                  <Mail size={15} aria-hidden="true" />
                  <span>Gửi lại email vé</span>
                </button>
              )}
              {state.detail.canRecordExternalRefund && (
                <button
                  type="button"
                  className="secondary"
                  disabled={busy || !canMutate}
                  onClick={() => {
                    if (!canMutate) return;
                    setRefundMode("refund");
                    setShowRefundForm((open) => !open);
                    setFeedback(null);
                  }}
                >
                  <Receipt size={15} aria-hidden="true" />
                  <span>
                    {showRefundForm && refundMode === "refund"
                      ? "Đóng biểu mẫu hoàn tiền"
                      : "Ghi nhận hoàn tiền ngoài hệ thống"}
                  </span>
                </button>
              )}
              {!state.detail.canRecordExternalRefund &&
                state.detail.hasIssuedTicket &&
                state.detail.ticketId && (
                  <button
                    type="button"
                    className="secondary"
                    disabled={busy || !canMutate}
                    onClick={() => {
                      if (!canMutate) return;
                      setRefundMode("policy-review");
                      setShowRefundForm((open) => !open);
                      setFeedback(null);
                    }}
                  >
                    <Receipt size={15} aria-hidden="true" />
                    <span>
                      {showRefundForm && refundMode === "policy-review"
                        ? "Đóng biểu mẫu chờ chính sách"
                        : "Lưu chứng từ hoàn ngoài chờ chính sách"}
                    </span>
                  </button>
                )}
            </div>
          </section>

          {showRefundForm &&
            (state.detail.canRecordExternalRefund ||
              (refundMode === "policy-review" &&
                state.detail.hasIssuedTicket &&
                state.detail.ticketId)) && (
              <form className="ue-form-section" onSubmit={handleRefundSubmit}>
                <div className="ue-form-section-head">
                  <h2>
                    {refundMode === "policy-review"
                      ? "Lưu chứng từ hoàn tiền ngoài chờ xem xét chính sách"
                      : "Ghi nhận khoản hoàn đã thực hiện bên ngoài"}
                  </h2>
                </div>
                <p className="feedback info" role="status">
                  {refundMode === "policy-review"
                    ? "Vé đã được phát hành. Chứng từ hoàn tiền ngoài sẽ được lưu ở trạng thái PENDING để xem xét chính sách, không tự hủy vé hay thay đổi quyền tham dự."
                    : "UniEvent không tự thực hiện lệnh chuyển tiền. Chỉ ghi nhận khoản hoàn toàn phần đã thực hiện bên ngoài ngân hàng, có đủ chứng từ và bằng chứng đã báo người trả."}
                </p>
                <div className="form-grid">
                  <label className="stack compact">
                    <span>Số tiền đã hoàn (VND)</span>
                    <input
                      name="amountVnd"
                      type="number"
                      min={1}
                      value={amountVnd}
                      onChange={(e) => setAmountVnd(e.target.value)}
                      required
                    />
                    {fieldErrors.amountVnd && (
                      <small className="field-error" role="alert">
                        {fieldErrors.amountVnd}
                      </small>
                    )}
                  </label>
                  <label className="stack compact">
                    <span>Mã chuyển khoản hoàn tiền duy nhất</span>
                    <input
                      name="transferReference"
                      value={transferReference}
                      onChange={(e) => setTransferReference(e.target.value)}
                      required
                    />
                    {fieldErrors.transferReference && (
                      <small className="field-error" role="alert">
                        {fieldErrors.transferReference}
                      </small>
                    )}
                  </label>
                  <label className="stack compact">
                    <span>Thời điểm hoàn tiền (GMT+7)</span>
                    <input
                      name="refundedAt"
                      type="datetime-local"
                      step={1}
                      value={refundedAtLocal}
                      onChange={(e) => setRefundedAtLocal(e.target.value)}
                      required
                    />
                    {fieldErrors.refundedAt && (
                      <small className="field-error" role="alert">
                        {fieldErrors.refundedAt}
                      </small>
                    )}
                  </label>
                  <label className="stack compact">
                    <span>Chứng từ chuyển khoản</span>
                    <input
                      name="transferEvidence"
                      value={transferEvidence}
                      onChange={(e) => setTransferEvidence(e.target.value)}
                      required
                    />
                    {fieldErrors.transferEvidence && (
                      <small className="field-error" role="alert">
                        {fieldErrors.transferEvidence}
                      </small>
                    )}
                  </label>
                </div>
                <label className="stack compact">
                  <span>Bằng chứng đã báo người thanh toán</span>
                  <input
                    name="payerNotificationEvidence"
                    value={payerNotificationEvidence}
                    onChange={(e) =>
                      setPayerNotificationEvidence(e.target.value)
                    }
                    required
                  />
                  {fieldErrors.payerNotificationEvidence && (
                    <small className="field-error" role="alert">
                      {fieldErrors.payerNotificationEvidence}
                    </small>
                  )}
                </label>
                <label className="stack compact">
                  <span>Lý do hoàn tiền</span>
                  <textarea
                    name="reason"
                    rows={2}
                    value={reason}
                    onChange={(e) => setReason(e.target.value)}
                    required
                  />
                  {fieldErrors.reason && (
                    <small className="field-error" role="alert">
                      {fieldErrors.reason}
                    </small>
                  )}
                </label>
                <div className="actions">
                  <button type="submit" disabled={busy || !canMutate}>
                    {busy ? "Đang lưu hồ sơ hoàn…" : "Lưu hồ sơ hoàn tiền"}
                  </button>
                  <button
                    type="button"
                    className="secondary"
                    disabled={busy}
                    onClick={() => setShowRefundForm(false)}
                  >
                    Hủy
                  </button>
                </div>
              </form>
            )}

          {state.detail.externalRefund && (
            <section className="ue-form-section">
              <div className="ue-form-section-head">
                <h2>Hồ sơ hoàn tiền ngoài hệ thống đã ghi nhận</h2>
              </div>
              <dl className="facts">
                <div>
                  <dt>Mã chuyển khoản</dt>
                  <dd>
                    <code>{state.detail.externalRefund.transferReference}</code>
                  </dd>
                </div>
                <div>
                  <dt>Số tiền đã hoàn</dt>
                  <dd>{formatVnd(state.detail.externalRefund.amountVnd)}</dd>
                </div>
                <div>
                  <dt>Thời điểm hoàn (GMT+7)</dt>
                  <dd>
                    {formatDateTimeGmt7(state.detail.externalRefund.refundedAt)}
                  </dd>
                </div>
                <div>
                  <dt>Chứng từ</dt>
                  <dd>{state.detail.externalRefund.transferEvidence}</dd>
                </div>
                <div>
                  <dt>Bằng chứng báo người trả</dt>
                  <dd>
                    {state.detail.externalRefund.payerNotificationEvidence}
                  </dd>
                </div>
                <div>
                  <dt>Lý do</dt>
                  <dd>{state.detail.externalRefund.reason}</dd>
                </div>
              </dl>
            </section>
          )}

          {(state.detail.policyReviews ?? []).length > 0 && (
            <section className="ue-form-section">
              <div className="ue-form-section-head">
                <h2>Chứng từ chờ xem xét chính sách</h2>
              </div>
              <div className="ue-exception-item-list">
                {(state.detail.policyReviews ?? []).map((review) => (
                  <div key={review.id} className="ue-exception-item">
                    <div className="ue-exception-item-body">
                      <strong>
                        {review.reasonCode} ·{" "}
                        <code>{review.transferReference}</code>
                      </strong>
                      <p>
                        {formatVnd(review.amountVnd)} · Chứng từ:{" "}
                        {review.transferEvidence} · Thông báo:{" "}
                        {review.payerNotificationEvidence}
                      </p>
                    </div>
                    <span className="badge waiting">{review.policyStatus}</span>
                  </div>
                ))}
              </div>
            </section>
          )}

          {(state.detail.auditEntries ?? []).length > 0 && (
            <section className="ue-form-section">
              <div className="ue-form-section-head">
                <h2>Nhật ký thao tác liên quan</h2>
              </div>
              <ul className="ue-audit-log-list">
                {(state.detail.auditEntries ?? []).map((entry) => (
                  <li key={entry.id}>
                    <span>
                      <strong>{entry.action}</strong> ({entry.result}) · người
                      thực hiện <code>{entry.actorId}</code>
                    </span>
                    <span className="ue-admin-sub">
                      {formatDateTimeGmt7(entry.occurredAt)}
                    </span>
                  </li>
                ))}
              </ul>
            </section>
          )}

          <ConfirmModal
            open={confirmAction !== null}
            titleId="payment-exception-confirm-title"
            descId="payment-exception-confirm-desc"
            title={
              confirmAction === "retry-issuance"
                ? "Xác nhận thử phát lại vé"
                : "Xác nhận gửi lại email vé"
            }
            description={
              confirmAction === "retry-issuance"
                ? `Thử phát lại vé cho hồ sơ ${state.detail.id}. Nếu vé đã phát, hệ thống sẽ trả lại đúng vé cũ.`
                : `Gửi lại email vé đã phát cho hồ sơ ${state.detail.id}.`
            }
            confirmLabel="Xác nhận"
            busyLabel="Đang xử lý…"
            isBusy={busy}
            onCancel={() => setConfirmAction(null)}
            onConfirm={executeConfirmAction}
            returnFocusRef={
              confirmAction === "retry-issuance"
                ? retryButtonRef
                : resendButtonRef
            }
            fallbackFocusRef={headingRef}
          />
        </div>
      )}
    </section>
  );
}
