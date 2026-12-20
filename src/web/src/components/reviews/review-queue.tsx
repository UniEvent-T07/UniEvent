"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { authHref, authReturnTarget } from "../../app/_unievent/auth-links";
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
            className="button-link"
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
        <Link href="/me">Xem quyền hiện tại</Link>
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

  const filtered = selectedUnit
    ? state.queue.filter((item) => item.approvalUnit.id === selectedUnit)
    : state.queue;

  return (
    <div className="stack">
      <div className="toolbar">
        <div className="field-inline">
          <label htmlFor="review-unit-filter">Đơn vị duyệt</label>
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
        <Link className="button-link" href="/reviews/history">
          Lịch sử quyết định
        </Link>
      </div>

      {filtered.length === 0 ? (
        <div className="panel empty-state">
          <h2>Chưa có đề xuất chờ duyệt</h2>
          <p>Hiện không có đề xuất nào đang chờ quyết định ở đơn vị này.</p>
        </div>
      ) : (
        <div
          className="panel table-wrap"
          tabIndex={0}
          role="region"
          aria-label="Hàng đợi đề xuất chờ duyệt"
        >
          <table className="data-table">
            <thead>
              <tr>
                <th>Sự kiện</th>
                <th>CLB gửi</th>
                <th>Đơn vị duyệt</th>
                <th>Vòng</th>
                <th>Thời điểm gửi</th>
              </tr>
            </thead>
            <tbody>
              {filtered.map((item) => (
                <tr key={item.eventId}>
                  <td>
                    <Link href={`/reviews/${item.eventId}`}>{item.title}</Link>
                  </td>
                  <td>{item.club.name}</td>
                  <td>{item.approvalUnit.name}</td>
                  <td>{item.currentRound.roundNumber}</td>
                  <td>{formatDateTimeGmt7(item.currentRound.submittedAt)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
