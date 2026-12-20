"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { authHref, authReturnTarget } from "../../app/_unievent/auth-links";
import {
  ApiError,
  fetchApiJson,
  formatDateTimeGmt7,
  type OrganiserClub,
  type ProposalItem,
} from "../../lib/events-api";
import { StatusBadge } from "../public-catalogue";

type State =
  | { status: "loading" }
  | { status: "unauthenticated" }
  | { status: "forbidden" }
  | { status: "error"; message: string }
  | { status: "ready"; clubs: OrganiserClub[]; proposals: ProposalItem[] };

export default function ProposalList() {
  const [state, setState] = useState<State>({ status: "loading" });
  const [selectedClub, setSelectedClub] = useState<string>("");
  const [reloadCount, setReloadCount] = useState(0);

  useEffect(() => {
    const controller = new AbortController();

    async function run() {
      try {
        const [clubs, proposals] = await Promise.all([
          fetchApiJson<OrganiserClub[]>("/api/proposals/clubs", {
            signal: controller.signal,
          }),
          fetchApiJson<ProposalItem[]>("/api/proposals", {
            signal: controller.signal,
          }),
        ]);
        setState({ status: "ready", clubs, proposals });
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
          message: "Không thể tải danh sách đề xuất. Vui lòng thử lại.",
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
        <p role="status">Đang tải danh sách đề xuất…</p>
      </div>
    );
  }

  if (state.status === "unauthenticated") {
    return (
      <div className="panel stack">
        <p className="error-message" role="alert">
          Bạn cần đăng nhập để quản lý đề xuất sự kiện.
        </p>
        <div>
          <Link
            className="button-link"
            href={authHref("/login", authReturnTarget("/proposals"))}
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
          Bạn không có quyền Người tổ chức để xem đề xuất.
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

  const filtered = selectedClub
    ? state.proposals.filter((item) => item.clubId === selectedClub)
    : state.proposals;

  return (
    <div className="stack">
      <div className="toolbar">
        <div className="field-inline">
          <label htmlFor="proposal-club-filter">Lọc theo CLB</label>
          <select
            id="proposal-club-filter"
            value={selectedClub}
            onChange={(event) => setSelectedClub(event.target.value)}
          >
            <option value="">Tất cả CLB được phân công</option>
            {state.clubs.map((club) => (
              <option key={club.id} value={club.id}>
                {club.name}
              </option>
            ))}
          </select>
        </div>
        <Link className="button-link" href="/proposals/new">
          Tạo đề xuất mới
        </Link>
      </div>

      {filtered.length === 0 ? (
        <div className="panel empty-state">
          <h2>Chưa có đề xuất nào</h2>
          <p>Bấm Tạo đề xuất mới để khởi tạo bản nháp sự kiện.</p>
        </div>
      ) : (
        <div
          className="panel table-wrap"
          tabIndex={0}
          role="region"
          aria-label="Danh sách đề xuất sự kiện"
        >
          <table className="data-table">
            <thead>
              <tr>
                <th>Tiêu đề</th>
                <th>CLB</th>
                <th>Đơn vị duyệt</th>
                <th>Bắt đầu</th>
                <th>Trạng thái</th>
              </tr>
            </thead>
            <tbody>
              {filtered.map((proposal) => (
                <tr key={proposal.id}>
                  <td>
                    <Link href={`/proposals/${proposal.id}`}>
                      {proposal.title}
                    </Link>
                  </td>
                  <td>{proposal.club.name}</td>
                  <td>{proposal.approvalUnit.name}</td>
                  <td>{formatDateTimeGmt7(proposal.eventStart)}</td>
                  <td>
                    <StatusBadge status={proposal.status} />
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
