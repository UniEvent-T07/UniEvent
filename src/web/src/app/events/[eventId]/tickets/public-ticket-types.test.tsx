// @vitest-environment jsdom

import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import PublicTicketTypes from "./public-ticket-types";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

const publishedPayload = {
  serverTime: "2026-12-10T10:00:00.000Z",
  event: {
    id: "evt_published_paid",
    title: "Published Paid Event",
    description: "Public description",
    eventStart: "2026-12-15T10:00:00.000Z",
    eventEnd: "2026-12-15T12:00:00.000Z",
    location: "Demo Hall",
    capacity: 100,
    poster: "/fixtures/event-poster.png",
    status: "PUBLISHED",
    club: { id: "org_club_a", name: "Club A" },
  },
  ticketTypes: [
    {
      id: "tt_locked",
      eventId: "evt_published_paid",
      name: "Standard",
      priceVnd: 50_000,
      quantity: 12,
      perAccountLimit: 5,
      salesStart: "2026-12-09T10:00:00.000Z",
      salesEnd: "2026-12-14T10:00:00.000Z",
      availableCount: 7,
      salesState: "ON_SALE" as const,
    },
    {
      id: "tt_free",
      eventId: "evt_published_paid",
      name: "Free Pass",
      priceVnd: 0,
      quantity: 20,
      perAccountLimit: 1,
      salesStart: "2026-12-11T10:00:00.000Z",
      salesEnd: "2026-12-14T10:00:00.000Z",
      availableCount: 20,
      salesState: "UPCOMING" as const,
    },
  ],
};

it("renders Published Event ticket types with price, availability and sales state", async () => {
  vi.stubGlobal(
    "fetch",
    vi.fn().mockResolvedValueOnce(Response.json(publishedPayload)),
  );

  render(<PublicTicketTypes eventId="evt_published_paid" />);

  expect(await screen.findByText("Published Paid Event")).toBeTruthy();
  expect(screen.getByText("Standard")).toBeTruthy();
  expect(screen.getByText("Đang mở bán")).toBeTruthy();
  expect(screen.getByText("7 / 12")).toBeTruthy();
  expect(screen.getByText("Miễn phí (0 VND)")).toBeTruthy();
  expect(screen.getByText("Sắp mở bán")).toBeTruthy();
});

it("allows confirming a 1-ticket reservation and links to /orders/[id] (SC-F05-01)", async () => {
  const fetchMock = vi
    .fn()
    .mockResolvedValueOnce(Response.json(publishedPayload))
    .mockResolvedValueOnce(
      Response.json(
        {
          created: true,
          reservation: {
            id: "res_new_01",
            attendeeId: "usr_attendee",
            ticketTypeId: "tt_locked",
            requestCode: "req_123",
            status: "HOLDING",
            persistedStatus: "HOLDING",
            priceVnd: 50_000,
            invoiceCode: "UEINV-20261214-0001",
            createdAt: "2026-12-10T10:00:00.000Z",
            expiresAt: "2026-12-10T10:15:00.000Z",
            serverNow: "2026-12-10T10:00:00.000Z",
            remainingSeconds: 900,
            canCheckout: true,
            isRefundReleased: false,
            hasAllocation: true,
            hasOpenPaymentException: false,
            event: {
              id: "evt_published_paid",
              title: "Published Paid Event",
              eventStart: "2026-12-15T10:00:00.000Z",
              eventEnd: "2026-12-15T12:00:00.000Z",
              location: "Demo Hall",
              clubName: "Club A",
            },
            ticketType: {
              id: "tt_locked",
              name: "Standard",
              priceVnd: 50_000,
              salesStart: "2026-12-09T10:00:00.000Z",
              salesEnd: "2026-12-14T10:00:00.000Z",
            },
            ticket: null,
          },
        },
        { status: 201 },
      ),
    )
    .mockResolvedValueOnce(Response.json(publishedPayload));
  vi.stubGlobal("fetch", fetchMock);

  render(<PublicTicketTypes eventId="evt_published_paid" />);

  fireEvent.click(await screen.findByRole("button", { name: "Giữ 1 vé Standard" }));
  fireEvent.click(
    screen.getByRole("button", { name: "Xác nhận giữ 1 vé & mở thanh toán" }),
  );

  expect(
    await screen.findByText(/Đã giữ 1 vé thành công/),
  ).toBeTruthy();
  const link = screen.getByRole("link", {
    name: /Mở trang thanh toán SePay VietQR/,
  });
  expect(link.getAttribute("href")).toBe("/orders/res_new_01");
});

it("shows not-found message for unpublished events without leaking details", async () => {
  vi.stubGlobal(
    "fetch",
    vi.fn().mockResolvedValueOnce(
      Response.json({ message: "Not found" }, { status: 404 }),
    ),
  );

  render(<PublicTicketTypes eventId="evt_draft" />);

  expect(
    await screen.findByText("Không tìm thấy sự kiện công khai"),
  ).toBeTruthy();
});

it("offers retry on load error, translates 403 Forbidden to Vietnamese, and focuses confirmation panel", async () => {
  const fetchMock = vi
    .fn()
    .mockRejectedValueOnce(new TypeError("Network error"))
    .mockResolvedValueOnce(Response.json(publishedPayload))
    .mockResolvedValueOnce(
      Response.json({ statusCode: 403, message: "Forbidden" }, { status: 403 }),
    );
  vi.stubGlobal("fetch", fetchMock);

  render(<PublicTicketTypes eventId="evt_published_paid" />);

  const retryBtn = await screen.findByRole("button", { name: "Thử lại" });
  fireEvent.click(retryBtn);

  fireEvent.click(await screen.findByRole("button", { name: "Giữ 1 vé Standard" }));
  const confirmSection = screen
    .getByRole("heading", { name: "Xác nhận giữ 1 vé" })
    .closest("section");
  expect(document.activeElement).toBe(confirmSection);

  fireEvent.click(
    screen.getByRole("button", { name: "Xác nhận giữ 1 vé & mở thanh toán" }),
  );
  const errAlert = await screen.findByRole("alert");
  expect(errAlert.textContent).toContain("không có quyền Người tham dự");
  expect(errAlert.textContent).not.toContain("Forbidden");
});
