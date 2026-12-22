"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { ArrowRight, Calendar, History as HistoryIcon } from "lucide-react";
import { authHref, authReturnTarget } from "../../app/_unievent/auth-links";
import { useOptionalUniEvent } from "../../app/_unievent/shell";
import { EmptyState, ErrorState, EventStatusBadge } from "../ui";
import {
  ApiError,
  fetchApiJson,
  formatDateTimeGmt7,
  type OrganisationSummary,
  type ReviewQueueItem,
} from "../../lib/events-api";

type State =
  | { status: "loading" }
  | { status: "unauthenticated" }
  | { status: "forbidden" }
  | { status: "error"; message: string }
  | {
      status: "ready";
      units: OrganisationSummary[];
      queue: ReviewQueueItem[];
    };

export default function ReviewQueue() {
  const uniEvent = useOptionalUniEvent();
  const reportUnauthorizedRef = useRef(uniEvent?.reportUnauthorized);
  useEffect(() => {
    reportUnauthorizedRef.current = uniEvent?.reportUnauthorized;
  }, [uniEvent]);
  const [state, setState] = useState<State>({ status: "loading" });
  const [selectedUnit, setSelectedUnit] = useState("");
  const [reloadCount, setReloadCount] = useState(0);

  useEffect(() => {
    const controller = new AbortController();

    async function run() {
      try {
        const [units, queue] = await Promise.all([
          fetchApiJson<OrganisationSummary[]>("/api/reviews/units", {
            signal: controller.signal,
          }),
          fetchApiJson<ReviewQueueItem[]>("/api/reviews/queue", {
            signal: controller.signal,
          }),
        ]);
        setState({ status: "ready", units, queue });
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
        }
        setState({
          status: "error",
          message: "Không thể tải hàng đợi duyệt đề xuất. Vui lòng thử lại.",
        });
      }
    }

    void run();
    return () => controller.abort();
  }, [reloadCount]);

  function handleRetry() {
    setState({ status: "loading" });
    setReloadCount((n) => n + 1);
  }

  if (state.status === "loading") {
    return (
      <div className="panel">
        <p role="status">Đang tải hàng đợi duyệt…</p>
      </div>
    );
  }

  if (state.status === "unauthenticated") {
    return (
      <div className="panel stack">
        <p className="error-message" role="alert">
          Bạn cần đăng nhập để truy cập hàng đợi duyệt.
        </p>
        <div>
          <Link
            className="button"
            href={authHref("/login", authReturnTarget("/reviews"))}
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
          Bạn không có quyền Người duyệt.
        </p>
        <div>
          <Link className="button secondary" href="/me">
            Xem quyền hiện tại
          </Link>
        </div>
      </div>
    );
  }

  if (state.status === "error") {
    return (
      <ErrorState
        title="Không thể tải hàng đợi duyệt"
        message={state.message}
        onRetry={handleRetry}
      />
    );
  }

  const filtered = selectedUnit
    ? state.queue.filter((item) => item.approvalUnit.id === selectedUnit)
    : state.queue;

  return (
    <div className="ue-workspace-section">
      <div className="ue-filter-surface">
        <div className="ue-filter-row" style={{ justifyContent: "space-between" }}>
          <div className="ue-select-field">
            <label className="ue-field-label" htmlFor="review-unit-filter">
              Đơn vị duyệt
            </label>
            <select
              id="review-unit-filter"
              value={selectedUnit}
              onChange={(event) => setSelectedUnit(event.target.value)}
            >
              <option value="">Tất cả đơn vị được phân công</option>
              {state.units.map((unit) => (
                <option key={unit.id} value={unit.id}>
                  {unit.name}
                </option>
              ))}
            </select>
          </div>
          <Link className="button secondary" href="/reviews/history">
            <HistoryIcon size={16} aria-hidden="true" />
            Lịch sử quyết định
          </Link>
        </div>
      </div>

      {filtered.length === 0 ? (
        <EmptyState
          title="Chưa có đề xuất chờ duyệt"
          description="Hiện không có đề xuất nào đang chờ quyết định ở đơn vị này."
        />
      ) : (
        <div
          className="ue-table-card"
          tabIndex={0}
          role="region"
          aria-label="Hàng đợi đề xuất chờ duyệt"
        >
          <table className="ue-proposal-table">
            <thead>
              <tr>
                <th scope="col">Sự kiện</th>
                <th scope="col">Đơn vị</th>
                <th scope="col">Thời điểm gửi (GMT+7)</th>
                <th scope="col">Trạng thái</th>
                <th scope="col" className="ue-col-action">
                  Thao tác
                </th>
              </tr>
            </thead>
            <tbody>
              {filtered.map((item) => (
                <tr key={item.eventId} className="ue-proposal-row">
                  <td className="ue-cell-title">
                    <Link
                      className="ue-row-title-link"
                      href={`/reviews/${item.eventId}`}
                    >
                      {item.title}
                    </Link>
                    <span className="ue-row-sub">
                      Vòng {item.currentRound.roundNumber} · {item.club.name}
                    </span>
                  </td>
                  <td className="ue-cell-meta" data-label="Đơn vị duyệt">
                    <div className="ue-org-cell">
                      <strong>{item.approvalUnit.name}</strong>
                      <span className="ue-row-sub">{item.club.name}</span>
                    </div>
                  </td>
                  <td className="ue-cell-date">
                    <span className="ue-inline-date">
                      <Calendar size={14} aria-hidden="true" />
                      {formatDateTimeGmt7(item.currentRound.submittedAt)}
                    </span>
                  </td>
                  <td className="ue-cell-status">
                    <EventStatusBadge status="SUBMITTED" />
                  </td>
                  <td className="ue-cell-actions">
                    <div className="ue-row-actions">
                      <Link
                        className="ue-row-action-link"
                        href={`/reviews/${item.eventId}`}
                      >
                        Xem &amp; duyệt
                        <ArrowRight size={14} aria-hidden="true" />
                      </Link>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
