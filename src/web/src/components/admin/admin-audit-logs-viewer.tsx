"use client";

import AdministratorNav from "./administrator-nav";

import Link from "next/link";
import { useEffect, useState } from "react";
import { scopeLabels } from "../../app/role-assignment";
import {
  fetchAdministratorAuditLogs,
  type AdministratorAuditLogsResponse,
} from "../../lib/admin-api";
import { ApiError, formatDateTimeGmt7 } from "../../lib/events-api";

type ViewState =
  | { status: "loading" }
  | { status: "unauthenticated" }
  | { status: "forbidden" }
  | { status: "error"; message: string; outOfRange?: boolean }
  | { status: "ready"; data: AdministratorAuditLogsResponse };

const DEFAULT_PAGE_SIZE = 20;

export default function AdministratorAuditLogsViewer() {
  const [page, setPage] = useState(1);
  const [reloadCount, setReloadCount] = useState(0);
  const [view, setView] = useState<ViewState>({ status: "loading" });

  useEffect(() => {
    const controller = new AbortController();

    async function load() {
      try {
        const data = await fetchAdministratorAuditLogs(
          page,
          DEFAULT_PAGE_SIZE,
          controller.signal,
        );
        setView({ status: "ready", data });
      } catch (error) {
        if (controller.signal.aborted) return;
        if (error instanceof ApiError) {
          if (error.status === 401) {
            setView({ status: "unauthenticated" });
            return;
          }
          if (error.status === 403) {
            setView({ status: "forbidden" });
            return;
          }
          if (error.code === "PAGE_OUT_OF_RANGE") {
            setView({
              status: "error",
              message: error.message,
              outOfRange: true,
            });
            return;
          }
          if (error.status < 500) {
            setView({ status: "error", message: error.message });
            return;
          }
        }
        setView({
          status: "error",
          message: "Không thể tải nhật ký thao tác. Vui lòng thử lại.",
        });
      }
    }

    void load();
    return () => controller.abort();
  }, [page, reloadCount]);

  function handleRetry() {
    setView({ status: "loading" });
    setReloadCount((n) => n + 1);
  }

  function handleGoToPage(nextPage: number) {
    setView({ status: "loading" });
    setPage(nextPage);
  }

  if (view.status === "loading") {
    return (
      <div className="panel">
        <p role="status">Đang tải nhật ký thao tác…</p>
      </div>
    );
  }

  if (view.status === "unauthenticated") {
    return (
      <div className="panel stack">
        <p className="error-message" role="alert">
          Bạn cần đăng nhập để xem nhật ký thao tác.
        </p>
        <Link href="/login?next=/admin/audit">Đăng nhập</Link>
      </div>
    );
  }

  if (view.status === "forbidden") {
    return (
      <div className="panel stack">
        <p className="error-message" role="alert">
          Bạn không có quyền quản trị để xem nhật ký thao tác.
        </p>
        <Link href="/me">Về trang Tài khoản</Link>
      </div>
    );
  }

  if (view.status === "error") {
    return (
      <div className="panel stack">
        <p className="error-message" role="alert">
          {view.message}
        </p>
        <div className="actions">
          {view.outOfRange ? (
            <button type="button" onClick={() => handleGoToPage(1)}>
              Về trang 1
            </button>
          ) : (
            <button type="button" onClick={handleRetry}>
              Thử lại
            </button>
          )}
        </div>
      </div>
    );
  }

  const { data } = view;

  return (
    <section className="stack" data-screen="SC-F01-08">
      <AdministratorNav current="audit" />

      <h1>Nhật ký thao tác</h1>

      <section
        className="panel stack"
        aria-labelledby="admin-audit-table-heading"
      >
        <div className="list-heading">
          <div>
            <h2 id="admin-audit-table-heading">
              Bản ghi bất biến (mới nhất trước)
            </h2>
            <p className="muted-meta">
              Tổng cộng {data.total} bản ghi. Nhật ký chỉ đọc, không thể sửa
              hoặc xóa.
            </p>
          </div>
          <button type="button" className="secondary" onClick={handleRetry}>
            Tải lại
          </button>
        </div>

        {data.items.length === 0 ? (
          <p>Chưa có bản ghi nhật ký nào.</p>
        ) : (
          <div className="table-wrap">
            <table className="data-table">
              <thead>
                <tr>
                  <th>Thời điểm (GMT+7)</th>
                  <th>Người thực hiện</th>
                  <th>Thao tác</th>
                  <th>Đích / Phạm vi</th>
                  <th>Kết quả</th>
                </tr>
              </thead>
              <tbody>
                {data.items.map((entry) => (
                  <tr key={entry.id}>
                    <td>{formatDateTimeGmt7(entry.occurredAt)}</td>
                    <td>
                      <strong>{entry.actor.displayName}</strong>
                      <br />
                      <span className="muted-meta">
                        <code>{entry.actor.code}</code>
                      </span>
                    </td>
                    <td>
                      <code>{entry.action}</code>
                    </td>
                    <td>
                      <span>
                        {entry.targetType}: <code>{entry.targetId}</code>
                      </span>
                      {entry.scopeType && entry.scopeId && (
                        <>
                          <br />
                          <span className="muted-meta">
                            {scopeLabels[entry.scopeType]}:{" "}
                            <code>{entry.scopeId}</code>
                          </span>
                        </>
                      )}
                    </td>
                    <td>
                      <span className="badge success">{entry.result}</span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        <div
          className="actions"
          role="navigation"
          aria-label="Phân trang nhật ký"
        >
          <button
            type="button"
            className="secondary"
            disabled={!data.hasPreviousPage}
            onClick={() => handleGoToPage(data.page - 1)}
          >
            Trang trước
          </button>
          <span>
            Trang {data.page} / {data.totalPages}
          </span>
          <button
            type="button"
            className="secondary"
            disabled={!data.hasNextPage}
            onClick={() => handleGoToPage(data.page + 1)}
          >
            Trang sau
          </button>
        </div>
      </section>
    </section>
  );
}
