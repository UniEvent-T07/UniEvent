"use client";

import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import { authHref, authReturnTarget } from "../../app/_unievent/auth-links";
import { useOptionalUniEvent } from "../../app/_unievent/shell";
import {
  ArrowLeft,
  Calendar,
  ExternalLink,
  Globe,
  MapPin,
  Pencil,
  Send,
  Ticket,
  UserCheck,
  Users,
} from "lucide-react";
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
import { EventStatusBadge, type NormalizedEventStatus } from "../ui";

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
  const uniEvent = useOptionalUniEvent();
  const canMutate = !uniEvent || uniEvent.sessionAuthority === "verified";
  const reportUnauthorizedRef = useRef(uniEvent?.reportUnauthorized);
  useEffect(() => {
    reportUnauthorizedRef.current = uniEvent?.reportUnauthorized;
  }, [uniEvent]);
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
            reportUnauthorizedRef.current?.();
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
    if (isMutating || !canMutate) return;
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
      if (error instanceof ApiError && error.status === 401) uniEvent?.reportUnauthorized();
      setConfirmSubmit(false);
      setActionError(
        formatApiErrorMessage(error, "Không thể gửi đề xuất. Vui lòng thử lại."),
      );
    } finally {
      setIsMutating(false);
    }
  }

  async function handlePublish() {
    if (isMutating || !canMutate) return;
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
      if (error instanceof ApiError && error.status === 401) uniEvent?.reportUnauthorized();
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
      <div className="ue-workspace-section stack">
        <div className="ue-page-header">
          <Link className="ue-breadcrumb-back" href="/proposals">
            <ArrowLeft size={16} aria-hidden="true" />
            Danh sách đề xuất
          </Link>
          <div className="ue-page-header-row">
            <div className="ue-page-header-copy">
              <span className="ue-eyebrow">
                {proposal.club.name} · Đơn vị duyệt: {proposal.approvalUnit.name}
              </span>
              <h1 ref={headingRef} tabIndex={-1} className="ue-page-title">
                {proposal.title}
              </h1>
            </div>
            <div className="ue-page-actions">
              <StatusBadge status={proposal.status} />
            </div>
          </div>
        </div>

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

        <div className="ue-action-bar">
          <div className="ue-action-bar-copy">
            <strong>Thao tác đề xuất</strong>
            <span>
              {canEdit
                ? "Chỉnh sửa nội dung hoặc gửi đề xuất tới đơn vị duyệt."
                : proposal.status === "APPROVED"
                  ? "Sự kiện đã được duyệt — công bố khi đã cấu hình ít nhất 1 loại vé hợp lệ."
                  : proposal.status === "PUBLISHED"
                    ? "Sự kiện đang hiển thị trên danh mục công khai."
                    : proposal.status === "REJECTED"
                      ? "Đề xuất đã bị từ chối và kết thúc quy trình duyệt. Tạo đề xuất mới nếu cần tổ chức lại."
                      : "Đề xuất đang chờ đơn vị duyệt xem xét."}
            </span>
          </div>
          <div className="button-row">
            {canEdit && (
              <Link
                className="button secondary"
                href={`/proposals/${proposal.id}/edit`}
              >
                <Pencil size={15} aria-hidden="true" />
                Chỉnh sửa đề xuất
              </Link>
            )}
            {canEdit && (
              <button
                ref={submitTriggerRef}
                type="button"
                disabled={isMutating || !canMutate}
                onClick={() => setConfirmSubmit(true)}
              >
                <Send size={15} aria-hidden="true" />
                {isResubmit ? "Gửi lại duyệt" : "Gửi duyệt"}
              </button>
            )}
            {proposal.status === "APPROVED" && (
              <button
                type="button"
                disabled={isMutating || !canMutate}
                onClick={() => void handlePublish()}
              >
                <Globe size={15} aria-hidden="true" />
                {isMutating ? "Đang công bố…" : "Công bố sự kiện"}
              </button>
            )}
            {publicUrl && (
              <Link className="button" href={publicUrl}>
                <ExternalLink size={15} aria-hidden="true" />
                Xem trang công khai
              </Link>
            )}
          </div>
        </div>

        <section className="ue-detail-overview-grid" aria-label="Tổng quan đề xuất">
          <div className="ue-detail-overview-poster">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={proposal.poster} alt={`Poster ${proposal.title}`} />
          </div>
          <div className="stack">
            <p className="ue-detail-desc">{proposal.description}</p>
            <dl className="ue-info-list">
              <div className="ue-info-item">
                <dt className="ue-info-term">
                  <span className="ue-info-icon" aria-hidden="true">
                    <Calendar size={17} />
                  </span>
                  <span>Thời gian (GMT+7)</span>
                </dt>
                <dd className="ue-info-value">
                  {formatDateTimeGmt7(proposal.eventStart)} –{" "}
                  {formatDateTimeGmt7(proposal.eventEnd)}
                </dd>
              </div>
              <div className="ue-info-item">
                <dt className="ue-info-term">
                  <span className="ue-info-icon" aria-hidden="true">
                    <MapPin size={17} />
                  </span>
                  <span>Địa điểm</span>
                </dt>
                <dd className="ue-info-value">{proposal.location}</dd>
              </div>
              <div className="ue-info-item">
                <dt className="ue-info-term">
                  <span className="ue-info-icon" aria-hidden="true">
                    <Users size={17} />
                  </span>
                  <span>Sức chứa &amp; Người tạo</span>
                </dt>
                <dd className="ue-info-value">
                  {proposal.capacity} chỗ ·{" "}
                  {proposal.createdBy?.displayName ?? "Hệ thống"} (
                  {formatDateTimeGmt7(proposal.createdAt)})
                </dd>
              </div>
            </dl>
          </div>
        </section>

        <section className="panel stack" aria-labelledby="proposal-tickets-heading">
          <div className="ue-subhead-row">
            <h2 id="proposal-tickets-heading" className="ue-subhead-title">
              Cấu hình loại vé &amp; Nhân sự
            </h2>
            <div className="button-row">
              <Link
                className="button secondary"
                href={`/organiser/events/${encodeURIComponent(proposal.id)}/ticket-types`}
              >
                <Ticket size={15} aria-hidden="true" />
                Quản lý loại vé
              </Link>
              <Link
                className="button secondary"
                href={`/organiser/events/${encodeURIComponent(proposal.id)}/checkers`}
              >
                <UserCheck size={15} aria-hidden="true" />
                Phân công soát vé
              </Link>
            </div>
          </div>
          {proposal.ticketTypes.length === 0 ? (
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
                    <th>Loại vé</th>
                    <th>Giá</th>
                    <th>Số lượng</th>
                    <th>Giới hạn/tài khoản</th>
                    <th>Thời gian bán (GMT+7)</th>
                  </tr>
                </thead>
                <tbody>
                  {proposal.ticketTypes.map((tt) => (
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

        <section className="stack" aria-labelledby="proposal-history-heading">
          <div className="ue-section-title-row">
            <h2 id="proposal-history-heading" className="ue-subhead-title">
              Lịch sử vòng duyệt
            </h2>
            <span className="ue-count-pill">{proposal.reviewRounds.length} vòng</span>
          </div>
          {proposal.reviewRounds.length === 0 ? (
            <div className="panel">
              <p className="muted-meta">Đề xuất chưa có vòng duyệt nào.</p>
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
                aria-label="Bảng cuộn ngang lịch sử vòng duyệt"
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
                    {proposal.reviewRounds.map((round) => {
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
