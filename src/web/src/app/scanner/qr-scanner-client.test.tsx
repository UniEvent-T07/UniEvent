// @vitest-environment jsdom

import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import QrScannerClient from "./qr-scanner-client";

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
  vi.clearAllMocks();
});

describe("QrScannerClient (SC-F07-01)", () => {
  it("TC-F07-01 & TC-F07-14: records valid check-in, refreshes counters, and displays correlation marker & latency", async () => {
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

  it("TC-F07-02: displays Already Used and Invalid outcomes distinctly with recorded timestamp", async () => {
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
    expect(dupBanner.textContent).toContain("Đã sử dụng · Check-in");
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

  it("TC-F07-04: shows denial notice without any scan result when direct eventId link is unassigned", async () => {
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
          {
            code: "CHECKER_NOT_ASSIGNED",
            message:
              "Bạn không có quyền soát vé hiện hành cho sự kiện này. Vui lòng chọn lại sự kiện được giao.",
          },
          { status: 403 },
        ),
      );
    vi.stubGlobal("fetch", fetchMock);

    render(<QrScannerClient initialEventId="evt_unassigned" />);

    const alert = await screen.findByTestId("unassigned-event-alert");
    expect(alert.textContent).toContain("không có quyền soát vé");
    expect(screen.queryByTestId("scan-result-banner")).toBeNull();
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

  it("TC-F07-12 & TC-F07-13: blocks blind retry on lost network response and reconciles durable state read-only", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(
        Response.json({
          serverNow: "2026-12-15T09:50:00.000Z",
          events: [sampleEvent],
        }),
      )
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

    render(<QrScannerClient />);
    await screen.findByText(/Published Paid Event/);

    const qrInput = screen.getByLabelText(/Nhập mã QR vé đã ký/);
    fireEvent.change(qrInput, {
      target: { value: "UE1.tkt_issued_unchecked.evt_published_paid.sig" },
    });
    const submitBtn = screen.getByRole("button", { name: "Xác thực mã QR" });
    fireEvent.click(submitBtn);

    const reconcileBanner = await screen.findByTestId("reconcile-banner");
    expect(reconcileBanner.textContent).toContain("Chưa xác nhận được lượt quét này");
    expect(screen.queryByTestId("scan-result-banner")).toBeNull();
    expect((submitBtn as HTMLButtonElement).disabled).toBe(true);

    fireEvent.click(
      screen.getByRole("button", { name: "Kiểm tra trạng thái từ máy chủ" }),
    );

    const reconcileRes = await screen.findByTestId("reconcile-result");
    expect(reconcileRes.textContent).toContain("Đã check-in");
    expect(reconcileRes.textContent).toContain("tkt_issued_unchecked");
    expect((submitBtn as HTMLButtonElement).disabled).toBe(false);
  });
});
