"use client";

import AdministratorNav from "./administrator-nav";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { ChevronLeft, ChevronRight, RefreshCw } from "lucide-react";
import { useOptionalUniEvent } from "../../app/_unievent/shell";
import { scopeLabels } from "../../app/role-assignment";
import {
  fetchAdministratorAuditLogs,
  type AdministratorAuditLogsResponse,
} from "../../lib/admin-api";
import { ApiError, formatDateTimeGmt7 } from "../../lib/events-api";
import { PageHeader } from "../ui";

type ViewState =
  | { status: "loading" }
  | { status: "unauthenticated" }
  | { status: "forbidden" }
  | { status: "error"; message: string; outOfRange?: boolean }
  | { status: "ready"; data: AdministratorAuditLogsResponse };

const DEFAULT_PAGE_SIZE = 20;

export default function AdministratorAuditLogsViewer() {
  const uniEvent = useOptionalUniEvent();
  const reportUnauthorizedRef = useRef(uniEvent?.reportUnauthorized);
  useEffect(() => {
    reportUnauthorizedRef.current = uniEvent?.reportUnauthorized;
  }, [uniEvent]);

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
            reportUnauthorizedRef.current?.();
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
      <div className="ue-form-section">
        <p role="status">Đang tải nhật ký thao tác…</p>
      </div>
    );
  }

  if (view.status === "unauthenticated") {
    return (
      <div className="ue-form-section">
        <p className="error-message" role="alert">
          Bạn cần đăng nhập để xem nhật ký thao tác.
        </p>
        <div>
          <Link className="button" href="/login?next=/admin/audit">
            Đăng nhập
          </Link>
        </div>
      </div>
    );
  }

  if (view.status === "forbidden") {
    return (
      <div className="ue-form-section">
        <p className="error-message" role="alert">
          Bạn không có quyền quản trị để xem nhật ký thao tác.
        </p>
        <div>
          <Link className="button secondary" href="/me">
            Về trang Tài khoản
          </Link>
        </div>
      </div>
    );
  }

  if (view.status === "error") {
    return (
      <div className="ue-form-section">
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
    <section className="ue-workspace-section" data-screen="SC-F01-08">
      <AdministratorNav current="audit" />

      <PageHeader
        eyebrow="Quản trị viên · Kiểm toán"
        title="Nhật ký thao tác"
        description={`Tổng cộng ${data.total} bản ghi bất biến (mới nhất trước). Nhật ký chỉ đọc, không thể sửa hoặc xóa.`}
        actions={
          <button type="button" className="secondary" onClick={handleRetry}>
            <RefreshCw size={15} aria-hidden="true" />
            <span>Tải lại</span>
          </button>
        }
      />

      <section
        className="stack compact"
        aria-labelledby="admin-audit-table-heading"
      >
        <h2 id="admin-audit-table-heading" className="sr-only">
          Bản ghi bất biến (mới nhất trước)
        </h2>

        {data.items.length === 0 ? (
          <div className="ue-form-section">
            <p>Chưa có bản ghi nhật ký nào.</p>
          </div>
        ) : (
          <div className="ue-table-card">
            <table className="ue-admin-table">
              <thead>
                <tr>
                  <th scope="col">Thao tác &amp; Đích</th>
                  <th scope="col">Người thực hiện</th>
                  <th scope="col">Thời điểm (GMT+7)</th>
                  <th scope="col">Kết quả</th>
                </tr>
              </thead>
              <tbody>
                {data.items.map((entry) => (
                  <tr key={entry.id} className="ue-admin-row">
                    <td className="ue-admin-cell-main">
                      <div className="ue-admin-primary-cell">
                        <strong>
                          <code>{entry.action}</code>
                        </strong>
                        <small>
                          {entry.targetType}: <code>{entry.targetId}</code>
                          {entry.scopeType && entry.scopeId && (
                            <>
                              {" · "}
                              {scopeLabels[entry.scopeType]}:{" "}
                              <code>{entry.scopeId}</code>
                            </>
                          )}
                        </small>
                      </div>
                    </td>
                    <td
                      className="ue-admin-cell-meta"
                      data-label="Người thực hiện"
                    >
                      <strong>{entry.actor.displayName}</strong>{" "}
                      <span className="ue-admin-sub">
                        (<code>{entry.actor.code}</code>)
                      </span>
                    </td>
                    <td className="ue-admin-cell-meta" data-label="Thời điểm">
                      {formatDateTimeGmt7(entry.occurredAt)}
                    </td>
                    <td className="ue-admin-cell-badge">
                      <span className="badge success">{entry.result}</span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        <div
          className="ue-pagination"
          role="navigation"
          aria-label="Phân trang nhật ký"
        >
          <button
            type="button"
            className="secondary"
            disabled={!data.hasPreviousPage}
            onClick={() => handleGoToPage(data.page - 1)}
          >
            <ChevronLeft size={16} aria-hidden="true" />
            <span>Trang trước</span>
          </button>
          <span className="ue-pagination-status">
            Trang {data.page} / {data.totalPages}
          </span>
          <button
            type="button"
            className="secondary"
            disabled={!data.hasNextPage}
            onClick={() => handleGoToPage(data.page + 1)}
          >
            <span>Trang sau</span>
            <ChevronRight size={16} aria-hidden="true" />
          </button>
        </div>
      </section>
    </section>
  );
}
