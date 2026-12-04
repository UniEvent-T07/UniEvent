// @vitest-environment jsdom

import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import ProposalDetail from "./proposal-detail";
import ProposalForm from "./proposal-form";
import ProposalList from "./proposal-list";

const { push } = vi.hoisted(() => ({ push: vi.fn() }));

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push }),
}));

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

const sampleClub = {
  id: "org_club_a",
  code: "org_club_a",
  name: "Club A",
  status: "ACTIVE",
  approvalUnitId: "org_unit_a",
  approvalUnit: { id: "org_unit_a", code: "org_unit_a", name: "Approval Unit A" },
};

const sampleProposal = {
  id: "evt_draft",
  clubId: "org_club_a",
  approvalUnitId: "org_unit_a",
  club: { id: "org_club_a", code: "org_club_a", name: "Club A" },
  approvalUnit: { id: "org_unit_a", code: "org_unit_a", name: "Approval Unit A" },
  title: "Draft Event",
  description: "Event description",
  eventStart: "2026-12-20T10:00:00.000Z",
  eventEnd: "2026-12-20T12:00:00.000Z",
  location: "Demo Hall",
  capacity: 100,
  poster: "/fixtures/event-poster.png",
  status: "DRAFT" as const,
  createdById: "usr_organiser_club_a",
  createdBy: { id: "usr_organiser_club_a", code: "usr_organiser_club_a", displayName: "Club A Organiser" },
  createdAt: "2026-12-01T10:00:00.000Z",
  ticketTypes: [],
  reviewRounds: [],
};

describe("F02 Proposal components", () => {
  it("shows unavailable + Retry and recovers on Retry when proposal list fails (TC-F02-26)", async () => {
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(new Response(null, { status: 500 }))
      .mockResolvedValueOnce(new Response(null, { status: 500 }))
      .mockResolvedValueOnce(Response.json([sampleClub]))
      .mockResolvedValueOnce(Response.json([sampleProposal]));
    vi.stubGlobal("fetch", fetchMock);

    render(<ProposalList />);

    expect((await screen.findByRole("alert")).textContent).toContain("Không thể tải");
    fireEvent.click(screen.getByRole("button", { name: "Thử lại" }));

    expect(await screen.findByText("Draft Event")).toBeTruthy();
  });

  it("validates missing fields and rejects posters over 5 MiB on create (TC-F02-02, TC-F02-04)", async () => {
    const fetchMock = vi.fn().mockResolvedValueOnce(Response.json([sampleClub]));
    vi.stubGlobal("fetch", fetchMock);

    render(<ProposalForm />);
    await screen.findByLabelText("Câu lạc bộ");

    fireEvent.click(screen.getByRole("button", { name: "Lưu bản nháp" }));
    const alerts = await screen.findAllByRole("alert");
    expect(alerts.some((el) => el.textContent?.includes("Tiêu đề sự kiện"))).toBe(true);
    expect(alerts.some((el) => el.textContent?.includes("Poster"))).toBe(true);

    const fileInput = screen.getByLabelText(/Poster/) as HTMLInputElement;
    const oversizedFile = new File([new Uint8Array(5 * 1024 * 1024 + 1)], "big.png", {
      type: "image/png",
    });
    fireEvent.change(fileInput, { target: { files: [oversizedFile] } });
    expect(await screen.findByText(/5 MiB/)).toBeTruthy();
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("discards unsaved edit changes when clicking Cancel without calling PATCH (TC-F02-27)", async () => {
    const fetchMock = vi.fn().mockResolvedValueOnce(Response.json(sampleProposal));
    vi.stubGlobal("fetch", fetchMock);

    render(<ProposalForm eventId="evt_draft" />);
    const titleInput = (await screen.findByLabelText("Tiêu đề sự kiện")) as HTMLInputElement;
    fireEvent.change(titleInput, { target: { value: "Changed Title" } });
    fireEvent.click(screen.getByRole("button", { name: "Hủy bỏ" }));

    expect(push).toHaveBeenCalledWith("/proposals/evt_draft");
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("shows original Approval Unit in submit confirmation and preserves state when cancelled (TC-F02-23)", async () => {
    const fetchMock = vi.fn().mockResolvedValueOnce(Response.json(sampleProposal));
    vi.stubGlobal("fetch", fetchMock);

    render(<ProposalDetail eventId="evt_draft" />);
    const submitBtn = await screen.findByRole("button", { name: "Gửi duyệt" });
    fireEvent.click(submitBtn);

    const dialog = await screen.findByRole("dialog", { name: "Xác nhận gửi đề xuất" });
    expect(dialog.textContent).toContain("Approval Unit A");

    fireEvent.click(screen.getByRole("button", { name: "Hủy" }));
    await waitFor(() => {
      expect(screen.queryByRole("dialog")).toBeNull();
    });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});
