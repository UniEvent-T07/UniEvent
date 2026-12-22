"use client";

import AdministratorNav from "../admin/administrator-nav";

import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import type { FormEvent } from "react";
import { useOptionalUniEvent } from "../../app/_unievent/shell";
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
  const uniEvent = useOptionalUniEvent();
  const canMutate = !uniEvent || uniEvent.sessionAuthority === "verified";
  const reportUnauthorizedRef = useRef(uniEvent?.reportUnauthorized);
  useEffect(() => {
    reportUnauthorizedRef.current = uniEvent?.reportUnauthorized;
  }, [uniEvent]);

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
  const activeTriggerRef = useRef<HTMLButtonElement | null>(null);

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
    if (!pending || isMutating || !canMutate) return;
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
        reportUnauthorizedRef.current?.();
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
      <div className="ue-form-section">
        <p role="status">Đang tải danh sách phân quyền…</p>
      </div>
    );
  }

  if (view.status === "unauthenticated") {
    return (
      <div className="ue-form-section">
        <p className="error-message" role="alert">
          Bạn cần đăng nhập để quản lý phân quyền.
        </p>
        <div>
          <Link className="button" href="/login?next=/admin/roles">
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
          Bạn không có quyền quản trị để mở trang cấp quyền.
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
    if (
      !canMutate ||
      !selectedUser ||
      !selectedScope ||
      userIneligible ||
      isDuplicate
    ) {
      return;
    }
    activeTriggerRef.current = grantButtonRef.current;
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
      <section className="ue-workspace-section" data-screen="SC-F01-04">
        <AdministratorNav current="roles" />

        <header className="ue-page-header">
          <div className="ue-page-header-row">
            <div className="ue-page-header-copy">
              <p className="ue-eyebrow">Quản trị viên · Phân quyền</p>
              <h1 ref={headingRef} tabIndex={-1} className="ue-page-title">
                Cấp và thu hồi quyền
              </h1>
              <p className="ue-page-subtitle">
                Phân công vai trò Người tổ chức theo CLB và Người duyệt theo Đơn vị duyệt đang hoạt động.
              </p>
            </div>
          </div>
        </header>

        <form className="ue-form-section" onSubmit={handleGrantSubmit}>
          <div className="ue-form-section-head">
            <h2>Cấp quyền mới</h2>
            <p>
              Chỉ tài khoản đang hoạt động và đã xác minh email mới đủ điều kiện nhận quyền.
            </p>
          </div>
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
                !canMutate ||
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
          className="stack compact"
          aria-labelledby="active-role-assignments-heading"
        >
          <div className="ue-subhead-row">
            <h2
              id="active-role-assignments-heading"
              className="ue-subhead-title"
            >
              Quyền Người tổ chức và Người duyệt hiện hành
            </h2>
            <div className="ue-select-field">
              <label htmlFor="admin-role-filter-user" className="ue-field-label">
                Lọc theo tài khoản
              </label>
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
            <div className="ue-form-section">
              <p>
                Chưa có quyền Người tổ chức hoặc Người duyệt nào đang hiệu lực.
              </p>
            </div>
          ) : (
            <div className="ue-table-card">
              <table className="ue-admin-table">
                <thead>
                  <tr>
                    <th scope="col">Tài khoản</th>
                    <th scope="col">Vai trò</th>
                    <th scope="col">Phạm vi</th>
                    <th scope="col" className="ue-admin-actions-cell">
                      Thao tác
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {visibleAssignments.map((item) => (
                    <tr key={item.id} className="ue-admin-row">
                      <td className="ue-admin-cell-main">
                        <div className="ue-admin-primary-cell">
                          <strong>{item.user.displayName}</strong>
                          <small>{item.user.email}</small>
                        </div>
                      </td>
                      <td className="ue-admin-cell-badge">
                        <span className="badge info">
                          {roleLabels[item.role]}
                        </span>
                      </td>
                      <td className="ue-admin-cell-meta" data-label="Phạm vi">
                        {item.scopeName}
                        {item.scopeStatus === "DISABLED"
                          ? " (Đã vô hiệu hóa)"
                          : ""}
                      </td>
                      <td className="ue-admin-actions-cell">
                        <div className="ue-admin-actions-wrap">
                          <button
                            type="button"
                            className="secondary"
                            disabled={isMutating || !canMutate}
                            aria-label={`Thu hồi ${roleLabels[item.role]} ${item.scopeName} của ${item.user.displayName}`}
                            onClick={(event) => {
                              if (!canMutate) return;
                              activeTriggerRef.current = event.currentTarget;
                              setActionError("");
                              setPending({ kind: "revoke", assignment: item });
                            }}
                          >
                            Thu hồi
                          </button>
                        </div>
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
        returnFocusRef={activeTriggerRef}
        fallbackFocusRef={statusBannerRef}
        secondaryFallbackFocusRef={headingRef}
      />
    </>
  );
}
