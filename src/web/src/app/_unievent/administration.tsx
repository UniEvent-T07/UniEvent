"use client";

import { useState } from "react";
import type { FormEvent } from "react";
import {
  Ban,
  ChevronLeft,
  ChevronRight,
  Lock,
  Pencil,
  Plus,
  ShieldCheck,
  Trash2,
  Unlock,
} from "lucide-react";
import {
  AlertBanner,
  EmptyState,
  PageHeader,
  SearchInput,
} from "../../components/ui";
import { roleLabels } from "../role-assignment";
import type { RoleAssignment } from "../role-assignment";
import { formatDate, hasRole } from "./fixtures";
import type { Fixtures, Organisation } from "./fixtures";
import { useUniEvent } from "./shell";
import { Confirm, StateError } from "./ui";

export function Administration({
  fixtures,
  section,
}: {
  fixtures: Fixtures;
  section: string;
}) {
  return (
    <section className="ue-workspace-section">
      {section === "roles" ? (
        <Roles fixtures={fixtures} />
      ) : section === "organisations" ? (
        <Organisations fixtures={fixtures} />
      ) : section === "accounts" ? (
        <Accounts fixtures={fixtures} />
      ) : (
        <Audit fixtures={fixtures} />
      )}
    </section>
  );
}

function useAdministration() {
  const { update } = useUniEvent();
  const [pending, setPending] = useState<{
    label: string;
    target: string;
    description: string;
    apply: (data: Fixtures) => void;
  } | null>(null);
  const [feedback, setFeedback] = useState({ error: "", message: "" });
  function change(
    label: string,
    target: string,
    apply: (data: Fixtures) => void,
  ) {
    const result = update(label, target, apply);
    setFeedback({ error: result, message: result ? "" : "Đã lưu thay đổi mẫu." });
    return !result;
  }
  const status = (
    <>
      <StateError message={feedback.error} />
      {feedback.message && (
        <AlertBanner kind="success">{feedback.message}</AlertBanner>
      )}
      {pending && (
        <Confirm
          title={pending.label}
          label="Xác nhận"
          onClose={() => setPending(null)}
          onConfirm={() => {
            change(pending.label, pending.target, pending.apply);
            setPending(null);
          }}
        >
          <p>{pending.description}</p>
        </Confirm>
      )}
    </>
  );
  return { setPending, change, status };
}

function Roles({ fixtures }: { fixtures: Fixtures }) {
  const [accountId, setAccountId] = useState("");
  const [role, setRole] = useState<"ORGANISER" | "APPROVER">("ORGANISER");
  const [scopeId, setScopeId] = useState("");
  const { setPending, status } = useAdministration();
  const account = fixtures.accounts.find((user) => user.id === accountId);
  const scopeType = role === "ORGANISER" ? "CLUB" : "APPROVAL_UNIT";
  const scopes = fixtures.organisations.filter(
    (item) => item.kind === scopeType && item.active,
  );
  const scope = scopes.find((item) => item.id === scopeId);
  const grants =
    account?.roles.filter(
      (item) => item.role === "ORGANISER" || item.role === "APPROVER",
    ) ?? [];
  const duplicate = grants.some(
    (item) => item.role === role && item.scopeId === scopeId,
  );

  function confirm(grant: RoleAssignment, revoke: boolean) {
    if (!account) return;
    const scopeName =
      fixtures.organisations.find((item) => item.id === grant.scopeId)?.name ??
      grant.scopeId;
    setPending({
      label: revoke ? "Thu hồi quyền" : "Cấp quyền",
      target: account.displayName,
      description:
        account.displayName +
        " · " +
        roleLabels[grant.role] +
        " · " +
        scopeName,
      apply(data) {
        const target = data.accounts.find((item) => item.id === account.id);
        if (!target) throw new Error("Không tìm thấy tài khoản.");
        const matches = (item: RoleAssignment) =>
          item.role === grant.role && item.scopeId === grant.scopeId;
        if (revoke) {
          if (!target.roles.some(matches))
            throw new Error("Quyền này đã được thu hồi.");
          target.roles = target.roles.filter((item) => !matches(item));
        } else {
          if (
            target.locked ||
            !target.verified ||
            !data.organisations.some(
              (item) =>
                item.id === grant.scopeId &&
                item.active &&
                item.kind === grant.scopeType,
            )
          ) {
            throw new Error(
              "Tài khoản hoặc phạm vi không đủ điều kiện cấp quyền.",
            );
          }
          if (target.roles.some(matches))
            throw new Error("Tài khoản đã có quyền này.");
          target.roles.push(grant);
        }
      },
    });
  }

  return (
    <div className="ue-workspace-section" data-screen="SC-F01-04">
      <PageHeader
        eyebrow="Quản trị viên · Phân quyền"
        title="Cấp quyền"
        description="Cấp hoặc thu hồi vai trò Người tổ chức (CLB) và Người duyệt (Đơn vị duyệt)."
      />

      <form
        className="ue-form-section"
        onSubmit={(event) => {
          event.preventDefault();
          if (scope) confirm({ role, scopeId, scopeType }, false);
        }}
      >
        <div className="ue-form-section-head">
          <h2>Cấp quyền mới</h2>
          <p>
            Chọn tài khoản đủ điều kiện, vai trò và tổ chức đang hoạt động.
          </p>
        </div>

        <div className="stack compact">
          <label htmlFor="role-account">Tài khoản</label>
          <select
            id="role-account"
            value={accountId}
            onChange={(event) => setAccountId(event.target.value)}
            required
          >
            <option value="">Chọn tài khoản</option>
            {fixtures.accounts.map((item) => (
                <option key={item.id} value={item.id}>
                  {item.displayName} ({item.email})
                </option>
              ))}
          </select>
        </div>

        <div className="form-grid">
          <div className="stack compact">
            <label htmlFor="role-kind">Vai trò</label>
            <select
              id="role-kind"
              value={role}
              onChange={(event) => {
                setRole(event.target.value as typeof role);
                setScopeId("");
              }}
            >
              <option value="ORGANISER">Người tổ chức</option>
              <option value="APPROVER">Người duyệt</option>
            </select>
          </div>
          <div className="stack compact">
            <label htmlFor="role-scope">Phạm vi</label>
            <select
              id="role-scope"
              value={scopeId}
              onChange={(event) => setScopeId(event.target.value)}
              required
            >
              <option value="">Chọn phạm vi</option>
              {scopes.map((item) => (
                <option key={item.id} value={item.id}>
                  {item.name}
                </option>
              ))}
            </select>
          </div>
        </div>

        {duplicate && (
          <AlertBanner kind="warning">Tài khoản đã có quyền này.</AlertBanner>
        )}
        {account && (account.locked || !account.verified) && (
          <AlertBanner kind="error">
            Tài khoản đang bị khóa hoặc chưa xác minh.
          </AlertBanner>
        )}

        <div>
          <button
            type="submit"
            disabled={
              !account || !scope || duplicate || account.locked || !account.verified
            }
          >
            <ShieldCheck size={16} aria-hidden="true" />
            <span>Cấp quyền</span>
          </button>
        </div>
      </form>

      {status}

      {account ? (
        <section className="stack compact">
          <div className="ue-subhead-row">
            <h2 className="ue-subhead-title">
              Quyền hiện có của {account.displayName}
            </h2>
            <span className="ue-count-pill">{grants.length} quyền</span>
          </div>
          {grants.length === 0 ? (
            <EmptyState
              title="Chưa có quyền Người tổ chức hoặc Người duyệt"
              description="Chọn vai trò và phạm vi ở biểu mẫu phía trên để cấp quyền cho tài khoản này."
            />
          ) : (
            <div className="ue-table-card">
              <table className="ue-admin-table">
                <caption className="sr-only">Quyền hiện có</caption>
                <thead>
                  <tr>
                    <th scope="col">Vai trò</th>
                    <th scope="col">Phạm vi</th>
                    <th scope="col" className="ue-admin-actions-cell">
                      Thao tác
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {grants.map((grant) => (
                    <tr
                      key={`${grant.role}-${grant.scopeId}`}
                      className="ue-admin-row"
                    >
                      <td className="ue-admin-cell-main">
                        <div className="ue-admin-primary-cell">
                          <strong>{roleLabels[grant.role]}</strong>
                        </div>
                      </td>
                      <td className="ue-admin-cell-meta" data-label="Phạm vi">
                        {fixtures.organisations.find(
                          (item) => item.id === grant.scopeId,
                        )?.name ?? grant.scopeId}
                      </td>
                      <td className="ue-admin-actions-cell">
                        <div className="ue-admin-actions-wrap">
                          <button
                            type="button"
                            className="secondary"
                            onClick={() => confirm(grant, true)}
                          >
                            <Trash2 size={15} aria-hidden="true" />
                            <span>Thu hồi</span>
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
      ) : (
        <EmptyState
          title="Chọn một tài khoản để xem quyền hiện hành"
          description="Danh sách vai trò Người tổ chức và Người duyệt sẽ hiển thị ngay khi bạn chọn tài khoản ở trên."
        />
      )}
    </div>
  );
}

function deactivateReason(org: Organisation, data: Fixtures) {
  if (
    data.organisations.some(
      (item) => item.active && item.approvalUnitId === org.id,
    )
  )
    return "Còn CLB hoạt động thuộc tuyến duyệt này.";
  const orgEvents = data.events.filter(
    (event) => event.clubId === org.id || event.unitId === org.id,
  );
  if (
    orgEvents.some(
      (event) =>
        event.status === "Submitted" ||
        (event.status === "Published" && Date.parse(event.end) > Date.now()),
    )
  ) {
    return "Còn đề xuất đang chờ hoặc sự kiện đang và sắp diễn ra.";
  }
  const orgEventIds = new Set(orgEvents.map((ev) => ev.id));
  const now = Date.now();
  const hasUnreleasedAllocation = data.sales?.reservations.some((order) => {
    if (!orgEventIds.has(order.eventId) || order.released) return false;
    if (order.status === "ISSUED") {
      return !data.sales.tickets.some((t) => t.reservationId === order.id);
    }
    if (order.status === "CONFIRMED") return true;
    if (order.status === "HOLDING") {
      return Date.parse(order.expiresAt) > now;
    }
    return false;
  });
  if (hasUnreleasedAllocation) {
    return "Còn suất vé đang giữ chưa giải phóng thuộc phạm vi tổ chức.";
  }
  const orgReservationIds = new Set(
    (data.sales?.reservations ?? [])
      .filter((r) => orgEventIds.has(r.eventId))
      .map((r) => r.id),
  );
  const hasOpenException = data.sales?.exceptions?.some(
    (ex) =>
      !ex.resolution &&
      ex.reservationId !== undefined &&
      orgReservationIds.has(ex.reservationId),
  );
  if (hasOpenException) {
    return "Còn ngoại lệ thanh toán chưa giải quyết thuộc phạm vi tổ chức.";
  }
  return "";
}

function Organisations({ fixtures }: { fixtures: Fixtures }) {
  const [editing, setEditing] = useState<Organisation | "new" | null>(null);
  const [kind, setKind] = useState<Organisation["kind"]>("CLUB");
  const { setPending, change, status } = useAdministration();
  const existing = editing && editing !== "new" ? editing : null;

  const activeCount = fixtures.organisations.filter((o) => o.active).length;
  const clubCount = fixtures.organisations.filter((o) => o.kind === "CLUB").length;
  const unitCount = fixtures.organisations.filter(
    (o) => o.kind === "APPROVAL_UNIT",
  ).length;

  function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const id = existing?.id ?? String(form.get("code") ?? "").trim();
    const name = String(form.get("name") ?? "").trim();
    const unit = String(form.get("approvalUnitId") ?? "");
    if (
      change(existing ? "Đổi tên tổ chức" : "Tạo tổ chức", name, (data) => {
        if (!name || !id) throw new Error("Nhập mã và tên tổ chức.");
        const current = data.organisations.find((item) => item.id === id);
        if (existing) {
          if (!current) throw new Error("Tổ chức không còn tồn tại.");
          current.name = name;
        } else {
          if (current) throw new Error("Mã tổ chức đã tồn tại.");
          if (
            kind === "CLUB" &&
            !data.organisations.some(
              (item) =>
                item.id === unit &&
                item.active &&
                item.kind === "APPROVAL_UNIT",
            )
          ) {
            throw new Error("Chọn đơn vị duyệt đang hoạt động.");
          }
          data.organisations.push({
            id,
            name,
            kind,
            active: true,
            approvalUnitId: kind === "CLUB" ? unit : undefined,
          });
        }
      })
    )
      setEditing(null);
  }

  return (
    <div className="ue-workspace-section" data-screen="SC-F01-05">
      <PageHeader
        eyebrow="Quản trị viên · Tổ chức"
        title="Tổ chức"
        description="Quản lý câu lạc bộ và đơn vị duyệt. Mã, loại và tuyến duyệt được giữ cố định sau khi tạo."
        actions={
          <button
            type="button"
            onClick={() => {
              setKind("CLUB");
              setEditing("new");
            }}
          >
            <Plus size={16} aria-hidden="true" />
            <span>Tạo tổ chức</span>
          </button>
        }
      />

      <div className="ue-summary-strip" aria-label="Tổng quan tổ chức">
        <div className="ue-summary-tile">
          <span className="ue-summary-label">Tổng tổ chức</span>
          <strong className="ue-summary-value">
            {fixtures.organisations.length}
          </strong>
        </div>
        <div className="ue-summary-tile">
          <span className="ue-summary-label">Đang hoạt động</span>
          <strong className="ue-summary-value">{activeCount}</strong>
        </div>
        <div className="ue-summary-tile">
          <span className="ue-summary-label">Câu lạc bộ</span>
          <strong className="ue-summary-value">{clubCount}</strong>
        </div>
        <div className="ue-summary-tile">
          <span className="ue-summary-label">Đơn vị duyệt</span>
          <strong className="ue-summary-value">{unitCount}</strong>
        </div>
      </div>

      {editing && (
        <form
          className="ue-form-section"
          key={existing?.id ?? "new"}
          onSubmit={save}
        >
          <div className="ue-form-section-head">
            <h2>{existing ? "Đổi tên tổ chức" : "Tạo tổ chức"}</h2>
            {existing && (
              <p>
                {existing.id} · Mã, loại và tuyến duyệt được giữ cố định.
              </p>
            )}
          </div>
          {!existing && (
            <div className="form-grid">
              <div className="stack compact">
                <label htmlFor="org-code">Mã tổ chức</label>
                <input id="org-code" name="code" required />
              </div>
              <div className="stack compact">
                <label htmlFor="organisation-kind">Loại</label>
                <select
                  id="organisation-kind"
                  value={kind}
                  onChange={(event) =>
                    setKind(event.target.value as typeof kind)
                  }
                >
                  <option value="CLUB">CLB</option>
                  <option value="APPROVAL_UNIT">Đơn vị duyệt</option>
                </select>
              </div>
              {kind === "CLUB" && (
                <div className="stack compact">
                  <label htmlFor="organisation-route">Tuyến duyệt</label>
                  <select
                    id="organisation-route"
                    name="approvalUnitId"
                    required
                  >
                    <option value="">Chọn đơn vị duyệt</option>
                    {fixtures.organisations
                      .filter(
                        (item) =>
                          item.active && item.kind === "APPROVAL_UNIT",
                      )
                      .map((item) => (
                        <option key={item.id} value={item.id}>
                          {item.name}
                        </option>
                      ))}
                  </select>
                </div>
              )}
            </div>
          )}
          <div className="stack compact">
            <label htmlFor="org-name">Tên tổ chức</label>
            <input
              id="org-name"
              name="name"
              defaultValue={existing?.name}
              required
            />
          </div>
          <div className="actions">
            <button type="submit">Lưu tổ chức</button>
            <button
              type="button"
              className="secondary"
              onClick={() => setEditing(null)}
            >
              Hủy
            </button>
          </div>
        </form>
      )}

      {status}

      <div className="ue-table-card">
        <table className="ue-admin-table">
          <caption className="sr-only">Danh sách tổ chức</caption>
          <thead>
            <tr>
              <th scope="col">Tổ chức</th>
              <th scope="col">Loại và tuyến duyệt</th>
              <th scope="col">Trạng thái</th>
              <th scope="col" className="ue-admin-actions-cell">
                Thao tác
              </th>
            </tr>
          </thead>
          <tbody>
            {fixtures.organisations.map((org) => {
              const reason = deactivateReason(org, fixtures);
              const routeLabel =
                org.kind === "CLUB"
                  ? "CLB · " +
                    (fixtures.organisations.find(
                      (item) => item.id === org.approvalUnitId,
                    )?.name ?? "—")
                  : "Đơn vị duyệt";
              return (
                <tr key={org.id} className="ue-admin-row">
                  <td className="ue-admin-cell-main">
                    <div className="ue-admin-primary-cell">
                      <strong>{org.name}</strong>
                      <small>
                        <code>{org.id}</code>
                      </small>
                    </div>
                  </td>
                  <td className="ue-admin-cell-meta" data-label="Loại">
                    {routeLabel}
                  </td>
                  <td className="ue-admin-cell-badge">
                    <span
                      className={`badge ${org.active ? "success" : "neutral"}`}
                    >
                      {org.active ? "Đang hoạt động" : "Đã vô hiệu hóa"}
                    </span>
                  </td>
                  <td className="ue-admin-actions-cell">
                    <div className="ue-admin-actions-wrap">
                      <button
                        type="button"
                        className="secondary"
                        onClick={() => setEditing(org)}
                      >
                        <Pencil size={14} aria-hidden="true" />
                        <span>Đổi tên</span>
                      </button>
                      {org.active &&
                        (reason ? (
                          <span className="ue-admin-sub">
                            Chưa thể vô hiệu hóa: {reason}
                          </span>
                        ) : (
                          <button
                            type="button"
                            className="secondary"
                            onClick={() =>
                              setPending({
                                label: "Vô hiệu hóa tổ chức",
                                target: org.name,
                                description:
                                  "Vô hiệu hóa " +
                                  org.name +
                                  ". Tổ chức sẽ không còn hoạt động trong dữ liệu mẫu.",
                                apply(data) {
                                  const current = data.organisations.find(
                                    (item) => item.id === org.id,
                                  );
                                  if (!current?.active)
                                    throw new Error("Tổ chức đã vô hiệu hóa.");
                                  const nextReason = deactivateReason(
                                    current,
                                    data,
                                  );
                                  if (nextReason) throw new Error(nextReason);
                                  current.active = false;
                                },
                              })
                            }
                          >
                            <Ban size={14} aria-hidden="true" />
                            <span>Vô hiệu hóa</span>
                          </button>
                        ))}
                    </div>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
}

function Accounts({ fixtures }: { fixtures: Fixtures }) {
  const { setPending, status } = useAdministration();
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState<"ALL" | "ACTIVE" | "LOCKED" | "UNVERIFIED">(
    "ALL",
  );

  const activeCount = fixtures.accounts.filter(
    (a) => !a.locked && a.verified,
  ).length;
  const lockedCount = fixtures.accounts.filter((a) => a.locked).length;
  const unverifiedCount = fixtures.accounts.filter(
    (a) => !a.locked && !a.verified,
  ).length;

  const q = query.trim().toLowerCase();
  const filtered = fixtures.accounts.filter((account) => {
    const matchesStatus =
      filter === "ALL" ||
      (filter === "ACTIVE" && !account.locked && account.verified) ||
      (filter === "LOCKED" && account.locked) ||
      (filter === "UNVERIFIED" && !account.locked && !account.verified);
    if (!matchesStatus) return false;
    if (!q) return true;
    return (
      account.displayName.toLowerCase().includes(q) ||
      account.email.toLowerCase().includes(q)
    );
  });

  return (
    <div className="ue-workspace-section" data-screen="SC-F01-06">
      <PageHeader
        eyebrow="Quản trị viên · Tài khoản"
        title="Tài khoản quản trị"
        description="Khóa hoặc mở khóa tài khoản thường. Tài khoản Quản trị viên được bảo vệ khỏi thao tác khóa."
      />

      <div className="ue-summary-strip" aria-label="Lọc nhanh trạng thái tài khoản">
        <button
          type="button"
          className={`ue-summary-tile ${filter === "ALL" ? "is-selected" : ""}`}
          onClick={() => setFilter("ALL")}
        >
          <span className="ue-summary-label">Tất cả</span>
          <strong className="ue-summary-value">{fixtures.accounts.length}</strong>
        </button>
        <button
          type="button"
          className={`ue-summary-tile ${filter === "ACTIVE" ? "is-selected" : ""}`}
          onClick={() => setFilter("ACTIVE")}
        >
          <span className="ue-summary-label">Đang hoạt động</span>
          <strong className="ue-summary-value">{activeCount}</strong>
        </button>
        <button
          type="button"
          className={`ue-summary-tile ${filter === "LOCKED" ? "is-selected" : ""}`}
          onClick={() => setFilter("LOCKED")}
        >
          <span className="ue-summary-label">Đã khóa</span>
          <strong className="ue-summary-value">{lockedCount}</strong>
        </button>
        <button
          type="button"
          className={`ue-summary-tile ${filter === "UNVERIFIED" ? "is-selected" : ""}`}
          onClick={() => setFilter("UNVERIFIED")}
        >
          <span className="ue-summary-label">Chưa xác minh</span>
          <strong className="ue-summary-value">{unverifiedCount}</strong>
        </button>
      </div>

      <div className="ue-filter-surface">
        <SearchInput
          id="admin-accounts-search"
          label="Tìm tài khoản"
          placeholder="Tìm theo tên hoặc email…"
          value={query}
          onChange={setQuery}
        />
      </div>

      {status}

      {filtered.length === 0 ? (
        <EmptyState
          title="Không tìm thấy tài khoản phù hợp"
          description="Thử thay đổi từ khóa tìm kiếm hoặc chọn bộ lọc Tất cả."
          action={
            <button
              type="button"
              className="secondary"
              onClick={() => {
                setQuery("");
                setFilter("ALL");
              }}
            >
              Xóa bộ lọc
            </button>
          }
        />
      ) : (
        <div className="ue-table-card">
          <table className="ue-admin-table">
            <caption className="sr-only">Danh sách tài khoản</caption>
            <thead>
              <tr>
                <th scope="col">Tài khoản</th>
                <th scope="col">Trạng thái</th>
                <th scope="col" className="ue-admin-actions-cell">
                  Thao tác
                </th>
              </tr>
            </thead>
            <tbody>
              {filtered.map((account) => {
                const label = account.locked ? "Mở khóa" : "Khóa tài khoản";
                const isAdmin = hasRole(account, "ADMINISTRATOR");
                return (
                  <tr key={account.id} className="ue-admin-row">
                    <td className="ue-admin-cell-main">
                      <div className="ue-admin-primary-cell">
                        <strong>{account.displayName}</strong>
                        <small>{account.email}</small>
                      </div>
                    </td>
                    <td className="ue-admin-cell-badge">
                      <span
                        className={`badge ${
                          account.locked
                            ? "error"
                            : account.verified
                              ? "success"
                              : "waiting"
                        }`}
                      >
                        {account.locked
                          ? "Đã khóa"
                          : account.verified
                            ? "Đang hoạt động"
                            : "Chưa xác minh"}
                      </span>
                    </td>
                    <td className="ue-admin-actions-cell">
                      <div className="ue-admin-actions-wrap">
                        {isAdmin ? (
                          <span className="ue-admin-sub">
                            Tài khoản quản trị viên
                          </span>
                        ) : (
                          <button
                            type="button"
                            className="secondary"
                            onClick={() =>
                              setPending({
                                label,
                                target: account.displayName,
                                description:
                                  label +
                                  " cho " +
                                  account.displayName +
                                  (account.locked
                                    ? "."
                                    : ". Phiên đang mở của tài khoản sẽ mất hiệu lực."),
                                apply(data) {
                                  const current = data.accounts.find(
                                    (item) => item.id === account.id,
                                  );
                                  if (
                                    !current ||
                                    hasRole(current, "ADMINISTRATOR")
                                  )
                                    throw new Error(
                                      "Không thể thay đổi tài khoản này.",
                                    );
                                  if (current.locked !== account.locked)
                                    throw new Error(
                                      "Tài khoản đã đổi trạng thái.",
                                    );
                                  current.locked = !current.locked;
                                },
                              })
                            }
                          >
                            {account.locked ? (
                              <Unlock size={14} aria-hidden="true" />
                            ) : (
                              <Lock size={14} aria-hidden="true" />
                            )}
                            <span>{label}</span>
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
    </div>
  );
}

function Audit({ fixtures }: { fixtures: Fixtures }) {
  const [page, setPage] = useState(1);
  const size = 8;
  const pages = Math.max(1, Math.ceil(fixtures.audit.length / size));
  const current = Math.min(page, pages);
  const slice = fixtures.audit.slice((current - 1) * size, current * size);

  return (
    <div className="ue-workspace-section" data-screen="SC-F01-08">
      <PageHeader
        eyebrow="Quản trị viên · Kiểm toán"
        title="Nhật ký thao tác"
        description={`Tổng cộng ${fixtures.audit.length} bản ghi bất biến theo thứ tự mới nhất trước (chỉ đọc).`}
      />

      {slice.length === 0 ? (
        <EmptyState
          title="Chưa có bản ghi nhật ký"
          description="Mọi thao tác quản trị và đối soát sẽ được ghi nhận bất biến tại đây."
        />
      ) : (
        <div className="ue-table-card">
          <table className="ue-admin-table">
            <caption className="sr-only">Nhật ký thao tác</caption>
            <thead>
              <tr>
                <th scope="col">Thao tác &amp; Đích</th>
                <th scope="col">Người thực hiện</th>
                <th scope="col">Thời điểm (GMT+7)</th>
                <th scope="col">Kết quả</th>
              </tr>
            </thead>
            <tbody>
              {slice.map((entry) => (
                <tr key={entry.id} className="ue-admin-row">
                  <td className="ue-admin-cell-main">
                    <div className="ue-admin-primary-cell">
                      <strong>{entry.action}</strong>
                      <small>{entry.target}</small>
                    </div>
                  </td>
                  <td className="ue-admin-cell-meta" data-label="Người thực hiện">
                    {entry.actor}
                  </td>
                  <td className="ue-admin-cell-meta" data-label="Thời điểm">
                    {formatDate(entry.at)}
                  </td>
                  <td className="ue-admin-cell-badge">
                    <span className="badge success">Đã ghi nhận</span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      <nav className="ue-pagination" aria-label="Phân trang nhật ký">
        <button
          type="button"
          className="secondary"
          disabled={current === 1}
          onClick={() => setPage(current - 1)}
        >
          <ChevronLeft size={16} aria-hidden="true" />
          <span>Trang trước</span>
        </button>
        <span className="ue-pagination-status">
          Trang {current} / {pages}
        </span>
        <button
          type="button"
          className="secondary"
          disabled={current === pages}
          onClick={() => setPage(current + 1)}
        >
          <span>Trang sau</span>
          <ChevronRight size={16} aria-hidden="true" />
        </button>
      </nav>
    </div>
  );
}
