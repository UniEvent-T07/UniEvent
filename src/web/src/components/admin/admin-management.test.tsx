// @vitest-environment jsdom

import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import AdministratorAccountsManager from "./admin-accounts-manager";
import AdministratorAuditLogsViewer from "./admin-audit-logs-viewer";
import AdministratorOrganisationsManager from "./admin-organisations-manager";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

const baseOrganisationsPayload = {
  organisations: [
    {
      id: "org_unit_a",
      code: "org_unit_a",
      name: "Approval Unit A",
      type: "APPROVAL_UNIT" as const,
      status: "ACTIVE" as const,
      approvalUnitId: null,
      approvalUnit: null,
      deactivationBlockers: [
        {
          code: "ACTIVE_DEPENDENT_CLUB" as const,
          count: 1,
          message: "Còn 1 CLB đang hoạt động thuộc tuyến duyệt này.",
        },
      ],
    },
    {
      id: "org_club_clean",
      code: "org_club_clean",
      name: "Clean Club",
      type: "CLUB" as const,
      status: "ACTIVE" as const,
      approvalUnitId: "org_unit_a",
      approvalUnit: {
        id: "org_unit_a",
        code: "org_unit_a",
        name: "Approval Unit A",
        status: "ACTIVE" as const,
      },
      deactivationBlockers: [],
    },
  ],
  activeApprovalUnits: [
    {
      id: "org_unit_a",
      code: "org_unit_a",
      name: "Approval Unit A",
      status: "ACTIVE" as const,
    },
  ],
};

const baseAccountsPayload = {
  accounts: [
    {
      id: "usr_admin",
      code: "usr_admin",
      displayName: "Administrator",
      email: "usr_admin@unievent.example",
      status: "ACTIVE" as const,
      emailVerified: true,
      isAdministrator: true,
      roles: [
        { role: "ADMINISTRATOR" as const, scopeType: null, scopeId: null },
      ],
      activeSessionCount: 1,
    },
    {
      id: "usr_attendee",
      code: "usr_attendee",
      displayName: "Attendee",
      email: "usr_attendee@unievent.example",
      status: "ACTIVE" as const,
      emailVerified: true,
      isAdministrator: false,
      roles: [{ role: "ATTENDEE" as const, scopeType: null, scopeId: null }],
      activeSessionCount: 2,
    },
    {
      id: "usr_attendee_locked",
      code: "usr_attendee_locked",
      displayName: "Locked Attendee",
      email: "usr_attendee_locked@unievent.example",
      status: "LOCKED" as const,
      emailVerified: true,
      isAdministrator: false,
      roles: [{ role: "ATTENDEE" as const, scopeType: null, scopeId: null }],
      activeSessionCount: 0,
    },
  ],
};

describe("F01 #103 Admin Management Web components", () => {
  it("AdministratorOrganisationsManager creates, renames, displays BR-10 blockers, and deactivates via API", async () => {
    const createdOrg = {
      id: "org_club_new",
      code: "org_club_new",
      name: "CLB AI",
      type: "CLUB" as const,
      status: "ACTIVE" as const,
      approvalUnitId: "org_unit_a",
      approvalUnit: {
        id: "org_unit_a",
        code: "org_unit_a",
        name: "Approval Unit A",
        status: "ACTIVE" as const,
      },
      deactivationBlockers: [],
    };
    const afterCreate = {
      ...baseOrganisationsPayload,
      organisations: [...baseOrganisationsPayload.organisations, createdOrg],
    };
    const renamedOrg = { ...createdOrg, name: "CLB AI HCMUS" };
    const afterRename = {
      ...baseOrganisationsPayload,
      organisations: [...baseOrganisationsPayload.organisations, renamedOrg],
    };
    const deactivatedOrg = {
      ...baseOrganisationsPayload.organisations[1],
      status: "DISABLED" as const,
    };
    const afterDeactivate = {
      ...baseOrganisationsPayload,
      organisations: [
        baseOrganisationsPayload.organisations[0],
        deactivatedOrg,
        renamedOrg,
      ],
    };

    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(Response.json(baseOrganisationsPayload))
      .mockResolvedValueOnce(Response.json(createdOrg, { status: 201 }))
      .mockResolvedValueOnce(Response.json(afterCreate))
      .mockResolvedValueOnce(Response.json(renamedOrg))
      .mockResolvedValueOnce(Response.json(afterRename))
      .mockResolvedValueOnce(Response.json(deactivatedOrg))
      .mockResolvedValueOnce(Response.json(afterDeactivate));
    vi.stubGlobal("fetch", fetchMock);

    render(<AdministratorOrganisationsManager />);
    await screen.findByText("Quản lý tổ chức");

    // Blocked org displays BR-10 blocker and disables deactivate button
    expect(
      screen.getByText(/Còn 1 CLB đang hoạt động thuộc tuyến duyệt này/),
    ).toBeTruthy();
    const blockedBtn = screen.getByRole<HTMLButtonElement>("button", {
      name: "Vô hiệu hóa Approval Unit A",
    });
    expect(blockedBtn.disabled).toBe(true);

    // Create new Club
    fireEvent.change(screen.getByLabelText("Mã tổ chức"), {
      target: { value: "org_club_new" },
    });
    fireEvent.change(screen.getByLabelText("Tên tổ chức"), {
      target: { value: "CLB AI" },
    });
    fireEvent.change(screen.getByLabelText("Đơn vị duyệt đang hoạt động"), {
      target: { value: "org_unit_a" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Tạo tổ chức" }));

    await screen.findByText(/Đã tạo tổ chức CLB AI \(org_club_new\)/);
    expect(fetchMock).toHaveBeenNthCalledWith(
      2,
      "/api/admin/organisations",
      expect.objectContaining({
        method: "POST",
        body: JSON.stringify({
          code: "org_club_new",
          name: "CLB AI",
          type: "CLUB",
          approvalUnitId: "org_unit_a",
        }),
      }),
    );

    // Rename newly created Club (only name sent)
    fireEvent.click(screen.getByRole("button", { name: "Đổi tên CLB AI" }));
    fireEvent.change(screen.getByLabelText("Tên tổ chức mới"), {
      target: { value: "CLB AI HCMUS" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Lưu tên mới" }));

    await screen.findByText(
      /Đã đổi tên tổ chức org_club_new thành CLB AI HCMUS/,
    );
    expect(fetchMock).toHaveBeenNthCalledWith(
      4,
      "/api/admin/organisations/org_club_new",
      expect.objectContaining({
        method: "PATCH",
        body: JSON.stringify({ name: "CLB AI HCMUS" }),
      }),
    );

    const deactivate = screen.getByRole("button", {
      name: "Vô hiệu hóa Clean Club",
    });
    fireEvent.click(deactivate);
    fireEvent.click(screen.getByRole("button", { name: "Hủy" }));
    await waitFor(() => expect(document.activeElement).toBe(deactivate));

    // Deactivate dependency-free Clean Club via ConfirmModal
    fireEvent.click(
      screen.getByRole("button", { name: "Vô hiệu hóa Clean Club" }),
    );
    fireEvent.click(
      screen.getByRole("button", { name: "Xác nhận vô hiệu hóa" }),
    );

    await screen.findByText(/Đã vô hiệu hóa tổ chức Clean Club/);
    await waitFor(() =>
      expect(fetchMock).toHaveBeenNthCalledWith(
        6,
        "/api/admin/organisations/org_club_clean/deactivate",
        expect.objectContaining({ method: "POST" }),
      ),
    );
  });

  it("AdministratorAccountsManager protects Administrator accounts and locks/unlocks non-Admin accounts via API", async () => {
    const afterLock = {
      accounts: [
        baseAccountsPayload.accounts[0],
        {
          ...baseAccountsPayload.accounts[1],
          status: "LOCKED" as const,
          activeSessionCount: 0,
        },
        baseAccountsPayload.accounts[2],
      ],
    };
    const afterUnlock = {
      accounts: [
        baseAccountsPayload.accounts[0],
        afterLock.accounts[1],
        {
          ...baseAccountsPayload.accounts[2],
          status: "ACTIVE" as const,
          activeSessionCount: 0,
        },
      ],
    };

    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(Response.json(baseAccountsPayload))
      .mockResolvedValueOnce(
        Response.json({ ...afterLock.accounts[1], revokedSessions: 2 }),
      )
      .mockResolvedValueOnce(Response.json(afterLock))
      .mockResolvedValueOnce(Response.json(afterUnlock.accounts[2]))
      .mockResolvedValueOnce(Response.json(afterUnlock));
    vi.stubGlobal("fetch", fetchMock);

    render(<AdministratorAccountsManager />);
    await screen.findByText("Khóa và mở khóa tài khoản");

    // Administrator cannot be locked
    expect(screen.getByText("Tài khoản quản trị viên")).toBeTruthy();
    expect(
      screen.queryByRole("button", { name: "Khóa tài khoản Administrator" }),
    ).toBeNull();

    // Lock active Attendee
    fireEvent.click(
      screen.getByRole("button", { name: "Khóa tài khoản Attendee" }),
    );
    fireEvent.click(screen.getByRole("button", { name: "Xác nhận khóa" }));
    await screen.findByText(/Đã khóa tài khoản Attendee/);
    expect(fetchMock).toHaveBeenNthCalledWith(
      2,
      "/api/admin/accounts/usr_attendee/lock",
      expect.objectContaining({ method: "POST" }),
    );

    // Unlock locked Attendee
    fireEvent.click(
      screen.getByRole("button", { name: "Mở khóa tài khoản Locked Attendee" }),
    );
    fireEvent.click(screen.getByRole("button", { name: "Xác nhận mở khóa" }));
    await screen.findByText(/Đã mở khóa tài khoản Locked Attendee/);
    expect(fetchMock).toHaveBeenNthCalledWith(
      4,
      "/api/admin/accounts/usr_attendee_locked/unlock",
      expect.objectContaining({ method: "POST" }),
    );
  });

  it("AdministratorAccountsManager retries only read when refresh fails after lock", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(Response.json(baseAccountsPayload))
      .mockResolvedValueOnce(
        Response.json({
          ...baseAccountsPayload.accounts[1],
          status: "LOCKED",
          revokedSessions: 1,
        }),
      )
      .mockResolvedValueOnce(new Response(null, { status: 500 }))
      .mockResolvedValueOnce(Response.json(baseAccountsPayload));
    vi.stubGlobal("fetch", fetchMock);

    render(<AdministratorAccountsManager />);
    await screen.findByText("Khóa và mở khóa tài khoản");
    fireEvent.click(
      screen.getByRole("button", { name: "Khóa tài khoản Attendee" }),
    );
    fireEvent.click(screen.getByRole("button", { name: "Xác nhận khóa" }));

    await screen.findByText(/Chưa tải lại được danh sách/);
    fireEvent.click(screen.getByRole("button", { name: "Thử lại" }));
    await screen.findByText("Khóa và mở khóa tài khoản");

    expect(
      fetchMock.mock.calls.filter(([, options]) => options?.method === "POST"),
    ).toHaveLength(1);
  });

  it("AdministratorAuditLogsViewer displays immutable newest-first entries and paginates", async () => {
    const page1Payload = {
      items: [
        {
          id: "audit_2",
          occurredAt: "2026-12-17T09:05:00.000Z",
          actorId: "usr_admin",
          actor: {
            id: "usr_admin",
            code: "usr_admin",
            displayName: "Administrator",
          },
          action: "ACCOUNT_LOCKED",
          targetType: "User",
          targetId: "usr_attendee",
          scopeType: null,
          scopeId: null,
          result: "SUCCESS",
        },
      ],
      page: 1,
      pageSize: 20,
      total: 21,
      totalPages: 2,
      hasPreviousPage: false,
      hasNextPage: true,
    };
    const page2Payload = {
      items: [
        {
          id: "audit_1",
          occurredAt: "2026-12-17T08:00:00.000Z",
          actorId: "usr_admin",
          actor: {
            id: "usr_admin",
            code: "usr_admin",
            displayName: "Administrator",
          },
          action: "ORGANISATION_DEACTIVATED",
          targetType: "Organisation",
          targetId: "org_club_clean",
          scopeType: "CLUB" as const,
          scopeId: "org_club_clean",
          result: "SUCCESS",
        },
      ],
      page: 2,
      pageSize: 20,
      total: 21,
      totalPages: 2,
      hasPreviousPage: true,
      hasNextPage: false,
    };

    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(Response.json(page1Payload))
      .mockResolvedValueOnce(Response.json(page2Payload));
    vi.stubGlobal("fetch", fetchMock);

    render(<AdministratorAuditLogsViewer />);
    await screen.findByText("ACCOUNT_LOCKED");
    expect(screen.getByText("Trang 1 / 2")).toBeTruthy();

    // Immutable: no edit or delete buttons
    expect(screen.queryByRole("button", { name: /Xóa|Sửa/i })).toBeNull();

    const prevBtn = screen.getByRole<HTMLButtonElement>("button", {
      name: "Trang trước",
    });
    const nextBtn = screen.getByRole<HTMLButtonElement>("button", {
      name: "Trang sau",
    });
    expect(prevBtn.disabled).toBe(true);
    expect(nextBtn.disabled).toBe(false);

    fireEvent.click(nextBtn);
    await screen.findByText("ORGANISATION_DEACTIVATED");
    expect(screen.getByText("Trang 2 / 2")).toBeTruthy();
    expect(fetchMock).toHaveBeenNthCalledWith(
      2,
      "/api/admin/audit-logs?page=2&pageSize=20",
      expect.objectContaining({ cache: "no-store" }),
    );
  });

  it("shows 401 and 403 states clearly on admin management screens", async () => {
    vi.stubGlobal(
      "fetch",
      vi
        .fn()
        .mockResolvedValueOnce(
          Response.json({ message: "Unauthorized" }, { status: 401 }),
        )
        .mockResolvedValueOnce(
          Response.json({ message: "Forbidden" }, { status: 403 }),
        ),
    );

    const { unmount } = render(<AdministratorOrganisationsManager />);
    expect((await screen.findByRole("alert")).textContent).toContain(
      "cần đăng nhập",
    );
    expect(
      screen
        .getByRole<HTMLAnchorElement>("link", { name: "Đăng nhập" })
        .getAttribute("href"),
    ).toBe("/login?next=/admin/organisations");
    unmount();

    render(<AdministratorAuditLogsViewer />);
    expect((await screen.findByRole("alert")).textContent).toContain(
      "không có quyền quản trị",
    );
  });
});
