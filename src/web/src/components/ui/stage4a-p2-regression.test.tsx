// @vitest-environment jsdom

import "@testing-library/jest-dom/vitest";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import OrderCheckoutView from "../../app/orders/[reservationId]/order-checkout-view";
import MyTicketDetailView from "../payments/my-ticket-detail";
import MyTicketsList from "../payments/my-tickets-list";
import ProposalDetail from "../proposals/proposal-detail";
import PublicCatalogue from "../public-catalogue";
import PublicEventDetail from "../public-event-detail";
import {
  CopyFieldRow,
  formatEventPriceRange,
  summarizePublicTicketAvailability,
} from "./index";

function jsonResponse(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

const baseOrder = {
  id: "res_qa_1",
  attendeeId: "usr_att",
  ticketTypeId: "tt_std",
  requestCode: "req_1",
  status: "EXPIRED" as const,
  persistedStatus: "EXPIRED" as const,
  priceVnd: 50000,
  invoiceCode: "QA-INV-001",
  createdAt: "2026-12-20T08:00:00.000Z",
  expiresAt: "2026-12-20T08:15:00.000Z",
  serverNow: "2026-12-20T08:30:00.000Z",
  remainingSeconds: 0,
  canCheckout: false,
  isRefundReleased: false,
  isPendingCommitEvidence: false,
  hasAllocation: false,
  hasOpenPaymentException: false,
  event: {
    id: "evt_qa",
    title: "Hội thảo công nghệ",
    eventStart: "2026-12-24T02:00:00.000Z",
    eventEnd: "2026-12-24T05:00:00.000Z",
    location: "Hội trường A",
    clubName: "CLB Công nghệ",
  },
  ticketType: {
    id: "tt_std",
    name: "Tiêu chuẩn",
    priceVnd: 50000,
    salesStart: "2026-12-19T00:00:00.000Z",
    salesEnd: "2026-12-24T00:00:00.000Z",
  },
  ticket: null,
};

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("Stage 4A P2 Regression Suite (PAY-01, DISC-01, PROP-01, COPY-01, UX-04)", () => {
  it.each([
    {
      label: "EXPIRED",
      patch: { status: "EXPIRED", persistedStatus: "EXPIRED", canCheckout: false },
    },
    {
      label: "CONFIRMED pending issuance",
      patch: {
        status: "CONFIRMED",
        persistedStatus: "CONFIRMED",
        canCheckout: false,
        isRefundReleased: false,
      },
    },
    {
      label: "CONFIRMED refunded",
      patch: {
        status: "CONFIRMED",
        persistedStatus: "CONFIRMED",
        canCheckout: false,
        isRefundReleased: true,
      },
    },
    {
      label: "PENDING_COMMIT_EVIDENCE",
      patch: {
        status: "PENDING_COMMIT_EVIDENCE",
        persistedStatus: "HOLDING",
        canCheckout: false,
        isPendingCommitEvidence: true,
      },
    },
    {
      label: "HOLDING with canCheckout=false",
      patch: {
        status: "HOLDING",
        persistedStatus: "HOLDING",
        remainingSeconds: 300,
        canCheckout: false,
      },
    },
  ])("PAY-01: omits VietQR transfer instructions when order is $label", async ({ patch }) => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValueOnce(jsonResponse({ ...baseOrder, ...patch })),
    );

    render(<OrderCheckoutView reservationId="res_qa_1" returnHint={null} />);
    await screen.findByRole("heading", { name: "Hội thảo công nghệ" });

    expect(screen.queryByText(/Hướng dẫn thanh toán an toàn/i)).toBeNull();
    expect(screen.queryByText(/Quét VietQR bằng ứng dụng ngân hàng/i)).toBeNull();
  });

  it("DISC-01: mixed free+paid event shows price range, matches Paid filter, and excludes closed tier stock from bookable availability", async () => {
    const pastStart = new Date(Date.now() - 8 * 3600_000).toISOString();
    const pastEnd = new Date(Date.now() - 2 * 3600_000).toISOString();
    const openEnd = new Date(Date.now() + 24 * 3600_000).toISOString();
    const mixedEvent = {
      id: "evt_mixed",
      title: "Hội thảo công nghệ",
      description: "Mô tả sự kiện",
      eventStart: new Date(Date.now() + 48 * 3600_000).toISOString(),
      eventEnd: new Date(Date.now() + 52 * 3600_000).toISOString(),
      location: "Hội trường A",
      capacity: 100,
      poster: "/fixtures/poster-tech-festival.jpg",
      status: "PUBLISHED",
      club: { id: "c1", name: "CLB Công nghệ" },
      ticketTypes: [
        {
          id: "tt_free_closed",
          eventId: "evt_mixed",
          name: "Miễn phí",
          priceVnd: 0,
          quantity: 20,
          perAccountLimit: 1,
          salesStart: pastStart,
          salesEnd: pastEnd,
          availableCount: 12,
        },
        {
          id: "tt_paid_open",
          eventId: "evt_mixed",
          name: "Tiêu chuẩn",
          priceVnd: 50000,
          quantity: 20,
          perAccountLimit: 2,
          salesStart: pastStart,
          salesEnd: openEnd,
          availableCount: 5,
        },
      ],
    };

    vi.stubGlobal(
      "fetch",
      vi
        .fn()
        .mockResolvedValueOnce(jsonResponse([mixedEvent]))
        .mockResolvedValueOnce(jsonResponse(mixedEvent)),
    );

    const { unmount } = render(<PublicCatalogue />);
    await screen.findByRole("heading", { name: "Hội thảo công nghệ" });

    // Price range distinguishes mixed free+paid from free-only
    expect(screen.getAllByText("Miễn phí – 50.000 VND").length).toBeGreaterThan(0);
    // Paid filter must include mixed event (count 1, not 0!)
    const paidBtn = screen.getByRole("button", { name: "Có thu phí (1)" });
    fireEvent.click(paidBtn);
    expect(screen.getByRole("heading", { name: "Hội thảo công nghệ" })).toBeInTheDocument();
    unmount();

    render(<PublicEventDetail eventId="evt_mixed" />);
    await screen.findByRole("heading", { name: "Hội thảo công nghệ" });
    // Must report 5 currently open seats, NOT 17 (12 closed + 5 open)!
    expect(screen.queryByText(/17 suất/)).toBeNull();
    expect(screen.getAllByText(/Còn 5 suất đang mở bán/).length).toBeGreaterThan(0);

    // Additional DISC-01 state matrix: free-only, paid-only, sold-out, upcoming, closed
    expect(formatEventPriceRange([0])).toBe("Miễn phí");
    expect(formatEventPriceRange([50000])).toBe("50.000 VND");
    expect(formatEventPriceRange([50000, 120000])).toBe("Từ 50.000 VND");
    expect(formatEventPriceRange([0, 50000])).toBe("Miễn phí – 50.000 VND");
    expect(
      summarizePublicTicketAvailability([
        { salesStart: pastStart, salesEnd: openEnd, availableCount: 0 },
      ]),
    ).toMatchObject({ openAvailableSeats: 0, hasBookableSeats: false });
    expect(
      summarizePublicTicketAvailability([
        {
          salesStart: new Date(Date.now() + 3600_000).toISOString(),
          salesEnd: openEnd,
          availableCount: 30,
        },
      ]),
    ).toMatchObject({ openAvailableSeats: 0, upcomingTierCount: 1, hasBookableSeats: false });
    expect(
      summarizePublicTicketAvailability([
        { salesStart: pastStart, salesEnd: pastEnd, availableCount: 15 },
      ]),
    ).toMatchObject({ openAvailableSeats: 0, closedTierCount: 1, hasBookableSeats: false });
  });

  it("PROP-01: REJECTED proposal shows terminal rejected notice instead of in-progress review copy", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValueOnce(
        jsonResponse({
          id: "evt_rej",
          clubId: "c1",
          approvalUnitId: "u1",
          club: { id: "c1", code: "c1", name: "CLB Công nghệ" },
          approvalUnit: { id: "u1", code: "u1", name: "Đơn vị A" },
          title: "Đề xuất bị từ chối",
          description: "Nội dung đề xuất",
          eventStart: "2026-12-25T02:00:00.000Z",
          eventEnd: "2026-12-25T05:00:00.000Z",
          location: "Hội trường A",
          capacity: 100,
          poster: "/fixtures/poster-tech-festival.jpg",
          status: "REJECTED",
          createdById: "u_org",
          createdBy: { id: "u_org", code: "u_org", displayName: "Org A" },
          createdAt: "2026-12-19T00:00:00.000Z",
          ticketTypes: [],
          reviewRounds: [
            {
              id: "r1",
              roundNumber: 1,
              submittedById: "u_org",
              submittedBy: { id: "u_org", code: "u_org", displayName: "Org A" },
              submittedAt: "2026-12-19T01:00:00.000Z",
              approvalUnit: { id: "u1", code: "u1", name: "Đơn vị A" },
              decision: {
                id: "d1",
                decision: "REJECTED",
                reason: "Không phù hợp lịch học kỳ.",
                decidedAt: "2026-12-19T02:00:00.000Z",
              },
            },
          ],
        }),
      ),
    );

    render(<ProposalDetail eventId="evt_rej" />);
    await screen.findByRole("heading", { name: "Đề xuất bị từ chối" });

    expect(
      screen.queryByText(/Đề xuất đang được xử lý theo quy trình duyệt/i),
    ).toBeNull();
    expect(screen.getByText(/đã bị từ chối/i)).toBeInTheDocument();
    expect(screen.queryByRole("link", { name: /Chỉnh sửa đề xuất/i })).toBeNull();
    expect(screen.queryByRole("button", { name: /Gửi duyệt|Gửi lại duyệt/i })).toBeNull();
    expect(screen.getByText("Không phù hợp lịch học kỳ.")).toBeInTheDocument();
  });

  it("PROP-01 contrast: SUBMITTED shows pending review notice without edit/resubmit, while CHANGES_REQUESTED keeps edit and resubmit", async () => {
    const baseProposal = {
      id: "evt_prop_cmp",
      clubId: "c1",
      approvalUnitId: "u1",
      club: { id: "c1", code: "c1", name: "CLB Công nghệ" },
      approvalUnit: { id: "u1", code: "u1", name: "Đơn vị A" },
      title: "Đề xuất đối chứng",
      description: "Nội dung đề xuất",
      eventStart: "2026-12-25T02:00:00.000Z",
      eventEnd: "2026-12-25T05:00:00.000Z",
      location: "Hội trường A",
      capacity: 100,
      poster: "/fixtures/poster-tech-festival.jpg",
      createdById: "u_org",
      createdBy: { id: "u_org", code: "u_org", displayName: "Org A" },
      createdAt: "2026-12-19T00:00:00.000Z",
      ticketTypes: [],
      reviewRounds: [],
    };
    vi.stubGlobal(
      "fetch",
      vi
        .fn()
        .mockResolvedValueOnce(jsonResponse({ ...baseProposal, status: "SUBMITTED" }))
        .mockResolvedValueOnce(
          jsonResponse({ ...baseProposal, status: "CHANGES_REQUESTED" }),
        ),
    );

    const { unmount } = render(<ProposalDetail eventId="evt_prop_cmp" />);
    await screen.findByRole("heading", { name: "Đề xuất đối chứng" });
    expect(screen.getByText(/đang chờ đơn vị duyệt xem xét/i)).toBeInTheDocument();
    expect(screen.queryByRole("link", { name: /Chỉnh sửa đề xuất/i })).toBeNull();
    unmount();

    render(<ProposalDetail eventId="evt_prop_cmp" />);
    await screen.findByRole("heading", { name: "Đề xuất đối chứng" });
    expect(screen.getByRole("link", { name: /Chỉnh sửa đề xuất/i })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Gửi lại duyệt/i })).toBeInTheDocument();
  });

  it("COPY-01: handles rejected clipboard permission, real success, and independent multi-field states", async () => {
    const writeText = vi
      .fn()
      .mockRejectedValueOnce(new Error("Permission denied"))
      .mockResolvedValueOnce(undefined);
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: { writeText },
    });

    render(
      <div>
        <CopyFieldRow label="Số tiền" value="50.000 VND" copyText="50000" />
        <CopyFieldRow label="Mã hóa đơn" value="INV-001" copyText="INV-001" mono />
      </div>,
    );

    // 1st click rejects -> honest error, no fake "Đã chép"
    fireEvent.click(screen.getByRole("button", { name: "Sao chép số tiền" }));
    await waitFor(() =>
      expect(screen.getByText(/Không thể sao chép tự động/i)).toBeInTheDocument(),
    );
    expect(screen.queryByText("Đã chép")).toBeNull();

    // 2nd field resolves -> shows "Đã chép" only on 2nd field while 1st keeps error
    fireEvent.click(screen.getByRole("button", { name: "Sao chép mã hóa đơn" }));
    await waitFor(() => expect(screen.getByText("Đã chép")).toBeInTheDocument());
    expect(writeText).toHaveBeenNthCalledWith(1, "50000");
    expect(writeText).toHaveBeenNthCalledWith(2, "INV-001");
    expect(screen.getAllByText("Đã chép")).toHaveLength(1);
    expect(screen.getByText(/Không thể sao chép tự động/i)).toBeInTheDocument();
  });

  it("COPY-01 & UX-04: never fakes clipboard success when clipboard API is absent/rejected and deduplicates Free ticket label", async () => {
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: undefined,
    });

    const freeTicket = {
      id: "tkt_free_1",
      reservationId: "res_free_1",
      issuedAt: "2026-12-19T09:00:00.000Z",
      status: "ISSUED",
      attendanceState: "NOT_CHECKED_IN",
      checkedInAt: null,
      checkedOutAt: null,
      priceVnd: 0,
      invoiceCode: null,
      qrToken: "UE1.tkt_free_1.evt_free.sig",
      event: {
        id: "evt_free",
        title: "Workshop Miễn phí",
        eventStart: "2026-12-24T02:00:00.000Z",
        eventEnd: "2026-12-24T05:00:00.000Z",
        location: "Hội trường B",
        clubName: "CLB Sáng tạo",
        clubStatus: "ACTIVE",
      },
      ticketType: { id: "tt_free", name: "Miễn phí", priceVnd: 0 },
      latestEmailDispatch: null,
    };

    const studentFreeTicket = {
      ...freeTicket,
      id: "tkt_free_2",
      ticketType: { id: "tt_stu", name: "Sinh viên", priceVnd: 0 },
    };

    vi.stubGlobal(
      "fetch",
      vi
        .fn()
        .mockResolvedValueOnce(
          jsonResponse({
            serverNow: "2026-12-20T09:00:00.000Z",
            tickets: [freeTicket, studentFreeTicket],
            pendingReservations: [],
          }),
        )
        .mockResolvedValueOnce(jsonResponse(freeTicket)),
    );

    const { unmount } = render(<MyTicketsList />);
    await screen.findAllByText("Workshop Miễn phí");
    expect(screen.queryByText("Miễn phí · Miễn phí")).toBeNull();
    expect(screen.getByText("Sinh viên · Miễn phí")).toBeInTheDocument();
    unmount();

    render(<MyTicketDetailView ticketId="tkt_free_1" />);
    await screen.findByRole("heading", { name: "Workshop Miễn phí" });
    expect(screen.queryByText("Miễn phí · Miễn phí")).toBeNull();

    // Clipboard is undefined -> clicking Copy must NOT show "Đã chép"
    fireEvent.click(screen.getByRole("button", { name: "Sao chép mã vé" }));
    await waitFor(() =>
      expect(screen.getByText(/Không thể sao chép tự động/i)).toBeInTheDocument(),
    );
    expect(screen.queryByText("Đã chép")).toBeNull();
  });
});
