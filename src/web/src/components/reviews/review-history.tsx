"use client";

import Link from "next/link";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { ArrowRight, Calendar, Search } from "lucide-react";
import { authHref, authReturnTarget } from "../../app/_unievent/auth-links";
import { useOptionalUniEvent } from "../../app/_unievent/shell";
import { EmptyState, ErrorState, EventStatusBadge } from "../ui";
import {
  ApiError,
  REVIEW_OUTCOME_LABELS,
  fetchApiJson,
  formatDateTimeGmt7,
  type ReviewHistorySearchItem,
} from "../../lib/events-api";

type State =
  | { status: "loading" }
  | { status: "unauthenticated" }
  | { status: "forbidden" }
  | { status: "error"; message: string }
  | { status: "ready"; items: ReviewHistorySearchItem[] };

export default function ReviewHistory() {
  const uniEvent = useOptionalUniEvent();
  const reportUnauthorizedRef = useRef(uniEvent?.reportUnauthorized);
  useEffect(() => {
    reportUnauthorizedRef.current = uniEvent?.reportUnauthorized;
  }, [uniEvent]);
  const [queryInput, setQueryInput] = useState("");
  const [activeQuery, setActiveQuery] = useState("");
  const [reloadCount, setReloadCount] = useState(0);
  const [state, setState] = useState<State>({ status: "loading" });

  useEffect(() => {
    const controller = new AbortController();

    async function run() {
      try {
        const searchParams = new URLSearchParams();
        if (activeQuery.trim().length > 0) {
          searchParams.set("q", activeQuery.trim());
        }
        const queryString = searchParams.toString();
        const url = queryString
          ? `/api/reviews/history?${queryString}`
          : "/api/reviews/history";
        const items = await fetchApiJson<ReviewHistorySearchItem[]>(url, {
          signal: controller.signal,
        });
        setState({ status: "ready", items });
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
          message: "Không thể tải lịch sử duyệt đề xuất. Vui lòng thử lại.",
        });
      }
    }

    void run();
    return () => controller.abort();
  }, [activeQuery, reloadCount]);

  function handleSearch(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setState({ status: "loading" });
    setActiveQuery(queryInput);
    setReloadCount((n) => n + 1);
  }

  function handleRetry() {
    setState({ status: "loading" });
    setReloadCount((n) => n + 1);
  }

  const hideSearchForm =
    state.status === "unauthenticated" || state.status === "forbidden";

  return (
    <div className="ue-workspace-section">
      {!hideSearchForm && (
        <form className="ue-filter-surface" onSubmit={handleSearch}>
          <div className="ue-filter-row">
            <div className="ue-search-field">
              <label className="ue-field-label" htmlFor="history-search-title">
                Tìm theo tên sự kiện
              </label>
              <div className="ue-search-input-wrap">
                <Search size={16} className="ue-search-icon" aria-hidden="true" />
                <input
                  id="history-search-title"
                  className="ue-search-input"
                  name="q"
                  type="search"
                  value={queryInput}
                  onChange={(event) => setQueryInput(event.target.value)}
                  placeholder="Nhập tiêu đề sự kiện…"
                />
              </div>
            </div>
            <button type="submit">Tìm kiếm</button>
          </div>
        </form>
      )}

      {state.status === "loading" && (
        <div className="panel">
          <p role="status">Đang tải lịch sử quyết định…</p>
        </div>
      )}

      {state.status === "unauthenticated" && (
        <div className="panel stack">
          <p className="error-message" role="alert">
            Bạn cần đăng nhập để xem lịch sử duyệt.
          </p>
          <div>
            <Link
              className="button"
              href={authHref("/login", authReturnTarget("/reviews/history"))}
            >
              Đăng nhập
            </Link>
          </div>
        </div>
      )}

      {state.status === "forbidden" && (
        <div className="panel stack">
          <p className="error-message" role="alert">
            Bạn không có quyền Người duyệt để xem lịch sử.
          </p>
          <div>
            <Link className="button secondary" href="/me">
              Xem quyền hiện tại
            </Link>
          </div>
        </div>
      )}

      {state.status === "error" && (
        <ErrorState
          title="Không thể tải lịch sử duyệt"
          message={state.message}
          onRetry={handleRetry}
        />
      )}

      {state.status === "ready" && state.items.length === 0 && (
        <EmptyState
          title="Không tìm thấy quyết định phù hợp"
          description={
            activeQuery.trim()
              ? "Không có quyết định nào khớp tiêu đề sự kiện trong đơn vị của bạn."
              : "Chưa có quyết định nào được ghi nhận trong đơn vị của bạn."
          }
        />
      )}

      {state.status === "ready" && state.items.length > 0 && (
        <div
          className="ue-table-card"
          tabIndex={0}
          role="region"
          aria-label="Lịch sử quyết định duyệt"
        >
          <table className="ue-proposal-table">
            <thead>
              <tr>
                <th scope="col">Sự kiện</th>
                <th scope="col">Đơn vị</th>
                <th scope="col">Thời điểm (GMT+7)</th>
                <th scope="col">Quyết định</th>
                <th scope="col" className="ue-col-action">
                  Thao tác
                </th>
              </tr>
            </thead>
            <tbody>
              {state.items.map((item) => (
                <tr key={item.id} className="ue-proposal-row">
                  <td className="ue-cell-title">
                    <Link
                      className="ue-row-title-link"
                      href={`/reviews/${item.eventId}`}
                    >
                      {item.eventTitle}
                    </Link>
                    <span className="ue-row-sub">
                      Vòng {item.roundNumber}
                      {item.reason && (
                        <>
                          {" · "}
                          <span>{item.reason}</span>
                        </>
                      )}
                    </span>
                  </td>
                  <td className="ue-cell-meta" data-label="Đơn vị">
                    {item.approvalUnit.name}
                  </td>
                  <td className="ue-cell-date">
                    <span className="ue-inline-date">
                      <Calendar size={14} aria-hidden="true" />
                      {formatDateTimeGmt7(item.decidedAt)}
                    </span>
                  </td>
                  <td className="ue-cell-status">
                    <EventStatusBadge
                      status={item.decision}
                      label={REVIEW_OUTCOME_LABELS[item.decision]}
                    />
                  </td>
                  <td className="ue-cell-actions">
                    <div className="ue-row-actions">
                      <Link
                        className="ue-row-action-link"
                        href={`/reviews/${item.eventId}`}
                      >
                        Chi tiết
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
