// @vitest-environment jsdom

import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import Link from "next/link";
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

  it("enforces mandatory reason on Reject/Request Changes, manages focus, and cancels on Escape (TC-F03-08, TC-F03-18, P2 #9)", async () => {
    const fetchMock = vi.fn().mockResolvedValueOnce(Response.json(sampleReviewDetail));
    vi.stubGlobal("fetch", fetchMock);

    render(<ReviewDetail eventId="evt_submitted" />);
    const rejectBtn = await screen.findByRole("button", { name: "Từ chối" });

    fireEvent.click(rejectBtn);
    expect((await screen.findByRole("alert")).textContent).toContain("lý do từ chối");

    fireEvent.click(screen.getByRole("button", { name: "Yêu cầu chỉnh sửa" }));
    expect((await screen.findByRole("alert")).textContent).toContain("mô tả cần chỉnh sửa");

    const approveBtn = screen.getByRole("button", { name: "Phê duyệt" });
    fireEvent.click(approveBtn);
    expect(await screen.findByRole("dialog", { name: "Xác nhận quyết định duyệt" })).toBeTruthy();
    expect(document.activeElement).toBe(
      screen.getByRole("button", { name: "Xác nhận quyết định" }),
    );

    fireEvent.keyDown(window, { key: "Escape" });
    await waitFor(() => {
      expect(screen.queryByRole("dialog")).toBeNull();
    });
    expect(document.activeElement).toBe(approveBtn);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("handles slow GET after 409 ROUND_NOT_PENDING without stale controls, then shows fresh decided state and moves focus (P2)", async () => {
    const decidedDetail = {
      ...sampleReviewDetail,
      status: "APPROVED" as const,
      currentPendingRound: null,
      reviewRounds: [
        {
          ...sampleReviewDetail.reviewRounds[0],
          decision: {
            id: "rd_1",
            decision: "APPROVED" as const,
            reason: null,
            decidedAt: "2026-12-01T11:00:00.000Z",
          },
        },
      ],
    };

    let resolveReload!: (response: Response) => void;
    const reloadPromise = new Promise<Response>((resolve) => {
      resolveReload = resolve;
    });

    const fetchMock = vi.fn()
      .mockResolvedValueOnce(Response.json(sampleReviewDetail))
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            message: "Review round is no longer pending.",
            code: "ROUND_NOT_PENDING",
          }),
          { status: 409, headers: { "Content-Type": "application/json" } },
        ),
      )
      .mockReturnValueOnce(reloadPromise);
    vi.stubGlobal("fetch", fetchMock);

    render(<ReviewDetail eventId="evt_submitted" />);
    fireEvent.click(await screen.findByRole("button", { name: "Phê duyệt" }));
    fireEvent.click(await screen.findByRole("button", { name: "Xác nhận quyết định" }));

    // While reload GET is still pending: modal closed, stale buttons gone, status says reloading (not already reloaded)
    const reloadingStatus = await screen.findByRole("status");
    expect(reloadingStatus.textContent).toContain("Đang tải lại trạng thái mới nhất");
    expect(reloadingStatus.textContent).not.toContain("Đã cập nhật");
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(screen.queryByRole("button", { name: "Phê duyệt" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Từ chối" })).toBeNull();

    // Now finish GET reload
    resolveReload(Response.json(decidedDetail));
    const updatedStatus = await screen.findByText(/Đã cập nhật trạng thái mới nhất/);
    expect(updatedStatus).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Phê duyệt" })).toBeNull();
    await waitFor(() => expect(document.activeElement).toBe(updatedStatus));
    expect(fetchMock).toHaveBeenCalledTimes(3);
  });

  it("shows error + Retry when GET fails after 409 ROUND_NOT_PENDING and recovers on Retry (P2)", async () => {
    const decidedDetail = {
      ...sampleReviewDetail,
      status: "REJECTED" as const,
      currentPendingRound: null,
    };

    const fetchMock = vi.fn()
      .mockResolvedValueOnce(Response.json(sampleReviewDetail))
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({ message: "Stale round.", code: "ROUND_NOT_PENDING" }),
          { status: 409, headers: { "Content-Type": "application/json" } },
        ),
      )
      .mockResolvedValueOnce(new Response(null, { status: 503 }))
      .mockResolvedValueOnce(Response.json(decidedDetail));
    vi.stubGlobal("fetch", fetchMock);

    render(<ReviewDetail eventId="evt_submitted" />);
    fireEvent.click(await screen.findByRole("button", { name: "Phê duyệt" }));
    fireEvent.click(await screen.findByRole("button", { name: "Xác nhận quyết định" }));

    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toContain("không thể tải lại trạng thái mới nhất");
    expect(screen.queryByRole("button", { name: "Phê duyệt" })).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "Thử lại" }));
    expect(await screen.findByText(/Đã cập nhật trạng thái mới nhất/)).toBeTruthy();
    expect(fetchMock).toHaveBeenCalledTimes(4);
  });

  it("requires re-selection and sends new roundId when 409 reload returns a newer pending round (P2)", async () => {
    const round2 = {
      id: "rr_round_2",
      roundNumber: 2,
      submittedById: "usr_organiser_club_a",
      submittedBy: sampleReviewDetail.currentPendingRound.submittedBy,
      submittedAt: "2026-12-02T10:00:00.000Z",
      approvalUnit: sampleUnit,
      decision: null,
    };
    const round2Detail = {
      ...sampleReviewDetail,
      currentPendingRound: round2,
      reviewRounds: [round2, sampleReviewDetail.reviewRounds[0]],
    };
    const approvedRound2 = {
      ...round2Detail,
      status: "APPROVED" as const,
      currentPendingRound: null,
    };

    const fetchMock = vi.fn()
      .mockResolvedValueOnce(Response.json(sampleReviewDetail))
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({ message: "Stale round.", code: "ROUND_NOT_PENDING" }),
          { status: 409, headers: { "Content-Type": "application/json" } },
        ),
      )
      .mockResolvedValueOnce(Response.json(round2Detail))
      .mockResolvedValueOnce(Response.json(approvedRound2));
    vi.stubGlobal("fetch", fetchMock);

    render(<ReviewDetail eventId="evt_submitted" />);
    fireEvent.click(await screen.findByRole("button", { name: "Phê duyệt" }));
    fireEvent.click(await screen.findByRole("button", { name: "Xác nhận quyết định" }));

    expect(await screen.findByText(/vòng 2 đang chờ duyệt/)).toBeTruthy();
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(fetchMock).toHaveBeenCalledTimes(3);

    // Approver explicitly selects & confirms again on round 2
    fireEvent.click(screen.getByRole("button", { name: "Phê duyệt" }));
    const dialog = await screen.findByRole("dialog", { name: "Xác nhận quyết định duyệt" });
    expect(dialog.textContent).toContain("vòng 2");
    fireEvent.click(screen.getByRole("button", { name: "Xác nhận quyết định" }));

    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(4));
    const [, postInit] = fetchMock.mock.calls[3] as [string, RequestInit];
    expect(JSON.parse(postInit.body as string)).toEqual({
      roundId: "rr_round_2",
      decision: "APPROVED",
    });
  });

  it("traps Tab/Shift+Tab inside decision modal and marks background inert (P2)", async () => {
    const fetchMock = vi.fn().mockResolvedValueOnce(Response.json(sampleReviewDetail));
    vi.stubGlobal("fetch", fetchMock);

    const { container } = render(<ReviewDetail eventId="evt_submitted" />);
    const approveBtn = await screen.findByRole("button", { name: "Phê duyệt" });
    fireEvent.click(approveBtn);

    const confirmBtn = await screen.findByRole("button", { name: "Xác nhận quyết định" });
    const cancelBtn = screen.getByRole("button", { name: "Hủy" });
    const bgWrapper = container.firstElementChild as HTMLElement;
    expect(bgWrapper.getAttribute("aria-hidden")).toBe("true");
    expect(bgWrapper.hasAttribute("inert") || (bgWrapper as HTMLElement & { inert?: boolean }).inert).toBe(true);

    cancelBtn.focus();
    fireEvent.keyDown(window, { key: "Tab" });
    expect(document.activeElement).toBe(confirmBtn);
    fireEvent.keyDown(window, { key: "Tab", shiftKey: true });
    expect(document.activeElement).toBe(cancelBtn);

    fireEvent.keyDown(window, { key: "Escape" });
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(document.activeElement).toBe(approveBtn);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("locks root-layout header via native showModal in ReviewDetail and unlocks header on cancel or 409 reload (P2)", async () => {
    const showModalSpy = vi.fn(function (this: HTMLDialogElement) {
      this.setAttribute("open", "");
    });
    const closeSpy = vi.fn(function (this: HTMLDialogElement) {
      this.removeAttribute("open");
    });
    const origShowModal = HTMLDialogElement.prototype.showModal;
    const origClose = HTMLDialogElement.prototype.close;
    HTMLDialogElement.prototype.showModal = showModalSpy;
    HTMLDialogElement.prototype.close = closeSpy;

    const decidedDetail = {
      ...sampleReviewDetail,
      status: "APPROVED" as const,
      currentPendingRound: null,
    };
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(Response.json(sampleReviewDetail))
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({ message: "Stale round.", code: "ROUND_NOT_PENDING" }),
          { status: 409, headers: { "Content-Type": "application/json" } },
        ),
      )
      .mockResolvedValueOnce(Response.json(decidedDetail));
    vi.stubGlobal("fetch", fetchMock);

    try {
      render(
        <>
          <header className="site-header">
            <nav aria-label="Điều hướng chính" className="site-nav">
              <Link href="/">UniEvent</Link>
              <Link href="/proposals">Đề xuất</Link>
              <Link href="/reviews">Duyệt đề xuất</Link>
            </nav>
          </header>
          <main className="page" id="main-content">
            <ReviewDetail eventId="evt_submitted" />
          </main>
        </>,
      );

      const header = document.querySelector("header.site-header") as HTMLElement;
      const approveBtn = await screen.findByRole("button", { name: "Phê duyệt" });
      fireEvent.click(approveBtn);

      const dialog = (await screen.findByRole("dialog", {
        name: "Xác nhận quyết định duyệt",
      })) as HTMLDialogElement;
      expect(dialog.tagName).toBe("DIALOG");
      expect(showModalSpy).toHaveBeenCalledTimes(1);
      expect(header.getAttribute("aria-hidden")).toBe("true");
      expect(
        header.hasAttribute("inert") ||
          Boolean((header as HTMLElement & { inert?: boolean }).inert),
      ).toBe(true);

      // Cancel unlocks header and returns focus to trigger
      fireEvent.click(screen.getByRole("button", { name: "Hủy" }));
      await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
      expect(header.getAttribute("aria-hidden")).toBeNull();
      expect(header.hasAttribute("inert")).toBe(false);
      expect(document.activeElement).toBe(approveBtn);

      // Re-open, confirm -> while busy, Escape/cancel cannot dismiss modal or unlock header; then 409 reload unmounts modal and unlocks header
      let resolveConflict!: (res: Response) => void;
      const conflictPromise = new Promise<Response>((resolve) => {
        resolveConflict = resolve;
      });
      fetchMock.mockReset();
      fetchMock
        .mockReturnValueOnce(conflictPromise)
        .mockResolvedValueOnce(Response.json(decidedDetail));

      fireEvent.click(approveBtn);
      const dialog2 = (await screen.findByRole("dialog", {
        name: "Xác nhận quyết định duyệt",
      })) as HTMLDialogElement;
      expect(header.getAttribute("aria-hidden")).toBe("true");

      fireEvent.click(screen.getByRole("button", { name: "Xác nhận quyết định" }));
      await screen.findByRole("button", { name: "Đang lưu…" });

      // While busy: Escape and native cancel must NOT close dialog or unlock header
      fireEvent.keyDown(window, { key: "Escape" });
      dialog2.dispatchEvent(new Event("cancel", { cancelable: true }));
      expect(screen.getByRole("dialog", { name: "Xác nhận quyết định duyệt" })).toBeTruthy();
      expect(header.getAttribute("aria-hidden")).toBe("true");

      resolveConflict(
        new Response(
          JSON.stringify({ message: "Stale round.", code: "ROUND_NOT_PENDING" }),
          { status: 409, headers: { "Content-Type": "application/json" } },
        ),
      );
      await screen.findByText(/Đã cập nhật trạng thái mới nhất/);
      expect(header.getAttribute("aria-hidden")).toBeNull();
      expect(header.hasAttribute("inert")).toBe(false);
      expect(closeSpy).toHaveBeenCalled();
    } finally {
      HTMLDialogElement.prototype.showModal = origShowModal;
      HTMLDialogElement.prototype.close = origClose;
    }
  });

  it("shows unavailable + Retry and recovers on Retry for review queue and detail (TC-F03-19, P2 #9)", async () => {
    const queueFetch = vi.fn()
      .mockResolvedValueOnce(new Response(null, { status: 500 }))
      .mockResolvedValueOnce(new Response(null, { status: 500 }))
      .mockResolvedValueOnce(Response.json([sampleUnit]))
      .mockResolvedValueOnce(Response.json([]));
    vi.stubGlobal("fetch", queueFetch);

    render(<ReviewQueue />);
    expect((await screen.findByRole("alert")).textContent).toContain("Không thể tải");
    fireEvent.click(screen.getByRole("button", { name: "Thử lại" }));
    expect(await screen.findByText("Chưa có đề xuất chờ duyệt")).toBeTruthy();

    cleanup();
    const detailFetch = vi.fn()
      .mockResolvedValueOnce(new Response(null, { status: 500 }))
      .mockResolvedValueOnce(Response.json(sampleReviewDetail));
    vi.stubGlobal("fetch", detailFetch);

    render(<ReviewDetail eventId="evt_submitted" />);
    expect((await screen.findByRole("alert")).textContent).toContain("Không thể tải chi tiết");
    fireEvent.click(screen.getByRole("button", { name: "Thử lại" }));
    expect(await screen.findByText("Submitted Event")).toBeTruthy();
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

  it("closes ConfirmModal, unlocks header, and reveals role=alert error when decision fails (TC-F03-16)", async () => {
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(Response.json(sampleReviewDetail))
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ message: "Audit write failed." }), {
          status: 500,
          headers: { "Content-Type": "application/json" },
        }),
      );
    vi.stubGlobal("fetch", fetchMock);

    const origShowModal = HTMLDialogElement.prototype.showModal;
    const origClose = HTMLDialogElement.prototype.close;
    HTMLDialogElement.prototype.showModal = function (this: HTMLDialogElement) {
      this.setAttribute("open", "");
    };
    HTMLDialogElement.prototype.close = function (this: HTMLDialogElement) {
      this.removeAttribute("open");
    };

    try {
      render(
        <>
          <header data-testid="root-header">
            <Link href="/">UniEvent</Link>
          </header>
          <main>
            <ReviewDetail eventId="evt_submitted" />
          </main>
        </>,
      );

      const approveBtn = await screen.findByRole("button", { name: "Phê duyệt" });
      fireEvent.click(approveBtn);
      await screen.findByRole("dialog", { name: "Xác nhận quyết định duyệt" });

      fireEvent.click(screen.getByRole("button", { name: "Xác nhận quyết định" }));

      await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
      const alert = await screen.findByRole("alert");
      expect(alert.textContent).toContain("Audit write failed.");
      const header = screen.getByTestId("root-header");
      expect(header.getAttribute("aria-hidden")).toBeNull();
      expect(header.hasAttribute("inert")).toBe(false);
    } finally {
      HTMLDialogElement.prototype.showModal = origShowModal;
      HTMLDialogElement.prototype.close = origClose;
    }
  });

  it("recovers to non-empty search results on Retry after review history retrieval failure (TC-F03-19)", async () => {
    const historyItem = {
      id: "rd_hist_1",
      decision: "REJECTED" as const,
      reason: "Incomplete budget",
      decidedAt: "2026-12-02T09:00:00.000Z",
      roundId: "rr_hist_1",
      roundNumber: 1,
      submittedAt: "2026-12-01T09:00:00.000Z",
      submittedBy: { id: "usr_organiser_club_a", code: "usr_organiser_club_a", displayName: "Club A Organiser" },
      eventId: "evt_hist_1",
      eventTitle: "Annual Robotics Expo",
      eventStatus: "REJECTED" as const,
      club: { id: "org_club_a", code: "org_club_a", name: "Club A" },
      approvalUnit: sampleUnit,
    };
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(Response.json([historyItem]))
      .mockResolvedValueOnce(new Response(null, { status: 500 }))
      .mockResolvedValueOnce(Response.json([historyItem]));
    vi.stubGlobal("fetch", fetchMock);

    render(<ReviewHistory />);
    expect(await screen.findByText("Annual Robotics Expo")).toBeTruthy();

    fireEvent.change(screen.getByLabelText("Tìm theo tên sự kiện"), {
      target: { value: "Robotics" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Tìm kiếm" }));

    expect((await screen.findByRole("alert")).textContent).toContain("Không thể tải lịch sử");
    expect(screen.queryByText("Không tìm thấy quyết định phù hợp")).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "Thử lại" }));
    expect(await screen.findByText("Annual Robotics Expo")).toBeTruthy();
    expect(screen.getByText("Incomplete budget")).toBeTruthy();
  });

  it("renders two-round decision history with unit and decision time in ReviewDetail and focuses reason on validation failure (FR-F03-06, AC-F03-06.1, TC-F03-08, TC-F03-11)", async () => {
    const twoRoundReview = {
      ...sampleReviewDetail,
      status: "APPROVED" as const,
      currentPendingRound: null,
      reviewRounds: [
        {
          id: "rr_1",
          roundNumber: 1,
          submittedById: "usr_organiser_club_a",
          submittedBy: sampleReviewDetail.currentPendingRound.submittedBy,
          submittedAt: "2026-12-01T02:30:00.000Z", // 09:30 GMT+7
          approvalUnit: sampleUnit,
          decision: {
            id: "rd_1",
            decision: "CHANGES_REQUESTED" as const,
            reason: "Revise capacity table.",
            decidedAt: "2026-12-01T04:15:00.000Z", // 11:15 GMT+7
          },
        },
        {
          id: "rr_2",
          roundNumber: 2,
          submittedById: "usr_organiser_club_a",
          submittedBy: sampleReviewDetail.currentPendingRound.submittedBy,
          submittedAt: "2026-12-02T01:00:00.000Z", // 08:00 GMT+7
          approvalUnit: sampleUnit,
          decision: {
            id: "rd_2",
            decision: "APPROVED" as const,
            reason: null,
            decidedAt: "2026-12-02T03:45:00.000Z", // 10:45 GMT+7
          },
        },
      ],
    };

    vi.stubGlobal("fetch", vi.fn().mockResolvedValueOnce(Response.json(twoRoundReview)));
    render(<ReviewDetail eventId="evt_submitted" />);
    expect(await screen.findByText("Đơn vị duyệt")).toBeTruthy();
    expect(screen.getByText("Thời điểm quyết định")).toBeTruthy();
    expect(screen.getByText(/11:15/)).toBeTruthy();
    expect(screen.getByText(/10:45/)).toBeTruthy();
    expect(screen.getByText("Revise capacity table.")).toBeTruthy();
    expect(screen.getAllByText("Approval Unit A").length).toBeGreaterThanOrEqual(2);

    cleanup();
    vi.stubGlobal("fetch", vi.fn().mockResolvedValueOnce(Response.json(sampleReviewDetail)));
    render(<ReviewDetail eventId="evt_submitted" />);
    const rejectBtn = await screen.findByRole("button", { name: "Từ chối" });
    const reasonTextarea = screen.getByLabelText(/Lý do từ chối/) as HTMLTextAreaElement;
    fireEvent.click(rejectBtn);
    await waitFor(() => expect(document.activeElement).toBe(reasonTextarea));
  });

  it("moves focus to reason textarea after ConfirmModal closes on server reason validation error and hides ReviewHistory search on 401", async () => {
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(Response.json(sampleReviewDetail))
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            message: "Validation failed",
            code: "VALIDATION_ERROR",
            errors: { reason: "Lý do không hợp lệ." },
          }),
          { status: 400, headers: { "Content-Type": "application/json" } },
        ),
      );
    vi.stubGlobal("fetch", fetchMock);

    render(<ReviewDetail eventId="evt_submitted" />);
    const reasonTextarea = (await screen.findByLabelText(/Lý do từ chối/)) as HTMLTextAreaElement;
    fireEvent.change(reasonTextarea, { target: { value: "Initial reason" } });
    fireEvent.click(screen.getByRole("button", { name: "Từ chối" }));
    fireEvent.click(await screen.findByRole("button", { name: "Xác nhận quyết định" }));

    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    await waitFor(() => expect(document.activeElement).toBe(reasonTextarea));

    cleanup();
    vi.stubGlobal("fetch", vi.fn().mockResolvedValueOnce(new Response(null, { status: 401 })));
    render(<ReviewHistory />);
    const loginLink = await screen.findByRole("link", { name: "Đăng nhập" });
    expect(loginLink.getAttribute("href")).toBe("/login?next=%2Freviews%2Fhistory");
    expect(screen.queryByLabelText("Tìm theo tên sự kiện")).toBeNull();
  });
});
