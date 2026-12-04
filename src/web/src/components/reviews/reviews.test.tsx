// @vitest-environment jsdom

import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import ReviewDetail from "./review-detail";
import ReviewHistory from "./review-history";
import ReviewQueue from "./review-queue";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const sampleUnit = { id: "org_unit_a", code: "org_unit_a", name: "Approval Unit A" };

const sampleReviewDetail = {
  id: "evt_submitted",
  clubId: "org_club_a",
  approvalUnitId: "org_unit_a",
  club: { id: "org_club_a", code: "org_club_a", name: "Club A" },
  approvalUnit: sampleUnit,
  title: "Submitted Event",
  description: "Desc",
  eventStart: "2026-12-20T10:00:00.000Z",
  eventEnd: "2026-12-20T12:00:00.000Z",
  location: "Demo Hall",
  capacity: 100,
  poster: "/fixtures/event-poster.png",
  status: "SUBMITTED" as const,
  canDecide: true,
  currentPendingRound: {
    id: "rr_awaiting",
    roundNumber: 1,
    submittedById: "usr_organiser_club_a",
    submittedBy: { id: "usr_organiser_club_a", code: "usr_organiser_club_a", displayName: "Club A Organiser" },
    submittedAt: "2026-12-01T10:00:00.000Z",
    approvalUnit: sampleUnit,
    decision: null,
  },
  ticketTypes: [],
  reviewRounds: [
    {
      id: "rr_awaiting",
      roundNumber: 1,
      submittedById: "usr_organiser_club_a",
      submittedBy: { id: "usr_organiser_club_a", code: "usr_organiser_club_a", displayName: "Club A Organiser" },
      submittedAt: "2026-12-01T10:00:00.000Z",
      approvalUnit: sampleUnit,
      decision: null,
    },
  ],
};

describe("F03 Review components", () => {
  it("shows empty queue state when no submitted proposals exist (TC-F03-02)", async () => {
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(Response.json([sampleUnit]))
      .mockResolvedValueOnce(Response.json([]));
    vi.stubGlobal("fetch", fetchMock);

    render(<ReviewQueue />);
    expect(await screen.findByText("Chưa có đề xuất chờ duyệt")).toBeTruthy();
  });

  it("enforces mandatory reason on Reject/Request Changes and supports cancelling confirmation (TC-F03-08, TC-F03-18)", async () => {
    const fetchMock = vi.fn().mockResolvedValueOnce(Response.json(sampleReviewDetail));
    vi.stubGlobal("fetch", fetchMock);

    render(<ReviewDetail eventId="evt_submitted" />);
    const rejectBtn = await screen.findByRole("button", { name: "Từ chối" });

    fireEvent.click(rejectBtn);
    expect((await screen.findByRole("alert")).textContent).toContain("lý do từ chối");

    fireEvent.click(screen.getByRole("button", { name: "Yêu cầu chỉnh sửa" }));
    expect((await screen.findByRole("alert")).textContent).toContain("mô tả cần chỉnh sửa");

    fireEvent.click(screen.getByRole("button", { name: "Phê duyệt" }));
    expect(await screen.findByRole("dialog", { name: "Xác nhận quyết định duyệt" })).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "Hủy" }));
    await waitFor(() => {
      expect(screen.queryByRole("dialog")).toBeNull();
    });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("shows unavailable + Retry and empty search state on review history (TC-F03-14, TC-F03-19)", async () => {
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(new Response(null, { status: 500 }))
      .mockResolvedValueOnce(Response.json([]));
    vi.stubGlobal("fetch", fetchMock);

    render(<ReviewHistory />);
    expect((await screen.findByRole("alert")).textContent).toContain("Không thể tải lịch sử");

    fireEvent.click(screen.getByRole("button", { name: "Thử lại" }));
    expect(await screen.findByText("Không tìm thấy quyết định phù hợp")).toBeTruthy();
  });
});
