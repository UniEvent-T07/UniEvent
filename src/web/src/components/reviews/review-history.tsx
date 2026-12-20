"use client";

import Link from "next/link";
import { useEffect, useState, type FormEvent } from "react";
import { authHref, authReturnTarget } from "../../app/_unievent/auth-links";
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
    <div className="stack">
      {!hideSearchForm && (
        <form className="panel toolbar" onSubmit={handleSearch}>
          <div className="field-inline">
            <label htmlFor="history-search-title">Tìm theo tên sự kiện</label>
            <input
              id="history-search-title"
              name="q"
              type="search"
              value={queryInput}
              onChange={(event) => setQueryInput(event.target.value)}
              placeholder="Nhập tiêu đề sự kiện…"
            />
          </div>
          <button type="submit">Tìm kiếm</button>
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
              className="button-link"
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
          <Link href="/me">Xem quyền hiện tại</Link>
        </div>
      )}

      {state.status === "error" && (
        <div className="panel stack">
          <p className="error-message" role="alert">
            {state.message}
          </p>
          <button type="button" onClick={handleRetry}>
            Thử lại
          </button>
        </div>
      )}

      {state.status === "ready" && state.items.length === 0 && (
        <div className="panel empty-state">
          <h2>Không tìm thấy quyết định phù hợp</h2>
          <p>
            {activeQuery.trim()
              ? "Không có quyết định nào khớp tiêu đề sự kiện trong đơn vị của bạn."
              : "Chưa có quyết định nào được ghi nhận trong đơn vị của bạn."}
          </p>
        </div>
      )}

      {state.status === "ready" && state.items.length > 0 && (
        <div
          className="panel table-wrap"
          tabIndex={0}
          role="region"
          aria-label="Lịch sử quyết định duyệt"
        >
          <table className="data-table">
            <thead>
              <tr>
                <th>Sự kiện</th>
                <th>Vòng</th>
                <th>Đơn vị</th>
                <th>Quyết định</th>
                <th>Lý do / Mô tả</th>
                <th>Thời điểm</th>
              </tr>
            </thead>
            <tbody>
              {state.items.map((item) => (
                <tr key={item.id}>
                  <td>
                    <Link href={`/reviews/${item.eventId}`}>
                      {item.eventTitle}
                    </Link>
                  </td>
                  <td>{item.roundNumber}</td>
                  <td>{item.approvalUnit.name}</td>
                  <td>{REVIEW_OUTCOME_LABELS[item.decision]}</td>
                  <td>{item.reason ?? "—"}</td>
                  <td>{formatDateTimeGmt7(item.decidedAt)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
