"use client";

import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import { authHref, authReturnTarget } from "../../app/_unievent/auth-links";
import {
  ApiError,
  REVIEW_OUTCOME_LABELS,
  fetchApiJson,
  formatDateTimeGmt7,
  formatVnd,
  localizeEventApiError,
  type ProposalItem,
  type PublishResult,
} from "../../lib/events-api";
import ConfirmModal from "../confirm-modal";
import { StatusBadge } from "../public-catalogue";

type State =
  | { status: "loading" }
  | { status: "unauthenticated" }
  | { status: "forbidden" }
  | { status: "not-found" }
  | { status: "error"; message: string }
  | { status: "ready"; proposal: ProposalItem };

function formatApiErrorMessage(error: unknown, fallback: string): string {
  if (!(error instanceof ApiError)) {
    return fallback;
  }
  const fieldDetails = Object.values(error.fieldErrors).filter(
    (msg) => typeof msg === "string" && msg.trim().length > 0,
  );
  if (fieldDetails.length > 0) {
    return fieldDetails.join(" ");
  }
  return localizeEventApiError(error, fallback);
}

export default function ProposalDetail({ eventId }: { eventId: string }) {
  const [state, setState] = useState<State>({ status: "loading" });
  const [confirmSubmit, setConfirmSubmit] = useState(false);
  const [isMutating, setIsMutating] = useState(false);
  const [actionMessage, setActionMessage] = useState("");
  const [actionError, setActionError] = useState("");
  const [publicUrl, setPublicUrl] = useState<string | null>(null);
  const [reloadCount, setReloadCount] = useState(0);
  const submitTriggerRef = useRef<HTMLButtonElement | null>(null);
  const headingRef = useRef<HTMLHeadingElement | null>(null);
  const statusBannerRef = useRef<HTMLParagraphElement | null>(null);

  const handleCloseSubmitModal = useCallback(() => {
    setConfirmSubmit(false);
  }, []);

  useEffect(() => {
    const controller = new AbortController();

    async function run() {
      try {
        const proposal = await fetchApiJson<ProposalItem>(
          `/api/proposals/${encodeURIComponent(eventId)}`,
          { signal: controller.signal },
        );
        setState({ status: "ready", proposal });
        setPublicUrl(
          proposal.status === "PUBLISHED" ? `/events/${proposal.id}` : null,
        );
      } catch (error) {
        if (controller.signal.aborted) return;
        setPublicUrl(null);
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
          message: "Không thể tải chi tiết và lịch sử đề xuất.",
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

  async function handleConfirmSubmit() {
    if (isMutating) return;
    setIsMutating(true);
    setActionError("");
    setActionMessage("");
    try {
      const updated = await fetchApiJson<ProposalItem>(
        `/api/proposals/${encodeURIComponent(eventId)}/submit`,
        { method: "POST" },
      );
      setState({ status: "ready", proposal: updated });
      setConfirmSubmit(false);
      setActionMessage("Đã gửi đề xuất tới đơn vị duyệt.");
    } catch (error) {
      setConfirmSubmit(false);
      setActionError(
        formatApiErrorMessage(error, "Không thể gửi đề xuất. Vui lòng thử lại."),
      );
    } finally {
      setIsMutating(false);
    }
  }

  async function handlePublish() {
    if (isMutating) return;
    setIsMutating(true);
    setActionError("");
    setActionMessage("");
    try {
      const result = await fetchApiJson<PublishResult>(
        `/api/proposals/${encodeURIComponent(eventId)}/publish`,
        { method: "POST" },
      );
      setState({ status: "ready", proposal: result.event });
      setPublicUrl(result.publicUrl);
      setActionMessage(
        result.alreadyPublished
          ? "Sự kiện đã được công bố trước đó."
          : "Đã công bố sự kiện lên danh mục công khai.",
      );
    } catch (error) {
      setActionError(
        formatApiErrorMessage(
          error,
          "Không thể công bố sự kiện. Vui lòng thử lại.",
        ),
      );
    } finally {
      setIsMutating(false);
    }
  }

  if (state.status === "loading") {
    return (
      <div className="panel">
        <p role="status">Đang tải chi tiết đề xuất…</p>
      </div>
    );
  }

  if (state.status === "unauthenticated") {
    return (
      <div className="panel stack">
        <p className="error-message" role="alert">
          Bạn cần đăng nhập để xem đề xuất.
        </p>
        <div>
          <Link
            className="button-link"
            href={authHref(
              "/login",
              authReturnTarget(`/proposals/${encodeURIComponent(eventId)}`),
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
          Bạn không có quyền truy cập đề xuất này.
        </p>
        <Link href="/proposals">Quay lại danh sách đề xuất</Link>
      </div>
    );
  }

  if (state.status === "not-found") {
    return (
      <div className="panel stack">
        <p className="error-message" role="alert">
          Không tìm thấy đề xuất.
        </p>
        <Link href="/proposals">Quay lại danh sách đề xuất</Link>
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

  const { proposal } = state;
  const canEdit =
    proposal.status === "DRAFT" || proposal.status === "CHANGES_REQUESTED";
  const isResubmit = proposal.status === "CHANGES_REQUESTED";

  return (
    <>
      <div className="stack">
        <Link className="back-link" href="/proposals">← Danh sách đề xuất</Link>

        <div className="panel stack">
          <div className="toolbar">
            <div className="stack">
              <p className="muted-meta">
                {proposal.club.name} · Đơn vị duyệt: {proposal.approvalUnit.name}
              </p>
              <h1 ref={headingRef} tabIndex={-1}>
                {proposal.title}
              </h1>
            </div>
            <StatusBadge status={proposal.status} />
          </div>

        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img
          src={proposal.poster}
          alt={`Poster ${proposal.title}`}
          className="poster-preview"
        />

        <p>{proposal.description}</p>

        <dl className="facts-grid">
          <div>
            <dt>Thời gian</dt>
            <dd>
              {formatDateTimeGmt7(proposal.eventStart)} –{" "}
              {formatDateTimeGmt7(proposal.eventEnd)} (GMT+7)
            </dd>
          </div>
          <div>
            <dt>Địa điểm</dt>
            <dd>{proposal.location}</dd>
          </div>
          <div>
            <dt>Sức chứa</dt>
            <dd>{proposal.capacity}</dd>
          </div>
          <div>
            <dt>Người tạo</dt>
            <dd>
              {proposal.createdBy?.displayName ?? "Hệ thống"} ·{" "}
              {formatDateTimeGmt7(proposal.createdAt)}
            </dd>
          </div>
        </dl>

        {actionMessage && (
          <p
            ref={statusBannerRef}
            tabIndex={-1}
            className="success-message"
            role="status"
          >
            {actionMessage}
          </p>
        )}
        {actionError && (
          <p className="error-message" role="alert">
            {actionError}
          </p>
        )}

        <div className="button-row">
          {canEdit && (
            <button
              ref={submitTriggerRef}
              type="button"
              disabled={isMutating}
              onClick={() => setConfirmSubmit(true)}
            >
              {isResubmit ? "Gửi lại duyệt" : "Gửi duyệt"}
            </button>
          )}
          {canEdit && (
            <Link
              className="button-link button-secondary"
              href={`/proposals/${proposal.id}/edit`}
            >
              Chỉnh sửa đề xuất
            </Link>
          )}
          {proposal.status === "APPROVED" && (
            <button
              type="button"
              disabled={isMutating}
              onClick={() => void handlePublish()}
            >
              {isMutating ? "Đang công bố…" : "Công bố sự kiện"}
            </button>
          )}
          {publicUrl && (
            <Link className="button-link" href={publicUrl}>
              Xem trang công khai
            </Link>
          )}
        </div>
      </div>

      <section className="panel stack" aria-labelledby="proposal-tickets-heading">
        <div className="toolbar">
          <h2 id="proposal-tickets-heading">Cấu hình loại vé</h2>
          <div className="button-row">
            <Link
              className="button-link button-secondary"
              href={`/organiser/events/${encodeURIComponent(proposal.id)}/ticket-types`}
            >
              Quản lý loại vé
            </Link>
            <Link
              className="button-link button-secondary"
              href={`/organiser/events/${encodeURIComponent(proposal.id)}/checkers`}
            >
              Phân công soát vé
            </Link>
          </div>
        </div>
        {proposal.ticketTypes.length === 0 ? (
          <p>Chưa cấu hình loại vé.</p>
        ) : (
          <div
            className="table-wrap"
            tabIndex={0}
            role="region"
            aria-label="Danh sách loại vé đã cấu hình"
          >
            <table className="data-table">
              <thead>
                <tr>
                  <th>Loại vé</th>
                  <th>Giá</th>
                  <th>Số lượng</th>
                  <th>Giới hạn/tài khoản</th>
                  <th>Thời gian bán</th>
                </tr>
              </thead>
              <tbody>
                {proposal.ticketTypes.map((tt) => (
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

      <section className="panel stack" aria-labelledby="proposal-history-heading">
        <h2 id="proposal-history-heading">Lịch sử vòng duyệt</h2>
        {proposal.reviewRounds.length === 0 ? (
          <p>Đề xuất chưa có vòng duyệt nào.</p>
        ) : (
          <div
            className="table-wrap"
            tabIndex={0}
            role="region"
            aria-label="Lịch sử vòng duyệt đề xuất"
          >
            <table className="data-table">
              <thead>
                <tr>
                  <th>Vòng</th>
                  <th>Đơn vị duyệt</th>
                  <th>Người gửi</th>
                  <th>Thời điểm gửi</th>
                  <th>Quyết định</th>
                  <th>Thời điểm quyết định</th>
                  <th>Lý do / Mô tả</th>
                </tr>
              </thead>
              <tbody>
                {proposal.reviewRounds.map((round) => (
                  <tr key={round.id}>
                    <td>{round.roundNumber}</td>
                    <td>{round.approvalUnit.name}</td>
                    <td>{round.submittedBy.displayName}</td>
                    <td>{formatDateTimeGmt7(round.submittedAt)}</td>
                    <td>
                      {round.decision
                        ? REVIEW_OUTCOME_LABELS[round.decision.decision]
                        : "Đang chờ duyệt"}
                    </td>
                    <td>
                      {round.decision
                        ? formatDateTimeGmt7(round.decision.decidedAt)
                        : "—"}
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

      <ConfirmModal
        open={confirmSubmit}
        titleId="confirm-submit-title"
        descId="confirm-submit-desc"
        title="Xác nhận gửi đề xuất"
        description={
          <>
            Đề xuất sẽ được gửi tới đơn vị duyệt{" "}
            <strong>{proposal.approvalUnit.name}</strong>. Tiếp tục?
          </>
        }
        confirmLabel="Xác nhận gửi"
        busyLabel="Đang gửi…"
        isBusy={isMutating}
        onConfirm={() => void handleConfirmSubmit()}
        onCancel={handleCloseSubmitModal}
        returnFocusRef={submitTriggerRef}
        fallbackFocusRef={statusBannerRef}
        secondaryFallbackFocusRef={headingRef}
      />
    </>
  );
}
