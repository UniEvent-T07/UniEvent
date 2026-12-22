// @vitest-environment jsdom

import "@testing-library/jest-dom/vitest";
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import OrderCheckoutView from "../orders/[reservationId]/order-checkout-view";
import AdministratorAccountsManager from "../../components/admin/admin-accounts-manager";
import MyTicketsList from "../../components/payments/my-tickets-list";
import ProposalForm from "../../components/proposals/proposal-form";
import PublicEventDetail from "../../components/public-event-detail";
import { ProposalListView } from "../../components/ui";
import { createFixtures } from "./fixtures";
import { Scanner } from "./scanner";
import {
  ApiRouteGuard,
  ManagementPageShell,
  PublicDemoControls,
  UniEventProvider,
  toFixtureEquivalentPath,
} from "./shell";

const navigationState = vi.hoisted(() => ({ pathname: "/proposals/new" }));

vi.mock("next/navigation", () => ({
  usePathname: () => navigationState.pathname,
  useRouter: () => ({ replace: vi.fn(), push: vi.fn() }),
  useSearchParams: () => new URLSearchParams(),
}));

vi.mock("./fixtures", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./fixtures")>()),
  fixtureMode: true,
}));

const sessionKey = "unievent.pa51.session.v1";
const fixturesKey = "unievent.pa51.fixtures.v1";

function createDeferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

function jsonResponse(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

const clubListPayload = [
  {
    id: "org_club_a",
    code: "org_club_a",
    name: "CLB Công nghệ",
    approvalUnitId: "org_unit_a",
    approvalUnit: {
      id: "org_unit_a",
      code: "org_unit_a",
      name: "Đơn vị duyệt A",
    },
  },
];

function makeOrder(overrides: Record<string, unknown> = {}) {
  const now = Date.now();
  const sec =
    typeof overrides.remainingSeconds === "number"
      ? overrides.remainingSeconds
      : 240;
  return {
    id: "res_stage4_01",
    attendeeId: "usr_att",
    ticketTypeId: "tt_std",
    requestCode: "req_stage4_01",
    status: "HOLDING",
    persistedStatus: "HOLDING",
    priceVnd: 50_000,
    invoiceCode: "QA-INV-STAGE4",
    createdAt: new Date(now - 60_000).toISOString(),
    expiresAt: new Date(now + sec * 1_000).toISOString(),
    serverNow: new Date(now).toISOString(),
    remainingSeconds: sec,
    canCheckout: true,
    isRefundReleased: false,
    isPendingCommitEvidence: false,
    hasAllocation: true,
    hasOpenPaymentException: false,
    event: {
      id: "evt_qa",
      title: "Sự kiện thanh toán Stage 4",
      eventStart: new Date(now + 72 * 3600_000).toISOString(),
      eventEnd: new Date(now + 74 * 3600_000).toISOString(),
      location: "Hội trường A",
      clubName: "CLB Công nghệ",
    },
    ticketType: {
      id: "tt_std",
      name: "Tiêu chuẩn",
      priceVnd: 50_000,
      salesStart: new Date(now - 3600_000).toISOString(),
      salesEnd: new Date(now + 3600_000).toISOString(),
    },
    ticket: null,
    ...overrides,
  };
}

function makeCheckoutPayload(order: ReturnType<typeof makeOrder>) {
  return {
    reservation: order,
    checkout: {
      provider: "SEPAY",
      mode: "MOCK",
      paymentMethod: "BANK_TRANSFER",
      currency: "VND",
      invoiceCode: order.invoiceCode,
      amountVnd: order.priceVnd,
      checkoutUrl: "http://127.0.0.1:1/mock",
      qrPayload: `VIETQR|SEPAY|MOCK|${order.invoiceCode}|50000|VND`,
      bankTransferNote: order.invoiceCode,
      signedFields: {},
      returnUrls: {},
      preparedAt: new Date().toISOString(),
    },
  };
}

beforeEach(() => {
  window.name = "";
  navigationState.pathname = "/proposals/new";
  sessionStorage.clear();
});

afterEach(() => {
  window.name = "";
  cleanup();
  sessionStorage.clear();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("Stage 4 Integrated Regression Suite (D1-D7)", () => {
  it("D1 (REG-01 500->200 recovery): preserves typed title, description, poster and avoids duplicate clubs GET when auth recovers from 500 to 200", async () => {
    let clubsFetchCount = 0;
    let authCall = 0;
    const secondAuth = createDeferred<Response>();

    const fetchMock = vi.fn((input: RequestInfo | URL) => {
      const url = String(input);
      if (url === "/api/auth/me") {
        authCall += 1;
        if (authCall === 1) {
          return Promise.resolve(new Response(null, { status: 500 }));
        }
        return secondAuth.promise;
      }
      if (url === "/api/proposals/clubs") {
        clubsFetchCount += 1;
        return Promise.resolve(jsonResponse(clubListPayload));
      }
      return Promise.resolve(jsonResponse({}, 404));
    });
    vi.stubGlobal("fetch", fetchMock);

    const { rerender } = render(
      <UniEventProvider>
        <ManagementPageShell>
          <ProposalForm />
        </ManagementPageShell>
      </UniEventProvider>,
    );

    const titleInput = (await screen.findByLabelText(
      /Tiêu đề sự kiện/i,
    )) as HTMLInputElement;
    const descInput = screen.getByLabelText(
      /Mô tả sự kiện/i,
    ) as HTMLTextAreaElement;
    const posterInput = document.querySelector(
      'input[name="poster"]',
    ) as HTMLInputElement;
    expect(clubsFetchCount).toBe(1);

    fireEvent.change(titleInput, { target: { value: "Bản nháp QA" } });
    fireEvent.change(descInput, { target: { value: "Mô tả QA" } });
    const fakePoster = new File(["fake-jpg"], "poster.jpg", {
      type: "image/jpeg",
    });
    fireEvent.change(posterInput, { target: { files: [fakePoster] } });

    // Trigger second /api/auth/me probe (like client navigation) and resolve 200
    navigationState.pathname = "/proposals/new?from=list";
    rerender(
      <UniEventProvider>
        <ManagementPageShell>
          <ProposalForm />
        </ManagementPageShell>
      </UniEventProvider>,
    );

    secondAuth.resolve(
      jsonResponse({
        id: "usr_org_real",
        displayName: "Real Organiser",
        roles: [
          { role: "ORGANISER", scopeType: "CLUB", scopeId: "org_club_a" },
        ],
      }),
    );

    // Sidebar mounts for verified organiser without unmounting ProposalForm
    await screen.findByLabelText(/Thanh điều hướng khu vực làm việc/i);
    expect(
      (screen.getByLabelText(/Tiêu đề sự kiện/i) as HTMLInputElement).value,
    ).toBe("Bản nháp QA");
    expect(
      (screen.getByLabelText(/Mô tả sự kiện/i) as HTMLTextAreaElement).value,
    ).toBe("Mô tả QA");
    expect(
      (document.querySelector('input[name="poster"]') as HTMLInputElement).files
        ?.length,
    ).toBe(1);
    expect(clubsFetchCount).toBe(1);
  });

  it("D1 (REG-01 ready->500 transient probe): keeps form state and single clubs GET when /api/auth/me temporarily fails with 500", async () => {
    let clubsFetchCount = 0;
    let authCall = 0;

    const fetchMock = vi.fn((input: RequestInfo | URL) => {
      const url = String(input);
      if (url === "/api/auth/me") {
        authCall += 1;
        if (authCall === 1) {
          return Promise.resolve(
            jsonResponse({
              id: "usr_org_real",
              displayName: "Real Organiser",
              roles: [
                { role: "ORGANISER", scopeType: "CLUB", scopeId: "org_club_a" },
              ],
            }),
          );
        }
        return Promise.resolve(new Response(null, { status: 500 }));
      }
      if (url === "/api/proposals/clubs") {
        clubsFetchCount += 1;
        return Promise.resolve(jsonResponse(clubListPayload));
      }
      return Promise.resolve(jsonResponse({}, 404));
    });
    vi.stubGlobal("fetch", fetchMock);

    const { rerender } = render(
      <UniEventProvider>
        <ManagementPageShell>
          <ProposalForm />
        </ManagementPageShell>
      </UniEventProvider>,
    );

    const titleInput = (await screen.findByLabelText(
      /Tiêu đề sự kiện/i,
    )) as HTMLInputElement;
    fireEvent.change(titleInput, { target: { value: "Giữ dữ liệu khi 500" } });
    expect(clubsFetchCount).toBe(1);

    navigationState.pathname = "/proposals/new?probe=500";
    rerender(
      <UniEventProvider>
        <ManagementPageShell>
          <ProposalForm />
        </ManagementPageShell>
      </UniEventProvider>,
    );

    await waitFor(() => expect(authCall).toBe(2));
    expect(
      (screen.getByLabelText(/Tiêu đề sự kiện/i) as HTMLInputElement).value,
    ).toBe("Giữ dữ liệu khi 500");
    expect(clubsFetchCount).toBe(1);
  });

  it.each([
    { label: "locked sample ID", raw: JSON.stringify("usr_attendee_locked") },
    { label: "missing sample ID", raw: JSON.stringify("missing_id") },
    {
      label: "unverified sample ID",
      raw: JSON.stringify("usr_attendee_unverified"),
    },
    { label: "corrupted session JSON", raw: "{" },
  ])(
    "D2 (ISO-01): blocks real admin and ticket APIs before mount when sessionStorage holds $label",
    async ({ raw }) => {
      navigationState.pathname = "/admin/accounts";
      sessionStorage.setItem(sessionKey, raw);

      const fetchMock = vi.fn(() =>
        Promise.resolve(
          jsonResponse({
            id: "usr_real_admin",
            displayName: "Real Admin",
            roles: [
              { role: "ADMINISTRATOR", scopeType: null, scopeId: null },
            ],
            accounts: [],
            tickets: [],
          }),
        ),
      );
      vi.stubGlobal("fetch", fetchMock);

      const { unmount } = render(
        <UniEventProvider>
          <ManagementPageShell>
            <AdministratorAccountsManager />
          </ManagementPageShell>
        </UniEventProvider>,
      );

      await screen.findByTestId("sample-mode-api-block");
      expect(fetchMock).not.toHaveBeenCalled();
      unmount();

      navigationState.pathname = "/my-tickets";
      render(
        <UniEventProvider>
          <ApiRouteGuard>
            <MyTicketsList />
          </ApiRouteGuard>
        </UniEventProvider>,
      );

      await screen.findByTestId("sample-mode-api-block");
      expect(fetchMock).not.toHaveBeenCalled();

      // Local recovery clears corrupted/invalid sample intent without calling /api/auth/logout
      fireEvent.click(
        screen.getByRole("button", { name: /Thoát phiên mẫu/i }),
      );
      await waitFor(() =>
        expect(sessionStorage.getItem(sessionKey)).toBeNull(),
      );
      expect(
        (fetchMock.mock.calls as unknown[][]).some(
          ([url]) => url === "/api/auth/logout",
        ),
      ).toBe(false);
    },
  );

  it("D2 (ISO-02 corrupted fixtures payload '{}'): does not crash or stall on session-loading and blocks real APIs", async () => {
    navigationState.pathname = "/my-tickets";
    sessionStorage.setItem(fixturesKey, "{}");
    sessionStorage.setItem(sessionKey, JSON.stringify("usr_admin"));

    const fetchMock = vi.fn(() => Promise.resolve(jsonResponse({})));
    vi.stubGlobal("fetch", fetchMock);

    render(
      <UniEventProvider>
        <ApiRouteGuard>
          <MyTicketsList />
        </ApiRouteGuard>
      </UniEventProvider>,
    );

    await screen.findByTestId("sample-mode-api-block");
    expect(screen.queryByTestId("session-loading")).toBeNull();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("D2 (PR #161 Server Demo vs Local Fixture): renders PublicDemoControls for Server Demo session and never triggers demo APIs in Local Fixture", async () => {
    // 1) Local Fixture Admin -> must NOT render PublicDemoControls or call /api/demo/status
    sessionStorage.setItem(sessionKey, JSON.stringify("usr_admin"));
    const fixtureFetch = vi.fn(() => Promise.resolve(jsonResponse({})));
    vi.stubGlobal("fetch", fixtureFetch);

    const { unmount } = render(
      <UniEventProvider>
        <PublicDemoControls />
      </UniEventProvider>,
    );
    await Promise.resolve();
    expect(screen.queryByLabelText("Phiên demo")).toBeNull();
    expect(fixtureFetch).not.toHaveBeenCalled();
    unmount();

    // 2) Authenticated Server Demo session -> MUST render PublicDemoControls and check /api/demo/status
    sessionStorage.clear();
    // Model a fresh tab; clearing storage alone must retain local fixture intent.
    window.name = "";
    const serverDemoFetch = vi.fn((input: RequestInfo | URL) => {
      const url = String(input);
      if (url === "/api/auth/me") {
        return Promise.resolve(
          jsonResponse({
            id: "demo-admin",
            displayName: "Demo Admin",
            demo: true,
            demoRun: "run12345678",
            roles: [
              { role: "ADMINISTRATOR", scopeType: null, scopeId: null },
            ],
          }),
        );
      }
      if (url === "/api/demo/status") {
        return Promise.resolve(jsonResponse({ runId: "run12345678" }));
      }
      return Promise.resolve(jsonResponse({}, 404));
    });
    vi.stubGlobal("fetch", serverDemoFetch);

    render(
      <UniEventProvider>
        <PublicDemoControls />
      </UniEventProvider>,
    );

    expect(await screen.findByLabelText("Phiên demo")).toBeInTheDocument();
    expect(await screen.findByText("run12345")).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Khôi phục dữ liệu demo" }),
    ).toBeInTheDocument();
  });

  it("D3 (PAY-01 delayed POST past expiresAt): stale HOLDING checkout arriving after deadline never resurrects QR or extends countdown", async () => {
    let fakeNow = Date.parse("2026-12-20T10:00:00.000Z");
    vi.spyOn(Date, "now").mockImplementation(() => fakeNow);
      vi.spyOn(performance, "now").mockImplementation(() => fakeNow);

    const shortOrder = makeOrder({
      remainingSeconds: 3,
      expiresAt: new Date(fakeNow + 3_000).toISOString(),
      serverNow: new Date(fakeNow).toISOString(),
    });
    const deferredCheckout = createDeferred<Response>();

    const fetchMock = vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.endsWith("/checkout") && init?.method === "POST") {
        return deferredCheckout.promise;
      }
      // Even if backend GET still echoes stale snapshot, wall clock already passed expiresAt
      return Promise.resolve(jsonResponse(shortOrder));
    });
    vi.stubGlobal("fetch", fetchMock);

    render(
      <OrderCheckoutView reservationId="res_stage4_01" returnHint={null} />,
    );
    const prepareBtn = await screen.findByRole("button", {
      name: /Mở thanh toán SePay VietQR/i,
    });
    fireEvent.click(prepareBtn);

    // Advance wall clock past the 3-second deadline before POST returns
    fakeNow += 4_000;
    fireEvent(window, new Event("focus"));
    await screen.findByText("Đã hết hạn giữ chỗ");

    // Now the stale POST /checkout returns the old HOLDING snapshot
    await act(async () => {
      deferredCheckout.resolve(jsonResponse(makeCheckoutPayload(shortOrder)));
      await Promise.resolve();
    });

    expect(screen.getByText("Đã hết hạn giữ chỗ")).toBeInTheDocument();
    expect(screen.queryByAltText(/Mã QR thanh toán SePay/i)).toBeNull();
    expect(
      screen.queryByRole("button", { name: /Mở thanh toán|Tạo lại phiên/i }),
    ).toBeNull();
    expect(screen.queryByText(/Đã khởi tạo phiên SePay VietQR/i)).toBeNull();
  });

  it("D3 (PAY-01 out-of-order overlap): slower POST HOLDING resolving after newer GET CONFIRMED never overwrites CONFIRMED or displays payment QR", async () => {
    const holding = makeOrder({ remainingSeconds: 240 });
    const confirmed = makeOrder({
      status: "CONFIRMED",
      persistedStatus: "CONFIRMED",
      remainingSeconds: 0,
      canCheckout: false,
    });
    const deferredCheckout = createDeferred<Response>();
    let getCount = 0;

    const fetchMock = vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.endsWith("/checkout") && init?.method === "POST") {
        return deferredCheckout.promise;
      }
      getCount += 1;
      return Promise.resolve(jsonResponse(getCount === 1 ? holding : confirmed));
    });
    vi.stubGlobal("fetch", fetchMock);

    render(
      <OrderCheckoutView reservationId="res_stage4_01" returnHint={null} />,
    );
    fireEvent.click(
      await screen.findByRole("button", {
        name: /Mở thanh toán SePay VietQR/i,
      }),
    );

    // While POST /checkout is in flight, user refreshes and server returns CONFIRMED
    fireEvent.click(
      screen.getByRole("button", { name: /Kiểm tra trạng thái từ máy chủ/i }),
    );
    await screen.findByText("Đã xác nhận thanh toán");

    // Slow POST /checkout finally returns stale HOLDING snapshot
    await act(async () => {
      deferredCheckout.resolve(jsonResponse(makeCheckoutPayload(holding)));
      await Promise.resolve();
    });

    expect(screen.getByText("Đã xác nhận thanh toán")).toBeInTheDocument();
    expect(screen.queryByAltText(/Mã QR thanh toán SePay/i)).toBeNull();
    expect(
      screen.queryByRole("button", { name: /Mở thanh toán|Tạo lại phiên/i }),
    ).toBeNull();
    expect(screen.queryByText(/Đã khởi tạo phiên SePay VietQR/i)).toBeNull();
  });

  it("D4 (scanner return target): preserves valid eventId across fixture path mapping and selects it or warns when unauthorized", async () => {
    expect(toFixtureEquivalentPath("/scanner?eventId=evt_published_free")).toBe(
      "/workspace/checker?eventId=evt_published_free",
    );
    expect(toFixtureEquivalentPath("/scanner?eventId=../bad")).toBe(
      "/workspace/checker",
    );

    const data = createFixtures();
    const checker = data.accounts.find((a) => a.id === "usr_checker_evt")!;
    checker.roles.push({
      role: "CHECKER",
      scopeType: "EVENT",
      scopeId: "evt_published_free",
    });
    data.events
      .find((e) => e.id === "evt_published_free")!
      .checkerIds.push("usr_checker_evt");

    sessionStorage.setItem(fixturesKey, JSON.stringify(data));
    sessionStorage.setItem(sessionKey, JSON.stringify("usr_checker_evt"));

    const { unmount } = render(
      <UniEventProvider>
        <Scanner
          fixtures={data}
          session={checker}
          initialEventId="evt_published_free"
        />
      </UniEventProvider>,
    );

    const eventSelect = screen.getByLabelText(
      "Sự kiện được giao",
    ) as HTMLSelectElement;
    expect(eventSelect.value).toBe("evt_published_free");
    unmount();

    // Unauthorized eventId must surface explicit warning and not silently accept scan
    render(
      <UniEventProvider>
        <Scanner
          fixtures={data}
          session={checker}
          initialEventId="evt_unassigned_999"
        />
      </UniEventProvider>,
    );

    expect(
      screen.getByTestId("fixture-unassigned-event-alert"),
    ).toBeInTheDocument();
    expect(
      (screen.getByRole("button", { name: /Quét vé mẫu/i }) as HTMLButtonElement)
        .disabled,
    ).toBe(true);
  });

  it("D5 (DISC-01 & UX-01): omits booking invitation CTA when no tier is bookable and updates live across salesEnd boundary", async () => {
    vi.useFakeTimers();
    const baseMs = Date.parse("2026-12-20T10:00:00.000Z");
    vi.setSystemTime(baseMs);

    const makeDetail = (
      salesStartOffsetMs: number,
      salesEndOffsetMs: number,
      availableCount: number,
    ) => ({
      id: "evt_disc",
      title: "Sự kiện kiểm thử mở bán",
      description: "Mô tả",
      eventStart: new Date(baseMs + 72 * 3600_000).toISOString(),
      eventEnd: new Date(baseMs + 74 * 3600_000).toISOString(),
      location: "Hội trường A",
      capacity: 100,
      poster: "/fixtures/poster-tech-festival.jpg",
      status: "PUBLISHED",
      club: { id: "c1", name: "CLB Công nghệ" },
      ticketTypes: [
        {
          id: "tt_1",
          eventId: "evt_disc",
          name: "Tiêu chuẩn",
          priceVnd: 50_000,
          quantity: 20,
          perAccountLimit: 2,
          salesStart: new Date(baseMs + salesStartOffsetMs).toISOString(),
          salesEnd: new Date(baseMs + salesEndOffsetMs).toISOString(),
          availableCount,
        },
      ],
    });

    // 1) Closed event -> must NOT show "Chọn & giữ vé"
    vi.stubGlobal(
      "fetch",
      vi
        .fn()
        .mockResolvedValueOnce(jsonResponse(makeDetail(-7200_000, -3600_000, 8)))
        .mockResolvedValueOnce(jsonResponse(makeDetail(-3600_000, 2_000, 7))),
    );

    const { unmount } = render(<PublicEventDetail eventId="evt_disc" />);
    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(
      screen.getByRole("heading", { name: "Sự kiện kiểm thử mở bán" }),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole("link", { name: /Chọn & giữ vé/i }),
    ).toBeNull();
    expect(
      screen.getAllByRole("link", { name: /Xem thông tin loại vé/i }).length,
    ).toBeGreaterThan(0);
    unmount();

    // 2) Live transition across salesEnd (+2s)
    render(<PublicEventDetail eventId="evt_disc" />);
    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(
      screen.getAllByText(/Còn 7 suất đang mở bán/).length,
    ).toBeGreaterThan(0);
    expect(
      screen.getAllByRole("link", { name: /Chọn & giữ vé/i }).length,
    ).toBeGreaterThan(0);

    await act(async () => {
      vi.advanceTimersByTime(2_500);
    });
    expect(
      screen.getAllByText(/Tất cả loại vé đã đóng thời gian bán/).length,
    ).toBeGreaterThan(0);
    expect(
      screen.queryByRole("link", { name: /Chọn & giữ vé/i }),
    ).toBeNull();
  });

  it("D6 (UX-02 reduced motion): scrolls to QR stage via window.scrollTo with behavior:'auto' after layout settles", async () => {
    const order = makeOrder();
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(jsonResponse(order))
      .mockResolvedValueOnce(jsonResponse(makeCheckoutPayload(order)));
    vi.stubGlobal("fetch", fetchMock);

    const scrollToSpy = vi.fn();
    vi.stubGlobal("scrollTo", scrollToSpy);
    vi.stubGlobal(
      "matchMedia",
      vi.fn().mockImplementation((query: string) => ({
        matches: query.includes("prefers-reduced-motion"),
        media: query,
        onchange: null,
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
        addListener: vi.fn(),
        removeListener: vi.fn(),
        dispatchEvent: vi.fn(),
      })),
    );
    vi.stubGlobal("requestAnimationFrame", (cb: FrameRequestCallback) => {
      cb(0);
      return 1;
    });

    render(
      <OrderCheckoutView reservationId="res_stage4_01" returnHint={null} />,
    );
    fireEvent.click(
      await screen.findByRole("button", {
        name: /Mở thanh toán SePay VietQR/i,
      }),
    );

    await screen.findByAltText(/Mã QR thanh toán SePay/i);
    await waitFor(() =>
      expect(scrollToSpy).toHaveBeenCalledWith(
        expect.objectContaining({ behavior: "auto" }),
      ),
    );
  });

  it("D7 (A11Y-02 chip focus visibility): focusing a status filter chip scrolls it into view without smooth jump", () => {
    render(
      <ProposalListView
        clubs={[{ id: "c1", name: "CLB Công nghệ" }]}
        selectedClub="c1"
        onSelectClub={vi.fn()}
        proposals={[
          {
            id: "evt_rej",
            title: "Sự kiện từ chối",
            href: "/proposals/evt_rej",
            startLabel: "25/12/2026 09:00",
            status: "REJECTED",
          },
        ]}
      />,
    );

    const rejectedChip = screen.getByRole("button", { name: /^Từ chối \(1\)$/ });
    const scrollIntoViewSpy = vi.fn();
    rejectedChip.scrollIntoView = scrollIntoViewSpy;
    fireEvent.focus(rejectedChip);

    expect(scrollIntoViewSpy).toHaveBeenCalledWith({
      inline: "nearest",
      block: "nearest",
      behavior: "auto",
    });
  });
});
