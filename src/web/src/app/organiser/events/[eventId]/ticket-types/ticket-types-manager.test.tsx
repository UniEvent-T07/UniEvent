// @vitest-environment jsdom

import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import TicketTypesManager from "./ticket-types-manager";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

const baseResponse = {
  serverTime: "2026-12-10T10:00:00.000Z",
  event: {
    id: "evt_approved_ready",
    clubId: "org_club_a",
    title: "Approved Event Ready to Publish",
    eventStart: "2026-12-15T10:00:00.000Z",
    eventEnd: "2026-12-15T12:00:00.000Z",
    location: "Demo Hall",
    capacity: 100,
    status: "APPROVED",
    club: { id: "org_club_a", name: "Club A" },
  },
  allocatedQuantity: 40,
  remainingCapacity: 60,
  configurationLocked: false,
  earliestSalesStart: "2026-12-12T10:00:00.000Z",
  publishReadiness: { ready: true, reasons: [] },
  ticketTypes: [
    {
      id: "tt_before_lock",
      eventId: "evt_approved_ready",
      name: "Advance",
      priceVnd: 50_000,
      quantity: 40,
      perAccountLimit: 2,
      salesStart: "2026-12-12T10:00:00.000Z",
      salesEnd: "2026-12-14T10:00:00.000Z",
      heldCount: 0,
      confirmedUnissuedCount: 0,
      issuedCount: 0,
      availableCount: 40,
      salesState: "UPCOMING" as const,
    },
  ],
};

it("shows capacity bar, allows adding a valid ticket type, and shows server validation errors", async () => {
  const fetchMock = vi
    .fn()
    .mockResolvedValueOnce(Response.json(baseResponse))
    .mockResolvedValueOnce(
      Response.json(
        {
          code: "CAPACITY_EXCEEDED",
          message: "Total ticket type quantity (101) exceeds event capacity (100).",
          fieldErrors: { quantity: "Total quantity (101) exceeds event capacity (100)." },
        },
        { status: 409 },
      ),
    )
    .mockResolvedValueOnce(Response.json({ ticketType: { id: "tt_new" } }, { status: 201 }))
    .mockResolvedValueOnce(
      Response.json({
        ...baseResponse,
        allocatedQuantity: 100,
        remainingCapacity: 0,
      }),
    );
  vi.stubGlobal("fetch", fetchMock);

  render(<TicketTypesManager eventId="evt_approved_ready" />);

  expect(await screen.findByText("Approved Event Ready to Publish")).toBeTruthy();
  expect(screen.getByRole("progressbar").getAttribute("aria-valuenow")).toBe("40");

  fireEvent.click(screen.getByRole("button", { name: "Thêm loại vé" }));
  fireEvent.change(screen.getByLabelText("Tên loại vé"), { target: { value: "Standard" } });
  fireEvent.change(screen.getByLabelText(/Giá vé/), { target: { value: "50000" } });
  fireEvent.change(screen.getByLabelText("Số lượng vé"), { target: { value: "61" } });
  fireEvent.change(screen.getByLabelText("Giới hạn mỗi tài khoản"), { target: { value: "2" } });
  fireEvent.change(screen.getByLabelText(/Giờ mở bán/), {
    target: { value: "2026-12-12T17:00" },
  });
  fireEvent.change(screen.getByLabelText(/Giờ đóng bán/), {
    target: { value: "2026-12-14T17:00" },
  });

  fireEvent.click(screen.getByRole("button", { name: "Lưu loại vé" }));
  expect(await screen.findAllByRole("alert")).toHaveLength(2);

  fireEvent.change(screen.getByLabelText("Số lượng vé"), { target: { value: "60" } });
  fireEvent.click(screen.getByRole("button", { name: "Lưu loại vé" }));

  await waitFor(() =>
    expect(screen.getByRole("progressbar").getAttribute("aria-valuenow")).toBe("100"),
  );
});

it("disables add and edit actions when BR-12 Configuration Lock is active", async () => {
  const fetchMock = vi.fn().mockResolvedValueOnce(
    Response.json({
      ...baseResponse,
      configurationLocked: true,
    }),
  );
  vi.stubGlobal("fetch", fetchMock);

  render(<TicketTypesManager eventId="evt_published_paid" />);

  expect(await screen.findByText(/Đã khóa cấu hình vé/)).toBeTruthy();
  expect((screen.getByRole("button", { name: "Thêm loại vé" }) as HTMLButtonElement).disabled).toBe(
    true,
  );
  expect((screen.getByRole("button", { name: "Sửa" }) as HTMLButtonElement).disabled).toBe(true);
});

it("handles 5-digit year input without freezing submit state, translates Vietnamese labels, shows confirmedUnissuedCount, and wires aria attributes", async () => {
  const fetchMock = vi.fn().mockResolvedValueOnce(
    Response.json({
      ...baseResponse,
      publishReadiness: {
        ready: false,
        reasons: ["At least one valid ticket type is required before publishing."],
      },
      ticketTypes: [
        {
          ...baseResponse.ticketTypes[0],
          quantity: 40,
          heldCount: 3,
          confirmedUnissuedCount: 2,
          issuedCount: 5,
          availableCount: 30,
        },
      ],
    }),
  );
  vi.stubGlobal("fetch", fetchMock);

  render(<TicketTypesManager eventId="evt_approved_ready" />);

  expect(await screen.findByText("Đã duyệt")).toBeTruthy();
  expect(
    screen.getByText(
      /Cần cấu hình ít nhất một loại vé hợp lệ trước khi công bố sự kiện/,
    ),
  ).toBeTruthy();
  expect(
    screen.getByText(/còn 30 · giữ 3 · chờ phát 2 · đã phát 5/),
  ).toBeTruthy();

  fireEvent.click(screen.getByRole("button", { name: "Thêm loại vé" }));
  fireEvent.change(screen.getByLabelText("Tên loại vé"), { target: { value: "VIP" } });
  const startInput = screen.getByLabelText(/Giờ mở bán/) as HTMLInputElement;
  fireEvent.change(startInput, { target: { value: "12026-12-12T17:00" } });
  fireEvent.change(screen.getByLabelText(/Giờ đóng bán/), {
    target: { value: "2026-12-14T17:00" },
  });

  const submitBtn = screen.getByRole("button", { name: "Lưu loại vé" }) as HTMLButtonElement;
  fireEvent.click(submitBtn);

  expect(await screen.findByText(/năm 4 chữ số/)).toBeTruthy();
  expect(submitBtn.disabled).toBe(false);
  expect(startInput.getAttribute("aria-invalid")).toBe("true");
  expect(startInput.getAttribute("aria-describedby")).toBe("err-tt-sales-start");
  expect(fetchMock).toHaveBeenCalledTimes(1);
});
