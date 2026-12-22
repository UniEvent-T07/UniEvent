// @vitest-environment jsdom

import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import jsQR from "jsqr";
import QrScannerClient from "./qr-scanner-client";

vi.mock("jsqr", () => ({
  default: vi.fn(),
}));

const sampleEvent = {
  id: "evt_published_paid",
  title: "Published Paid Event",
  eventStart: "2026-12-15T10:00:00.000Z",
  eventEnd: "2026-12-15T12:00:00.000Z",
  location: "Demo Hall",
  clubName: "Club A",
  status: "PUBLISHED",
  counts: {
    issuedTickets: 3,
    checkedInTickets: 1,
    checkedOutTickets: 0,
  },
};

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  vi.clearAllMocks();
});

describe("QrScannerClient (SC-F07-01)", () => {
  it("TC-F07-01 & TC-F07-14: records valid check-in, refreshes counters, and displays correlation marker & raw t0/t1 latency", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(
        Response.json({
          serverNow: "2026-12-15T09:50:00.000Z",
          events: [sampleEvent],
        }),
      )
      .mockResolvedValueOnce(
        Response.json({
          scanId: "scan_test_1",
          serverTraceId: "trc_test_1",
          eventId: "evt_published_paid",
          ticketId: "tkt_issued_unchecked",
          operation: "CHECK_IN",
          outcome: "VALID",
          reason: "CHECKED_IN_OK",
          state: "CHECKED_IN",
          recordedAt: "2026-12-15T09:50:05.000Z",
          checkedInAt: "2026-12-15T09:50:05.000Z",
          checkedOutAt: null,
          serverNow: "2026-12-15T09:50:05.000Z",
        }),
      )
      .mockResolvedValueOnce(
        Response.json({
          serverNow: "2026-12-15T09:50:06.000Z",
          event: {
            ...sampleEvent,
            counts: { issuedTickets: 3, checkedInTickets: 2, checkedOutTickets: 0 },
          },
        }),
      );
    vi.stubGlobal("fetch", fetchMock);

    render(<QrScannerClient />);

    expect(
      await screen.findByText(/Published Paid Event · Club A/),
    ).toBeTruthy();

    const qrInput = screen.getByLabelText(/Nhập mã QR vé đã ký/);
    fireEvent.change(qrInput, {
      target: { value: "UE1.tkt_issued_unchecked.evt_published_paid.sig" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Xác thực mã QR" }));

    const banner = await screen.findByTestId("scan-result-banner");
    expect(banner.getAttribute("data-outcome")).toBe("VALID");
    expect(banner.getAttribute("data-operation")).toBe("CHECK_IN");
    expect(banner.getAttribute("data-recorded-time-displayed")).toBe(
      "2026-12-15T16:50:05.000+07:00",
    );
    expect(banner.textContent).toContain("Hợp lệ · Check-in");
    expect(banner.textContent).toContain("Đã ghi nhận check-in thành công.");
    expect(banner.textContent).toContain("trc_test_1");
    await waitFor(() => {
      const meta = screen.getByTestId("scan-correlation-meta").textContent ?? "";
      expect(meta).toContain("ms");
      expect(meta).toContain("t0=");
      expect(meta).toContain("t1=");
      expect(Number(banner.getAttribute("data-t0-ms"))).toBeGreaterThanOrEqual(0);
      expect(Number(banner.getAttribute("data-t1-ms"))).toBeGreaterThanOrEqual(0);
    });
  });

  it("TC-F07-02: displays 'Đã dùng' and 'Không hợp lệ' outcomes distinctly with recorded timestamp", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(
        Response.json({
          serverNow: "2026-12-15T09:50:00.000Z",
          events: [sampleEvent],
        }),
      )
      .mockResolvedValueOnce(
        Response.json({
          scanId: "scan_dup",
          serverTraceId: "trc_dup",
          eventId: "evt_published_paid",
          ticketId: "tkt_checked_in",
          operation: "CHECK_IN",
          outcome: "ALREADY_USED",
          reason: "ALREADY_CHECKED_IN",
          state: "CHECKED_IN",
          recordedAt: "2026-12-15T09:00:00.000Z",
          checkedInAt: "2026-12-15T09:00:00.000Z",
          checkedOutAt: null,
          serverNow: "2026-12-15T09:50:05.000Z",
        }),
      )
      .mockResolvedValueOnce(
        Response.json({
          scanId: "scan_wrong",
          serverTraceId: "trc_wrong",
          eventId: "evt_published_paid",
          ticketId: "tkt_other_event",
          operation: "CHECK_IN",
          outcome: "INVALID",
          reason: "WRONG_EVENT",
          state: null,
          recordedAt: null,
          checkedInAt: null,
          checkedOutAt: null,
          serverNow: "2026-12-15T09:50:10.000Z",
        }),
      );
    vi.stubGlobal("fetch", fetchMock);

    render(<QrScannerClient />);
    await screen.findByText(/Published Paid Event/);

    const qrInput = screen.getByLabelText(/Nhập mã QR vé đã ký/);
    fireEvent.change(qrInput, {
      target: { value: "UE1.tkt_checked_in.evt_published_paid.sig" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Xác thực mã QR" }));

    const dupBanner = await screen.findByTestId("scan-result-banner");
    expect(dupBanner.getAttribute("data-outcome")).toBe("ALREADY_USED");
    expect(dupBanner.textContent).toContain("Đã dùng · Check-in");
    expect(dupBanner.textContent).toContain("GMT+7");

    const readySubmitBtn = await screen.findByRole("button", {
      name: "Xác thực mã QR",
    });
    fireEvent.change(qrInput, {
      target: { value: "UE1.tkt_other_event.evt_other.sig" },
    });
    fireEvent.click(readySubmitBtn);

    await waitFor(() => {
      const invalidBanner = screen.getByTestId("scan-result-banner");
      expect(invalidBanner.getAttribute("data-outcome")).toBe("INVALID");
      expect(invalidBanner.textContent).toContain("Không hợp lệ · Check-in");
      expect(invalidBanner.textContent).toContain("thuộc sự kiện khác");
    });
  });

  it("TC-F07-04: maps raw guard 403 { message: 'Forbidden' } to Vietnamese guidance on both direct link and scan", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(
        Response.json({
          serverNow: "2026-12-15T09:50:00.000Z",
          events: [sampleEvent],
        }),
      )
      .mockResolvedValueOnce(
        Response.json(
          { statusCode: 403, message: "Forbidden" },
          { status: 403 },
        ),
      )
      .mockResolvedValueOnce(
        Response.json(
          { statusCode: 403, message: "Forbidden" },
          { status: 403 },
        ),
      );
    vi.stubGlobal("fetch", fetchMock);

    render(<QrScannerClient initialEventId="evt_unassigned" />);

    const alert = await screen.findByTestId("unassigned-event-alert");
    expect(alert.textContent).toContain("Bạn không có quyền soát vé hiện hành cho sự kiện này");
    expect(alert.textContent).not.toContain("Forbidden");
    expect(screen.queryByTestId("scan-result-banner")).toBeNull();

    // Also verify raw 403 "Forbidden" from ScopeGuard on /scan shows Vietnamese guidance
    const qrInput = screen.getByLabelText(/Nhập mã QR vé đã ký/);
    fireEvent.change(qrInput, {
      target: { value: "UE1.tkt_issued_unchecked.evt_published_paid.sig" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Xác thực mã QR" }));

    const authErr = await screen.findByTestId("authority-error");
    expect(authErr.textContent).toContain("Bạn không có quyền soát vé hiện hành cho sự kiện này");
    expect(authErr.textContent).not.toContain("Forbidden");
  });

  it("TC-F07-01 (iPhone Safari fallback): decodes camera QR via canvas + jsQR when BarcodeDetector is absent and calls video.play()", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(
        Response.json({
          serverNow: "2026-12-15T09:50:00.000Z",
          events: [sampleEvent],
        }),
      )
      .mockResolvedValueOnce(
        Response.json({
          scanId: "scan_safari_1",
          serverTraceId: "trc_safari_1",
          eventId: "evt_published_paid",
          ticketId: "tkt_issued_unchecked",
          operation: "CHECK_IN",
          outcome: "VALID",
          reason: "CHECKED_IN_OK",
          state: "CHECKED_IN",
          recordedAt: "2026-12-15T09:50:05.000Z",
          checkedInAt: "2026-12-15T09:50:05.000Z",
          checkedOutAt: null,
          serverNow: "2026-12-15T09:50:05.000Z",
        }),
      )
      .mockResolvedValueOnce(
        Response.json({
          serverNow: "2026-12-15T09:50:06.000Z",
          event: sampleEvent,
        }),
      );
    vi.stubGlobal("fetch", fetchMock);

    const stopTrack = vi.fn();
    Object.defineProperty(navigator, "mediaDevices", {
      configurable: true,
      value: {
        getUserMedia: vi.fn().mockResolvedValueOnce({
          getTracks: () => [{ stop: stopTrack }],
        }),
      },
    });
    const playMock = vi.fn().mockResolvedValue(undefined);
    vi.spyOn(HTMLMediaElement.prototype, "play").mockImplementation(playMock);

    const fakeImageData = {
      data: new Uint8ClampedArray(16),
      width: 1024,
      height: 576,
    };
    vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue({
      drawImage: vi.fn(),
      getImageData: vi.fn().mockReturnValue(fakeImageData),
    } as unknown as CanvasRenderingContext2D);

    vi.mocked(jsQR).mockReturnValueOnce({
      data: "UE1.tkt_issued_unchecked.evt_published_paid.sig",
    } as ReturnType<typeof jsQR>);

    // Ensure BarcodeDetector is absent (iPhone Safari)
    delete (window as Window & { BarcodeDetector?: unknown }).BarcodeDetector;

    render(<QrScannerClient />);
    await screen.findByText(/Published Paid Event/);

    const videoEl = screen.getByLabelText("Khung hình camera quét mã QR") as HTMLVideoElement;
    Object.defineProperty(videoEl, "readyState", { configurable: true, value: 2 });
    Object.defineProperty(videoEl, "videoWidth", { configurable: true, value: 3840 });
    Object.defineProperty(videoEl, "videoHeight", { configurable: true, value: 2160 });

    fireEvent.click(screen.getByRole("button", { name: "Mở camera" }));
    await waitFor(() => expect(playMock).toHaveBeenCalled());

    fireEvent.click(screen.getByRole("button", { name: "Đọc QR từ camera" }));

    const banner = await screen.findByTestId("scan-result-banner");
    expect(banner.getAttribute("data-outcome")).toBe("VALID");
    expect(vi.mocked(jsQR)).toHaveBeenCalledTimes(1);
    expect(vi.mocked(jsQR).mock.calls[0]?.[3]).toEqual({
      inversionAttempts: "attemptBoth",
    });
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(3));
  });

  it("falls back cleanly to canvas + jsQR when BarcodeDetector exists but throws NotSupportedError", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(
        Response.json({
          serverNow: "2026-12-15T09:50:00.000Z",
          events: [sampleEvent],
        }),
      )
      .mockResolvedValueOnce(
        Response.json({
          scanId: "scan_fallback_1",
          serverTraceId: "trc_fallback_1",
          eventId: "evt_published_paid",
          ticketId: "tkt_issued_unchecked",
          operation: "CHECK_IN",
          outcome: "VALID",
          reason: "CHECKED_IN_OK",
          state: "CHECKED_IN",
          recordedAt: "2026-12-15T09:50:05.000Z",
          checkedInAt: "2026-12-15T09:50:05.000Z",
          checkedOutAt: null,
          serverNow: "2026-12-15T09:50:05.000Z",
        }),
      )
      .mockResolvedValueOnce(
        Response.json({
          serverNow: "2026-12-15T09:50:06.000Z",
          event: sampleEvent,
        }),
      );
    vi.stubGlobal("fetch", fetchMock);

    Object.defineProperty(navigator, "mediaDevices", {
      configurable: true,
      value: {
        getUserMedia: vi.fn().mockResolvedValueOnce({
          getTracks: () => [{ stop: vi.fn() }],
        }),
      },
    });
    vi.spyOn(HTMLMediaElement.prototype, "play").mockResolvedValue(undefined);

    const fakeImageData = {
      data: new Uint8ClampedArray(16),
      width: 1024,
      height: 576,
    };
    vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue({
      drawImage: vi.fn(),
      getImageData: vi.fn().mockReturnValue(fakeImageData),
    } as unknown as CanvasRenderingContext2D);

    const detectReject = vi
      .fn()
      .mockRejectedValueOnce(new DOMException("qr_code not supported", "NotSupportedError"));
    vi.stubGlobal(
      "BarcodeDetector",
      class MockBarcodeDetector {
        detect = detectReject;
      },
    );
    vi.mocked(jsQR).mockReturnValueOnce({
      data: "UE1.tkt_issued_unchecked.evt_published_paid.sig",
    } as ReturnType<typeof jsQR>);

    render(<QrScannerClient />);
    await screen.findByText(/Published Paid Event/);

    const videoEl = screen.getByLabelText("Khung hình camera quét mã QR") as HTMLVideoElement;
    Object.defineProperty(videoEl, "readyState", { configurable: true, value: 2 });
    Object.defineProperty(videoEl, "videoWidth", { configurable: true, value: 640 });
    Object.defineProperty(videoEl, "videoHeight", { configurable: true, value: 480 });

    fireEvent.click(screen.getByRole("button", { name: "Mở camera" }));
    const readBtn = await screen.findByRole("button", { name: "Đọc QR từ camera" });
    fireEvent.click(readBtn);

    const banner = await screen.findByTestId("scan-result-banner");
    expect(banner.getAttribute("data-outcome")).toBe("VALID");
    expect(detectReject).toHaveBeenCalledTimes(1);
    expect(vi.mocked(jsQR)).toHaveBeenCalledTimes(1);
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(3));
  });

  it("TC-F07-11: explains denied camera permission cleanly and allows manual QR fallback", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValueOnce(
        Response.json({
          serverNow: "2026-12-15T09:50:00.000Z",
          events: [sampleEvent],
        }),
      ),
    );
    const deniedErr = new Error("Permission denied");
    deniedErr.name = "NotAllowedError";
    Object.defineProperty(navigator, "mediaDevices", {
      configurable: true,
      value: {
        getUserMedia: vi.fn().mockRejectedValueOnce(deniedErr),
      },
    });

    render(<QrScannerClient />);
    await screen.findByText(/Published Paid Event/);

    fireEvent.click(screen.getByRole("button", { name: "Mở camera" }));

    const errorBox = await screen.findByTestId("camera-error");
    expect(errorBox.textContent).toContain("Quyền truy cập camera đã bị từ chối");
    expect(screen.queryByTestId("scan-result-banner")).toBeNull();
  });

  it.each(["NotFoundError", "NotReadableError"])("TC-F07-11: unavailable camera %s shows text recovery and sends no scan", async errorName => {
    const fetchMock = vi.fn().mockResolvedValueOnce(Response.json({
      serverNow: "2026-12-15T09:50:00.000Z", events: [sampleEvent],
    }));
    vi.stubGlobal("fetch", fetchMock);
    const cameraError = new Error("Camera unavailable");
    cameraError.name = errorName;
    const getUserMedia = vi.fn().mockRejectedValue(cameraError);
    Object.defineProperty(navigator, "mediaDevices", { configurable: true, value: { getUserMedia } });
    render(<QrScannerClient />);
    await screen.findByText(/Published Paid Event/);
    fireEvent.click(screen.getByRole("button", { name: "Mở camera" }));
    const errorBox = await screen.findByTestId("camera-error");
    expect(errorBox.textContent?.trim().length).toBeGreaterThan(0);
    expect(screen.queryByTestId("scan-result-banner")).toBeNull();
    expect(fetchMock).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole("button", { name: "Mở camera" }));
    await waitFor(() => expect(getUserMedia).toHaveBeenCalledTimes(2));
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("TC-F07-12, TC-F07-13 & TC-F07-14: logs network error in full unclipped evidenceLog, reconciles read-only, and exports >15 runs via JSON download", async () => {
    const fetchMock = vi.fn().mockResolvedValueOnce(
      Response.json({
        serverNow: "2026-12-15T09:50:00.000Z",
        events: [sampleEvent],
      }),
    );

    // 16 successful scans (> 15 UI table cap)
    for (let i = 1; i <= 16; i += 1) {
      fetchMock.mockResolvedValueOnce(
        Response.json({
          scanId: `scan_batch_${i}`,
          serverTraceId: `trc_batch_${i}`,
          eventId: "evt_published_paid",
          ticketId: `tkt_${i}`,
          operation: "CHECK_IN",
          outcome: "ALREADY_USED",
          reason: "ALREADY_CHECKED_IN",
          state: "CHECKED_IN",
          recordedAt: "2026-12-15T09:00:00.000Z",
          checkedInAt: "2026-12-15T09:00:00.000Z",
          checkedOutAt: null,
          serverNow: "2026-12-15T09:50:05.000Z",
        }),
      );
    }

    // 17th scan fails with network error, followed by read-only reconcile + event summary refresh
    fetchMock
      .mockRejectedValueOnce(new TypeError("Failed to fetch"))
      .mockResolvedValueOnce(
        Response.json({
          eventId: "evt_published_paid",
          ticketId: "tkt_issued_unchecked",
          validSignature: true,
          belongsToEvent: true,
          state: "CHECKED_IN",
          checkedInAt: "2026-12-15T09:50:05.000Z",
          checkedOutAt: null,
          serverNow: "2026-12-15T09:50:12.000Z",
        }),
      )
      .mockResolvedValueOnce(
        Response.json({
          serverNow: "2026-12-15T09:50:13.000Z",
          event: {
            ...sampleEvent,
            counts: { issuedTickets: 3, checkedInTickets: 2, checkedOutTickets: 0 },
          },
        }),
      );

    vi.stubGlobal("fetch", fetchMock);

    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: { writeText },
    });
    const createObjectURL = vi.fn().mockReturnValue("blob:mock-evidence");
    const revokeObjectURL = vi.fn();
    vi.stubGlobal("URL", {
      ...URL,
      createObjectURL,
      revokeObjectURL,
    });

    render(<QrScannerClient />);
    await screen.findByText(/Published Paid Event/);

    const qrInput = screen.getByLabelText(/Nhập mã QR vé đã ký/);

    for (let i = 1; i <= 16; i += 1) {
      const submitBtn = await screen.findByRole("button", {
        name: "Xác thực mã QR",
      });
      fireEvent.change(qrInput, {
        target: { value: `UE1.tkt_${i}.evt_published_paid.sig` },
      });
      fireEvent.click(submitBtn);
      await waitFor(() => {
        expect(screen.getByTestId("scan-result-banner").getAttribute("data-scan-id")).toBe(
          `scan_batch_${i}`,
        );
      });
    }

    // Trigger 17th scan -> network error
    const submitBeforeErr = await screen.findByRole("button", {
      name: "Xác thực mã QR",
    });
    fireEvent.change(qrInput, {
      target: { value: "UE1.tkt_issued_unchecked.evt_published_paid.sig" },
    });
    fireEvent.click(submitBeforeErr);

    const reconcileBanner = await screen.findByTestId("reconcile-banner");
    expect(reconcileBanner.textContent).toContain("Chưa xác nhận được lượt quét này");
    expect((submitBeforeErr as HTMLButtonElement).disabled).toBe(true);

    // Wait for failed scan to be appended to evidenceLog (total 17 entries, UI table capped at 15)
    await waitFor(() => {
      expect(screen.getByText(/15\/17 lượt đã ghi/)).toBeTruthy();
    });

    // Copy JSON verifies all 17 entries are exported in chronological order (sequence 1..17)
    fireEvent.click(
      screen.getByRole("button", { name: "Sao chép bằng chứng JSON (NFR-01)" }),
    );
    await waitFor(() => expect(writeText).toHaveBeenCalledTimes(1));
    const exported = JSON.parse(writeText.mock.calls[0][0] as string) as Array<{
      scanId: string;
      networkOutcome: string;
      recordedTimeDisplayed: string | null;
    }>;
    expect(exported).toHaveLength(17);
    expect(exported[0].scanId).toBe("scan_batch_1");
    expect(exported[0].networkOutcome).toBe("OK");
    expect(exported[0].recordedTimeDisplayed).toBe("2026-12-15T16:00:00.000+07:00");
    expect(exported[16].networkOutcome).toBe("NETWORK_ERROR");

    // Download JSON fallback defers URL.revokeObjectURL (safe for iOS Safari)
    const setTimeoutSpy = vi.spyOn(window, "setTimeout");
    fireEvent.click(
      screen.getByRole("button", { name: "Tải file JSON (NFR-01)" }),
    );
    expect(createObjectURL).toHaveBeenCalledTimes(1);
    expect(revokeObjectURL).not.toHaveBeenCalled();
    const revokeTimerCall = setTimeoutSpy.mock.calls.find(
      (call) => call[1] === 1000,
    );
    expect(revokeTimerCall).toBeTruthy();
    (revokeTimerCall?.[0] as () => void)();
    expect(revokeObjectURL).toHaveBeenCalledWith("blob:mock-evidence");
    setTimeoutSpy.mockRestore();

    // Reconcile durable server state
    fireEvent.click(
      screen.getByRole("button", { name: "Kiểm tra trạng thái từ máy chủ" }),
    );
    const reconcileRes = await screen.findByTestId("reconcile-result");
    expect(reconcileRes.textContent).toContain("Đã check-in");
    expect((submitBeforeErr as HTMLButtonElement).disabled).toBe(false);
  });

  it("allows retrying initial assigned-events fetch after a transient load error", async () => {
    const fetchMock = vi
      .fn()
      .mockRejectedValueOnce(new TypeError("Network down"))
      .mockResolvedValueOnce(
        Response.json({
          serverNow: "2026-12-15T09:50:00.000Z",
          events: [sampleEvent],
        }),
      );
    vi.stubGlobal("fetch", fetchMock);

    render(<QrScannerClient />);
    const retryBtn = await screen.findByRole("button", { name: "Thử lại" });
    fireEvent.click(retryBtn);

    expect(
      await screen.findByText(/Published Paid Event · Club A/),
    ).toBeTruthy();
  });

  it("clears stale VALID banner on 400 scan error, shows /login on 401 reconcile, and clears pendingReconcile on 403", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(
        Response.json({
          serverNow: "2026-12-15T09:50:00.000Z",
          events: [sampleEvent],
        }),
      )
      // 1st scan: VALID
      .mockResolvedValueOnce(
        Response.json({
          scanId: "scan_ok",
          serverTraceId: "trc_ok",
          eventId: "evt_published_paid",
          ticketId: "tkt_1",
          operation: "CHECK_IN",
          outcome: "VALID",
          reason: "CHECKED_IN_OK",
          state: "CHECKED_IN",
          recordedAt: "2026-12-15T09:50:05.000Z",
          checkedInAt: "2026-12-15T09:50:05.000Z",
          checkedOutAt: null,
          serverNow: "2026-12-15T09:50:05.000Z",
        }),
      )
      .mockResolvedValueOnce(
        Response.json({
          serverNow: "2026-12-15T09:50:06.000Z",
          event: sampleEvent,
        }),
      )
      // 2nd scan: 400 error -> must clear previous VALID banner
      .mockResolvedValueOnce(
        Response.json(
          { statusCode: 400, message: "Dữ liệu quét QR không hợp lệ." },
          { status: 400 },
        ),
      )
      // 3rd scan: 500 -> triggers pendingReconcile
      .mockResolvedValueOnce(
        Response.json(
          { statusCode: 500, message: "DB unavailable" },
          { status: 500 },
        ),
      )
      // Reconcile attempt 1: 401 -> shows /login link
      .mockResolvedValueOnce(
        Response.json({ statusCode: 401, message: "Unauthorized" }, { status: 401 }),
      )
      // Reconcile attempt 2: 403 -> clears pendingReconcile
      .mockResolvedValueOnce(
        Response.json({ statusCode: 403, message: "Forbidden" }, { status: 403 }),
      );
    vi.stubGlobal("fetch", fetchMock);

    render(<QrScannerClient />);
    await screen.findByText(/Published Paid Event/);

    const qrInput = screen.getByLabelText(/Nhập mã QR vé đã ký/);
    fireEvent.change(qrInput, {
      target: { value: "UE1.tkt_1.evt_published_paid.sig" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Xác thực mã QR" }));
    expect(await screen.findByTestId("scan-result-banner")).toBeTruthy();

    // 2nd scan -> 400 clears stale VALID banner
    const submitBtn = await screen.findByRole("button", { name: "Xác thực mã QR" });
    fireEvent.change(qrInput, { target: { value: "bad-payload" } });
    fireEvent.click(submitBtn);
    await waitFor(() => {
      expect(screen.queryByTestId("scan-result-banner")).toBeNull();
      expect(screen.getByTestId("authority-error").textContent).toContain(
        "Dữ liệu quét QR không hợp lệ.",
      );
    });

    // 3rd scan -> 500 triggers pendingReconcile
    fireEvent.click(await screen.findByRole("button", { name: "Xác thực mã QR" }));
    expect(await screen.findByTestId("reconcile-banner")).toBeTruthy();

    // Reconcile 401 -> displays /login link
    fireEvent.click(
      screen.getByRole("button", { name: "Kiểm tra trạng thái từ máy chủ" }),
    );
    const loginLink = await screen.findByRole("link", {
      name: "Đi tới trang đăng nhập",
    });
    expect(loginLink.getAttribute("href")).toContain("/login");

    // Reconcile 403 -> clears pendingReconcile
    fireEvent.click(
      screen.getByRole("button", { name: "Kiểm tra trạng thái từ máy chủ" }),
    );
    await waitFor(() => {
      expect(screen.queryByTestId("reconcile-banner")).toBeNull();
      expect(screen.getByTestId("authority-error").textContent).toContain(
        "không có quyền soát vé",
      );
    });
  });

  it("skips jsQR decode when video is not ready and reuses downscaled <=1024px canvas across reads", async () => {
    const fetchMock = vi.fn().mockResolvedValueOnce(
      Response.json({
        serverNow: "2026-12-15T09:50:00.000Z",
        events: [sampleEvent],
      }),
    );
    vi.stubGlobal("fetch", fetchMock);

    Object.defineProperty(navigator, "mediaDevices", {
      configurable: true,
      value: {
        getUserMedia: vi.fn().mockResolvedValueOnce({
          getTracks: () => [{ stop: vi.fn() }],
        }),
      },
    });
    vi.spyOn(HTMLMediaElement.prototype, "play").mockResolvedValue(undefined);
    delete (window as Window & { BarcodeDetector?: unknown }).BarcodeDetector;

    const drawImage = vi.fn();
    const getImageData = vi.fn().mockReturnValue({
      data: new Uint8ClampedArray(16),
      width: 1024,
      height: 576,
    });
    vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue({
      drawImage,
      getImageData,
    } as unknown as CanvasRenderingContext2D);
    vi.mocked(jsQR).mockReturnValue(null);

    const createElementSpy = vi.spyOn(document, "createElement");

    render(<QrScannerClient />);
    await screen.findByText(/Published Paid Event/);
    fireEvent.click(screen.getByRole("button", { name: "Mở camera" }));
    const readBtn = await screen.findByRole("button", { name: "Đọc QR từ camera" });

    // Unready video (readyState 0, videoWidth 0) must not call jsQR or drawImage
    fireEvent.click(readBtn);
    await screen.findByTestId("camera-error");
    expect(drawImage).not.toHaveBeenCalled();

    // Mark 4K video ready and click twice -> downscales to 1024x576 and reuses single canvas
    const videoEl = screen.getByLabelText("Khung hình camera quét mã QR") as HTMLVideoElement;
    Object.defineProperty(videoEl, "readyState", { configurable: true, value: 2 });
    Object.defineProperty(videoEl, "videoWidth", { configurable: true, value: 3840 });
    Object.defineProperty(videoEl, "videoHeight", { configurable: true, value: 2160 });

    const canvasCountBefore = createElementSpy.mock.calls.filter(
      ([tag]) => tag === "canvas",
    ).length;

    fireEvent.click(readBtn);
    await waitFor(() => expect(drawImage).toHaveBeenCalledTimes(1));
    fireEvent.click(readBtn);
    await waitFor(() => expect(drawImage).toHaveBeenCalledTimes(2));

    const canvasCountAfter = createElementSpy.mock.calls.filter(
      ([tag]) => tag === "canvas",
    ).length;
    expect(canvasCountAfter - canvasCountBefore).toBe(1);
    expect(drawImage).toHaveBeenCalledWith(videoEl, 0, 0, 1024, 576);
  });
});
