"use client";

import AdministratorNav from "./administrator-nav";

import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import { Lock, Unlock } from "lucide-react";
import { useOptionalUniEvent } from "../../app/_unievent/shell";
import { roleLabels } from "../../app/role-assignment";
import {
  fetchAdministratorAccounts,
  lockAdministratorAccount,
  unlockAdministratorAccount,
  type AdministratorAccountItem,
  type AdministratorAccountsResponse,
} from "../../lib/admin-api";
import { ApiError } from "../../lib/events-api";
import ConfirmModal from "../confirm-modal";
import { EmptyState } from "../ui";

type ViewState =
  | { status: "loading" }
  | { status: "unauthenticated" }
  | { status: "forbidden" }
  | { status: "error"; message: string }
  | { status: "ready"; data: AdministratorAccountsResponse };

type PendingAccountAction = {
  kind: "lock" | "unlock";
  account: AdministratorAccountItem;
};

export default function AdministratorAccountsManager() {
  const uniEvent = useOptionalUniEvent();
  const canMutate = !uniEvent || uniEvent.sessionAuthority === "verified";
  const reportUnauthorizedRef = useRef(uniEvent?.reportUnauthorized);
  useEffect(() => {
    reportUnauthorizedRef.current = uniEvent?.reportUnauthorized;
  }, [uniEvent]);

  const [view, setView] = useState<ViewState>({ status: "loading" });
  const [reloadCount, setReloadCount] = useState(0);
  const [pending, setPending] = useState<PendingAccountAction | null>(null);
  const [isMutating, setIsMutating] = useState(false);
  const [actionMessage, setActionMessage] = useState("");
  const [actionError, setActionError] = useState("");

  const headingRef = useRef<HTMLHeadingElement | null>(null);
  const statusBannerRef = useRef<HTMLParagraphElement | null>(null);
  const triggerRef = useRef<HTMLButtonElement | null>(null);

  const handleCloseModal = useCallback(() => {
    setPending(null);
  }, []);

  useEffect(() => {
    const controller = new AbortController();

    async function load() {
      try {
        const data = await fetchAdministratorAccounts(controller.signal);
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
          if (error.status < 500) {
            setView({ status: "error", message: error.message });
            return;
          }
        }
        setView({
          status: "error",
          message: "Không thể tải danh sách tài khoản. Vui lòng thử lại.",
        });
      }
    }

    void load();
    return () => controller.abort();
  }, [reloadCount]);

  function handleRetry() {
    setView({ status: "loading" });
    setReloadCount((n) => n + 1);
  }

  async function handleConfirmAction() {
    if (!pending || isMutating || !canMutate) return;
    setIsMutating(true);
    setActionError("");
    setActionMessage("");
    let nextMessage = "";
    try {
      if (pending.kind === "lock") {
        await lockAdministratorAccount(pending.account.id);
        nextMessage = `Đã khóa tài khoản ${pending.account.displayName} và thu hồi toàn bộ phiên hiện có.`;
      } else {
        await unlockAdministratorAccount(pending.account.id);
        nextMessage = `Đã mở khóa tài khoản ${pending.account.displayName}. Tài khoản cần đăng nhập lại để tạo phiên mới.`;
      }
      const refreshed = await fetchAdministratorAccounts();
      setView({ status: "ready", data: refreshed });
      setActionMessage(nextMessage);
      setPending(null);
    } catch (error) {
      setPending(null);
      if (error instanceof ApiError && error.status === 401) {
        setView({ status: "unauthenticated" });
        reportUnauthorizedRef.current?.();
        return;
      }
      if (nextMessage) {
        setView({
          status: "error",
          message: `${nextMessage} Chưa tải lại được danh sách. Thử lại chỉ tải danh sách.`,
        });
        return;
      }
      if (error instanceof ApiError && error.status === 403) {
        setView({ status: "forbidden" });
        return;
      }
      setActionError(
        error instanceof ApiError
          ? error.message
          : "Không thể cập nhật trạng thái tài khoản. Vui lòng thử lại.",
      );
    } finally {
      setIsMutating(false);
    }
  }

  if (view.status === "loading") {
    return (
      <div className="ue-form-section">
        <p role="status">Đang tải danh sách tài khoản…</p>
      </div>
    );
  }

  if (view.status === "unauthenticated") {
    return (
      <div className="ue-form-section">
        <p className="error-message" role="alert">
          Bạn cần đăng nhập để quản lý khóa/mở khóa tài khoản.
        </p>
        <div>
          <Link className="button" href="/login?next=/admin/accounts">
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
          Bạn không có quyền quản trị để mở trang quản lý tài khoản.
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
        <div>
          <button type="button" onClick={handleRetry}>
            Thử lại
          </button>
        </div>
      </div>
    );
  }

  const { accounts } = view.data;
  const activeCount = accounts.filter((a) => a.status === "ACTIVE").length;
  const lockedCount = accounts.filter((a) => a.status === "LOCKED").length;

  return (
    <>
      <section className="ue-workspace-section" data-screen="SC-F01-06">
        <AdministratorNav current="accounts" />

        <header className="ue-page-header">
          <div className="ue-page-header-row">
            <div className="ue-page-header-copy">
              <p className="ue-eyebrow">Quản trị viên · Tài khoản</p>
              <h1 ref={headingRef} tabIndex={-1} className="ue-page-title">
                Khóa và mở khóa tài khoản
              </h1>
              <p className="ue-page-subtitle">
                Chỉ tài khoản không giữ vai trò Quản trị viên mới được khóa hoặc mở khóa. Khi khóa, mọi phiên đang mở lập tức mất hiệu lực.
              </p>
            </div>
          </div>
        </header>

        <div
          className="ue-summary-strip ue-summary-strip-3"
          aria-label="Tổng quan tài khoản"
        >
          <div className="ue-summary-tile">
            <span className="ue-summary-label">Tổng tài khoản</span>
            <strong className="ue-summary-value">{accounts.length}</strong>
          </div>
          <div className="ue-summary-tile">
            <span className="ue-summary-label">Đang hoạt động</span>
            <strong className="ue-summary-value">{activeCount}</strong>
          </div>
          <div className="ue-summary-tile">
            <span className="ue-summary-label">Đã khóa</span>
            <strong className="ue-summary-value">{lockedCount}</strong>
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

        <section
          className="stack compact"
          aria-labelledby="admin-accounts-list-heading"
        >
          <h2 id="admin-accounts-list-heading" className="ue-subhead-title">
            Tài khoản thường
          </h2>

          {accounts.length === 0 ? (
            <EmptyState
              title="Chưa có tài khoản thường nào"
              description="Các tài khoản đăng nhập hệ thống sẽ xuất hiện tại đây."
            />
          ) : (
            <div className="ue-table-card">
              <table className="ue-admin-table">
                <thead>
                  <tr>
                    <th scope="col">Tài khoản</th>
                    <th scope="col">Vai trò</th>
                    <th scope="col">Phiên</th>
                    <th scope="col">Trạng thái</th>
                    <th scope="col" className="ue-admin-actions-cell">
                      Thao tác
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {accounts.map((account) => {
                    const uniqueRoles = Array.from(
                      new Set(account.roles.map((r) => roleLabels[r.role])),
                    );
                    return (
                      <tr key={account.id} className="ue-admin-row">
                        <td className="ue-admin-cell-main">
                          <div className="ue-admin-primary-cell">
                            <strong>{account.displayName}</strong>
                            <small>
                              {account.email} · <code>{account.id}</code>
                            </small>
                          </div>
                        </td>
                        <td className="ue-admin-cell-meta" data-label="Vai trò">
                          {uniqueRoles.length > 0
                            ? uniqueRoles.join(", ")
                            : "Chưa có vai trò"}
                        </td>
                        <td className="ue-admin-cell-meta" data-label="Phiên">
                          {account.activeSessionCount}
                        </td>
                        <td className="ue-admin-cell-badge">
                          <span
                            className={
                              account.status === "ACTIVE"
                                ? "badge success"
                                : account.status === "LOCKED"
                                  ? "badge error"
                                  : "badge waiting"
                            }
                          >
                            {account.status === "ACTIVE"
                              ? "Đang hoạt động"
                              : account.status === "LOCKED"
                                ? "Đã khóa"
                                : "Chưa xác minh"}
                          </span>
                        </td>
                        <td className="ue-admin-actions-cell">
                          <div className="ue-admin-actions-wrap">
                            {account.isAdministrator ? (
                              <span className="ue-admin-sub">
                                Tài khoản quản trị viên
                              </span>
                            ) : account.status === "ACTIVE" ? (
                              <button
                                type="button"
                                className="secondary"
                                disabled={isMutating || !canMutate}
                                aria-label={`Khóa tài khoản ${account.displayName}`}
                                onClick={(event) => {
                                  if (!canMutate) return;
                                  triggerRef.current = event.currentTarget;
                                  setActionError("");
                                  setPending({ kind: "lock", account });
                                }}
                              >
                                <Lock size={14} aria-hidden="true" />
                                <span>Khóa tài khoản</span>
                              </button>
                            ) : account.status === "LOCKED" ? (
                              <button
                                type="button"
                                className="secondary"
                                disabled={isMutating || !canMutate}
                                aria-label={`Mở khóa tài khoản ${account.displayName}`}
                                onClick={(event) => {
                                  if (!canMutate) return;
                                  triggerRef.current = event.currentTarget;
                                  setActionError("");
                                  setPending({ kind: "unlock", account });
                                }}
                              >
                                <Unlock size={14} aria-hidden="true" />
                                <span>Mở khóa</span>
                              </button>
                            ) : (
                              <span className="ue-admin-sub">Chưa xác minh</span>
                            )}
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </section>
      </section>

      <ConfirmModal
        open={pending !== null}
        titleId="confirm-account-status-title"
        descId="confirm-account-status-desc"
        title={
          pending?.kind === "lock"
            ? "Xác nhận khóa tài khoản"
            : "Xác nhận mở khóa tài khoản"
        }
        description={
          pending?.kind === "lock" ? (
            <>
              Khóa tài khoản <strong>{pending.account.displayName}</strong> (
              {pending.account.email})? Toàn bộ phiên đăng nhập hiện có sẽ bị
              thu hồi ngay lập tức và thao tác được ghi vào nhật ký bất biến.
            </>
          ) : pending?.kind === "unlock" ? (
            <>
              Mở khóa tài khoản <strong>{pending.account.displayName}</strong> (
              {pending.account.email})? Các phiên cũ trước khi khóa vẫn hết hiệu
              lực; người dùng cần đăng nhập mới.
            </>
          ) : null
        }
        confirmLabel={
          pending?.kind === "lock" ? "Xác nhận khóa" : "Xác nhận mở khóa"
        }
        busyLabel="Đang lưu…"
        isBusy={isMutating}
        onConfirm={() => void handleConfirmAction()}
        onCancel={handleCloseModal}
        returnFocusRef={triggerRef}
        fallbackFocusRef={statusBannerRef}
        secondaryFallbackFocusRef={headingRef}
      />
    </>
  );
}
