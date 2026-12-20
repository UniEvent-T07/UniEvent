// @vitest-environment jsdom

import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import PublicCatalogue from "../public-catalogue";
import {
  EventStatusBadge,
  OrganizerDashboardView,
  ProposalListView,
  type NormalizedEventStatus,
  type ProposalListRow,
} from "./index";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("UniEvent 2.0 Stage 1 Design System & Reference Screens", () => {
  it("renders six visually distinct EventStatusBadge classes without merging Approved and Published", () => {
    const statuses: NormalizedEventStatus[] = [
      "DRAFT",
      "SUBMITTED",
      "CHANGES_REQUESTED",
      "APPROVED",
      "PUBLISHED",
      "REJECTED",
    ];

    const { container } = render(
      <div>
        {statuses.map((status) => (
          <EventStatusBadge key={status} status={status} />
        ))}
      </div>,
    );

    const badges = Array.from(container.querySelectorAll(".ue-status-badge"));
    expect(badges).toHaveLength(6);

    const classNames = badges.map((el) => el.className);
    expect(new Set(classNames).size).toBe(6);
    expect(container.querySelector(".ue-status-approved")).not.toBeNull();
    expect(container.querySelector(".ue-status-published")).not.toBeNull();
  });

  it("renders unified PublicCatalogue with search, price chips, clean Free formatting, and Retry on error", async () => {
    const events = [
      {
        id: "evt_free",
        title: "Workshop Thiết kế Sản phẩm",
        description: "Desc",
        eventStart: "2026-12-23T02:00:00.000Z",
        eventEnd: "2026-12-23T05:00:00.000Z",
        location: "Không gian sáng tạo",
        capacity: 80,
        poster: "/fixtures/poster-innovation-workshop.jpg",
        status: "PUBLISHED",
        club: { id: "c1", name: "CLB Sáng tạo" },
        ticketTypes: [
          {
            id: "tt1",
            eventId: "evt_free",
            name: "Miễn phí",
            priceVnd: 0,
            quantity: 50,
            perAccountLimit: 1,
            salesStart: "2026-12-19T00:00:00.000Z",
            salesEnd: "2026-12-23T00:00:00.000Z",
            availableCount: 40,
          },
        ],
      },
      {
        id: "evt_paid",
        title: "Ngày hội Công nghệ",
        description: "Desc",
        eventStart: "2026-12-24T02:00:00.000Z",
        eventEnd: "2026-12-24T05:00:00.000Z",
        location: "Nhà điều hành",
        capacity: 100,
        poster: "/fixtures/poster-tech-festival.jpg",
        status: "PUBLISHED",
        club: { id: "c2", name: "CLB Công nghệ" },
        ticketTypes: [
          {
            id: "tt2",
            eventId: "evt_paid",
            name: "Tiêu chuẩn",
            priceVnd: 50000,
            quantity: 50,
            perAccountLimit: 2,
            salesStart: "2026-12-19T00:00:00.000Z",
            salesEnd: "2026-12-24T00:00:00.000Z",
            availableCount: 30,
          },
        ],
      },
    ];

    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(new Response(null, { status: 500 }))
      .mockResolvedValueOnce(Response.json(events));
    vi.stubGlobal("fetch", fetchMock);

    render(<PublicCatalogue />);

    expect((await screen.findByRole("alert")).textContent).toContain(
      "Không thể tải danh sách sự kiện công khai",
    );
    fireEvent.click(screen.getByRole("button", { name: "Thử lại" }));

    expect(await screen.findByRole("heading", { name: "Workshop Thiết kế Sản phẩm" })).toBeTruthy();
    expect(screen.queryByText(/Từ Miễn phí/)).toBeNull();

    // Price filter chips
    fireEvent.click(screen.getByRole("button", { name: /Có thu phí \(1\)/ }));
    expect(screen.queryByRole("heading", { name: "Workshop Thiết kế Sản phẩm" })).toBeNull();
    expect(screen.getByRole("heading", { name: "Ngày hội Công nghệ" })).toBeTruthy();

    // Search empty state + reset
    fireEvent.change(screen.getByRole("searchbox", { name: "Tìm sự kiện" }), {
      target: { value: "không tồn tại" },
    });
    expect(screen.getByText("Không tìm thấy sự kiện phù hợp")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Xóa bộ lọc" }));
    expect(screen.getByRole("heading", { name: "Workshop Thiết kế Sản phẩm" })).toBeTruthy();
  });

  it("filters ProposalListView by status and search while keeping accurate real counts", () => {
    const proposals: ProposalListRow[] = [
      {
        id: "p1",
        title: "Ngày hội Công nghệ",
        href: "/workspace/proposals/p1",
        startLabel: "23 thg 12, 2026",
        status: "PUBLISHED",
        location: "Nhà điều hành",
      },
      {
        id: "p2",
        title: "Hội thảo làm việc nhóm",
        href: "/workspace/proposals/p2",
        editHref: "/workspace/proposals/p2/edit",
        startLabel: "25 thg 12, 2026",
        status: "CHANGES_REQUESTED",
        location: "Hội trường I",
      },
    ];

    render(
      <ProposalListView
        clubs={[{ id: "c1", name: "CLB Công nghệ" }]}
        selectedClub="c1"
        onSelectClub={() => {}}
        createHref="/workspace/proposals/new"
        proposals={proposals}
      />,
    );

    expect(screen.getByRole("link", { name: "Ngày hội Công nghệ" })).toBeTruthy();
    expect(screen.getByRole("link", { name: "Sửa" })).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "Cần chỉnh sửa (1)" }));
    expect(screen.queryByRole("link", { name: "Ngày hội Công nghệ" })).toBeNull();
    expect(screen.getByRole("link", { name: "Hội thảo làm việc nhóm" })).toBeTruthy();
  });

  it("renders OrganizerDashboardView with accessible progressbar, accurate KPI metrics, and transparent data modes", () => {
    const { rerender } = render(
      <OrganizerDashboardView
        dataMode="sample"
        clubName="CLB Công nghệ"
        eventTitle="Ngày hội Công nghệ"
        loading={false}
        unavailable={false}
        snapshot={{
          issued: 4,
          revenue: 350000,
          rate: 50,
          at: "2026-12-20T05:00:00Z",
        }}
        formattedTimestamp="12:00:00 20/12/2026"
        onRefresh={() => {}}
        onExportCsv={() => {}}
      />,
    );

    expect(screen.getByText("4")).toBeTruthy();
    expect(screen.getByText("350.000 VND")).toBeTruthy();
    expect(screen.getByText("50,0%")).toBeTruthy();
    const bar = screen.getByRole("progressbar", { name: "Tỷ lệ check-in" });
    expect(bar.getAttribute("aria-valuenow")).toBe("50");

    // Fixture mode must never claim server commit or leak internal BR-22 code
    expect(screen.getByText("Dữ liệu mẫu")).toBeTruthy();
    expect(screen.queryByText(/BR-22/)).toBeNull();
    expect(screen.queryByText(/commit từ máy chủ/i)).toBeNull();

    // Live API mode transparently reflects confirmed server data
    rerender(
      <OrganizerDashboardView
        dataMode="live"
        clubName="CLB Công nghệ"
        eventTitle="Ngày hội Công nghệ"
        loading={false}
        unavailable={false}
        snapshot={{
          issued: 4,
          revenue: 350000,
          rate: 50,
          at: "2026-12-20T05:00:00Z",
        }}
        formattedTimestamp="12:00:00 20/12/2026"
        onRefresh={() => {}}
        onExportCsv={() => {}}
      />,
    );
    expect(screen.getByText("Dữ liệu máy chủ")).toBeTruthy();
    expect(screen.queryByText(/BR-22/)).toBeNull();
  });
});
