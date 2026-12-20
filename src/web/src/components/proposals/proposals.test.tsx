// @vitest-environment jsdom

import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import Link from "next/link";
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
  eventStart: "2026-12-20T02:00:45.123Z",
  eventEnd: "2026-12-20T04:00:30.987Z",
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

  it("blocks PATCH when changing location alongside an invalid replacement poster, preserves inputs, and allows reverting poster selection (P1 #5, P1 #6)", async () => {
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(Response.json(sampleProposal))
      .mockResolvedValueOnce(Response.json({ ...sampleProposal, location: "Updated Hall" }));
    vi.stubGlobal("fetch", fetchMock);

    render(<ProposalForm eventId="evt_draft" />);
    const locationInput = (await screen.findByLabelText("Địa điểm")) as HTMLInputElement;
    fireEvent.change(locationInput, { target: { value: "Updated Hall" } });

    const fileInput = screen.getByLabelText(/Poster/) as HTMLInputElement;
    const badGif = new File([new Uint8Array([0x47, 0x49, 0x46])], "anim.gif", {
      type: "image/gif",
    });
    fireEvent.change(fileInput, { target: { files: [badGif] } });
    expect(await screen.findByText(/PNG hoặc JPEG/)).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "Lưu thay đổi" }));
    expect(fetchMock).toHaveBeenCalledTimes(1); // ZERO PATCH calls!
    expect(locationInput.value).toBe("Updated Hall");

    // Discard invalid replacement file and save without altering stored poster or seconds/ms datetimes
    fireEvent.click(screen.getByRole("button", { name: "Bỏ tệp poster đã chọn" }));
    fireEvent.click(screen.getByRole("button", { name: "Lưu thay đổi" }));

    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2));
    const [, init] = fetchMock.mock.calls[1] as [string, RequestInit];
    const sentBody = JSON.parse(init.body as string) as Record<string, unknown>;
    expect(sentBody.location).toBe("Updated Hall");
    expect(sentBody.poster).toBeUndefined();
    expect(sentBody.eventStart).toBeUndefined();
    expect(sentBody.eventEnd).toBeUndefined();
  });

  it("blocks submit while FileReader is reading so edits made during read are not sent with stale payload (P1)", async () => {
    let resolveReader!: () => void;
    const originalFileReader = globalThis.FileReader;
    class DeferredFileReader {
      result: string | null = null;
      onload: (() => void) | null = null;
      onerror: (() => void) | null = null;
      readAsDataURL() {
        resolveReader = () => {
          this.result = "data:image/png;base64,iVBORw0KGgo=";
          this.onload?.();
        };
      }
    }
    vi.stubGlobal("FileReader", DeferredFileReader);

    const originalProposal = { ...sampleProposal, location: "Original Hall" };
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(Response.json(originalProposal))
      .mockResolvedValueOnce(Response.json({ ...originalProposal, location: "Updated Hall" }));
    vi.stubGlobal("fetch", fetchMock);

    try {
      const { container } = render(<ProposalForm eventId="evt_draft" />);
      const locationInput = (await screen.findByLabelText("Địa điểm")) as HTMLInputElement;
      expect(locationInput.value).toBe("Original Hall");

      const fileInput = screen.getByLabelText(/Poster/) as HTMLInputElement;
      const validPng = new File([new Uint8Array([0x89, 0x50])], "new.png", {
        type: "image/png",
      });
      fireEvent.change(fileInput, { target: { files: [validPng] } });

      // While FileReader is reading: Save is disabled, Cancel stays enabled, direct submit sends 0 requests
      const saveBtn = screen.getByRole("button", { name: "Lưu thay đổi" }) as HTMLButtonElement;
      const cancelBtn = screen.getByRole("button", { name: "Hủy bỏ" }) as HTMLButtonElement;
      expect(saveBtn.disabled).toBe(true);
      expect(cancelBtn.disabled).toBe(false);

      const form = container.querySelector("form")!;
      fireEvent.submit(form);
      expect(fetchMock).toHaveBeenCalledTimes(1); // 0 PATCH while reading

      // Edit location while FileReader is still in flight, then finish reading
      fireEvent.change(locationInput, { target: { value: "Updated Hall" } });
      resolveReader();
      await new Promise((r) => setTimeout(r, 20));

      // Finishing FileReader must NOT auto-submit stale payload or navigate away
      expect(fetchMock).toHaveBeenCalledTimes(1);
      expect(push).not.toHaveBeenCalled();
      expect(locationInput.value).toBe("Updated Hall");
      await waitFor(() => expect(saveBtn.disabled).toBe(false));

      // Now explicitly click Save -> sends current Updated Hall + new poster
      fireEvent.click(saveBtn);
      await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2));
      const [, init] = fetchMock.mock.calls[1] as [string, RequestInit];
      const sentBody = JSON.parse(init.body as string) as Record<string, unknown>;
      expect(sentBody.location).toBe("Updated Hall");
      expect(sentBody.poster).toBe("data:image/png;base64,iVBORw0KGgo=");
      expect(push).toHaveBeenCalledWith("/proposals/evt_draft");
    } finally {
      vi.stubGlobal("FileReader", originalFileReader);
    }
  });

  it("ignores stale Event A PATCH success and error responses after switching form to Event B (P1)", async () => {
    const proposalA = {
      ...sampleProposal,
      id: "evt_a",
      title: "Event A",
      location: "Hall A",
    };
    const proposalB = {
      ...sampleProposal,
      id: "evt_b",
      title: "Event B",
      location: "Hall B",
    };

    // Part 1: Event A PATCH succeeds after component switches to Event B -> must NOT navigate to A or alter B
    let resolvePatchA!: (res: Response) => void;
    const patchAPromise = new Promise<Response>((resolve) => {
      resolvePatchA = resolve;
    });

    const fetchMock1 = vi.fn()
      .mockResolvedValueOnce(Response.json(proposalA))
      .mockReturnValueOnce(patchAPromise)
      .mockResolvedValueOnce(Response.json(proposalB));
    vi.stubGlobal("fetch", fetchMock1);

    const { rerender } = render(<ProposalForm eventId="evt_a" />);
    expect(((await screen.findByLabelText("Địa điểm")) as HTMLInputElement).value).toBe("Hall A");

    fireEvent.click(screen.getByRole("button", { name: "Lưu thay đổi" }));
    await waitFor(() => expect(fetchMock1).toHaveBeenCalledTimes(2));

    rerender(<ProposalForm eventId="evt_b" />);
    await waitFor(() => {
      expect((screen.getByLabelText("Địa điểm") as HTMLInputElement).value).toBe("Hall B");
    });

    resolvePatchA(Response.json(proposalA));
    await new Promise((r) => setTimeout(r, 20));
    expect(push).not.toHaveBeenCalled();
    expect((screen.getByLabelText("Tiêu đề sự kiện") as HTMLInputElement).value).toBe("Event B");
    expect((screen.getByLabelText("Địa điểm") as HTMLInputElement).value).toBe("Hall B");

    // Part 2: Event A PATCH fails while Event B has its own PATCH in flight -> must NOT show A's error or unlock B
    cleanup();
    vi.clearAllMocks();

    let resolveErrorPatchA!: (res: Response) => void;
    const errorPatchAPromise = new Promise<Response>((resolve) => {
      resolveErrorPatchA = resolve;
    });
    let resolvePatchB!: (res: Response) => void;
    const patchBPromise = new Promise<Response>((resolve) => {
      resolvePatchB = resolve;
    });

    const fetchMock2 = vi.fn()
      .mockResolvedValueOnce(Response.json(proposalA))
      .mockReturnValueOnce(errorPatchAPromise)
      .mockResolvedValueOnce(Response.json(proposalB))
      .mockReturnValueOnce(patchBPromise);
    vi.stubGlobal("fetch", fetchMock2);

    const view2 = render(<ProposalForm eventId="evt_a" />);
    await screen.findByDisplayValue("Hall A");
    fireEvent.click(screen.getByRole("button", { name: "Lưu thay đổi" }));
    await waitFor(() => expect(fetchMock2).toHaveBeenCalledTimes(2));

    view2.rerender(<ProposalForm eventId="evt_b" />);
    await screen.findByDisplayValue("Hall B");
    fireEvent.click(screen.getByRole("button", { name: "Lưu thay đổi" }));
    await waitFor(() => expect(fetchMock2).toHaveBeenCalledTimes(4));

    const savingBtnB = screen.getByRole("button", { name: "Đang lưu…" }) as HTMLButtonElement;
    expect(savingBtnB.disabled).toBe(true);

    resolveErrorPatchA(
      new Response(
        JSON.stringify({
          message: "Stale Event A failure",
          errors: { location: "Stale A location error" },
        }),
        { status: 400, headers: { "Content-Type": "application/json" } },
      ),
    );
    await new Promise((r) => setTimeout(r, 20));

    expect(screen.queryByRole("alert")).toBeNull();
    expect(savingBtnB.disabled).toBe(true);
    fireEvent.submit(view2.container.querySelector("form")!);
    expect(fetchMock2).toHaveBeenCalledTimes(4); // Still locked; 0 duplicate PATCH for B

    resolvePatchB(Response.json(proposalB));
    await waitFor(() => expect(push).toHaveBeenCalledWith("/proposals/evt_b"));
    expect(push).toHaveBeenCalledTimes(1);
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

  it("discards unsaved create inputs when clicking Cancel without calling POST (TC-F02-27)", async () => {
    const fetchMock = vi.fn().mockResolvedValueOnce(Response.json([sampleClub]));
    vi.stubGlobal("fetch", fetchMock);

    render(<ProposalForm />);
    const titleInput = (await screen.findByLabelText("Tiêu đề sự kiện")) as HTMLInputElement;
    fireEvent.change(titleInput, { target: { value: "New Draft" } });
    fireEvent.click(screen.getByRole("button", { name: "Hủy bỏ" }));

    expect(push).toHaveBeenCalledWith("/proposals");
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("prevents PATCH/POST after cancelling or unmounting during slow FileReader even after direct submit (TC-F02-27, P1)", async () => {
    let resolveReader!: () => void;
    const originalFileReader = globalThis.FileReader;
    class DeferredFileReader {
      result: string | null = null;
      onload: (() => void) | null = null;
      onerror: (() => void) | null = null;
      readAsDataURL() {
        resolveReader = () => {
          this.result = "data:image/png;base64,iVBORw0KGgo=";
          this.onload?.();
        };
      }
    }
    vi.stubGlobal("FileReader", DeferredFileReader);

    const fetchMock = vi.fn()
      .mockResolvedValueOnce(Response.json(sampleProposal))
      .mockResolvedValueOnce(Response.json(sampleProposal));
    vi.stubGlobal("fetch", fetchMock);

    try {
      // Case 1: Cancel button while reading
      const view1 = render(<ProposalForm eventId="evt_draft" />);
      await screen.findByLabelText("Tiêu đề sự kiện");

      const fileInput = screen.getByLabelText(/Poster/) as HTMLInputElement;
      const validPng = new File([new Uint8Array([0x89, 0x50])], "slow.png", {
        type: "image/png",
      });
      fireEvent.change(fileInput, { target: { files: [validPng] } });

      fireEvent.submit(view1.container.querySelector("form")!);
      fireEvent.click(screen.getByRole("button", { name: "Hủy bỏ" }));
      resolveReader();

      await new Promise((r) => setTimeout(r, 20));
      expect(push).toHaveBeenCalledWith("/proposals/evt_draft");
      expect(fetchMock).toHaveBeenCalledTimes(1); // 0 PATCH calls!

      // Case 2: Leaving/unmounting form before HTTP send while FileReader finishes late
      cleanup();
      vi.clearAllMocks();
      const view2 = render(<ProposalForm eventId="evt_draft" />);
      await screen.findByLabelText("Tiêu đề sự kiện");
      fireEvent.change(screen.getByLabelText(/Poster/), { target: { files: [validPng] } });
      fireEvent.submit(view2.container.querySelector("form")!);
      view2.unmount();
      resolveReader();

      await new Promise((r) => setTimeout(r, 20));
      expect(push).not.toHaveBeenCalled();
      expect(fetchMock).toHaveBeenCalledTimes(1); // 1 GET + 0 PATCH
    } finally {
      vi.stubGlobal("FileReader", originalFileReader);
    }
  });

  it("sends 0 requests while reading and strictly one PATCH on consecutive Save submits after FileReader is ready (TC-F02-24, P1)", async () => {
    let resolveReader!: () => void;
    const originalFileReader = globalThis.FileReader;
    class DeferredFileReader {
      result: string | null = null;
      onload: (() => void) | null = null;
      onerror: (() => void) | null = null;
      readAsDataURL() {
        resolveReader = () => {
          this.result = "data:image/png;base64,iVBORw0KGgo=";
          this.onload?.();
        };
      }
    }
    vi.stubGlobal("FileReader", DeferredFileReader);

    let resolvePatch!: (res: Response) => void;
    const patchPromise = new Promise<Response>((resolve) => {
      resolvePatch = resolve;
    });
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(Response.json(sampleProposal))
      .mockReturnValueOnce(patchPromise);
    vi.stubGlobal("fetch", fetchMock);

    try {
      const { container } = render(<ProposalForm eventId="evt_draft" />);
      await screen.findByLabelText("Tiêu đề sự kiện");

      const fileInput = screen.getByLabelText(/Poster/) as HTMLInputElement;
      const validPng = new File([new Uint8Array([0x89, 0x50])], "slow.png", {
        type: "image/png",
      });
      fireEvent.change(fileInput, { target: { files: [validPng] } });

      const form = container.querySelector("form")!;
      fireEvent.submit(form);
      fireEvent.submit(form);
      expect(fetchMock).toHaveBeenCalledTimes(1); // 0 PATCH while reading

      resolveReader();
      const saveBtn = screen.getByRole("button", { name: "Lưu thay đổi" }) as HTMLButtonElement;
      await waitFor(() => expect(saveBtn.disabled).toBe(false));

      // Consecutive Save submits after poster is ready -> strictly 1 PATCH
      fireEvent.click(saveBtn);
      fireEvent.click(saveBtn);
      fireEvent.submit(form);
      expect(fetchMock).toHaveBeenCalledTimes(2); // 1 GET + strictly 1 PATCH

      resolvePatch(Response.json(sampleProposal));
      await waitFor(() => expect(push).toHaveBeenCalledWith("/proposals/evt_draft"));
      expect(fetchMock).toHaveBeenCalledTimes(2);
    } finally {
      vi.stubGlobal("FileReader", originalFileReader);
    }
  });

  it("blocks edit save when existing poster is explicitly removed, distinct from omitting poster key (TC-F02-24)", async () => {
    const fetchMock = vi.fn().mockResolvedValueOnce(Response.json(sampleProposal));
    vi.stubGlobal("fetch", fetchMock);

    render(<ProposalForm eventId="evt_draft" />);
    const removeBtn = await screen.findByRole("button", { name: "Gỡ poster hiện tại" });
    fireEvent.click(removeBtn);

    fireEvent.click(screen.getByRole("button", { name: "Lưu thay đổi" }));
    expect((await screen.findByRole("alert")).textContent).toContain("Poster");
    expect(fetchMock).toHaveBeenCalledTimes(1); // 0 PATCH calls
  });

  it("ignores out-of-order FileReader A after picking B, and restores saved poster when discarding A->B invalid (TC-F02-24, P1)", async () => {
    const readers: Array<{ resolve: (dataUrl: string) => void }> = [];
    const originalFileReader = globalThis.FileReader;
    class QueueFileReader {
      result: string | null = null;
      onload: (() => void) | null = null;
      onerror: (() => void) | null = null;
      readAsDataURL() {
        readers.push({
          resolve: (dataUrl: string) => {
            this.result = dataUrl;
            this.onload?.();
          },
        });
      }
    }
    vi.stubGlobal("FileReader", QueueFileReader);

    const fetchMock = vi.fn()
      .mockResolvedValueOnce(Response.json(sampleProposal))
      .mockResolvedValueOnce(Response.json({ ...sampleProposal, location: "Room 2" }))
      .mockResolvedValueOnce(Response.json(sampleProposal))
      .mockResolvedValueOnce(Response.json({ ...sampleProposal, location: "Room 3" }));
    vi.stubGlobal("fetch", fetchMock);

    try {
      // Part 1: Out-of-order A then B (B finishes before A) -> only B is sent
      render(<ProposalForm eventId="evt_draft" />);
      const fileInput = (await screen.findByLabelText(/Poster/)) as HTMLInputElement;
      fireEvent.change(fileInput, {
        target: { files: [new File([new Uint8Array([1])], "a.png", { type: "image/png" })] },
      });
      fireEvent.change(fileInput, {
        target: { files: [new File([new Uint8Array([2])], "b.png", { type: "image/png" })] },
      });
      readers[1].resolve("data:image/png;base64,BBBB");
      readers[0].resolve("data:image/png;base64,AAAA");
      await waitFor(() => {
        const img = screen.getByAltText("Xem trước poster") as HTMLImageElement;
        expect(img.src).toBe("data:image/png;base64,BBBB");
      });
      fireEvent.click(screen.getByRole("button", { name: "Lưu thay đổi" }));
      await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2));
      const [, init1] = fetchMock.mock.calls[1] as [string, RequestInit];
      expect(JSON.parse(init1.body as string).poster).toBe("data:image/png;base64,BBBB");

      // Part 2: Pick valid A -> pick invalid B -> Discard -> edit location -> PATCH omits poster
      cleanup();
      readers.length = 0;
      render(<ProposalForm eventId="evt_draft" />);
      const locInput = (await screen.findByLabelText("Địa điểm")) as HTMLInputElement;
      const fileInput2 = screen.getByLabelText(/Poster/) as HTMLInputElement;
      fireEvent.change(fileInput2, {
        target: { files: [new File([new Uint8Array([1])], "a.png", { type: "image/png" })] },
      });
      readers[0].resolve("data:image/png;base64,AAAA");
      await waitFor(() => {
        expect((screen.getByAltText("Xem trước poster") as HTMLImageElement).src).toBe(
          "data:image/png;base64,AAAA",
        );
      });
      fireEvent.change(fileInput2, {
        target: { files: [new File([new Uint8Array([0x47, 0x49])], "bad.gif", { type: "image/gif" })] },
      });
      expect(await screen.findByText(/PNG hoặc JPEG/)).toBeTruthy();

      fireEvent.click(screen.getByRole("button", { name: "Bỏ tệp poster đã chọn" }));
      fireEvent.change(locInput, { target: { value: "Room 3" } });
      fireEvent.click(screen.getByRole("button", { name: "Lưu thay đổi" }));

      await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(4));
      const [, init2] = fetchMock.mock.calls[3] as [string, RequestInit];
      const sentBody2 = JSON.parse(init2.body as string) as Record<string, unknown>;
      expect(sentBody2.location).toBe("Room 3");
      expect(sentBody2.poster).toBeUndefined();
    } finally {
      vi.stubGlobal("FileReader", originalFileReader);
    }
  });

  it("clears selected poster back to empty in create mode and blocks POST until valid poster chosen", async () => {
    const originalFileReader = globalThis.FileReader;
    class InstantFileReader {
      result: string | null = null;
      onload: (() => void) | null = null;
      readAsDataURL() {
        this.result = "data:image/png;base64,AAAA";
        this.onload?.();
      }
    }
    vi.stubGlobal("FileReader", InstantFileReader);

    const fetchMock = vi.fn().mockResolvedValueOnce(Response.json([sampleClub]));
    vi.stubGlobal("fetch", fetchMock);

    try {
      render(<ProposalForm />);
      await screen.findByLabelText("Câu lạc bộ");
      fireEvent.change(screen.getByLabelText("Tiêu đề sự kiện"), { target: { value: "New Event" } });
      fireEvent.change(screen.getByLabelText("Mô tả sự kiện"), { target: { value: "Desc" } });
      fireEvent.change(screen.getByLabelText(/Thời gian bắt đầu/), { target: { value: "2026-12-20T09:00" } });
      fireEvent.change(screen.getByLabelText(/Thời gian kết thúc/), { target: { value: "2026-12-20T11:00" } });
      fireEvent.change(screen.getByLabelText("Địa điểm"), { target: { value: "Hall 1" } });
      fireEvent.change(screen.getByLabelText("Sức chứa"), { target: { value: "50" } });

      const fileInput = screen.getByLabelText(/Poster/) as HTMLInputElement;
      fireEvent.change(fileInput, {
        target: { files: [new File([new Uint8Array([1])], "ok.png", { type: "image/png" })] },
      });
      await screen.findByRole("button", { name: "Bỏ tệp poster đã chọn" });
      fireEvent.click(screen.getByRole("button", { name: "Bỏ tệp poster đã chọn" }));

      fireEvent.click(screen.getByRole("button", { name: "Lưu bản nháp" }));
      expect((await screen.findByRole("alert")).textContent).toContain("Poster");
      expect(fetchMock).toHaveBeenCalledTimes(1); // 0 POST calls
    } finally {
      vi.stubGlobal("FileReader", originalFileReader);
    }
  });

  it("shows original Approval Unit in submit confirmation, traps Tab/Shift+Tab with inert background, and restores focus sensibly (TC-F02-23, P2)", async () => {
    const submittedProposal = { ...sampleProposal, status: "SUBMITTED" as const };
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(Response.json(sampleProposal))
      .mockResolvedValueOnce(Response.json(submittedProposal));
    vi.stubGlobal("fetch", fetchMock);

    const { container } = render(<ProposalDetail eventId="evt_draft" />);
    const submitBtn = await screen.findByRole("button", { name: "Gửi duyệt" });
    fireEvent.click(submitBtn);

    const dialog = await screen.findByRole("dialog", { name: "Xác nhận gửi đề xuất" });
    expect(dialog.textContent).toContain("Approval Unit A");
    const confirmBtn = screen.getByRole("button", { name: "Xác nhận gửi" });
    const cancelBtn = screen.getByRole("button", { name: "Hủy" });
    expect(document.activeElement).toBe(confirmBtn);

    // Background wrapper is inert & aria-hidden
    const bgWrapper = container.firstElementChild as HTMLElement;
    expect(bgWrapper.getAttribute("aria-hidden")).toBe("true");
    expect(bgWrapper.hasAttribute("inert") || (bgWrapper as HTMLElement & { inert?: boolean }).inert).toBe(true);

    // Tab/Shift+Tab wraps strictly inside dialog
    cancelBtn.focus();
    fireEvent.keyDown(window, { key: "Tab" });
    expect(document.activeElement).toBe(confirmBtn);
    fireEvent.keyDown(window, { key: "Tab", shiftKey: true });
    expect(document.activeElement).toBe(cancelBtn);

    // Escape closes without POST and returns focus to trigger
    fireEvent.keyDown(window, { key: "Escape" });
    await waitFor(() => {
      expect(screen.queryByRole("dialog")).toBeNull();
    });
    expect(document.activeElement).toBe(submitBtn);
    expect(fetchMock).toHaveBeenCalledTimes(1);

    // Confirming removes trigger button -> focus moves to status banner instead of body
    fireEvent.click(submitBtn);
    fireEvent.click(await screen.findByRole("button", { name: "Xác nhận gửi" }));
    const status = await screen.findByRole("status");
    expect(status.textContent).toContain("Đã gửi đề xuất");
    await waitFor(() => expect(document.activeElement).toBe(status));
  });

  it("uses native dialog showModal and locks root-layout header and navigation while open, unlocking on close (P2)", async () => {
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

    const submittedProposal = { ...sampleProposal, status: "SUBMITTED" as const };
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(Response.json(sampleProposal))
      .mockResolvedValueOnce(Response.json(submittedProposal));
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
            <ProposalDetail eventId="evt_draft" />
          </main>
        </>,
      );

      const header = document.querySelector("header.site-header") as HTMLElement;
      const mainContent = document.querySelector("#main-content > .stack") as HTMLElement | null;
      expect(header.hasAttribute("inert")).toBe(false);
      expect(header.getAttribute("aria-hidden")).toBeNull();
      expect(mainContent).toBeNull(); // still loading initially

      const submitBtn = await screen.findByRole("button", { name: "Gửi duyệt" });
      const detailWrapper = document.querySelector("#main-content > .stack") as HTMLElement;
      fireEvent.click(submitBtn);

      const dialog = (await screen.findByRole("dialog", {
        name: "Xác nhận gửi đề xuất",
      })) as HTMLDialogElement;
      expect(dialog.tagName).toBe("DIALOG");
      expect(showModalSpy).toHaveBeenCalledTimes(1);

      // Both root-layout header AND sibling detail content are locked while modal is open
      expect(header.getAttribute("aria-hidden")).toBe("true");
      expect(
        header.hasAttribute("inert") ||
          Boolean((header as HTMLElement & { inert?: boolean }).inert),
      ).toBe(true);
      expect(detailWrapper.getAttribute("aria-hidden")).toBe("true");
      expect(
        detailWrapper.hasAttribute("inert") ||
          Boolean((detailWrapper as HTMLElement & { inert?: boolean }).inert),
      ).toBe(true);

      // Tab / Shift+Tab cycle stays strictly inside dialog and never enters header nav
      const confirmBtn = screen.getByRole("button", { name: "Xác nhận gửi" });
      const cancelBtn = screen.getByRole("button", { name: "Hủy" });
      expect(document.activeElement).toBe(confirmBtn);
      cancelBtn.focus();
      fireEvent.keyDown(window, { key: "Tab" });
      expect(document.activeElement).toBe(confirmBtn);
      expect(header.contains(document.activeElement)).toBe(false);
      fireEvent.keyDown(window, { key: "Tab", shiftKey: true });
      expect(document.activeElement).toBe(cancelBtn);
      expect(header.contains(document.activeElement)).toBe(false);

      // Clicking inside dialog surface does NOT close modal
      fireEvent.click(dialog.querySelector(".confirm-box")!);
      expect(screen.getByRole("dialog", { name: "Xác nhận gửi đề xuất" })).toBeTruthy();

      // Native cancel event closes modal cleanly without POST, unlocks header, returns focus to trigger
      const cancelEvent = new Event("cancel", { cancelable: true });
      dialog.dispatchEvent(cancelEvent);
      expect(cancelEvent.defaultPrevented).toBe(true);

      await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
      expect(closeSpy).toHaveBeenCalledTimes(1);
      expect(header.getAttribute("aria-hidden")).toBeNull();
      expect(header.hasAttribute("inert")).toBe(false);
      expect((header as HTMLElement & { inert?: boolean }).inert).toBeFalsy();
      expect(detailWrapper.getAttribute("aria-hidden")).toBeNull();
      expect(detailWrapper.hasAttribute("inert")).toBe(false);
      expect(document.activeElement).toBe(submitBtn);
      expect(fetchMock).toHaveBeenCalledTimes(1);

      // Confirming removes trigger -> header unlocks and focus moves to status banner
      fireEvent.click(submitBtn);
      fireEvent.click(await screen.findByRole("button", { name: "Xác nhận gửi" }));
      const status = await screen.findByRole("status");
      expect(status.textContent).toContain("Đã gửi đề xuất");
      await waitFor(() => expect(document.activeElement).toBe(status));
      expect(header.getAttribute("aria-hidden")).toBeNull();
      expect(header.hasAttribute("inert")).toBe(false);
    } finally {
      HTMLDialogElement.prototype.showModal = origShowModal;
      HTMLDialogElement.prototype.close = origClose;
    }
  });

  it("shows original Approval Unit in resubmit confirmation for CHANGES_REQUESTED proposals (P2 #9)", async () => {
    const changesProposal = {
      ...sampleProposal,
      status: "CHANGES_REQUESTED" as const,
      reviewRounds: [
        {
          id: "rr_1",
          roundNumber: 1,
          submittedById: "usr_organiser_club_a",
          submittedBy: sampleProposal.createdBy,
          submittedAt: "2026-12-01T10:30:00.000Z",
          approvalUnit: sampleProposal.approvalUnit,
          decision: {
            id: "rd_1",
            decision: "CHANGES_REQUESTED" as const,
            reason: "Add agenda",
            decidedAt: "2026-12-01T11:00:00.000Z",
          },
        },
      ],
    };
    const fetchMock = vi.fn().mockResolvedValueOnce(Response.json(changesProposal));
    vi.stubGlobal("fetch", fetchMock);

    render(<ProposalDetail eventId="evt_draft" />);
    fireEvent.click(await screen.findByRole("button", { name: "Gửi lại duyệt" }));

    const dialog = await screen.findByRole("dialog", { name: "Xác nhận gửi đề xuất" });
    expect(dialog.textContent).toContain("Approval Unit A");
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("shows actionable field errors when submission fails validation", async () => {
    vi.stubGlobal("fetch", vi.fn()
      .mockResolvedValueOnce(Response.json(sampleProposal))
      .mockResolvedValueOnce(Response.json({
        message: "Validation failed",
        errors: { title: "Title is required.", description: "Description is required." },
      }, { status: 400 })));
    render(<ProposalDetail eventId={sampleProposal.id} />);
    fireEvent.click(await screen.findByRole("button", { name: "Gửi duyệt" }));
    fireEvent.click(await screen.findByRole("button", { name: "Xác nhận gửi" }));
    expect((await screen.findByRole("alert")).textContent).toContain(
      "Title is required. Description is required.",
    );
  });

  it("closes ConfirmModal, unlocks header, and reveals role=alert error when submit fails (TC-F02-20)", async () => {
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(Response.json(sampleProposal))
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ message: "Audit log failed." }), {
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
            <ProposalDetail eventId="evt_draft" />
          </main>
        </>,
      );

      const submitBtn = await screen.findByRole("button", { name: "Gửi duyệt" });
      fireEvent.click(submitBtn);
      await screen.findByRole("dialog", { name: "Xác nhận gửi đề xuất" });

      fireEvent.click(screen.getByRole("button", { name: "Xác nhận gửi" }));

      await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
      const alert = await screen.findByRole("alert");
      expect(alert.textContent).toContain("Audit log failed.");
      const header = screen.getByTestId("root-header");
      expect(header.getAttribute("aria-hidden")).toBeNull();
      expect(header.hasAttribute("inert")).toBe(false);
    } finally {
      HTMLDialogElement.prototype.showModal = origShowModal;
      HTMLDialogElement.prototype.close = origClose;
    }
  });

  it("clears stale publicUrl when ProposalDetail switches from a Published event to a Draft event", async () => {
    const publishedProposal = { ...sampleProposal, id: "evt_pub", status: "PUBLISHED" as const };
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(Response.json(publishedProposal))
      .mockResolvedValueOnce(Response.json(sampleProposal));
    vi.stubGlobal("fetch", fetchMock);

    const { rerender } = render(<ProposalDetail eventId="evt_pub" />);
    expect(await screen.findByRole("link", { name: "Xem trang công khai" })).toBeTruthy();

    rerender(<ProposalDetail eventId="evt_draft" />);
    await screen.findByRole("button", { name: "Gửi duyệt" });
    expect(screen.queryByRole("link", { name: "Xem trang công khai" })).toBeNull();
  });

  it("shows unavailable + Retry and recovers on Retry when proposal detail/history load fails (TC-F02-26)", async () => {
    const detailedProposal = {
      ...sampleProposal,
      status: "CHANGES_REQUESTED" as const,
      reviewRounds: [
        {
          id: "rr_1",
          roundNumber: 1,
          submittedById: "usr_organiser_club_a",
          submittedBy: sampleProposal.createdBy,
          submittedAt: "2026-12-01T10:30:00.000Z",
          approvalUnit: sampleProposal.approvalUnit,
          decision: {
            id: "rd_1",
            decision: "CHANGES_REQUESTED" as const,
            reason: "Clarify venue",
            decidedAt: "2026-12-01T11:00:00.000Z",
          },
        },
      ],
    };
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(new Response(null, { status: 500 }))
      .mockResolvedValueOnce(Response.json(detailedProposal));
    vi.stubGlobal("fetch", fetchMock);

    render(<ProposalDetail eventId="evt_draft" />);
    expect((await screen.findByRole("alert")).textContent).toContain("Không thể tải chi tiết");
    expect(screen.queryByText("Đề xuất chưa có vòng duyệt nào.")).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "Thử lại" }));
    expect(await screen.findByText("Draft Event")).toBeTruthy();
    expect(screen.getByText("Clarify venue")).toBeTruthy();
  });

  it("shows save failure without false success/public link on publish 500 and recovers on Retry (TC-F02-25)", async () => {
    const approvedProposal = {
      ...sampleProposal,
      id: "evt_approved",
      status: "APPROVED" as const,
      ticketTypes: [
        {
          id: "tt_1",
          eventId: "evt_approved",
          name: "Standard",
          priceVnd: 50_000,
          quantity: 50,
          perAccountLimit: 2,
          salesStart: "2026-12-10T02:00:00.000Z",
          salesEnd: "2026-12-19T02:00:00.000Z",
          availableCount: 50,
        },
      ],
    };
    const publishedProposal = { ...approvedProposal, status: "PUBLISHED" as const };
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(Response.json(approvedProposal))
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ message: "Database commit failed." }), {
          status: 500,
          headers: { "Content-Type": "application/json" },
        }),
      )
      .mockResolvedValueOnce(
        Response.json({
          alreadyPublished: false,
          transitionCommitted: true,
          publicUrl: "/events/evt_approved",
          event: publishedProposal,
        }),
      );
    vi.stubGlobal("fetch", fetchMock);

    render(<ProposalDetail eventId="evt_approved" />);
    const manage = await screen.findByRole("link", { name: "Quản lý loại vé" });
    expect(manage.getAttribute("href")).toBe("/organiser/events/evt_approved/ticket-types");
    const publishBtn = await screen.findByRole("button", { name: "Công bố sự kiện" });
    fireEvent.click(publishBtn);

    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toContain("Database commit failed.");
    expect(screen.queryByRole("link", { name: "Xem trang công khai" })).toBeNull();
    expect(screen.getByRole("button", { name: "Công bố sự kiện" })).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "Công bố sự kiện" }));
    const status = await screen.findByRole("status");
    expect(status.textContent).toContain("Đã công bố sự kiện");
    expect(screen.getByRole("link", { name: "Xem trang công khai" }).getAttribute("href")).toBe(
      "/events/evt_approved",
    );
  });

  it("renders two-round decision history with unit and decision time in ProposalDetail (FR-F03-06, AC-F03-06.1, TC-F03-11)", async () => {
    const twoRoundProposal = {
      ...sampleProposal,
      status: "APPROVED" as const,
      reviewRounds: [
        {
          id: "rr_1",
          roundNumber: 1,
          submittedById: "usr_organiser_club_a",
          submittedBy: sampleProposal.createdBy,
          submittedAt: "2026-12-01T02:30:00.000Z", // 09:30 GMT+7
          approvalUnit: sampleProposal.approvalUnit,
          decision: {
            id: "rd_1",
            decision: "CHANGES_REQUESTED" as const,
            reason: "Update seating plan.",
            decidedAt: "2026-12-01T04:15:00.000Z", // 11:15 GMT+7
          },
        },
        {
          id: "rr_2",
          roundNumber: 2,
          submittedById: "usr_organiser_club_a",
          submittedBy: sampleProposal.createdBy,
          submittedAt: "2026-12-02T01:00:00.000Z", // 08:00 GMT+7
          approvalUnit: sampleProposal.approvalUnit,
          decision: {
            id: "rd_2",
            decision: "APPROVED" as const,
            reason: null,
            decidedAt: "2026-12-02T03:45:00.000Z", // 10:45 GMT+7
          },
        },
      ],
    };
    vi.stubGlobal("fetch", vi.fn().mockResolvedValueOnce(Response.json(twoRoundProposal)));

    render(<ProposalDetail eventId="evt_draft" />);
    expect(await screen.findByText("Thời điểm quyết định")).toBeTruthy();
    expect(screen.getByText(/11:15/)).toBeTruthy();
    expect(screen.getByText(/10:45/)).toBeTruthy();
    expect(screen.getByText("Update seating plan.")).toBeTruthy();
    expect(screen.getAllByText("Approval Unit A").length).toBeGreaterThanOrEqual(2);
  });

  it("displays requested changes in ProposalForm for CHANGES_REQUESTED, locks non-editable statuses on direct /edit navigation, and focuses first invalid field (UC-09 A1, SC-F02-01, TC-F02-11, TC-F03-07)", async () => {
    const changesProposal = {
      ...sampleProposal,
      status: "CHANGES_REQUESTED" as const,
      reviewRounds: [
        {
          id: "rr_1",
          roundNumber: 1,
          submittedById: "usr_organiser_club_a",
          submittedBy: sampleProposal.createdBy,
          submittedAt: "2026-12-01T02:30:00.000Z",
          approvalUnit: sampleProposal.approvalUnit,
          decision: {
            id: "rd_1",
            decision: "CHANGES_REQUESTED" as const,
            reason: "Please clarify fire-safety exit capacity.",
            decidedAt: "2026-12-01T04:15:00.000Z",
          },
        },
      ],
    };

    const fetchMock = vi.fn().mockResolvedValueOnce(Response.json(changesProposal));
    vi.stubGlobal("fetch", fetchMock);

    render(<ProposalForm eventId="evt_changes" />);
    expect(await screen.findByText(/Please clarify fire-safety exit capacity\./)).toBeTruthy();

    // Clear title and location -> Save focuses first invalid field (title)
    const titleInput = screen.getByLabelText("Tiêu đề sự kiện") as HTMLInputElement;
    const locationInput = screen.getByLabelText("Địa điểm") as HTMLInputElement;
    fireEvent.change(titleInput, { target: { value: "   " } });
    fireEvent.change(locationInput, { target: { value: "   " } });
    fireEvent.click(screen.getByRole("button", { name: "Lưu thay đổi" }));
    await waitFor(() => expect(document.activeElement).toBe(titleInput));
    expect(fetchMock).toHaveBeenCalledTimes(1);

    // Direct /edit navigation on non-editable statuses renders read-only locked state without editable inputs or Save
    for (const lockedStatus of ["SUBMITTED", "APPROVED", "REJECTED", "PUBLISHED"] as const) {
      cleanup();
      const lockedFetch = vi.fn().mockResolvedValueOnce(
        Response.json({ ...sampleProposal, id: `evt_${lockedStatus}`, status: lockedStatus }),
      );
      vi.stubGlobal("fetch", lockedFetch);

      render(<ProposalForm eventId={`evt_${lockedStatus}`} />);
      expect(await screen.findByText(/không thể chỉnh sửa/i)).toBeTruthy();
      expect(screen.queryByRole("button", { name: "Lưu thay đổi" })).toBeNull();
      expect(screen.queryByLabelText("Tiêu đề sự kiện")).toBeNull();
      expect(
        screen.getByRole("link", { name: "Quay lại chi tiết đề xuất" }).getAttribute("href"),
      ).toBe(`/proposals/evt_${lockedStatus}`);
    }
  });

  it.each(["DRAFT", "SUBMITTED", "CHANGES_REQUESTED", "REJECTED"])(
    "hides publication controls for %s even with configured tickets (TC-F02-13)",
    async (status) => {
      const configuredTicket = {
        id: "tt_1",
        eventId: `evt_${status}`,
        name: "Standard",
        priceVnd: 50_000,
        quantity: 30,
        perAccountLimit: 2,
        salesStart: "2026-12-10T02:00:00.000Z",
        salesEnd: "2026-12-19T02:00:00.000Z",
        availableCount: 30,
      };

      vi.stubGlobal(
        "fetch",
        vi.fn().mockResolvedValueOnce(
          Response.json({
            ...sampleProposal,
            id: `evt_${status}`,
            status,
            ticketTypes: [configuredTicket],
          }),
        ),
      );

      render(<ProposalDetail eventId={`evt_${status}`} />);
      await screen.findByText("Draft Event");
      expect(screen.queryByRole("button", { name: "Công bố sự kiện" })).toBeNull();
      expect(screen.queryByRole("link", { name: "Xem trang công khai" })).toBeNull();
    },
  );

  it("shows the ticket validation detail and keeps publication available for retry (TC-F02-13)", async () => {
    const approvedNoTickets = {
      ...sampleProposal,
      id: "evt_approved_no_tickets",
      status: "APPROVED" as const,
      ticketTypes: [],
    };
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(Response.json(approvedNoTickets))
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            message: "Validation failed",
            code: "MISSING_TICKET_TYPES",
            errors: {
              ticketTypes:
                "At least one valid Ticket Type must be configured before publication.",
            },
          }),
          { status: 400, headers: { "Content-Type": "application/json" } },
        ),
      );
    vi.stubGlobal("fetch", fetchMock);

    render(<ProposalDetail eventId="evt_approved_no_tickets" />);
    const publishBtn = await screen.findByRole("button", { name: "Công bố sự kiện" });
    fireEvent.click(publishBtn);

    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toContain(
      "At least one valid Ticket Type must be configured before publication.",
    );
    expect(screen.queryByRole("link", { name: "Xem trang công khai" })).toBeNull();
    expect(screen.getByRole("button", { name: "Công bố sự kiện" })).toBeTruthy();
  });

  it("renders single-column ProposalForm (no form-grid collision), localizes server poster errors (DEF-21), uses h2 on locked edit, and preserves /login?next on 401", async () => {
    // 1. No active clubs notice & no form-grid collision
    const fetchNoClub = vi.fn().mockResolvedValueOnce(Response.json([]));
    vi.stubGlobal("fetch", fetchNoClub);
    const view1 = render(<ProposalForm />);
    expect((await screen.findByRole("alert")).textContent).toContain(
      "không có Câu lạc bộ đang hoạt động",
    );
    const form = view1.container.querySelector("form");
    expect(form?.className).not.toContain("form-grid");

    // 2. Unauthenticated 401 links straight to /login?next=/proposals/new
    cleanup();
    vi.stubGlobal("fetch", vi.fn().mockResolvedValueOnce(new Response(null, { status: 401 })));
    render(<ProposalForm />);
    const loginLink = await screen.findByRole("link", { name: "Đăng nhập" });
    expect(loginLink.getAttribute("href")).toBe("/login?next=%2Fproposals%2Fnew");

    // 3. Locked edit view uses h2 (no duplicate h1)
    cleanup();
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValueOnce(
        Response.json({ ...sampleProposal, id: "evt_sub", status: "SUBMITTED" }),
      ),
    );
    render(<ProposalForm eventId="evt_sub" />);
    expect(await screen.findByRole("heading", { level: 2, name: "Draft Event" })).toBeTruthy();
    expect(screen.queryByRole("heading", { level: 1 })).toBeNull();

    // 4. Server VALIDATION_ERROR with English poster error renders Vietnamese copy (DEF-21)
    cleanup();
    vi.stubGlobal(
      "fetch",
      vi.fn()
        .mockResolvedValueOnce(Response.json(sampleProposal))
        .mockResolvedValueOnce(
          new Response(
            JSON.stringify({
              message: "Validation failed",
              code: "VALIDATION_ERROR",
              errors: { poster: "Poster must be a readable PNG or JPEG image." },
            }),
            { status: 400, headers: { "Content-Type": "application/json" } },
          ),
        ),
    );
    render(<ProposalForm eventId="evt_draft" />);
    fireEvent.click(await screen.findByRole("button", { name: "Lưu thay đổi" }));
    await waitFor(() => {
      const alerts = screen.getAllByRole("alert").map((el) => el.textContent ?? "");
      expect(alerts.some((msg) => msg.includes("Poster phải là ảnh PNG hoặc JPEG hợp lệ"))).toBe(true);
      expect(alerts.some((msg) => msg.includes("Vui lòng kiểm tra lại các trường bị lỗi."))).toBe(true);
    });
  });
});
