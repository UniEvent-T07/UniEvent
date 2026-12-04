"use client";

import { useState } from "react";
import type { FormEvent } from "react";
import { roleLabels } from "../role-assignment";
import type { RoleAssignment } from "../role-assignment";
import { formatDate, hasRole } from "./fixtures";
import type { Fixtures, Organisation } from "./fixtures";
import { Feedback, useUniEvent } from "./shell";
import { Confirm, DataTable, StateError } from "./ui";

export function Administration({ fixtures, section }: { fixtures: Fixtures; section: string }) {
  return <section className="stack">
    <p className="scope-label">Quản trị viên</p>
    {section === "roles" ? <Roles fixtures={fixtures} /> :
      section === "organisations" ? <Organisations fixtures={fixtures} /> :
      section === "accounts" ? <Accounts fixtures={fixtures} /> : <Audit fixtures={fixtures} />}
  </section>;
}

function useAdministration() {
  const { update } = useUniEvent();
  const [pending, setPending] = useState<{ label: string; target: string; description: string; apply: (data: Fixtures) => void } | null>(null);
  const [feedback, setFeedback] = useState({ error: "", message: "" });
  function change(label: string, target: string, apply: (data: Fixtures) => void) {
    const result = update(label, target, apply);
    setFeedback({ error: result, message: result ? "" : "Đã lưu thay đổi mẫu." });
    return !result;
  }
  const status = <>
    <StateError message={feedback.error} />
    {feedback.message && <Feedback kind="success">{feedback.message}</Feedback>}
    {pending && <Confirm title={pending.label} label="Xác nhận" onClose={() => setPending(null)}
      onConfirm={() => { change(pending.label, pending.target, pending.apply); setPending(null); }}>
      <p>{pending.description}</p>
    </Confirm>}
  </>;
  return { setPending, change, status };
}

function Roles({ fixtures }: { fixtures: Fixtures }) {
  const [accountId, setAccountId] = useState("");
  const [role, setRole] = useState<"ORGANISER" | "APPROVER">("ORGANISER");
  const [scopeId, setScopeId] = useState("");
  const { setPending, status } = useAdministration();
  const account = fixtures.accounts.find((user) => user.id === accountId);
  const scopeType = role === "ORGANISER" ? "CLUB" : "APPROVAL_UNIT";
  const scopes = fixtures.organisations.filter((item) => item.kind === scopeType && item.active);
  const scope = scopes.find((item) => item.id === scopeId);
  const grants = account?.roles.filter((item) => item.role === "ORGANISER" || item.role === "APPROVER") ?? [];
  const duplicate = grants.some((item) => item.role === role && item.scopeId === scopeId);
  function confirm(grant: RoleAssignment, revoke: boolean) {
    if (!account) return;
    const scopeName = fixtures.organisations.find((item) => item.id === grant.scopeId)?.name ?? grant.scopeId;
    setPending({ label: revoke ? "Thu hồi quyền" : "Cấp quyền", target: account.displayName,
      description: account.displayName + " · " + roleLabels[grant.role] + " · " + scopeName,
      apply(data) {
        const target = data.accounts.find((item) => item.id === account.id);
        if (!target) throw new Error("Không tìm thấy tài khoản.");
        const matches = (item: RoleAssignment) => item.role === grant.role && item.scopeId === grant.scopeId;
        if (revoke) {
          if (!target.roles.some(matches)) throw new Error("Quyền này đã được thu hồi.");
          target.roles = target.roles.filter((item) => !matches(item));
        } else {
          if (target.locked || !target.verified || hasRole(target, "ADMINISTRATOR") ||
            !data.organisations.some((item) => item.id === grant.scopeId && item.active && item.kind === grant.scopeType)) {
            throw new Error("Tài khoản hoặc phạm vi không đủ điều kiện cấp quyền.");
          }
          if (target.roles.some(matches)) throw new Error("Tài khoản đã có quyền này.");
          target.roles.push(grant);
        }
      },
    });
  }
  return <div className="stack" data-screen="SC-F01-04">
    <h1>Cấp quyền</h1>
    <form className="panel stack" onSubmit={(event) => { event.preventDefault(); if (scope) confirm({ role, scopeId, scopeType }, false); }}>
      <div className="stack compact"><label htmlFor="role-account">Tài khoản</label>
      <select id="role-account" value={accountId} onChange={(event) => setAccountId(event.target.value)} required>
        <option value="">Chọn tài khoản</option>
        {fixtures.accounts.filter((item) => !hasRole(item, "ADMINISTRATOR")).map((item) =>
          <option key={item.id} value={item.id}>{item.displayName}</option>)}
      </select></div>
      <div className="form-grid">
        <div className="stack compact"><label htmlFor="role-kind">Vai trò</label>
        <select id="role-kind" value={role} onChange={(event) => { setRole(event.target.value as typeof role); setScopeId(""); }}>
          <option value="ORGANISER">Người tổ chức</option><option value="APPROVER">Người duyệt</option>
        </select></div>
        <div className="stack compact"><label htmlFor="role-scope">Phạm vi</label>
        <select id="role-scope" value={scopeId} onChange={(event) => setScopeId(event.target.value)} required>
          <option value="">Chọn phạm vi</option>{scopes.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}
        </select></div>
      </div>
      {duplicate && <Feedback>Tài khoản đã có quyền này.</Feedback>}
      {account && (account.locked || !account.verified) && <Feedback>Tài khoản đang bị khóa hoặc chưa xác minh.</Feedback>}
      <div><button disabled={!account || !scope || duplicate || account.locked || !account.verified}>Cấp quyền</button></div>
    </form>
    {status}
    {account && <DataTable caption="Quyền hiện có" headings={["Vai trò", "Phạm vi", "Thao tác"]}
      rows={grants.map((grant) => [
        roleLabels[grant.role], fixtures.organisations.find((item) => item.id === grant.scopeId)?.name ?? grant.scopeId,
        <button key={grant.scopeId} className="secondary" onClick={() => confirm(grant, true)}>Thu hồi</button>,
      ])} />}
  </div>;
}

function deactivateReason(org: Organisation, data: Fixtures) {
  if (data.organisations.some((item) => item.active && item.approvalUnitId === org.id)) return "Còn CLB hoạt động thuộc tuyến duyệt này.";
  if (data.events.some((event) => (event.clubId === org.id || event.unitId === org.id) &&
    (event.status === "Submitted" || (event.status === "Published" && Date.parse(event.end) > Date.now())))) {
    return "Còn đề xuất đang chờ hoặc sự kiện đang và sắp diễn ra.";
  }
  return "";
}

function Organisations({ fixtures }: { fixtures: Fixtures }) {
  const [editing, setEditing] = useState<Organisation | "new" | null>(null);
  const [kind, setKind] = useState<Organisation["kind"]>("CLUB");
  const { setPending, change, status } = useAdministration();
  const existing = editing && editing !== "new" ? editing : null;
  function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const id = existing?.id ?? String(form.get("code") ?? "").trim();
    const name = String(form.get("name") ?? "").trim();
    const unit = String(form.get("approvalUnitId") ?? "");
    if (change(existing ? "Đổi tên tổ chức" : "Tạo tổ chức", name, (data) => {
      if (!name || !id) throw new Error("Nhập mã và tên tổ chức.");
      const current = data.organisations.find((item) => item.id === id);
      if (existing) {
        if (!current) throw new Error("Tổ chức không còn tồn tại.");
        current.name = name;
      } else {
        if (current) throw new Error("Mã tổ chức đã tồn tại.");
        if (kind === "CLUB" && !data.organisations.some((item) => item.id === unit && item.active && item.kind === "APPROVAL_UNIT")) {
          throw new Error("Chọn đơn vị duyệt đang hoạt động.");
        }
        data.organisations.push({ id, name, kind, active: true, approvalUnitId: kind === "CLUB" ? unit : undefined });
      }
    })) setEditing(null);
  }
  return <div className="stack" data-screen="SC-F01-05">
    <div className="list-heading"><h1>Tổ chức</h1><button onClick={() => { setKind("CLUB"); setEditing("new"); }}>Tạo tổ chức</button></div>
    <DataTable caption="Tổ chức" headings={["Tổ chức", "Loại và tuyến duyệt", "Trạng thái", "Thao tác"]}
      rows={fixtures.organisations.map((org) => {
        const reason = deactivateReason(org, fixtures);
        return [<span key={org.id}><strong>{org.name}</strong><br />{org.id}</span>,
          org.kind === "CLUB" ? "CLB · " + (fixtures.organisations.find((item) => item.id === org.approvalUnitId)?.name ?? "—") : "Đơn vị duyệt",
          org.active ? "Đang hoạt động" : "Đã vô hiệu hóa",
          <div key="actions" className="stack compact"><button className="secondary" onClick={() => setEditing(org)}>Đổi tên</button>
            {org.active && (reason ? <small>Chưa thể vô hiệu hóa. {reason}</small> :
              <button className="secondary" onClick={() => setPending({ label: "Vô hiệu hóa tổ chức", target: org.name,
                description: "Vô hiệu hóa " + org.name + ". Tổ chức sẽ không còn hoạt động trong bản mẫu.",
                apply(data) {
                  const current = data.organisations.find((item) => item.id === org.id);
                  if (!current?.active) throw new Error("Tổ chức đã vô hiệu hóa.");
                  const reason = deactivateReason(current, data);
                  if (reason) throw new Error(reason);
                  current.active = false;
                },
              })}>Vô hiệu hóa</button>)}</div>];
      })} />
    {editing && <form className="panel stack" key={existing?.id ?? "new"} onSubmit={save}>
      <h2>{existing ? "Đổi tên tổ chức" : "Tạo tổ chức"}</h2>
      {existing ? <p>{existing.id} · Mã, loại và tuyến duyệt được giữ cố định.</p> : <>
        <label>Mã tổ chức<input name="code" required /></label>
        <div className="stack compact"><label htmlFor="organisation-kind">Loại</label>
        <select id="organisation-kind" value={kind} onChange={(event) => setKind(event.target.value as typeof kind)}>
          <option value="CLUB">CLB</option><option value="APPROVAL_UNIT">Đơn vị duyệt</option>
        </select></div>
        {kind === "CLUB" && <div className="stack compact"><label htmlFor="organisation-route">Tuyến duyệt</label>
          <select id="organisation-route" name="approvalUnitId" required>
          <option value="">Chọn đơn vị duyệt</option>
          {fixtures.organisations.filter((item) => item.active && item.kind === "APPROVAL_UNIT").map((item) =>
            <option key={item.id} value={item.id}>{item.name}</option>)}</select></div>}
      </>}
      <label>Tên tổ chức<input name="name" defaultValue={existing?.name} required /></label>
      <div className="actions"><button>Lưu tổ chức</button><button type="button" className="secondary" onClick={() => setEditing(null)}>Hủy</button></div>
    </form>}
    {status}
  </div>;
}

function Accounts({ fixtures }: { fixtures: Fixtures }) {
  const { setPending, status } = useAdministration();
  return <div className="stack" data-screen="SC-F01-06">
    <h1>Tài khoản quản trị</h1>
    <DataTable caption="Tài khoản" headings={["Tài khoản", "Email trường", "Trạng thái", "Thao tác"]}
      rows={fixtures.accounts.map((account) => {
        const label = account.locked ? "Mở khóa" : "Khóa tài khoản";
        return [account.displayName, account.email, account.locked ? "Đã khóa" : account.verified ? "Đang hoạt động" : "Chưa xác minh",
          hasRole(account, "ADMINISTRATOR") ? "Tài khoản quản trị viên" :
            <button key={account.id} className="secondary" onClick={() => setPending({
              label, target: account.displayName, description: label + " cho " + account.displayName +
                (account.locked ? "." : ". Phiên đang mở của tài khoản sẽ mất hiệu lực."),
              apply(data) {
                const current = data.accounts.find((item) => item.id === account.id);
                if (!current || hasRole(current, "ADMINISTRATOR")) throw new Error("Không thể thay đổi tài khoản này.");
                if (current.locked !== account.locked) throw new Error("Tài khoản đã đổi trạng thái.");
                current.locked = !current.locked;
              },
            })}>{label}</button>];
      })} />
    {status}
  </div>;
}

function Audit({ fixtures }: { fixtures: Fixtures }) {
  const [page, setPage] = useState(1);
  const size = 8;
  const pages = Math.max(1, Math.ceil(fixtures.audit.length / size));
  const current = Math.min(page, pages);
  return <div className="stack" data-screen="SC-F01-08">
    <h1>Nhật ký thao tác</h1>
    <p className="scroll-hint">Cuộn ngang để xem các cột còn lại.</p>
    <div className="audit-table"><DataTable caption="Nhật ký thao tác, có thể cuộn ngang"
      headings={["Thời điểm (GMT+7)", "Người thực hiện", "Thao tác", "Đích", "Kết quả"]}
      rows={fixtures.audit.slice((current - 1) * size, current * size).map((entry) =>
        [formatDate(entry.at), entry.actor, entry.action, entry.target, "Đã ghi nhận"])} /></div>
    <div className="actions"><button className="secondary" disabled={current === 1} onClick={() => setPage(current - 1)}>Trang trước</button>
      <span>Trang {current}/{pages}</span><button className="secondary" disabled={current === pages} onClick={() => setPage(current + 1)}>Trang sau</button></div>
  </div>;
}
