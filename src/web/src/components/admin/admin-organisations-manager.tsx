"use client";

import AdministratorNav from "./administrator-nav";

import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import type { FormEvent } from "react";
import { useOptionalUniEvent } from "../../app/_unievent/shell";
import {
  createAdministratorOrganisation,
  deactivateAdministratorOrganisation,
  fetchAdministratorOrganisations,
  renameAdministratorOrganisation,
  type AdministratorOrganisationItem,
  type AdministratorOrganisationsResponse,
  type OrganisationType,
} from "../../lib/admin-api";
import { ApiError } from "../../lib/events-api";
import ConfirmModal from "../confirm-modal";

type ViewState =
  | { status: "loading" }
  | { status: "unauthenticated" }
  | { status: "forbidden" }
  | { status: "error"; message: string }
  | { status: "ready"; data: AdministratorOrganisationsResponse };

export default function AdministratorOrganisationsManager() {
  const uniEvent = useOptionalUniEvent();
  const canMutate = !uniEvent || uniEvent.sessionAuthority === "verified";
  const reportUnauthorizedRef = useRef(uniEvent?.reportUnauthorized);
  useEffect(() => {
    reportUnauthorizedRef.current = uniEvent?.reportUnauthorized;
  }, [uniEvent]);

  const [view, setView] = useState<ViewState>({ status: "loading" });
  const [reloadCount, setReloadCount] = useState(0);
  const [createCode, setCreateCode] = useState("");
  const [createName, setCreateName] = useState("");
  const [createType, setCreateType] = useState<OrganisationType>("CLUB");
  const [createApprovalUnitId, setCreateApprovalUnitId] = useState("");
  const [renamingOrg, setRenamingOrg] =
    useState<AdministratorOrganisationItem | null>(null);
  const [renameValue, setRenameValue] = useState("");
  const [pendingDeactivate, setPendingDeactivate] =
    useState<AdministratorOrganisationItem | null>(null);
  const [isMutating, setIsMutating] = useState(false);
  const [actionMessage, setActionMessage] = useState("");
  const [actionError, setActionError] = useState("");

  const headingRef = useRef<HTMLHeadingElement | null>(null);
  const statusBannerRef = useRef<HTMLParagraphElement | null>(null);
  const deactivateButtonRef = useRef<HTMLButtonElement | null>(null);

  const handleCloseModal = useCallback(() => {
    setPendingDeactivate(null);
  }, []);

  useEffect(() => {
    const controller = new AbortController();

    async function load() {
      try {
        const data = await fetchAdministratorOrganisations(controller.signal);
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
          message: "Không thể tải danh sách tổ chức. Vui lòng thử lại.",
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

  async function refreshAfterMutation(successMessage: string) {
    try {
      const refreshed = await fetchAdministratorOrganisations();
      setView({ status: "ready", data: refreshed });
      setActionMessage(successMessage);
    } catch (error) {
      if (error instanceof ApiError && error.status === 401) {
        setView({ status: "unauthenticated" });
        reportUnauthorizedRef.current?.();
        return;
      }
      setView({
        status: "error",
        message: `${successMessage} Chưa tải lại được danh sách. Thử lại chỉ tải danh sách.`,
      });
    }
  }

  async function handleCreateSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (isMutating || !canMutate) return;
    setIsMutating(true);
    setActionError("");
    setActionMessage("");
    try {
      const created = await createAdministratorOrganisation({
        code: createCode.trim(),
        name: createName.trim(),
        type: createType,
        ...(createType === "CLUB"
          ? { approvalUnitId: createApprovalUnitId }
          : {}),
      });
      setCreateCode("");
      setCreateName("");
      setCreateApprovalUnitId("");
      await refreshAfterMutation(
        `Đã tạo tổ chức ${created.name} (${created.code}).`,
      );
    } catch (error) {
      if (error instanceof ApiError && error.status === 401) {
        setView({ status: "unauthenticated" });
        reportUnauthorizedRef.current?.();
        return;
      }
      if (error instanceof ApiError && error.status === 403) {
        setView({ status: "forbidden" });
        return;
      }
      setActionError(
        error instanceof ApiError
          ? error.message
          : "Không thể tạo tổ chức. Vui lòng thử lại.",
      );
    } finally {
      setIsMutating(false);
    }
  }

  async function handleRenameSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!renamingOrg || isMutating || !canMutate) return;
    setIsMutating(true);
    setActionError("");
    setActionMessage("");
    try {
      const updated = await renameAdministratorOrganisation(
        renamingOrg.id,
        renameValue.trim(),
      );
      setRenamingOrg(null);
      setRenameValue("");
      await refreshAfterMutation(
        `Đã đổi tên tổ chức ${updated.code} thành ${updated.name}.`,
      );
    } catch (error) {
      if (error instanceof ApiError && error.status === 401) {
        setView({ status: "unauthenticated" });
        reportUnauthorizedRef.current?.();
        return;
      }
      if (error instanceof ApiError && error.status === 403) {
        setView({ status: "forbidden" });
        return;
      }
      setActionError(
        error instanceof ApiError
          ? error.message
          : "Không thể đổi tên tổ chức. Vui lòng thử lại.",
      );
    } finally {
      setIsMutating(false);
    }
  }

  async function handleConfirmDeactivate() {
    if (!pendingDeactivate || isMutating || !canMutate) return;
    setIsMutating(true);
    setActionError("");
    setActionMessage("");
    const target = pendingDeactivate;
    try {
      const updated = await deactivateAdministratorOrganisation(target.id);
      setPendingDeactivate(null);
      await refreshAfterMutation(
        `Đã vô hiệu hóa tổ chức ${updated.name} (${updated.code}).`,
      );
    } catch (error) {
      setPendingDeactivate(null);
      if (error instanceof ApiError && error.status === 401) {
        setView({ status: "unauthenticated" });
        reportUnauthorizedRef.current?.();
        return;
      }
      if (error instanceof ApiError && error.status === 403) {
        setView({ status: "forbidden" });
        return;
      }
      setActionError(
        error instanceof ApiError
          ? error.message
          : "Không thể vô hiệu hóa tổ chức. Vui lòng thử lại.",
      );
    } finally {
      setIsMutating(false);
    }
  }

  if (view.status === "loading") {
    return (
      <div className="ue-form-section">
        <p role="status">Đang tải danh sách tổ chức…</p>
      </div>
    );
  }

  if (view.status === "unauthenticated") {
    return (
      <div className="ue-form-section">
        <p className="error-message" role="alert">
          Bạn cần đăng nhập để quản lý tổ chức.
        </p>
        <div>
          <Link className="button" href="/login?next=/admin/organisations">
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
          Bạn không có quyền quản trị để mở trang quản lý tổ chức.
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

  const { organisations, activeApprovalUnits } = view.data;
  const activeCount = organisations.filter((o) => o.status === "ACTIVE").length;

  return (
    <>
      <section className="ue-workspace-section" data-screen="SC-F01-05">
        <AdministratorNav current="organisations" />

        <header className="ue-page-header">
          <div className="ue-page-header-row">
            <div className="ue-page-header-copy">
              <p className="ue-eyebrow">Quản trị viên · Tổ chức</p>
              <h1 ref={headingRef} tabIndex={-1} className="ue-page-title">
                Quản lý tổ chức
              </h1>
              <p className="ue-page-subtitle">
                Tạo mới, đổi tên hoặc vô hiệu hóa câu lạc bộ và đơn vị duyệt. Mã, loại và tuyến duyệt được giữ cố định sau khi tạo.
              </p>
            </div>
          </div>
        </header>

        <div
          className="ue-summary-strip ue-summary-strip-3"
          aria-label="Tổng quan tổ chức"
        >
          <div className="ue-summary-tile">
            <span className="ue-summary-label">Tổng tổ chức</span>
            <strong className="ue-summary-value">{organisations.length}</strong>
          </div>
          <div className="ue-summary-tile">
            <span className="ue-summary-label">Đang hoạt động</span>
            <strong className="ue-summary-value">{activeCount}</strong>
          </div>
          <div className="ue-summary-tile">
            <span className="ue-summary-label">Đơn vị duyệt hoạt động</span>
            <strong className="ue-summary-value">
              {activeApprovalUnits.length}
            </strong>
          </div>
        </div>

        <form className="ue-form-section" onSubmit={handleCreateSubmit}>
          <div className="ue-form-section-head">
            <h2>Tạo tổ chức mới</h2>
            <p>
              Mã, loại và tuyến duyệt của tổ chức được giữ cố định sau khi tạo.
            </p>
          </div>

          <div className="form-grid">
            <div className="stack compact">
              <label htmlFor="org-create-code">Mã tổ chức</label>
              <input
                id="org-create-code"
                type="text"
                value={createCode}
                maxLength={64}
                onChange={(event) => {
                  setCreateCode(event.target.value);
                  setActionError("");
                }}
                placeholder="Ví dụ: clb_cntt"
                required
              />
            </div>

            <div className="stack compact">
              <label htmlFor="org-create-name">Tên tổ chức</label>
              <input
                id="org-create-name"
                type="text"
                value={createName}
                maxLength={150}
                onChange={(event) => {
                  setCreateName(event.target.value);
                  setActionError("");
                }}
                placeholder="Ví dụ: CLB Công nghệ Thông tin"
                required
              />
            </div>
          </div>

          <div className="form-grid">
            <div className="stack compact">
              <label htmlFor="org-create-type">Loại tổ chức</label>
              <select
                id="org-create-type"
                value={createType}
                onChange={(event) => {
                  const nextType = event.target.value as OrganisationType;
                  setCreateType(nextType);
                  if (nextType !== "CLUB") {
                    setCreateApprovalUnitId("");
                  }
                  setActionError("");
                }}
              >
                <option value="CLUB">CLB</option>
                <option value="APPROVAL_UNIT">Đơn vị duyệt</option>
              </select>
            </div>

            {createType === "CLUB" && (
              <div className="stack compact">
                <label htmlFor="org-create-approval-unit">
                  Đơn vị duyệt đang hoạt động
                </label>
                <select
                  id="org-create-approval-unit"
                  value={createApprovalUnitId}
                  onChange={(event) => {
                    setCreateApprovalUnitId(event.target.value);
                    setActionError("");
                  }}
                  required
                >
                  <option value="">Chọn đơn vị duyệt</option>
                  {activeApprovalUnits.map((unit) => (
                    <option key={unit.id} value={unit.id}>
                      {unit.name} ({unit.code})
                    </option>
                  ))}
                </select>
              </div>
            )}
          </div>

          <div>
            <button
              type="submit"
              disabled={
                !canMutate ||
                isMutating ||
                !createCode.trim() ||
                !createName.trim() ||
                (createType === "CLUB" && !createApprovalUnitId)
              }
            >
              Tạo tổ chức
            </button>
          </div>
        </form>

        {renamingOrg && (
          <form className="ue-form-section" onSubmit={handleRenameSubmit}>
            <div className="ue-form-section-head">
              <h2>Đổi tên tổ chức</h2>
              <p>
                Mã <code>{renamingOrg.code}</code> ·{" "}
                {renamingOrg.type === "CLUB"
                  ? `CLB · Tuyến duyệt: ${renamingOrg.approvalUnit?.name ?? renamingOrg.approvalUnitId ?? "—"}`
                  : "Đơn vị duyệt"}{" "}
                (mã, loại và tuyến duyệt giữ nguyên).
              </p>
            </div>
            <div className="stack compact">
              <label htmlFor="org-rename-name">Tên tổ chức mới</label>
              <input
                id="org-rename-name"
                type="text"
                value={renameValue}
                maxLength={150}
                onChange={(event) => {
                  setRenameValue(event.target.value);
                  setActionError("");
                }}
                required
              />
            </div>
            <div className="actions">
              <button
                type="submit"
                disabled={!canMutate || isMutating || !renameValue.trim()}
              >
                Lưu tên mới
              </button>
              <button
                type="button"
                className="secondary"
                disabled={isMutating}
                onClick={() => {
                  setRenamingOrg(null);
                  setRenameValue("");
                }}
              >
                Hủy
              </button>
            </div>
          </form>
        )}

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
          aria-labelledby="admin-organisations-list-heading"
        >
          <h2 id="admin-organisations-list-heading" className="ue-subhead-title">
            Danh sách tổ chức
          </h2>
          {organisations.length === 0 ? (
            <div className="ue-form-section">
              <p>Chưa có tổ chức nào trong hệ thống.</p>
            </div>
          ) : (
            <div className="ue-table-card">
              <table className="ue-admin-table">
                <thead>
                  <tr>
                    <th scope="col">Tổ chức</th>
                    <th scope="col">Loại và tuyến duyệt</th>
                    <th scope="col">Điều kiện vô hiệu hóa</th>
                    <th scope="col">Trạng thái</th>
                    <th scope="col" className="ue-admin-actions-cell">
                      Thao tác
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {organisations.map((org) => {
                    const hasBlockers = org.deactivationBlockers.length > 0;
                    return (
                      <tr key={org.id} className="ue-admin-row">
                        <td className="ue-admin-cell-main">
                          <div className="ue-admin-primary-cell">
                            <strong>{org.name}</strong>
                            <small>
                              <code>{org.code}</code>
                            </small>
                          </div>
                        </td>
                        <td className="ue-admin-cell-meta" data-label="Loại">
                          {org.type === "CLUB"
                            ? `CLB · ${org.approvalUnit?.name ?? org.approvalUnitId ?? "—"}`
                            : "Đơn vị duyệt"}
                        </td>
                        <td className="ue-admin-cell-meta" data-label="Ràng buộc">
                          {org.status === "DISABLED" ? (
                            <span className="ue-admin-sub">Đã vô hiệu hóa</span>
                          ) : hasBlockers ? (
                            <ul className="ue-admin-blocker-list">
                              {org.deactivationBlockers.map((blocker) => (
                                <li key={blocker.code}>{blocker.message}</li>
                              ))}
                            </ul>
                          ) : (
                            <span className="ue-admin-sub">
                              Không có ràng buộc chặn
                            </span>
                          )}
                        </td>
                        <td className="ue-admin-cell-badge">
                          <span
                            className={
                              org.status === "ACTIVE"
                                ? "badge success"
                                : "badge neutral"
                            }
                          >
                            {org.status === "ACTIVE"
                              ? "Đang hoạt động"
                              : "Đã vô hiệu hóa"}
                          </span>
                        </td>
                        <td className="ue-admin-actions-cell">
                          <div className="ue-admin-actions-wrap">
                            <button
                              type="button"
                              className="secondary"
                              disabled={isMutating || !canMutate}
                              aria-label={`Đổi tên ${org.name}`}
                              onClick={() => {
                                if (!canMutate) return;
                                setActionError("");
                                setRenamingOrg(org);
                                setRenameValue(org.name);
                              }}
                            >
                              Đổi tên
                            </button>
                            {org.status === "ACTIVE" && (
                              <button
                                type="button"
                                className="secondary"
                                disabled={isMutating || hasBlockers || !canMutate}
                                aria-label={`Vô hiệu hóa ${org.name}`}
                                onClick={(event) => {
                                  if (!canMutate) return;
                                  deactivateButtonRef.current =
                                    event.currentTarget;
                                  setActionError("");
                                  setPendingDeactivate(org);
                                }}
                              >
                                Vô hiệu hóa
                              </button>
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
        open={pendingDeactivate !== null}
        titleId="confirm-org-deactivate-title"
        descId="confirm-org-deactivate-desc"
        title="Xác nhận vô hiệu hóa tổ chức"
        description={
          pendingDeactivate ? (
            <>
              Vô hiệu hóa tổ chức <strong>{pendingDeactivate.name}</strong> (
              <code>{pendingDeactivate.code}</code>)? Mã, loại, tuyến duyệt và
              lịch sử sự kiện vẫn được lưu giữ; thao tác sẽ được ghi vào nhật ký
              bất biến.
            </>
          ) : null
        }
        confirmLabel="Xác nhận vô hiệu hóa"
        busyLabel="Đang lưu…"
        isBusy={isMutating}
        onConfirm={() => void handleConfirmDeactivate()}
        onCancel={handleCloseModal}
        returnFocusRef={deactivateButtonRef}
        fallbackFocusRef={statusBannerRef}
        secondaryFallbackFocusRef={headingRef}
      />
    </>
  );
}
