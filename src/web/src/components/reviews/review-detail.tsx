"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import {
  ApiError,
  REVIEW_OUTCOME_LABELS,
  fetchApiJson,
  formatDateTimeGmt7,
  formatVnd,
  type ReviewDetailItem,
  type ReviewOutcome,
} from "../../lib/events-api";
import { StatusBadge } from "../public-catalogue";

type State =
  | { status: "loading" }
  | { status: "unauthenticated" }
  | { status: "forbidden" }
  | { status: "not-found" }
  | { status: "error"; message: string }
  | { status: "ready"; detail: ReviewDetailItem };

export default function ReviewDetail({ eventId }: { eventId: string }) {
  const [state, setState] = useState<State>({ status: "loading" });
  const [pendingAction, setPendingAction] = useState<ReviewOutcome | null>(null);
  const [reason, setReason] = useState("");
  const [reasonError, setReasonError] = useState("");
  const [submitError, setSubmitError] = useState("");
  const [submitMessage, setSubmitMessage] = useState("");
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [reloadCount, setReloadCount] = useState(0);

  useEffect(() => {
    const controller = new AbortController();

    async function run() {
      try {
        const detail = await fetchApiJson<ReviewDetailItem>(
          `/api/reviews/${encodeURIComponent(eventId)}`,
          { signal: controller.signal },
        );
        setState({ status: "ready", detail });
      } catch (error) {
        if (controller.signal.aborted) return;
        if (error instanceof ApiError) {
          if (error.status === 401) {
            setState({ status: "unauthenticated" });
            return;
          }
          if (error.status === 403) {
            setState({ status: "forbidden" });
            return;
          }
          if (error.status === 404) {
            setState({ status: "not-found" });
            return;
          }
        }
        setState({
          status: "error",
          message: "Không thể tải chi tiết đề xuất để duyệt. Vui lòng thử lại.",
        });
      }
    }

    void run();
    return () => controller.abort();
  }, [eventId, reloadCount]);

  function handleRetry() {
    setState({ status: "loading" });
    setReloadCount((n) => n + 1);
  }

  function startDecision(outcome: ReviewOutcome) {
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
      return;
    }
    setReasonError("");
    setPendingAction(outcome);
  }

  async function confirmDecision() {
    if (state.status !== "ready" || !state.detail.currentPendingRound || !pendingAction) {
      return;
    }
    if (isSubmitting) return;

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
      if (error instanceof ApiError) {
        if (error.fieldErrors.reason) {
          setReasonError(error.fieldErrors.reason);
        }
        setSubmitError(error.message);
      } else {
        setSubmitError("Không thể lưu quyết định duyệt. Vui lòng thử lại.");
      }
    } finally {
      setIsSubmitting(false);
    }
  }

  if (state.status === "loading") {
    return (
      <div className="panel">
        <p role="status">Đang tải chi tiết duyệt đề xuất…</p>
      </div>
    );
  }

  if (state.status === "unauthenticated") {
    return (
      <div className="panel stack">
        <p className="error-message" role="alert">
          Bạn cần đăng nhập để xem chi tiết duyệt.
        </p>
        <Link href="/me">Mở trang tài khoản</Link>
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

  return (
    <div className="stack">
      <Link href="/reviews">← Hàng đợi duyệt</Link>

      <div className="panel stack">
        <div className="toolbar">
          <div className="stack">
            <p className="muted-meta">
              {detail.club.name} · Đơn vị duyệt: {detail.approvalUnit.name}
            </p>
            <h1>{detail.title}</h1>
          </div>
          <StatusBadge status={detail.status} />
        </div>

        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img
          src={detail.poster}
          alt={`Poster ${detail.title}`}
          className="poster-preview"
        />
        <p>{detail.description}</p>

        <dl className="facts-grid">
          <div>
            <dt>Thời gian</dt>
            <dd>
              {formatDateTimeGmt7(detail.eventStart)} –{" "}
              {formatDateTimeGmt7(detail.eventEnd)} (GMT+7)
            </dd>
          </div>
          <div>
            <dt>Địa điểm</dt>
            <dd>{detail.location}</dd>
          </div>
          <div>
            <dt>Sức chứa</dt>
            <dd>{detail.capacity}</dd>
          </div>
        </dl>

        {submitMessage && (
          <p className="success-message" role="status">
            {submitMessage}
          </p>
        )}
        {submitError && (
          <p className="error-message" role="alert">
            {submitError}
          </p>
        )}

        {detail.currentPendingRound && !detail.canDecide && (
          <p className="error-message" role="alert">
            Bạn đồng thời là Người tổ chức của CLB gửi đề xuất nên không thể tự
            phê duyệt hoặc quyết định đề xuất này.
          </p>
        )}

        {detail.currentPendingRound && detail.canDecide && (
          <section className="stack decision-box" aria-label="Ra quyết định duyệt">
            <h2>Quyết định vòng {detail.currentPendingRound.roundNumber}</h2>
            <div className="field-group">
              <label htmlFor="review-reason">
                Lý do từ chối hoặc mô tả yêu cầu chỉnh sửa
              </label>
              <textarea
                id="review-reason"
                name="reason"
                rows={3}
                value={reason}
                onChange={(event) => {
                  setReason(event.target.value);
                  if (reasonError) setReasonError("");
                }}
              />
              {reasonError && (
                <p className="error-message" role="alert">
                  {reasonError}
                </p>
              )}
            </div>

            <div className="button-row">
              <button
                type="button"
                disabled={isSubmitting}
                onClick={() => startDecision("APPROVED")}
              >
                Phê duyệt
              </button>
              <button
                type="button"
                className="button-secondary"
                disabled={isSubmitting}
                onClick={() => startDecision("CHANGES_REQUESTED")}
              >
                Yêu cầu chỉnh sửa
              </button>
              <button
                type="button"
                className="button-danger"
                disabled={isSubmitting}
                onClick={() => startDecision("REJECTED")}
              >
                Từ chối
              </button>
            </div>

            {pendingAction && (
              <div
                className="confirm-box stack"
                role="dialog"
                aria-label="Xác nhận quyết định duyệt"
              >
                <p>
                  Xác nhận ghi quyết định{" "}
                  <strong>{REVIEW_OUTCOME_LABELS[pendingAction]}</strong> cho vòng{" "}
                  {detail.currentPendingRound.roundNumber}?
                </p>
                <div className="button-row">
                  <button
                    type="button"
                    disabled={isSubmitting}
                    onClick={() => void confirmDecision()}
                  >
                    {isSubmitting ? "Đang lưu…" : "Xác nhận quyết định"}
                  </button>
                  <button
                    type="button"
                    className="button-secondary"
                    disabled={isSubmitting}
                    onClick={() => setPendingAction(null)}
                  >
                    Hủy
                  </button>
                </div>
              </div>
            )}
          </section>
        )}
      </div>

      <section className="panel stack" aria-labelledby="review-tickets-heading">
        <h2 id="review-tickets-heading">Loại vé đã cấu hình</h2>
        {detail.ticketTypes.length === 0 ? (
          <p>Chưa cấu hình loại vé.</p>
        ) : (
          <div className="table-wrap">
            <table className="data-table">
              <thead>
                <tr>
                  <th>Tên loại vé</th>
                  <th>Giá</th>
                  <th>Số lượng</th>
                  <th>Giới hạn/tài khoản</th>
                  <th>Thời gian bán</th>
                </tr>
              </thead>
              <tbody>
                {detail.ticketTypes.map((tt) => (
                  <tr key={tt.id}>
                    <td>{tt.name}</td>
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

      <section className="panel stack" aria-labelledby="review-history-heading">
        <h2 id="review-history-heading">Lịch sử các vòng duyệt</h2>
        {detail.reviewRounds.length === 0 ? (
          <p>Chưa có vòng duyệt nào.</p>
        ) : (
          <div className="table-wrap">
            <table className="data-table">
              <thead>
                <tr>
                  <th>Vòng</th>
                  <th>Người gửi</th>
                  <th>Thời điểm gửi</th>
                  <th>Quyết định</th>
                  <th>Lý do / Mô tả</th>
                </tr>
              </thead>
              <tbody>
                {detail.reviewRounds.map((round) => (
                  <tr key={round.id}>
                    <td>{round.roundNumber}</td>
                    <td>{round.submittedBy.displayName}</td>
                    <td>{formatDateTimeGmt7(round.submittedAt)}</td>
                    <td>
                      {round.decision
                        ? REVIEW_OUTCOME_LABELS[round.decision.decision]
                        : "Đang chờ duyệt"}
                    </td>
                    <td>{round.decision?.reason ?? "—"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}
