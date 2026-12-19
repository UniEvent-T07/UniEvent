"use client";

import AdministratorNav from "../admin/administrator-nav";

import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import type { FormEvent } from "react";
import { roleLabels } from "../../app/role-assignment";
import { ApiError } from "../../lib/events-api";
import {
  fetchAdministratorRoleAssignments,
  grantAdministratorRoleAssignment,
  revokeAdministratorRoleAssignment,
  type AdministratorGrantableRole,
  type AdministratorRoleAssignmentItem,
  type AdministratorRoleAssignmentsResponse,
} from "../../lib/roles-api";
import ConfirmModal from "../confirm-modal";

type ViewState =
  | { status: "loading" }
  | { status: "unauthenticated" }
  | { status: "forbidden" }
  | { status: "error"; message: string }
  | { status: "ready"; data: AdministratorRoleAssignmentsResponse };

type PendingAction =
  | {
      kind: "grant";
      userId: string;
      userLabel: string;
      role: AdministratorGrantableRole;
      scopeId: string;
      scopeName: string;
    }
  | {
      kind: "revoke";
      assignment: AdministratorRoleAssignmentItem;
    };

export default function AdministratorRolesManager() {
  const [view, setView] = useState<ViewState>({ status: "loading" });
  const [selectedUserId, setSelectedUserId] = useState("");
  const [selectedRole, setSelectedRole] =
    useState<AdministratorGrantableRole>("ORGANISER");
  const [selectedScopeId, setSelectedScopeId] = useState("");
  const [filterUserId, setFilterUserId] = useState("");
  const [pending, setPending] = useState<PendingAction | null>(null);
  const [isMutating, setIsMutating] = useState(false);
  const [actionMessage, setActionMessage] = useState("");
  const [actionError, setActionError] = useState("");
  const [reloadCount, setReloadCount] = useState(0);
  const headingRef = useRef<HTMLHeadingElement | null>(null);
  const statusBannerRef = useRef<HTMLParagraphElement | null>(null);
  const grantButtonRef = useRef<HTMLButtonElement | null>(null);

  const handleCloseModal = useCallback(() => {
    setPending(null);
  }, []);

  useEffect(() => {
    const controller = new AbortController();

    async function load() {
      try {
        const data = await fetchAdministratorRoleAssignments(controller.signal);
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
          message: "Không thể tải danh sách phân quyền. Vui lòng thử lại.",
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
      if (pending.kind === "grant") {
        await grantAdministratorRoleAssignment({
          userId: pending.userId,
          role: pending.role,
          scopeId: pending.scopeId,
        });
        nextMessage = `Đã cấp quyền ${roleLabels[pending.role]} cho ${pending.userLabel} (${pending.scopeName}).`;
        setSelectedScopeId("");
      } else {
        await revokeAdministratorRoleAssignment(pending.assignment.id);
        nextMessage = `Đã thu hồi quyền ${roleLabels[pending.assignment.role]} của ${pending.assignment.user.displayName} (${pending.assignment.scopeName}).`;
      }
      const refreshed = await fetchAdministratorRoleAssignments();
      setView({ status: "ready", data: refreshed });
      setActionMessage(nextMessage);
      setPending(null);
    } catch (error) {
      setPending(null);
      if (error instanceof ApiError && error.status === 401) {
        setView({ status: "unauthenticated" });
        return;
      }
      if (nextMessage || (error instanceof ApiError && error.status === 403)) {
        setView({
          status: "error",
          message: nextMessage
            ? `${nextMessage} Chưa tải lại được danh sách. Thử lại chỉ tải danh sách.`
            : "Bạn không còn quyền thực hiện thao tác này.",
        });
        return;
      }
      setActionError(
        error instanceof ApiError
          ? error.message
          : "Không thể cập nhật phân quyền. Vui lòng thử lại.",
      );
    } finally {
      setIsMutating(false);
    }
  }

  if (view.status === "loading") {
    return (
      <div className="panel">
        <p role="status">Đang tải danh sách phân quyền…</p>
      </div>
    );
  }

  if (view.status === "unauthenticated") {
    return (
      <div className="panel stack">
        <p className="error-message" role="alert">
          Bạn cần đăng nhập để quản lý phân quyền.
        </p>
        <Link href="/login?next=/admin/roles">Đăng nhập</Link>
      </div>
    );
  }

  if (view.status === "forbidden") {
    return (
      <div className="panel stack">
        <p className="error-message" role="alert">
          Bạn không có quyền quản trị để mở trang cấp quyền.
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

  const { data } = view;
  const expectedOrgType =
    selectedRole === "ORGANISER" ? "CLUB" : "APPROVAL_UNIT";
  const scopeOptions = data.organisations.filter(
    (org) => org.type === expectedOrgType && org.status === "ACTIVE",
  );
  const selectedUser = data.users.find((u) => u.id === selectedUserId);
  const selectedScope = scopeOptions.find((o) => o.id === selectedScopeId);
  const userIneligible = Boolean(
    selectedUser &&
    (selectedUser.status !== "ACTIVE" || !selectedUser.emailVerified),
  );
  const isDuplicate = Boolean(
    selectedUserId &&
    selectedScopeId &&
    data.assignments.some(
      (item) =>
        item.userId === selectedUserId &&
        item.role === selectedRole &&
        item.scopeId === selectedScopeId,
    ),
  );

  const visibleAssignments = filterUserId
    ? data.assignments.filter((item) => item.userId === filterUserId)
    : data.assignments;

  function handleGrantSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!selectedUser || !selectedScope || userIneligible || isDuplicate) {
      return;
    }
    setActionError("");
    setPending({
      kind: "grant",
      userId: selectedUser.id,
      userLabel: selectedUser.displayName,
      role: selectedRole,
      scopeId: selectedScope.id,
      scopeName: selectedScope.name,
    });
  }

  return (
    <>
      <section className="stack" data-screen="SC-F01-04">
        <AdministratorNav current="roles" />

        <h1 ref={headingRef} tabIndex={-1}>
          Cấp và thu hồi quyền
        </h1>

        <form className="panel stack" onSubmit={handleGrantSubmit}>
          <h2>Cấp quyền mới</h2>
          <div className="stack compact">
            <label htmlFor="admin-role-user">Tài khoản</label>
            <select
              id="admin-role-user"
              value={selectedUserId}
              onChange={(event) => {
                setSelectedUserId(event.target.value);
                setActionError("");
              }}
              required
            >
              <option value="">Chọn tài khoản</option>
              {data.users.map((user) => (
                <option key={user.id} value={user.id}>
                  {user.displayName} ({user.email})
                  {user.status === "LOCKED"
                    ? " — Đã khóa"
                    : !user.emailVerified || user.status === "UNVERIFIED"
                      ? " — Chưa xác minh"
                      : ""}
                </option>
              ))}
            </select>
          </div>

          <div className="form-grid">
            <div className="stack compact">
              <label htmlFor="admin-role-kind">Vai trò</label>
              <select
                id="admin-role-kind"
                value={selectedRole}
                onChange={(event) => {
                  setSelectedRole(
                    event.target.value as AdministratorGrantableRole,
                  );
                  setSelectedScopeId("");
                  setActionError("");
                }}
              >
                <option value="ORGANISER">Người tổ chức (CLB)</option>
                <option value="APPROVER">Người duyệt (Đơn vị duyệt)</option>
              </select>
            </div>

            <div className="stack compact">
              <label htmlFor="admin-role-scope">
                {selectedRole === "ORGANISER"
                  ? "Câu lạc bộ đang hoạt động"
                  : "Đơn vị duyệt đang hoạt động"}
              </label>
              <select
                id="admin-role-scope"
                value={selectedScopeId}
                onChange={(event) => {
                  setSelectedScopeId(event.target.value);
                  setActionError("");
                }}
                required
              >
                <option value="">Chọn phạm vi</option>
                {scopeOptions.map((org) => (
                  <option key={org.id} value={org.id}>
                    {org.name} ({org.code})
                  </option>
                ))}
              </select>
            </div>
          </div>

          {userIneligible && (
            <p className="error-message" role="alert">
              Tài khoản đang bị khóa hoặc chưa xác minh, không đủ điều kiện cấp
              quyền.
            </p>
          )}
          {isDuplicate && (
            <p className="error-message" role="alert">
              Tài khoản đã có quyền này trong phạm vi đã chọn.
            </p>
          )}

          <div>
            <button
              ref={grantButtonRef}
              type="submit"
              disabled={
                !selectedUser ||
                !selectedScope ||
                userIneligible ||
                isDuplicate ||
                isMutating
              }
            >
              Cấp quyền
            </button>
          </div>
        </form>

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
          aria-labelledby="active-role-assignments-heading"
        >
          <div className="list-heading">
            <h2 id="active-role-assignments-heading">
              Quyền Người tổ chức và Người duyệt hiện hành
            </h2>
            <div className="stack compact">
              <label htmlFor="admin-role-filter-user">Lọc theo tài khoản</label>
              <select
                id="admin-role-filter-user"
                value={filterUserId}
                onChange={(event) => setFilterUserId(event.target.value)}
              >
                <option value="">Tất cả tài khoản</option>
                {data.users.map((user) => (
                  <option key={user.id} value={user.id}>
                    {user.displayName}
                  </option>
                ))}
              </select>
            </div>
          </div>

          {visibleAssignments.length === 0 ? (
            <p>
              Chưa có quyền Người tổ chức hoặc Người duyệt nào đang hiệu lực.
            </p>
          ) : (
            <div className="table-wrap">
              <table className="data-table">
                <thead>
                  <tr>
                    <th>Tài khoản</th>
                    <th>Email</th>
                    <th>Vai trò</th>
                    <th>Phạm vi</th>
                    <th>Thao tác</th>
                  </tr>
                </thead>
                <tbody>
                  {visibleAssignments.map((item) => (
                    <tr key={item.id}>
                      <td>{item.user.displayName}</td>
                      <td>{item.user.email}</td>
                      <td>{roleLabels[item.role]}</td>
                      <td>
                        {item.scopeName}
                        {item.scopeStatus === "DISABLED"
                          ? " (Đã vô hiệu hóa)"
                          : ""}
                      </td>
                      <td>
                        <button
                          type="button"
                          className="secondary"
                          disabled={isMutating}
                          aria-label={`Thu hồi ${roleLabels[item.role]} ${item.scopeName} của ${item.user.displayName}`}
                          onClick={() => {
                            setActionError("");
                            setPending({ kind: "revoke", assignment: item });
                          }}
                        >
                          Thu hồi
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      </section>

      <ConfirmModal
        open={pending !== null}
        titleId="confirm-role-action-title"
        descId="confirm-role-action-desc"
        title={
          pending?.kind === "revoke"
            ? "Xác nhận thu hồi quyền"
            : "Xác nhận cấp quyền"
        }
        description={
          pending?.kind === "grant" ? (
            <>
              Cấp quyền <strong>{roleLabels[pending.role]}</strong> cho{" "}
              <strong>{pending.userLabel}</strong> tại{" "}
              <strong>{pending.scopeName}</strong>?
            </>
          ) : pending?.kind === "revoke" ? (
            <>
              Thu hồi quyền{" "}
              <strong>{roleLabels[pending.assignment.role]}</strong> của{" "}
              <strong>{pending.assignment.user.displayName}</strong> tại{" "}
              <strong>{pending.assignment.scopeName}</strong>? Phiên hiện tại
              của tài khoản sẽ mất quyền này ngay ở yêu cầu tiếp theo.
            </>
          ) : null
        }
        confirmLabel={
          pending?.kind === "revoke" ? "Xác nhận thu hồi" : "Xác nhận cấp quyền"
        }
        busyLabel="Đang lưu…"
        isBusy={isMutating}
        onConfirm={() => void handleConfirmAction()}
        onCancel={handleCloseModal}
        returnFocusRef={grantButtonRef}
        fallbackFocusRef={statusBannerRef}
        secondaryFallbackFocusRef={headingRef}
      />
    </>
  );
}
