// @vitest-environment jsdom

import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import AdministratorRolesManager from "./admin-roles-manager";
import EventCheckersManager from "./event-checkers-manager";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

const baseAdministratorPayload = {
  assignments: [
    {
      id: "ra_organiser_a",
      userId: "usr_organiser_club_a",
      user: {
        id: "usr_organiser_club_a",
        code: "usr_organiser_club_a",
        displayName: "Club A Organiser",
        email: "usr_organiser_club_a@unievent.example",
        status: "ACTIVE" as const,
      },
      role: "ORGANISER" as const,
      scopeType: "CLUB" as const,
      scopeId: "org_club_a",
      scopeName: "Club A",
      scopeStatus: "ACTIVE" as const,
    },
  ],
  users: [
    {
      id: "usr_attendee",
      code: "usr_attendee",
      displayName: "Attendee",
      email: "usr_attendee@unievent.example",
      status: "ACTIVE" as const,
      emailVerified: true,
    },
    {
      id: "usr_organiser_club_a",
      code: "usr_organiser_club_a",
      displayName: "Club A Organiser",
      email: "usr_organiser_club_a@unievent.example",
      status: "ACTIVE" as const,
      emailVerified: true,
    },
    {
      id: "usr_attendee_locked",
      code: "usr_attendee_locked",
      displayName: "Locked Attendee",
      email: "usr_attendee_locked@unievent.example",
      status: "LOCKED" as const,
      emailVerified: true,
    },
  ],
  organisations: [
    {
      id: "org_club_a",
      code: "org_club_a",
      name: "Club A",
      type: "CLUB" as const,
      status: "ACTIVE" as const,
    },
    {
      id: "org_unit_a",
      code: "org_unit_a",
      name: "Approval Unit A",
      type: "APPROVAL_UNIT" as const,
      status: "ACTIVE" as const,
    },
  ],
};

const baseCheckersPayload = {
  event: {
    id: "evt_published_paid",
    title: "Published Paid Event",
    status: "PUBLISHED",
    club: {
      id: "org_club_a",
      code: "org_club_a",
      name: "Club A",
      status: "ACTIVE" as const,
    },
  },
  checkers: [
    {
      id: "ra_checker_paid",
      userId: "usr_checker_evt",
      user: {
        id: "usr_checker_evt",
        code: "usr_checker_evt",
        displayName: "Paid Event Checker",
        email: "usr_checker_evt@unievent.example",
        status: "ACTIVE" as const,
      },
      role: "CHECKER" as const,
      scopeType: "EVENT" as const,
      scopeId: "evt_published_paid",
    },
  ],
  eligibleUsers: [
    {
      id: "usr_attendee",
      code: "usr_attendee",
      displayName: "Attendee",
      email: "usr_attendee@unievent.example",
    },
  ],
};

describe("F01 #102 Web components", () => {
  it("AdministratorRolesManager grants Approver for active Unit and revokes Organiser via API", async () => {
    const afterGrant = {
      ...baseAdministratorPayload,
      assignments: [
        ...baseAdministratorPayload.assignments,
        {
          id: "ra_new_approver",
          userId: "usr_attendee",
          user: {
            id: "usr_attendee",
            code: "usr_attendee",
            displayName: "Attendee",
            email: "usr_attendee@unievent.example",
            status: "ACTIVE" as const,
          },
          role: "APPROVER" as const,
          scopeType: "APPROVAL_UNIT" as const,
          scopeId: "org_unit_a",
          scopeName: "Approval Unit A",
          scopeStatus: "ACTIVE" as const,
        },
      ],
    };
    const afterRevoke = {
      ...baseAdministratorPayload,
      assignments: [afterGrant.assignments[1]],
    };

    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(Response.json(baseAdministratorPayload))
      .mockResolvedValueOnce(
        Response.json(afterGrant.assignments[1], { status: 201 }),
      )
      .mockResolvedValueOnce(Response.json(afterGrant))
      .mockResolvedValueOnce(
        Response.json({
          id: "ra_organiser_a",
          revokedAt: "2026-12-17T06:00:00.000Z",
        }),
      )
      .mockResolvedValueOnce(Response.json(afterRevoke));
    vi.stubGlobal("fetch", fetchMock);

    render(<AdministratorRolesManager />);
    await screen.findByText("Cấp và thu hồi quyền");

    // Duplicate selection warns and disables submit
    fireEvent.change(screen.getByLabelText("Tài khoản"), {
      target: { value: "usr_organiser_club_a" },
    });
    fireEvent.change(screen.getByLabelText("Câu lạc bộ đang hoạt động"), {
      target: { value: "org_club_a" },
    });
    expect(
      screen.getByText(/Tài khoản đã có quyền này trong phạm vi đã chọn/),
    ).toBeTruthy();

    // Locked account warns and disables submit
    fireEvent.change(screen.getByLabelText("Tài khoản"), {
      target: { value: "usr_attendee_locked" },
    });
    expect(screen.getByText(/không đủ điều kiện cấp quyền/)).toBeTruthy();

    // Grant Approver on active Approval Unit
    fireEvent.change(screen.getByLabelText("Tài khoản"), {
      target: { value: "usr_attendee" },
    });
    fireEvent.change(screen.getByLabelText("Vai trò"), {
      target: { value: "APPROVER" },
    });
    fireEvent.change(screen.getByLabelText("Đơn vị duyệt đang hoạt động"), {
      target: { value: "org_unit_a" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Cấp quyền" }));
    fireEvent.click(screen.getByRole("button", { name: "Xác nhận cấp quyền" }));

    await screen.findByText(/Đã cấp quyền Người duyệt/);
    expect(fetchMock).toHaveBeenNthCalledWith(
      2,
      "/api/admin/role-assignments",
      expect.objectContaining({
        method: "POST",
        body: JSON.stringify({
          userId: "usr_attendee",
          role: "APPROVER",
          scopeId: "org_unit_a",
        }),
      }),
    );

    // Revoke Organiser grant
    fireEvent.click(
      await screen.findByRole("button", {
        name: /Thu hồi Người tổ chức Club A của Club A Organiser/,
      }),
    );
    fireEvent.click(screen.getByRole("button", { name: "Xác nhận thu hồi" }));

    await screen.findByText(/Đã thu hồi quyền Người tổ chức/);
    await waitFor(() =>
      expect(fetchMock).toHaveBeenNthCalledWith(
        4,
        "/api/admin/role-assignments/ra_organiser_a",
        expect.objectContaining({ method: "DELETE" }),
      ),
    );
  });

  it("AdministratorRolesManager shows 403 forbidden state for non-admin sessions", async () => {
    vi.stubGlobal(
      "fetch",
      vi
        .fn()
        .mockResolvedValueOnce(
          Response.json({ message: "Forbidden" }, { status: 403 }),
        ),
    );
    render(<AdministratorRolesManager />);
    expect((await screen.findByRole("alert")).textContent).toContain(
      "không có quyền quản trị",
    );
  });

  it("retries only the read when a successful removal is followed by a failed refresh", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(Response.json(baseCheckersPayload))
      .mockResolvedValueOnce(Response.json({ id: "ra_checker_paid" }))
      .mockResolvedValueOnce(new Response(null, { status: 500 }))
      .mockResolvedValueOnce(
        Response.json({ ...baseCheckersPayload, checkers: [] }),
      );
    vi.stubGlobal("fetch", fetchMock);
    render(<EventCheckersManager eventId="evt_published_paid" />);
    fireEvent.click(
      await screen.findByRole("button", {
        name: /Gỡ quyền soát vé của Paid Event Checker/,
      }),
    );
    fireEvent.click(screen.getByRole("button", { name: "Xác nhận gỡ quyền" }));
    await screen.findByText(/Đã gỡ quyền.*Chưa tải lại/);
    fireEvent.click(screen.getByRole("button", { name: "Thử lại" }));
    await screen.findByText(/Phân công soát vé · Published Paid Event/);
    expect(
      fetchMock.mock.calls.filter(
        ([, options]) => options?.method === "DELETE",
      ),
    ).toHaveLength(1);
  });

  it("EventCheckersManager lists, assigns, and removes checkers via API", async () => {
    const afterAssign = {
      ...baseCheckersPayload,
      checkers: [
        ...baseCheckersPayload.checkers,
        {
          id: "ra_chk_new",
          userId: "usr_attendee",
          user: {
            id: "usr_attendee",
            code: "usr_attendee",
            displayName: "Attendee",
            email: "usr_attendee@unievent.example",
            status: "ACTIVE" as const,
          },
          role: "CHECKER" as const,
          scopeType: "EVENT" as const,
          scopeId: "evt_published_paid",
        },
      ],
      eligibleUsers: [],
    };
    const afterRemove = {
      ...baseCheckersPayload,
      checkers: [afterAssign.checkers[1]],
      eligibleUsers: [
        {
          id: "usr_checker_evt",
          code: "usr_checker_evt",
          displayName: "Paid Event Checker",
          email: "usr_checker_evt@unievent.example",
        },
      ],
    };

    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(
        Response.json({ ...baseCheckersPayload, eligibleUsers: [] }),
      )
      .mockResolvedValueOnce(Response.json(baseCheckersPayload))
      .mockResolvedValueOnce(
        Response.json(afterAssign.checkers[1], { status: 201 }),
      )
      .mockResolvedValueOnce(Response.json(afterAssign))
      .mockResolvedValueOnce(
        Response.json({
          id: "ra_checker_paid",
          revokedAt: "2026-12-17T06:00:00.000Z",
        }),
      )
      .mockResolvedValueOnce(Response.json(afterRemove));
    vi.stubGlobal("fetch", fetchMock);

    render(<EventCheckersManager eventId="evt_published_paid" />);
    await screen.findByText(/Phân công soát vé · Published Paid Event/);
    expect(screen.getByText("Paid Event Checker")).toBeTruthy();

    // Assign Attendee
    fireEvent.change(screen.getByLabelText("Mã tài khoản"), {
      target: { value: "usr_attendee" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Tìm tài khoản" }));
    await screen.findByText("Attendee (usr_attendee)");
    expect(fetchMock.mock.calls[1][0]).toContain("?userId=usr_attendee");
    fireEvent.click(screen.getByRole("button", { name: "Gán người soát vé" }));
    fireEvent.click(screen.getByRole("button", { name: "Xác nhận gán" }));

    await screen.findByText(/Đã gán Attendee làm người soát vé/);
    expect(fetchMock).toHaveBeenNthCalledWith(
      3,
      "/api/organiser/events/evt_published_paid/checkers",
      expect.objectContaining({
        method: "POST",
        body: JSON.stringify({ userId: "usr_attendee" }),
      }),
    );

    // Remove Paid Event Checker
    fireEvent.click(
      await screen.findByRole("button", {
        name: /Gỡ quyền soát vé của Paid Event Checker/,
      }),
    );
    fireEvent.click(screen.getByRole("button", { name: "Xác nhận gỡ quyền" }));

    await screen.findByText(/Đã gỡ quyền soát vé của Paid Event Checker/);
    expect(fetchMock).toHaveBeenNthCalledWith(
      5,
      "/api/organiser/events/evt_published_paid/checkers/ra_checker_paid",
      expect.objectContaining({ method: "DELETE" }),
    );
  });

  it("EventCheckersManager shows forbidden error on wrong club and retries on server error", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(new Response(null, { status: 500 }))
      .mockResolvedValueOnce(
        Response.json({ message: "Forbidden" }, { status: 403 }),
      );
    vi.stubGlobal("fetch", fetchMock);

    render(<EventCheckersManager eventId="evt_published_paid" />);
    expect((await screen.findByRole("alert")).textContent).toContain(
      "Không thể tải",
    );
    fireEvent.click(screen.getByRole("button", { name: "Thử lại" }));
    expect((await screen.findByRole("alert")).textContent).toContain(
      "không có quyền quản lý người soát vé",
    );
  });
});
