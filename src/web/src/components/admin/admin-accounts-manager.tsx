"use client";

import AdministratorNav from "./administrator-nav";

import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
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
    if (!pending || isMutating) return;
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
      <div className="panel">
        <p role="status">Đang tải danh sách tài khoản…</p>
      </div>
    );
  }

  if (view.status === "unauthenticated") {
    return (
      <div className="panel stack">
        <p className="error-message" role="alert">
          Bạn cần đăng nhập để quản lý khóa/mở khóa tài khoản.
        </p>
        <Link href="/login?next=/admin/accounts">Đăng nhập</Link>
      </div>
    );
  }

  if (view.status === "forbidden") {
    return (
      <div className="panel stack">
        <p className="error-message" role="alert">
          Bạn không có quyền quản trị để mở trang quản lý tài khoản.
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
        <div>
          <button type="button" onClick={handleRetry}>
            Thử lại
          </button>
        </div>
      </div>
    );
  }

  const { accounts } = view.data;

  return (
    <>
      <section className="stack" data-screen="SC-F01-06">
        <AdministratorNav current="accounts" />

        <h1 ref={headingRef} tabIndex={-1}>
          Khóa và mở khóa tài khoản
        </h1>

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
          className="panel stack"
          aria-labelledby="admin-accounts-list-heading"
        >
          <h2 id="admin-accounts-list-heading">Tài khoản thường</h2>
          <p className="muted-meta">
            Chỉ tài khoản không giữ vai trò Quản trị viên mới được khóa hoặc mở
            khóa. Khi khóa, mọi phiên đang mở của tài khoản lập tức mất hiệu lực
            và không thể dùng lại ngay cả sau khi mở khóa.
          </p>

          {accounts.length === 0 ? (
            <p>Chưa có tài khoản thường nào.</p>
          ) : (
            <div className="table-wrap">
              <table className="data-table">
                <thead>
                  <tr>
                    <th>Tài khoản</th>
                    <th>Email</th>
                    <th>Vai trò</th>
                    <th>Trạng thái</th>
                    <th>Phiên hoạt động</th>
                    <th>Thao tác</th>
                  </tr>
                </thead>
                <tbody>
                  {accounts.map((account) => {
                    const uniqueRoles = Array.from(
                      new Set(account.roles.map((r) => roleLabels[r.role])),
                    );
                    return (
                      <tr key={account.id}>
                        <td>
                          <strong>{account.displayName}</strong>
                          <br />
                          <span className="muted-meta">
                            <code>{account.id}</code>
                          </span>
                        </td>
                        <td>{account.email}</td>
                        <td>
                          {uniqueRoles.length > 0
                            ? uniqueRoles.join(", ")
                            : "Chưa có vai trò"}
                        </td>
                        <td>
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
                        <td>{account.activeSessionCount}</td>
                        <td>
                          {account.isAdministrator ? (
                            <span className="muted-meta">
                              Tài khoản quản trị viên
                            </span>
                          ) : account.status === "ACTIVE" ? (
                            <button
                              type="button"
                              className="secondary"
                              disabled={isMutating}
                              aria-label={`Khóa tài khoản ${account.displayName}`}
                              onClick={(event) => {
                                triggerRef.current = event.currentTarget;
                                setActionError("");
                                setPending({ kind: "lock", account });
                              }}
                            >
                              Khóa tài khoản
                            </button>
                          ) : account.status === "LOCKED" ? (
                            <button
                              type="button"
                              className="secondary"
                              disabled={isMutating}
                              aria-label={`Mở khóa tài khoản ${account.displayName}`}
                              onClick={(event) => {
                                triggerRef.current = event.currentTarget;
                                setActionError("");
                                setPending({ kind: "unlock", account });
                              }}
                            >
                              Mở khóa
                            </button>
                          ) : (
                            <span className="muted-meta">Chưa xác minh</span>
                          )}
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
