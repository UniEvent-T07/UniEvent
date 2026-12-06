// @vitest-environment jsdom

import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import PublicTicketTypes from "./public-ticket-types";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

it("renders Published Event ticket types with price, availability and sales state", async () => {
  vi.stubGlobal(
    "fetch",
    vi.fn().mockResolvedValueOnce(
      Response.json({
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
            salesState: "ON_SALE",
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
            salesState: "UPCOMING",
          },
        ],
      }),
    ),
  );

  render(<PublicTicketTypes eventId="evt_published_paid" />);

  expect(await screen.findByText("Published Paid Event")).toBeTruthy();
  expect(screen.getByText("Standard")).toBeTruthy();
  expect(screen.getByText("Đang mở bán")).toBeTruthy();
  expect(screen.getByText("7 / 12")).toBeTruthy();
  expect(screen.getByText("Miễn phí (0 VND)")).toBeTruthy();
  expect(screen.getByText("Sắp mở bán")).toBeTruthy();
});

it("shows not-found message for unpublished events without leaking details", async () => {
  vi.stubGlobal(
    "fetch",
    vi.fn().mockResolvedValueOnce(Response.json({ message: "Not found" }, { status: 404 })),
  );

  render(<PublicTicketTypes eventId="evt_draft" />);

  expect(await screen.findByText("Không tìm thấy sự kiện công khai")).toBeTruthy();
});
