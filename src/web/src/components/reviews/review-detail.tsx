"use client";

import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import { authHref, authReturnTarget } from "../../app/_unievent/auth-links";
import { useOptionalUniEvent } from "../../app/_unievent/shell";
import {
  AlertTriangle,
  ArrowLeft,
  Calendar,
  CheckCircle2,
  MapPin,
  Users,
  XCircle,
} from "lucide-react";
import {
  ApiError,
  REVIEW_OUTCOME_LABELS,
  fetchApiJson,
  formatDateTimeGmt7,
  formatVnd,
  localizeEventApiError,
  type ReviewDetailItem,
  type ReviewOutcome,
} from "../../lib/events-api";
import ConfirmModal from "../confirm-modal";
import { StatusBadge } from "../public-catalogue";
import { EventStatusBadge, type NormalizedEventStatus } from "../ui";

type State =
  | { status: "loading" }
  | { status: "unauthenticated" }
  | { status: "forbidden" }
  | { status: "not-found" }
  | { status: "error"; message: string }
  | { status: "ready"; detail: ReviewDetailItem };

export default function ReviewDetail({ eventId }: { eventId: string }) {
  const uniEvent = useOptionalUniEvent();
  const canMutate = !uniEvent || uniEvent.sessionAuthority === "verified";
  const reportUnauthorizedRef = useRef(uniEvent?.reportUnauthorized);
  useEffect(() => {
    reportUnauthorizedRef.current = uniEvent?.reportUnauthorized;
  }, [uniEvent]);
  const [state, setState] = useState<State>({ status: "loading" });
  const [pendingAction, setPendingAction] = useState<ReviewOutcome | null>(null);
  const [reason, setReason] = useState("");
  const [reasonError, setReasonError] = useState("");
  const [submitError, setSubmitError] = useState("");
  const [submitMessage, setSubmitMessage] = useState("");
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [isConflictReload, setIsConflictReload] = useState(false);
  const [reloadCount, setReloadCount] = useState(0);
  const lastDecisionTriggerRef = useRef<HTMLButtonElement | null>(null);
  const reasonInputRef = useRef<HTMLTextAreaElement | null>(null);
  const headingRef = useRef<HTMLHeadingElement | null>(null);
  const statusBannerRef = useRef<HTMLParagraphElement | null>(null);
  const conflictReloadRef = useRef(false);
  const focusAfterReloadRef = useRef(false);

  const handleCloseDecisionModal = useCallback(() => {
    setPendingAction(null);
  }, []);

  useEffect(() => {
    if (state.status === "ready" && focusAfterReloadRef.current) {
      focusAfterReloadRef.current = false;
      (statusBannerRef.current ?? headingRef.current)?.focus();
    }
  }, [state]);

  useEffect(() => {
    const controller = new AbortController();

    async function run() {
      try {
        const detail = await fetchApiJson<ReviewDetailItem>(
          `/api/reviews/${encodeURIComponent(eventId)}`,
          { signal: controller.signal },
        );
        const cameFromConflict = conflictReloadRef.current;
        conflictReloadRef.current = false;
        setIsConflictReload(false);
        setState({ status: "ready", detail });
        if (cameFromConflict) {
          setSubmitError("");
          setSubmitMessage(
            detail.currentPendingRound
              ? `Vòng duyệt cũ đã đóng. Đã tải trạng thái mới nhất (vòng ${detail.currentPendingRound.roundNumber} đang chờ duyệt — vui lòng xem lại và xác nhận quyết định mới nếu cần).`
              : "Vòng duyệt này đã được quyết định trước đó hoặc không còn chờ duyệt. Đã cập nhật trạng thái mới nhất.",
          );
          focusAfterReloadRef.current = true;
        }
      } catch (error) {
        if (controller.signal.aborted) return;
        const cameFromConflict = conflictReloadRef.current;
        setIsConflictReload(false);
        if (error instanceof ApiError) {
          if (error.status === 401) {
            conflictReloadRef.current = false;
            setState({ status: "unauthenticated" });
            reportUnauthorizedRef.current?.();
            return;
          }
          if (error.status === 403) {
            conflictReloadRef.current = false;
            setState({ status: "forbidden" });
            return;
          }
          if (error.status === 404) {
            conflictReloadRef.current = false;
            setState({ status: "not-found" });
            return;
          }
        }
        setState({
          status: "error",
          message: cameFromConflict
            ? "Vòng duyệt cũ không còn hiệu lực, nhưng không thể tải lại trạng thái mới nhất. Vui lòng thử lại."
            : "Không thể tải chi tiết đề xuất để duyệt. Vui lòng thử lại.",
        });
      }
    }

    void run();
    return () => controller.abort();
  }, [eventId, reloadCount]);

  function handleRetry() {
    if (conflictReloadRef.current) {
      setIsConflictReload(true);
    }
    setState({ status: "loading" });
    setReloadCount((n) => n + 1);
  }

  function startDecision(
    outcome: ReviewOutcome,
    trigger: HTMLButtonElement | null,
  ) {
    if (!canMutate) return;
    lastDecisionTriggerRef.current = trigger;
    setSubmitError("");
    setSubmitMessage("");
    if (
      (outcome === "REJECTED" || outcome === "CHANGES_REQUESTED") &&
      reason.trim().length === 0
    ) {
      setReasonError(
        outcome === "REJECTED"
          ? "Vui lòng nhập lý do từ chối."
          : "Vui lòng nhập mô tả cần chỉnh sửa.",
      );
      reasonInputRef.current?.focus();
      return;
    }
    setReasonError("");
    setPendingAction(outcome);
  }

  async function confirmDecision() {
    if (state.status !== "ready" || !state.detail.currentPendingRound || !pendingAction) {
      return;
    }
    if (isSubmitting || !canMutate) return;

    setIsSubmitting(true);
    setSubmitError("");
    setSubmitMessage("");
    try {
      const updated = await fetchApiJson<ReviewDetailItem>(
        `/api/reviews/${encodeURIComponent(eventId)}/decisions`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            roundId: state.detail.currentPendingRound.id,
            decision: pendingAction,
            reason:
              pendingAction === "APPROVED"
                ? undefined
                : reason.trim(),
          }),
        },
      );
      setState({ status: "ready", detail: updated });
      setPendingAction(null);
      setReason("");
      setSubmitMessage(
        `Đã ghi nhận quyết định: ${REVIEW_OUTCOME_LABELS[pendingAction]}.`,
      );
    } catch (error) {
      if (error instanceof ApiError && error.status === 401) uniEvent?.reportUnauthorized();
      if (error instanceof ApiError) {
        if (error.status === 409 && error.code === "ROUND_NOT_PENDING") {
          setPendingAction(null);
          setReason("");
          setReasonError("");
          setSubmitError("");
          setSubmitMessage("");
          conflictReloadRef.current = true;
          setIsConflictReload(true);
          setState({ status: "loading" });
          setReloadCount((n) => n + 1);
          return;
        }
        setPendingAction(null);
        if (error.fieldErrors.reason) {
          setReasonError(error.fieldErrors.reason);
        }
        setSubmitError(
          localizeEventApiError(
            error,
            "Không thể lưu quyết định duyệt. Vui lòng thử lại.",
          ),
        );
      } else {
        setPendingAction(null);
        setSubmitError("Không thể lưu quyết định duyệt. Vui lòng thử lại.");
      }
    } finally {
      setIsSubmitting(false);
    }
  }

  if (state.status === "loading") {
    return (
      <div className="panel">
        <p role="status">
          {isConflictReload
            ? "Vòng duyệt này không còn ở trạng thái chờ duyệt. Đang tải lại trạng thái mới nhất…"
            : "Đang tải chi tiết duyệt đề xuất…"}
        </p>
      </div>
    );
  }

  if (state.status === "unauthenticated") {
    return (
      <div className="panel stack">
        <p className="error-message" role="alert">
          Bạn cần đăng nhập để xem chi tiết duyệt.
        </p>
        <div>
          <Link
            className="button-link"
            href={authHref(
              "/login",
              authReturnTarget(`/reviews/${encodeURIComponent(eventId)}`),
            )}
          >
            Đăng nhập
          </Link>
        </div>
      </div>
    );
  }

  if (state.status === "forbidden") {
    return (
      <div className="panel stack">
        <p className="error-message" role="alert">
          Bạn không có quyền truy cập đề xuất thuộc đơn vị này.
        </p>
        <Link href="/reviews">Quay lại hàng đợi duyệt</Link>
      </div>
    );
  }

  if (state.status === "not-found") {
    return (
      <div className="panel stack">
        <p className="error-message" role="alert">
          Không tìm thấy đề xuất.
        </p>
        <Link href="/reviews">Quay lại hàng đợi duyệt</Link>
      </div>
    );
  }

  if (state.status === "error") {
    return (
      <div className="panel stack">
        <p className="error-message" role="alert">
          {state.message}
        </p>
        <button type="button" onClick={handleRetry}>
          Thử lại
        </button>
      </div>
    );
  }

  const { detail } = state;

  const modalOpen = Boolean(pendingAction && detail.currentPendingRound);

  return (
    <>
      <div className="ue-workspace-section stack">
        <div className="ue-page-header">
          <Link className="ue-breadcrumb-back" href="/reviews">
            <ArrowLeft size={16} aria-hidden="true" />
            Hàng đợi duyệt
          </Link>
          <div className="ue-page-header-row">
            <div className="ue-page-header-copy">
              <span className="ue-eyebrow">
                {detail.club.name} · Đơn vị duyệt: {detail.approvalUnit.name}
              </span>
              <h1 ref={headingRef} tabIndex={-1} className="ue-page-title">
                {detail.title}
              </h1>
            </div>
            <div className="ue-page-actions">
              <StatusBadge status={detail.status} />
            </div>
          </div>
        </div>

        {submitMessage && (
          <p
            ref={statusBannerRef}
            tabIndex={-1}
            className="success-message"
            role="status"
          >
            {submitMessage}
          </p>
        )}
        {submitError && (
          <p className="error-message" role="alert">
            {submitError}
          </p>
        )}

        <section className="ue-detail-overview-grid" aria-label="Tổng quan đề xuất">
          <div className="ue-detail-overview-poster">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={detail.poster} alt={`Poster ${detail.title}`} />
          </div>
          <div className="stack">
            <p className="ue-detail-desc">{detail.description}</p>
            <dl className="ue-info-list">
              <div className="ue-info-item">
                <dt className="ue-info-term">
                  <span className="ue-info-icon" aria-hidden="true">
                    <Calendar size={17} />
                  </span>
                  <span>Thời gian (GMT+7)</span>
                </dt>
                <dd className="ue-info-value">
                  {formatDateTimeGmt7(detail.eventStart)} –{" "}
                  {formatDateTimeGmt7(detail.eventEnd)}
                </dd>
              </div>
              <div className="ue-info-item">
                <dt className="ue-info-term">
                  <span className="ue-info-icon" aria-hidden="true">
                    <MapPin size={17} />
                  </span>
                  <span>Địa điểm</span>
                </dt>
                <dd className="ue-info-value">{detail.location}</dd>
              </div>
              <div className="ue-info-item">
                <dt className="ue-info-term">
                  <span className="ue-info-icon" aria-hidden="true">
                    <Users size={17} />
                  </span>
                  <span>Sức chứa</span>
                </dt>
                <dd className="ue-info-value">{detail.capacity} chỗ</dd>
              </div>
            </dl>
          </div>
        </section>

        {detail.currentPendingRound && !detail.canDecide && (
          <div className="ue-alert ue-alert-error" role="alert">
            <div className="ue-alert-body">
              Bạn đồng thời là Người tổ chức của CLB gửi đề xuất nên không thể tự
              phê duyệt hoặc quyết định đề xuất này.
            </div>
          </div>
        )}

        {detail.currentPendingRound && detail.canDecide && (
          <section className="ue-decision-panel" aria-label="Ra quyết định duyệt">
            <div className="ue-form-section-head">
              <h2>Quyết định vòng {detail.currentPendingRound.roundNumber}</h2>
              <p>
                Phê duyệt ngay hoặc nhập lý do rõ ràng nếu yêu cầu chỉnh sửa hay
                từ chối.
              </p>
            </div>

            <div className="field-group">
              <label htmlFor="review-reason">
                Lý do từ chối hoặc mô tả yêu cầu chỉnh sửa
              </label>
              <textarea
                ref={reasonInputRef}
                id="review-reason"
                name="reason"
                rows={3}
                value={reason}
                placeholder="Bắt buộc nhập khi chọn Yêu cầu chỉnh sửa hoặc Từ chối…"
                aria-invalid={Boolean(reasonError)}
                aria-describedby={reasonError ? "err-review-reason" : undefined}
                onChange={(event) => {
                  setReason(event.target.value);
                  if (reasonError) setReasonError("");
                }}
              />
              {reasonError && (
                <p id="err-review-reason" className="error-message" role="alert">
                  {reasonError}
                </p>
              )}
            </div>

            <div className="button-row">
              <button
                type="button"
                disabled={isSubmitting || !canMutate}
                onClick={(event) => startDecision("APPROVED", event.currentTarget)}
              >
                <CheckCircle2 size={16} aria-hidden="true" />
                Phê duyệt
              </button>
              <button
                type="button"
                className="ue-btn-warning"
                disabled={isSubmitting || !canMutate}
                onClick={(event) =>
                  startDecision("CHANGES_REQUESTED", event.currentTarget)
                }
              >
                <AlertTriangle size={16} aria-hidden="true" />
                Yêu cầu chỉnh sửa
              </button>
              <button
                type="button"
                className="button-danger"
                disabled={isSubmitting || !canMutate}
                onClick={(event) => startDecision("REJECTED", event.currentTarget)}
              >
                <XCircle size={16} aria-hidden="true" />
                Từ chối
              </button>
            </div>
          </section>
        )}

        <section className="panel stack" aria-labelledby="review-tickets-heading">
          <h2 id="review-tickets-heading" className="ue-subhead-title">
            Loại vé đã cấu hình
          </h2>
          {detail.ticketTypes.length === 0 ? (
            <p className="muted-meta">Chưa cấu hình loại vé.</p>
          ) : (
            <div
              className="table-wrap"
              tabIndex={0}
              role="region"
              aria-label="Bảng loại vé đã cấu hình"
            >
              <table className="data-table">
                <thead>
                  <tr>
                    <th>Tên loại vé</th>
                    <th>Giá</th>
                    <th>Số lượng</th>
                    <th>Giới hạn/tài khoản</th>
                    <th>Thời gian bán (GMT+7)</th>
                  </tr>
                </thead>
                <tbody>
                  {detail.ticketTypes.map((tt) => (
                    <tr key={tt.id}>
                      <td><strong>{tt.name}</strong></td>
                      <td>{formatVnd(tt.priceVnd)}</td>
                      <td>{tt.quantity}</td>
                      <td>{tt.perAccountLimit}</td>
                      <td>
                        {formatDateTimeGmt7(tt.salesStart)} –{" "}
                        {formatDateTimeGmt7(tt.salesEnd)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>

        <section className="stack" aria-labelledby="review-history-heading">
          <div className="ue-section-title-row">
            <h2 id="review-history-heading" className="ue-subhead-title">
              Lịch sử các vòng duyệt
            </h2>
            <span className="ue-count-pill">{detail.reviewRounds.length} vòng</span>
          </div>
          {detail.reviewRounds.length === 0 ? (
            <div className="panel">
              <p className="muted-meta">Chưa có vòng duyệt nào.</p>
            </div>
          ) : (
            <>
              <p className="ue-scroll-hint">
                Cuộn ngang bảng để xem đầy đủ thông tin các vòng duyệt.
              </p>
              <div
                className="ue-table-card ue-history-scroll"
                tabIndex={0}
                role="group"
                aria-label="Bảng cuộn ngang lịch sử các vòng duyệt"
              >
                <table className="data-table ue-history-table">
                  <thead>
                    <tr>
                      <th className="ue-col-nowrap">Vòng</th>
                      <th>Đơn vị duyệt</th>
                      <th>Người gửi</th>
                      <th className="ue-col-nowrap">Thời điểm gửi</th>
                      <th className="ue-col-nowrap">Quyết định</th>
                      <th className="ue-col-nowrap">Thời điểm quyết định</th>
                      <th className="ue-col-reason">Lý do / Mô tả</th>
                    </tr>
                  </thead>
                  <tbody>
                    {detail.reviewRounds.map((round) => {
                      const outcome = round.decision?.decision;
                      const badgeStatus: NormalizedEventStatus =
                        outcome ?? "SUBMITTED";
                      return (
                        <tr key={round.id}>
                          <td className="ue-col-nowrap">
                            <strong>Vòng {round.roundNumber}</strong>
                          </td>
                          <td>{round.approvalUnit.name}</td>
                          <td>{round.submittedBy.displayName}</td>
                          <td className="ue-col-nowrap">
                            {formatDateTimeGmt7(round.submittedAt)}
                          </td>
                          <td className="ue-col-nowrap">
                            <EventStatusBadge
                              status={badgeStatus}
                              label={
                                outcome
                                  ? REVIEW_OUTCOME_LABELS[outcome]
                                  : "Đang chờ duyệt"
                              }
                            />
                          </td>
                          <td className="ue-col-nowrap">
                            {round.decision
                              ? formatDateTimeGmt7(round.decision.decidedAt)
                              : "—"}
                          </td>
                          <td className="ue-col-reason">
                            {round.decision?.reason ?? "—"}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </>
          )}
        </section>
      </div>

      <ConfirmModal
        open={modalOpen}
        titleId="confirm-decision-title"
        descId="confirm-decision-desc"
        title="Xác nhận quyết định duyệt"
        description={
          pendingAction && detail.currentPendingRound ? (
            <>
              Xác nhận ghi quyết định{" "}
              <strong>{REVIEW_OUTCOME_LABELS[pendingAction]}</strong> cho vòng{" "}
              {detail.currentPendingRound.roundNumber}?
            </>
          ) : null
        }
        confirmLabel="Xác nhận quyết định"
        busyLabel="Đang lưu…"
        isBusy={isSubmitting}
        onConfirm={() => void confirmDecision()}
        onCancel={handleCloseDecisionModal}
        returnFocusRef={reasonError ? reasonInputRef : lastDecisionTriggerRef}
        fallbackFocusRef={statusBannerRef}
        secondaryFallbackFocusRef={headingRef}
      />
    </>
  );
}
