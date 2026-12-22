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
import PublicTicketTypes from "../events/[eventId]/tickets/public-ticket-types";
import OrderCheckoutView from "../orders/[reservationId]/order-checkout-view";
import AdministratorAccountsManager from "../../components/admin/admin-accounts-manager";
import MyTicketDetailView from "../../components/payments/my-ticket-detail";
import MyTicketsList from "../../components/payments/my-tickets-list";
import ProposalDetail from "../../components/proposals/proposal-detail";
import ProposalForm from "../../components/proposals/proposal-form";
import PublicCatalogue from "../../components/public-catalogue";
import ReviewDetail from "../../components/reviews/review-detail";
import { EventTickets } from "./booking";
import { createFixtures } from "./fixtures";
import { Catalogue, LoginPage } from "./public";
import {
  ApiRouteGuard,
  ManagementPageShell,
  UniEventProvider,
} from "./shell";

const navigationState = vi.hoisted(() => ({
  pathname: "/my-tickets/tkt_a",
  search: "",
  fixtureMode: true,
}));

vi.mock("next/navigation", () => ({
  usePathname: () => navigationState.pathname,
  useRouter: () => ({ replace: vi.fn(), push: vi.fn() }),
  useSearchParams: () => new URLSearchParams(navigationState.search),
}));

vi.mock("./fixtures", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./fixtures")>();
  return {
    ...actual,
    get fixtureMode() {
      return navigationState.fixtureMode;
    },
  };
});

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

function makeTicketDetail(title = "Vé riêng của A") {
  return {
    id: "tkt_a",
    reservationId: "res_a",
    issuedAt: "2026-12-20T09:00:00.000Z",
    status: "ISSUED",
    attendanceState: "NOT_CHECKED_IN",
    checkedInAt: null,
    checkedOutAt: null,
    priceVnd: 50_000,
    invoiceCode: "INV-A",
    qrToken: "UE1.tkt_a.evt_a.sig",
    event: {
      id: "evt_a",
      title,
      eventStart: "2026-12-25T09:00:00.000Z",
      eventEnd: "2026-12-25T11:00:00.000Z",
      location: "Hội trường A",
      clubName: "CLB Công nghệ",
      clubStatus: "ACTIVE",
    },
    ticketType: { id: "tt_a", name: "Tiêu chuẩn", priceVnd: 50_000 },
    latestEmailDispatch: null,
  };
}

function makeOrder(overrides: Record<string, unknown> = {}) {
  const now = Date.now();
  const sec =
    typeof overrides.remainingSeconds === "number"
      ? overrides.remainingSeconds
      : 240;
  return {
    id: "res_4b_01",
    attendeeId: "usr_a",
    ticketTypeId: "tt_std",
    requestCode: "req_4b_01",
    status: "HOLDING",
    persistedStatus: "HOLDING",
    priceVnd: 50_000,
    invoiceCode: "QA-INV-4B",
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
      title: "Sự kiện thanh toán 4B",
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

function makeLiveCheckout(
  order: ReturnType<typeof makeOrder>,
  overrides: Record<string, unknown> = {},
) {
  return {
    reservation: order,
    checkout: {
      provider: "SEPAY",
      mode: "LIVE",
      paymentMethod: "BANK_TRANSFER",
      currency: "VND",
      invoiceCode: order.invoiceCode,
      amountVnd: order.priceVnd,
      checkoutUrl: "https://pay-sandbox.sepay.vn/v1/checkout/init",
      qrPayload: null,
      bankTransferNote: order.invoiceCode,
      signedFields: {
        order_amount: String(order.priceVnd),
        merchant: "SP-TEST",
        currency: "VND",
        operation: "PURCHASE",
        order_description: `UniEvent ${order.invoiceCode}`,
        order_invoice_number: String(order.invoiceCode),
        payment_method: "BANK_TRANSFER",
        success_url: "http://127.0.0.1/orders/res_4b_01?return=success",
        error_url: "http://127.0.0.1/orders/res_4b_01?return=error",
        cancel_url: "http://127.0.0.1/orders/res_4b_01?return=cancel",
        signature: "SYNTHETIC-SIG",
      },
      returnUrls: {
        success: "http://127.0.0.1/orders/res_4b_01?return=success",
        cancel: "http://127.0.0.1/orders/res_4b_01?return=cancel",
        error: "http://127.0.0.1/orders/res_4b_01?return=error",
      },
      preparedAt: new Date().toISOString(),
      ...overrides,
    },
  };
}

const clubListPayload = [
  {
    id: "org_club_a",
    code: "org_club_a",
    name: "CLB Công nghệ",
    status: "ACTIVE",
    approvalUnitId: "org_unit_a",
    approvalUnit: {
      id: "org_unit_a",
      code: "org_unit_a",
      name: "Đơn vị duyệt A",
      status: "ACTIVE",
    },
  },
];

beforeEach(() => {
  navigationState.pathname = "/my-tickets/tkt_a";
  navigationState.search = "";
  navigationState.fixtureMode = true;
  window.name = "";
  try {
    sessionStorage.clear();
  } catch {
    // ignore if mocked in prior test
  }
});

afterEach(() => {
  cleanup();
  window.name = "";
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("Stage 4B Invariant Regression Suite", () => {
  describe("P1 REG-01: Session Ownership Boundary", () => {
    it("clears A's ticket and QR immediately on A -> B, A -> 401, Regular -> Server Demo, and prevents cold-load leak in Production OFF", async () => {
      navigationState.fixtureMode = false;
      navigationState.pathname = "/my-tickets/tkt_a";

      // 1) Cold load while /api/auth/me is pending: must NOT mount MyTicketDetailView or leak private data
      const coldAuth = createDeferred<Response>();
      let ticketFetches = 0;
      const coldFetch = vi.fn((input: RequestInfo | URL) => {
        const url = String(input);
        if (url === "/api/auth/me") return coldAuth.promise;
        if (url === "/api/my-tickets/tkt_a") {
          ticketFetches += 1;
          return Promise.resolve(jsonResponse(makeTicketDetail("Vé riêng của A")));
        }
        return Promise.resolve(jsonResponse({}, 404));
      });
      vi.stubGlobal("fetch", coldFetch);

      const { unmount: unmountCold } = render(
        <UniEventProvider>
          <ApiRouteGuard requireSession>
            <MyTicketDetailView ticketId="tkt_a" />
          </ApiRouteGuard>
        </UniEventProvider>,
      );

      await Promise.resolve();
      expect(screen.getByTestId("session-loading")).toBeInTheDocument();
      expect(ticketFetches).toBe(0);
      expect(screen.queryByText("Vé riêng của A")).toBeNull();

      coldAuth.resolve(new Response(null, { status: 401 }));
      await screen.findByRole("link", { name: /Đăng nhập/i });
      expect(ticketFetches).toBe(0);
      expect(screen.queryByText("Vé riêng của A")).toBeNull();
      unmountCold();

      // 2) A -> B switch & A -> Server Demo & A -> 401
      let authPayload: Response = jsonResponse({
        id: "realA",
        displayName: "Attendee A",
        roles: [{ role: "ATTENDEE", scopeType: null, scopeId: null }],
      });
      let ticketPayload: Response = jsonResponse(makeTicketDetail("Vé riêng của A"));
      let detailFetchCount = 0;

      const switchFetch = vi.fn((input: RequestInfo | URL) => {
        const url = String(input);
        if (url === "/api/auth/me") return Promise.resolve(authPayload.clone());
        if (url === "/api/my-tickets/tkt_a") {
          detailFetchCount += 1;
          return Promise.resolve(ticketPayload.clone());
        }
        return Promise.resolve(jsonResponse({}, 404));
      });
      vi.stubGlobal("fetch", switchFetch);

      const { rerender } = render(
        <UniEventProvider>
          <ApiRouteGuard requireSession>
            <MyTicketDetailView ticketId="tkt_a" />
          </ApiRouteGuard>
        </UniEventProvider>,
      );

      expect(await screen.findByText("Vé riêng của A")).toBeInTheDocument();
      expect(screen.getByAltText(/Mã QR vé tkt_a/i)).toBeInTheDocument();
      expect(detailFetchCount).toBe(1);

      // A -> A (same owner): must NOT remount or duplicate GET
      navigationState.pathname = "/my-tickets/tkt_a?same=1";
      rerender(
        <UniEventProvider>
          <ApiRouteGuard requireSession>
            <MyTicketDetailView ticketId="tkt_a" />
          </ApiRouteGuard>
        </UniEventProvider>,
      );
      await waitFor(() => expect(switchFetch).toHaveBeenCalledTimes(3));
      expect(detailFetchCount).toBe(1);
      expect(screen.getByText("Vé riêng của A")).toBeInTheDocument();

      // A -> B: must unmount A's ticket immediately and reload under B (403)
      authPayload = jsonResponse({
        id: "realB",
        displayName: "Attendee B",
        roles: [{ role: "ATTENDEE", scopeType: null, scopeId: null }],
      });
      ticketPayload = jsonResponse({ message: "Forbidden" }, 403);
      navigationState.pathname = "/my-tickets/tkt_a?switch=B";
      rerender(
        <UniEventProvider>
          <ApiRouteGuard requireSession>
            <MyTicketDetailView ticketId="tkt_a" />
          </ApiRouteGuard>
        </UniEventProvider>,
      );

      await waitFor(() =>
        expect(screen.queryByText("Vé riêng của A")).toBeNull(),
      );
      expect(screen.queryByAltText(/Mã QR vé tkt_a/i)).toBeNull();
      expect(
        await screen.findByText(/Bạn không có quyền xem vé này/i),
      ).toBeInTheDocument();

      // B -> Server Demo (even with same user id realB, demo flag + demoRun changed)
      ticketPayload = jsonResponse(makeTicketDetail("Vé của B ở Regular"));
      authPayload = jsonResponse({
        id: "realB",
        displayName: "Demo Attendee B",
        demo: true,
        demoRun: "DEMO-RUN-1",
        roles: [{ role: "ATTENDEE", scopeType: null, scopeId: null }],
      });
      navigationState.pathname = "/my-tickets/tkt_a?demo=1";
      rerender(
        <UniEventProvider>
          <ApiRouteGuard requireSession>
            <MyTicketDetailView ticketId="tkt_a" />
          </ApiRouteGuard>
        </UniEventProvider>,
      );
      expect(
        await screen.findByText("Vé của B ở Regular"),
      ).toBeInTheDocument();

      // Demo Run 1 -> Demo Run 2 rotation -> must clear prior run's ticket immediately
      authPayload = jsonResponse({
        id: "realB",
        displayName: "Demo Attendee B",
        demo: true,
        demoRun: "DEMO-RUN-2",
        roles: [{ role: "ATTENDEE", scopeType: null, scopeId: null }],
      });
      ticketPayload = jsonResponse({ message: "Not found" }, 404);
      navigationState.pathname = "/my-tickets/tkt_a?demo=2";
      rerender(
        <UniEventProvider>
          <ApiRouteGuard requireSession>
            <MyTicketDetailView ticketId="tkt_a" />
          </ApiRouteGuard>
        </UniEventProvider>,
      );
      await waitFor(() =>
        expect(screen.queryByText("Vé của B ở Regular")).toBeNull(),
      );

      // Demo -> 401: must clear immediately and prompt sign-in with return target
      authPayload = new Response(null, { status: 401 });
      navigationState.pathname = "/my-tickets/tkt_a";
      rerender(
        <UniEventProvider>
          <ApiRouteGuard requireSession>
            <MyTicketDetailView ticketId="tkt_a" />
          </ApiRouteGuard>
        </UniEventProvider>,
      );
      const loginLink = await screen.findByRole("link", { name: /Đăng nhập/i });
      expect(loginLink.getAttribute("href")).toContain(
        encodeURIComponent("/my-tickets/tkt_a"),
      );
      expect(screen.queryByAltText(/Mã QR vé/i)).toBeNull();
    });

    it("blocks proposal POST while session is unverified or degraded (500), and forces re-auth on POST 401 without confusing 403", async () => {
      navigationState.fixtureMode = false;
      navigationState.pathname = "/proposals/new";

      // 1) Initial probe 500 (unverified): draft can be typed, submit MUST NOT fire POST /api/proposals
      let postCalls = 0;
      let authStatus = 500;
      let postStatus = 401;

      const fetchMock = vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        if (url === "/api/auth/me") {
          if (authStatus === 200) {
            return Promise.resolve(
              jsonResponse({
                id: "realA",
                displayName: "Real Organiser",
                roles: [
                  { role: "ORGANISER", scopeType: "CLUB", scopeId: "org_club_a" },
                ],
              }),
            );
          }
          return Promise.resolve(new Response(null, { status: authStatus }));
        }
        if (url === "/api/proposals/clubs") {
          return Promise.resolve(jsonResponse(clubListPayload));
        }
        if (url === "/api/proposals" && init?.method === "POST") {
          postCalls += 1;
          return Promise.resolve(
            jsonResponse({ message: `Error ${postStatus}` }, postStatus),
          );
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
      fireEvent.change(titleInput, { target: { value: "Bản nháp 4B" } });
      fireEvent.change(screen.getByLabelText(/Mô tả sự kiện/i), {
        target: { value: "Mô tả 4B" },
      });
      fireEvent.change(screen.getByLabelText(/Thời gian bắt đầu/i), {
        target: { value: "2028-05-14T12:30" },
      });
      fireEvent.change(screen.getByLabelText(/Thời gian kết thúc/i), {
        target: { value: "2028-05-14T16:30" },
      });
      fireEvent.change(screen.getByLabelText(/Địa điểm/i), {
        target: { value: "Hội trường A" },
      });
      fireEvent.change(screen.getByLabelText(/Sức chứa/i), {
        target: { value: "80" },
      });
      const posterInput = document.querySelector(
        'input[name="poster"]',
      ) as HTMLInputElement;
      fireEvent.change(posterInput, {
        target: {
          files: [new File(["jpg"], "poster.jpg", { type: "image/jpeg" })],
        },
      });
      await waitFor(() => expect(posterInput.files?.length).toBe(1));

      // Attempt submit while unverified -> MUST NOT send POST /api/proposals
      const formEl = document.querySelector("form")!;
      fireEvent.submit(formEl);
      await Promise.resolve();
      expect(postCalls).toBe(0);

      // Recover session A -> draft stays intact and submit can now proceed
      authStatus = 200;
      fireEvent.click(
        screen.getByRole("button", { name: /Xác minh lại phiên/i }),
      );
      await screen.findByLabelText(/Thanh điều hướng khu vực làm việc/i);
      expect(
        (screen.getByLabelText(/Tiêu đề sự kiện/i) as HTMLInputElement).value,
      ).toBe("Bản nháp 4B");

      // Degrade session A -> 500 -> draft stays intact, submit MUST NOT fire POST
      authStatus = 500;
      navigationState.pathname = "/proposals/new?degraded=1";
      rerender(
        <UniEventProvider>
          <ManagementPageShell>
            <ProposalForm />
          </ManagementPageShell>
        </UniEventProvider>,
      );
      await screen.findByText(/Tạm thời không xác minh lại được phiên máy chủ/i);
      fireEvent.submit(document.querySelector("form")!);
      await Promise.resolve();
      expect(postCalls).toBe(0);

      // Recover back to A, then test POST 403 (forbidden stays in form) vs POST 401 (forces login)
      authStatus = 200;
      fireEvent.click(screen.getByRole("button", { name: /Thử lại/i }));
      await waitFor(() =>
        expect(
          screen.queryByText(/Tạm thời không xác minh lại được phiên máy chủ/i),
        ).toBeNull(),
      );

      // POST 403 -> shows permission error, keeps form & draft
      postStatus = 403;
      fireEvent.submit(document.querySelector("form")!);
      await waitFor(() => expect(postCalls).toBe(1));
      expect(
        (screen.getByLabelText(/Tiêu đề sự kiện/i) as HTMLInputElement).value,
      ).toBe("Bản nháp 4B");

      // POST 401 -> blocks accidental retry and requires sign-in with return target
      postStatus = 401;
      authStatus = 401;
      navigationState.pathname = "/proposals/new";
      fireEvent.submit(document.querySelector("form")!);
      await waitFor(() => expect(postCalls).toBe(2));
      const loginLink = await screen.findByRole("link", { name: /Đăng nhập/i });
      expect(loginLink.getAttribute("href")).toContain(
        encodeURIComponent("/proposals/new"),
      );
      expect(
        screen.queryByRole("button", { name: /Lưu bản nháp/i }),
      ).toBeNull();
    });

    it("clears draft on A -> 500 -> B and blocks late in-flight GET of A from overwriting B", async () => {
      navigationState.fixtureMode = false;
      navigationState.pathname = "/my-tickets/tkt_a";

      const slowTicketA = createDeferred<Response>();
      let authPayload: Response = jsonResponse({
        id: "realA",
        displayName: "Attendee A",
        roles: [{ role: "ATTENDEE", scopeType: null, scopeId: null }],
      });
      let ticketCall = 0;

      const fetchMock = vi.fn((input: RequestInfo | URL) => {
        const url = String(input);
        if (url === "/api/auth/me") return Promise.resolve(authPayload.clone());
        if (url === "/api/my-tickets/tkt_a") {
          ticketCall += 1;
          if (ticketCall === 1) return slowTicketA.promise;
          return Promise.resolve(jsonResponse({ message: "Forbidden" }, 403));
        }
        return Promise.resolve(jsonResponse({}, 404));
      });
      vi.stubGlobal("fetch", fetchMock);

      const { rerender } = render(
        <UniEventProvider>
          <ApiRouteGuard requireSession>
            <MyTicketDetailView ticketId="tkt_a" />
          </ApiRouteGuard>
        </UniEventProvider>,
      );

      // Wait until A's GET /my-tickets/tkt_a is in flight
      await waitFor(() => expect(ticketCall).toBe(1));

      // Switch owner to B before A's GET resolves
      authPayload = jsonResponse({
        id: "realB",
        displayName: "Attendee B",
        roles: [{ role: "ATTENDEE", scopeType: null, scopeId: null }],
      });
      navigationState.pathname = "/my-tickets/tkt_a?to=B";
      rerender(
        <UniEventProvider>
          <ApiRouteGuard requireSession>
            <MyTicketDetailView ticketId="tkt_a" />
          </ApiRouteGuard>
        </UniEventProvider>,
      );

      expect(
        await screen.findByText(/Bạn không có quyền xem vé này/i),
      ).toBeInTheDocument();

      // Now A's slow GET resolves with A's private ticket -> MUST NOT overwrite B's UI!
      await act(async () => {
        slowTicketA.resolve(jsonResponse(makeTicketDetail("Vé riêng của A")));
        await Promise.resolve();
      });
      expect(screen.queryByText("Vé riêng của A")).toBeNull();
      expect(screen.queryByAltText(/Mã QR vé tkt_a/i)).toBeNull();
      expect(
        screen.getByText(/Bạn không có quyền xem vé này/i),
      ).toBeInTheDocument();
    });
  });

  describe("P1 ISO-01/ISO-02: Explicit Data Mode & Nested Fixture Validation", () => {
    it("blocks server APIs after denied-storage reload when fixture intent was set, and requires explicit confirmation on clean denied tab", async () => {
      navigationState.fixtureMode = true;
      navigationState.pathname = "/my-tickets";

      // 1) Simulate selecting fixture session earlier in this tab (window.name carries non-secret tab intent)
      const fetchMock = vi.fn((input: RequestInfo | URL) => {
        const url = String(input);
        if (url === "/api/auth/me") {
          return Promise.resolve(
            jsonResponse({
              id: "realA",
              displayName: "Real Attendee",
              roles: [{ role: "ATTENDEE", scopeType: null, scopeId: null }],
            }),
          );
        }
        if (url === "/api/my-tickets") {
          return Promise.resolve(
            jsonResponse({
              serverNow: new Date().toISOString(),
              tickets: [],
              pendingReservations: [],
            }),
          );
        }
        return Promise.resolve(jsonResponse({}, 404));
      });
      vi.stubGlobal("fetch", fetchMock);

      // First select fixture in LoginPage
      navigationState.pathname = "/login";
      const { unmount: unmountLogin } = render(
        <UniEventProvider>
          <LoginPage />
        </UniEventProvider>,
      );
      const select = await screen.findByLabelText("Tài khoản mẫu");
      fireEvent.change(select, { target: { value: "usr_attendee" } });
      fireEvent.click(screen.getByRole("button", { name: "Mở phiên mẫu" }));
      unmountLogin();
      fetchMock.mockClear();

      // Now deny sessionStorage and simulate full reload onto /my-tickets
      const origStorageDesc = Object.getOwnPropertyDescriptor(
        window,
        "sessionStorage",
      )!;
      Object.defineProperty(window, "sessionStorage", {
        configurable: true,
        get() {
          throw new DOMException("denied", "SecurityError");
        },
      });

      try {
        navigationState.pathname = "/my-tickets";
        const { unmount: unmountDeniedReload } = render(
          <UniEventProvider>
            <ApiRouteGuard requireSession>
              <MyTicketsList />
            </ApiRouteGuard>
          </UniEventProvider>,
        );

        await screen.findByTestId("sample-mode-api-block");
        expect(fetchMock).not.toHaveBeenCalled();
        unmountDeniedReload();

        // 2) Clean tab with sessionStorage denied (window.name empty) -> ambiguous mode: 0 calls before explicit confirm
        window.name = "";
        render(
          <UniEventProvider>
            <ApiRouteGuard requireSession>
              <MyTicketsList />
            </ApiRouteGuard>
          </UniEventProvider>,
        );

        await screen.findByTestId("sample-mode-api-block");
        expect(fetchMock).not.toHaveBeenCalled();

        // Explicit confirmation unlocks real server session on clean tab
        fireEvent.click(
          screen.getByRole("button", { name: /Tiếp tục với phiên máy chủ thật/i }),
        );
        await screen.findByText(/Vé đã phát \(0\)/i);
        expect(
          fetchMock.mock.calls.some(([url]) => url === "/api/my-tickets"),
        ).toBe(true);
      } finally {
        Object.defineProperty(window, "sessionStorage", origStorageDesc);
      }
    });

    it.each([
      {
        label: "accounts containing null",
        payload: {
          accounts: [null],
          organisations: [],
          events: [],
          audit: [],
          sales: { reservations: [], tickets: [], exceptions: [] },
        },
      },
      {
        label: "events containing null",
        payload: {
          accounts: [],
          organisations: [],
          events: [null],
          audit: [],
        },
      },
      {
        label: "account missing roles array",
        payload: {
          accounts: [
            {
              id: "usr_admin",
              verified: true,
              locked: false,
              displayName: "Admin",
            },
          ],
          organisations: [],
          events: [],
          audit: [],
          sales: { reservations: [], tickets: [], exceptions: [] },
        },
      },
    ])(
      "recovers cleanly without crash or infinite loading on nested corrupted fixtures ($label)",
      async ({ payload }) => {
        navigationState.fixtureMode = true;
        navigationState.pathname = "/admin/accounts";
        sessionStorage.setItem(fixturesKey, JSON.stringify(payload));
        sessionStorage.setItem(sessionKey, JSON.stringify("usr_admin"));

        const fetchMock = vi.fn(() => Promise.resolve(jsonResponse({})));
        vi.stubGlobal("fetch", fetchMock);

        render(
          <UniEventProvider>
            <ManagementPageShell>
              <AdministratorAccountsManager />
            </ManagementPageShell>
          </UniEventProvider>,
        );

        await screen.findByTestId("sample-mode-api-block");
        expect(screen.queryByTestId("session-loading")).toBeNull();
        expect(
          screen.getByRole("button", { name: /Thoát phiên mẫu/i }),
        ).toBeInTheDocument();
        expect(fetchMock).not.toHaveBeenCalled();
      },
    );
  });

  describe("P1 PAY-01: Immediate Revocation, Transitions, Clock Skew & Gateway Validation", () => {
    it("immediately revokes LIVE gateway, copy fields, and instructions on POST 409 BEFORE held GET reconciliation completes", async () => {
      const orig = makeOrder();
      const heldGet = createDeferred<Response>();
      let postCount = 0;
      let getCount = 0;

      const fetchMock = vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        if (url.endsWith("/checkout") && init?.method === "POST") {
          postCount += 1;
          if (postCount === 1) {
            return Promise.resolve(jsonResponse(makeLiveCheckout(orig)));
          }
          return Promise.resolve(
            jsonResponse(
              {
                code: "RESERVATION_NOT_PAYABLE",
                message: "Đơn đặt vé này không còn ở trạng thái chờ thanh toán.",
              },
              409,
            ),
          );
        }
        getCount += 1;
        if (getCount === 1) return Promise.resolve(jsonResponse(orig));
        return heldGet.promise;
      });
      vi.stubGlobal("fetch", fetchMock);

      render(<OrderCheckoutView reservationId="res_4b_01" returnHint={null} />);
      fireEvent.click(
        await screen.findByRole("button", { name: /Mở thanh toán SePay VietQR/i }),
      );
      await screen.findByRole("button", { name: /Chuyển tới cổng SePay/i });

      // Trigger regenerate -> POST 409 arrives while follow-up GET is STILL HELD
      fireEvent.click(
        screen.getByRole("button", { name: /Tạo lại phiên SePay VietQR/i }),
      );

      await waitFor(() =>
        expect(
          screen.getByText(/không còn ở trạng thái chờ thanh toán/i),
        ).toBeInTheDocument(),
      );

      // INTERMEDIATE STATE ASSERTIONS (before heldGet resolves!):
      expect(
        screen.queryByRole("button", { name: /Chuyển tới cổng SePay/i }),
      ).toBeNull();
      expect(document.querySelectorAll("form[action]").length).toBe(0);
      expect(document.querySelectorAll(".ue-copy-row").length).toBe(0);
      expect(screen.queryByText(/Hướng dẫn chuyển khoản SePay VietQR/i)).toBeNull();
      expect(document.querySelectorAll(".ue-countdown-pill").length).toBe(0);
      expect(screen.queryByText(/Đã khởi tạo phiên SePay VietQR/i)).toBeNull();

      // Now resolve heldGet with CONFIRMED -> stays cleanly revoked
      await act(async () => {
        heldGet.resolve(
          jsonResponse(
            makeOrder({
              status: "CONFIRMED",
              persistedStatus: "CONFIRMED",
              remainingSeconds: 0,
              canCheckout: false,
            }),
          ),
        );
        await Promise.resolve();
      });
      expect(await screen.findByText("Đã xác nhận thanh toán")).toBeInTheDocument();
      expect(document.querySelectorAll("form[action]").length).toBe(0);
    });

    it("never restores revoked checkout when reconciliation GET after POST 409 fails with 500 or returns stale HOLDING", async () => {
      const orig = makeOrder();
      let postCount = 0;
      let getCount = 0;

      vi.stubGlobal(
        "fetch",
        vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
          const url = String(input);
          if (url.endsWith("/checkout") && init?.method === "POST") {
            postCount += 1;
            if (postCount === 1) return Promise.resolve(jsonResponse(makeLiveCheckout(orig)));
            return Promise.resolve(
              jsonResponse(
                { code: "RESERVATION_NOT_PAYABLE", message: "Không còn chờ thanh toán." },
                409,
              ),
            );
          }
          getCount += 1;
          if (getCount === 1) return Promise.resolve(jsonResponse(orig));
          return Promise.resolve(jsonResponse({ message: "Server 500" }, 500));
        }),
      );

      render(<OrderCheckoutView reservationId="res_4b_01" returnHint={null} />);
      fireEvent.click(
        await screen.findByRole("button", { name: /Mở thanh toán SePay VietQR/i }),
      );
      await screen.findByRole("button", { name: /Chuyển tới cổng SePay/i });

      fireEvent.click(
        screen.getByRole("button", { name: /Tạo lại phiên SePay VietQR/i }),
      );

      await waitFor(() =>
        expect(screen.getByText("Phiên thanh toán đã thu hồi")).toBeInTheDocument(),
      );
      expect(document.querySelectorAll("form[action]").length).toBe(0);
      expect(document.querySelectorAll(".ue-copy-row").length).toBe(0);
      expect(
        screen.queryByRole("button", { name: /Mở thanh toán|Tạo lại phiên/i }),
      ).toBeNull();
    });

    it("immediately revokes checkout on POST 401 (prompts login with return target) and POST 403 (shows forbidden)", async () => {
      for (const statusCode of [401, 403] as const) {
        cleanup();
        const orig = makeOrder();
        let postCount = 0;
        vi.stubGlobal(
          "fetch",
          vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
            const url = String(input);
            if (url.endsWith("/checkout") && init?.method === "POST") {
              postCount += 1;
              if (postCount === 1) {
                return Promise.resolve(jsonResponse(makeLiveCheckout(orig)));
              }
              return Promise.resolve(
                jsonResponse({ message: `Lỗi ${statusCode}` }, statusCode),
              );
            }
            return Promise.resolve(jsonResponse(orig));
          }),
        );

        render(<OrderCheckoutView reservationId="res_4b_01" returnHint={null} />);
        fireEvent.click(
          await screen.findByRole("button", {
            name: /Mở thanh toán SePay VietQR/i,
          }),
        );
        await screen.findByRole("button", { name: /Chuyển tới cổng SePay/i });

        fireEvent.click(
          screen.getByRole("button", { name: /Tạo lại phiên SePay VietQR/i }),
        );

        if (statusCode === 401) {
          const loginLink = await screen.findByRole("link", {
            name: /Đi tới trang đăng nhập/i,
          });
          expect(loginLink.getAttribute("href")).toContain(
            encodeURIComponent("/orders/res_4b_01"),
          );
        } else {
          expect(
            await screen.findByText(/Không có quyền truy cập đơn đặt vé/i),
          ).toBeInTheDocument();
        }
        expect(document.querySelectorAll("form[action]").length).toBe(0);
        expect(document.querySelectorAll(".ue-copy-row").length).toBe(0);
        expect(
          screen.queryByRole("button", { name: /Tạo lại phiên/i }),
        ).toBeNull();
      }
    });

    it("accepts legal PENDING_COMMIT_EVIDENCE (HOLDING) -> EXPIRED sweep and exits loading after GET 500 -> Retry -> EXPIRED", async () => {
      const pending = makeOrder({
        status: "PENDING_COMMIT_EVIDENCE",
        persistedStatus: "HOLDING",
        isPendingCommitEvidence: true,
        hasOpenPaymentException: true,
        canCheckout: false,
        remainingSeconds: 0,
      });
      const expired = makeOrder({
        status: "EXPIRED",
        persistedStatus: "EXPIRED",
        isPendingCommitEvidence: false,
        hasOpenPaymentException: true,
        hasAllocation: false,
        canCheckout: false,
        remainingSeconds: 0,
      });

      const fetchMock = vi
        .fn()
        .mockResolvedValueOnce(jsonResponse(pending))
        .mockResolvedValueOnce(jsonResponse(expired))
        .mockResolvedValueOnce(jsonResponse({ message: "Server 500" }, 500))
        .mockResolvedValueOnce(jsonResponse(expired));
      vi.stubGlobal("fetch", fetchMock);

      render(<OrderCheckoutView reservationId="res_4b_01" returnHint={null} />);
      expect(
        await screen.findByText("Chờ đối soát thanh toán (BR-20)"),
      ).toBeInTheDocument();

      // 1) Sweep transition PENDING_COMMIT_EVIDENCE (HOLDING) -> EXPIRED
      fireEvent.click(
        screen.getByRole("button", { name: /Kiểm tra trạng thái từ máy chủ/i }),
      );
      expect(await screen.findByText("Đã hết hạn giữ chỗ")).toBeInTheDocument();
      // Open payment exception alert remains visible separately
      expect(
        screen.getByText(/Đơn này đang có khoản thanh toán cần đối soát/i),
      ).toBeInTheDocument();

      // 2) GET 500 -> Retry -> EXPIRED must exit loading cleanly
      fireEvent.click(
        screen.getByRole("button", { name: /Kiểm tra trạng thái từ máy chủ/i }),
      );
      expect(
        await screen.findByText("Chưa đọc được trạng thái đơn"),
      ).toBeInTheDocument();
      fireEvent.click(screen.getByRole("button", { name: "Thử lại" }));
      expect(await screen.findByText("Đã hết hạn giữ chỗ")).toBeInTheDocument();
      expect(
        screen.queryByText(/Đang tải trạng thái đơn giữ vé/i),
      ).toBeNull();
    });

    it("handles +60s fast client clock skew without premature expiration and -60s slow clock without extending deadline", async () => {
      const clientNow = Date.parse("2026-12-20T15:50:00.000Z");
      let fakeNow = clientNow;
      vi.spyOn(Date, "now").mockImplementation(() => fakeNow);
      vi.spyOn(performance, "now").mockImplementation(() => fakeNow);

      // Client is 60s FASTER than server: serverNow = 15:49:00, expiresAt = 15:49:30 (30s left on server!)
      const fastClockOrder = makeOrder({
        serverNow: new Date(clientNow - 60_000).toISOString(),
        expiresAt: new Date(clientNow - 30_000).toISOString(),
        remainingSeconds: 30,
      });
      vi.stubGlobal(
        "fetch",
        vi.fn().mockResolvedValueOnce(jsonResponse(fastClockOrder)),
      );

      const { unmount } = render(
        <OrderCheckoutView reservationId="res_4b_01" returnHint={null} />,
      );
      expect(
        await screen.findByText("Đang giữ chỗ (chờ thanh toán)"),
      ).toBeInTheDocument();
      expect(screen.getByText(/Còn lại 00:30/)).toBeInTheDocument();
      expect(
        screen.getByRole("button", { name: /Mở thanh toán SePay VietQR/i }),
      ).toBeEnabled();
      unmount();

      // Client is 60s SLOWER than server: serverNow = 15:51:00, expiresAt = 15:51:30 (30s left)
      const slowClockOrder = makeOrder({
        serverNow: new Date(clientNow + 60_000).toISOString(),
        expiresAt: new Date(clientNow + 90_000).toISOString(),
        remainingSeconds: 30,
      });
      const expiredOrder = makeOrder({
        status: "EXPIRED",
        persistedStatus: "EXPIRED",
        remainingSeconds: 0,
        canCheckout: false,
      });
      vi.stubGlobal(
        "fetch",
        vi
          .fn()
          .mockResolvedValueOnce(jsonResponse(slowClockOrder))
          .mockResolvedValueOnce(jsonResponse(expiredOrder)),
      );

      render(<OrderCheckoutView reservationId="res_4b_01" returnHint={null} />);
      expect(await screen.findByText(/Còn lại 00:30/)).toBeInTheDocument();

      // Advance real elapsed time by 31s -> MUST expire (not wait 90s!)
      fakeNow += 31_000;
      fireEvent(window, new Event("focus"));
      expect(await screen.findByText("Đã hết hạn giữ chỗ")).toBeInTheDocument();
    });

    it("rejects malformed LIVE QR ('000201') and unsafe/invalid checkoutUrl values", async () => {
      const orig = makeOrder();

      // 1) LIVE with qrPayload='000201' -> 0 QR image, valid hosted form preserved
      vi.stubGlobal(
        "fetch",
        vi
          .fn()
          .mockResolvedValueOnce(jsonResponse(orig))
          .mockResolvedValueOnce(
            jsonResponse(makeLiveCheckout(orig, { qrPayload: "000201" })),
          ),
      );
      const { unmount } = render(
        <OrderCheckoutView reservationId="res_4b_01" returnHint={null} />,
      );
      fireEvent.click(
        await screen.findByRole("button", { name: /Mở thanh toán SePay VietQR/i }),
      );
      await screen.findByRole("button", { name: /Chuyển tới cổng SePay/i });
      expect(screen.queryByAltText(/Mã QR thanh toán SePay/i)).toBeNull();
      unmount();

      // 2) LIVE with bad/blank/relative/javascript checkoutUrl -> 0 forms, error alert shown
      for (const badUrl of [
        "not a valid URL",
        "",
        "/orders/res_4b_01",
        "javascript:alert(1)",
        "http://evil.example/v1/checkout/init",
      ]) {
        cleanup();
        vi.stubGlobal(
          "fetch",
          vi
            .fn()
            .mockResolvedValueOnce(jsonResponse(orig))
            .mockResolvedValueOnce(
              jsonResponse(makeLiveCheckout(orig, { checkoutUrl: badUrl })),
            ),
        );
        render(<OrderCheckoutView reservationId="res_4b_01" returnHint={null} />);
        fireEvent.click(
          await screen.findByRole("button", {
            name: /Mở thanh toán SePay VietQR/i,
          }),
        );
        await screen.findByRole("alert");
        expect(document.querySelectorAll("form[action]").length).toBe(0);
        expect(
          screen.queryByRole("button", { name: /Chuyển tới cổng SePay/i }),
        ).toBeNull();
      }
    });
  });

  describe("D4: Scanner Return Target via SampleModeApiBlock", () => {
    it("preserves assigned and unassigned eventId query on SampleModeApiBlock link and strips invalid eventId", async () => {
      navigationState.fixtureMode = true;
      sessionStorage.setItem(sessionKey, JSON.stringify("usr_checker_evt"));

      for (const [search, expectedHref] of [
        ["eventId=evt_published_free", "/workspace/checker?eventId=evt_published_free"],
        ["eventId=evt_unassigned", "/workspace/checker?eventId=evt_unassigned"],
        ["eventId=../bad", "/workspace/checker"],
      ] as const) {
        cleanup();
        navigationState.pathname = "/scanner";
        navigationState.search = search;

        render(
          <UniEventProvider>
            <ManagementPageShell>
              <p>Scanner</p>
            </ManagementPageShell>
          </UniEventProvider>,
        );

        const link = await screen.findByRole("link", {
          name: /Mở màn hình dữ liệu mẫu tương ứng/i,
        });
        expect(link.getAttribute("href")).toBe(expectedHref);
      }
    });
  });

  describe("DISC-01 & UX-01: Shared Sales-Window Transitions & Reduced Motion", () => {
    it("updates PublicCatalogue and Fixture Catalogue state badges across salesStart and salesEnd", async () => {
      vi.useFakeTimers();
      const baseMs = Date.parse("2026-12-20T10:00:00.000Z");
      vi.setSystemTime(baseMs);

      const apiEvent = {
        id: "evt_win",
        title: "Sự kiện chuyển cửa sổ bán",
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
            eventId: "evt_win",
            name: "Tiêu chuẩn",
            priceVnd: 50_000,
            quantity: 20,
            perAccountLimit: 2,
            salesStart: new Date(baseMs + 2_000).toISOString(),
            salesEnd: new Date(baseMs + 5_000).toISOString(),
            availableCount: 7,
          },
        ],
      };

      vi.stubGlobal(
        "fetch",
        vi.fn().mockResolvedValue(jsonResponse([apiEvent])),
      );

      const { unmount } = render(<PublicCatalogue />);
      await act(async () => {
        await Promise.resolve();
        await Promise.resolve();
      });
      expect(screen.getByText("Sắp mở bán")).toBeInTheDocument();

      await act(async () => {
        vi.advanceTimersByTime(2_500);
      });
      expect(screen.getByText("Đang mở bán")).toBeInTheDocument();

      await act(async () => {
        vi.advanceTimersByTime(3_000);
      });
      expect(screen.getByText("Đã đóng bán")).toBeInTheDocument();
      unmount();

      // Fixture Catalogue
      vi.setSystemTime(baseMs);
      navigationState.fixtureMode = true;
      const fix = createFixtures(baseMs);
      const paid = fix.events.find((e) => e.id === "evt_published_paid")!;
      for (const t of paid.tickets) {
        t.salesStart = new Date(baseMs + 2_000).toISOString();
        t.salesEnd = new Date(baseMs + 5_000).toISOString();
        t.allocated = 0;
      }
      sessionStorage.setItem(fixturesKey, JSON.stringify(fix));
      sessionStorage.setItem(sessionKey, JSON.stringify("usr_attendee"));

      render(
        <UniEventProvider>
          <Catalogue />
        </UniEventProvider>,
      );
      await act(async () => {
        await Promise.resolve();
        await Promise.resolve();
      });
      const paidCard = document.querySelector(
        'a[href="/events/evt_published_paid"] .ue-state-chip',
      )!;
      expect(paidCard.textContent).toBe("Sắp mở bán");

      await act(async () => {
        vi.advanceTimersByTime(2_500);
      });
      expect(paidCard.textContent).toBe("Đang mở bán");

      await act(async () => {
        vi.advanceTimersByTime(3_000);
      });
      expect(paidCard.textContent).toBe("Đã đóng bán");
    });

    it("updates PublicTicketTypes live across salesStart/salesEnd, blocks stale open confirmation at salesEnd, and respects reduced motion", async () => {
      vi.useFakeTimers();
      const baseMs = Date.parse("2026-12-20T10:00:00.000Z");
      vi.setSystemTime(baseMs);

      const scrollIntoViewSpy = vi.fn();
      Element.prototype.scrollIntoView = scrollIntoViewSpy;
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

      let postReservationCalls = 0;
      const payload = {
        serverTime: new Date(baseMs).toISOString(),
        event: {
          id: "evt_win",
          title: "Sự kiện mở bán trực tiếp",
          description: "Mô tả",
          eventStart: new Date(baseMs + 72 * 3600_000).toISOString(),
          eventEnd: new Date(baseMs + 74 * 3600_000).toISOString(),
          location: "Hội trường A",
          capacity: 100,
          poster: "/fixtures/poster-tech-festival.jpg",
          status: "PUBLISHED",
          club: { id: "c1", name: "CLB Công nghệ" },
        },
        ticketTypes: [
          {
            id: "tt_1",
            eventId: "evt_win",
            name: "Tiêu chuẩn",
            priceVnd: 50_000,
            quantity: 20,
            perAccountLimit: 2,
            salesStart: new Date(baseMs + 2_000).toISOString(),
            salesEnd: new Date(baseMs + 5_000).toISOString(),
            availableCount: 7,
            salesState: "UPCOMING" as const,
          },
        ],
      };

      vi.stubGlobal(
        "fetch",
        vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
          if (String(input) === "/api/reservations" && init?.method === "POST") {
            postReservationCalls += 1;
            return Promise.resolve(jsonResponse({}, 409));
          }
          return Promise.resolve(jsonResponse(payload));
        }),
      );

      render(<PublicTicketTypes eventId="evt_win" />);
      await act(async () => {
        await Promise.resolve();
        await Promise.resolve();
      });
      expect(screen.getByText("Sắp mở bán")).toBeInTheDocument();
      expect(screen.queryByRole("button", { name: /Giữ 1 vé/i })).toBeNull();

      // Advance past salesStart -> becomes ON_SALE
      await act(async () => {
        vi.advanceTimersByTime(2_500);
      });
      expect(screen.getByText("Đang mở bán")).toBeInTheDocument();
      const holdBtn = screen.getByRole("button", { name: /Giữ 1 vé Tiêu chuẩn/i });
      fireEvent.click(holdBtn);

      // Reduced motion scroll behavior must be 'auto', not 'smooth'
      expect(scrollIntoViewSpy).toHaveBeenCalledWith(
        expect.objectContaining({ behavior: "auto" }),
      );

      // Confirmation is open; now salesEnd passes!
      await act(async () => {
        vi.advanceTimersByTime(3_000);
      });
      expect(screen.getByText("Đã đóng bán")).toBeInTheDocument();
      expect(screen.queryByRole("button", { name: /Giữ 1 vé Tiêu chuẩn/i })).toBeNull();

      // Confirm button must be disabled or blocked so 0 stale POST /reservations fire
      const confirmBtn = screen.queryByRole("button", {
        name: /Xác nhận giữ 1 vé/i,
      }) as HTMLButtonElement | null;
      if (confirmBtn) {
        expect(confirmBtn.disabled).toBe(true);
        fireEvent.click(confirmBtn);
      }
      expect(postReservationCalls).toBe(0);
    });

    it("does not open fixture booking confirmation dialog for closed deep-link ticket", async () => {
      navigationState.fixtureMode = true;
      const fix = createFixtures();
      const closedEvent = fix.events.find(
        (e) => e.id === "evt_published_sales_closed",
      )!;
      sessionStorage.setItem(fixturesKey, JSON.stringify(fix));
      sessionStorage.setItem(sessionKey, JSON.stringify("usr_attendee"));

      render(
        <UniEventProvider>
          <EventTickets
            event={closedEvent}
            fixtures={fix}
            initialTicket="tt_sales_closed"
          />
        </UniEventProvider>,
      );

      await waitFor(() =>
        expect(screen.getByText("Đã đóng bán")).toBeInTheDocument(),
      );
      expect(
        screen.queryByRole("button", { name: /Giữ vé và mở VietQR/i }),
      ).toBeNull();
    });
  });

  describe("P3: Minor A11Y Improvements", () => {
    it("displays full selected sample account name alongside selector and restores accessible scroll-region names", async () => {
      navigationState.fixtureMode = true;
      navigationState.pathname = "/login";
      const fix = createFixtures();
      sessionStorage.setItem(fixturesKey, JSON.stringify(fix));
      vi.stubGlobal(
        "fetch",
        vi.fn().mockResolvedValue(new Response(null, { status: 401 })),
      );

      const { unmount } = render(
        <UniEventProvider>
          <LoginPage />
        </UniEventProvider>,
      );

      const select = await screen.findByLabelText("Tài khoản mẫu");
      fireEvent.change(select, { target: { value: "usr_organiser_approver_a" } });
      expect(
        screen.getByTestId("selected-sample-account-name"),
      ).toHaveTextContent("Người tổ chức kiêm người duyệt");
      unmount();

      // ProposalDetail & ReviewDetail ticket table scroll regions have accessible names
      const detailPayload = {
        id: "evt_1",
        title: "Sự kiện P3",
        description: "Mô tả",
        eventStart: "2026-12-25T09:00:00.000Z",
        eventEnd: "2026-12-25T11:00:00.000Z",
        location: "Hội trường A",
        capacity: 100,
        poster: "/fixtures/poster-tech-festival.jpg",
        status: "SUBMITTED",
        clubId: "c1",
        club: { id: "c1", code: "C1", name: "CLB A", status: "ACTIVE" },
        approvalUnitId: "u1",
        approvalUnit: { id: "u1", code: "U1", name: "Đơn vị A", status: "ACTIVE" },
        createdById: "u_org",
        createdBy: { id: "u_org", code: "ORG", displayName: "Org A" },
        createdAt: "2026-12-20T09:00:00.000Z",
        ticketTypes: [
          {
            id: "tt1",
            eventId: "evt_1",
            name: "Tiêu chuẩn",
            priceVnd: 50_000,
            quantity: 50,
            perAccountLimit: 2,
            salesStart: "2026-12-21T09:00:00.000Z",
            salesEnd: "2026-12-24T09:00:00.000Z",
            availableCount: 50,
          },
        ],
        reviewRounds: [],
        currentPendingRound: null,
        canDecide: false,
      };

      vi.stubGlobal(
        "fetch",
        vi.fn().mockImplementation(() => Promise.resolve(jsonResponse(detailPayload))),
      );
      const { unmount: unmountProp } = render(<ProposalDetail eventId="evt_1" />);
      await screen.findByText("Sự kiện P3");
      const propWrap = document.querySelector(".table-wrap") as HTMLElement;
      expect(propWrap.getAttribute("role")).toBe("region");
      expect(propWrap.getAttribute("aria-label")).toBeTruthy();
      unmountProp();

      render(<ReviewDetail eventId="evt_1" />);
      await screen.findByText("Sự kiện P3");
      const revWrap = document.querySelector(".table-wrap") as HTMLElement;
      expect(revWrap.getAttribute("role")).toBe("region");
      expect(revWrap.getAttribute("aria-label")).toBeTruthy();
    });
  });
});


describe("Final PAY-01 regression protection", () => {
// Append these tests within stage4b-invariant-regression.test.tsx's PAY-01 describe.
// They reuse its existing helpers and mocks. No existing assertion should change.

it.each([-60_000, 60_000])("ignores a %i ms client wall-clock correction while elapsed time controls payment expiry", async (correction) => {
  const base = Date.parse("2026-12-20T00:00:00.000Z");
  let wallNow = base;
  let elapsedNow = 0;
  vi.spyOn(Date, "now").mockImplementation(() => wallNow);
  vi.spyOn(performance, "now").mockImplementation(() => elapsedNow);
  const orig = makeOrder({ remainingSeconds: 30 });
  vi.stubGlobal("fetch", vi.fn().mockImplementation(() => Promise.resolve(jsonResponse(orig))));
  render(<OrderCheckoutView reservationId="res_4b_01" returnHint={null} />);
  await screen.findByText("Còn lại 00:30");
  wallNow += correction;
  fireEvent(window, new Event("focus"));
  expect(screen.getByText("Còn lại 00:30")).toBeInTheDocument();
  expect(screen.getByRole("button", { name: /Mở thanh toán SePay VietQR/i })).toBeEnabled();
  // Foreground re-entry catches elapsed time even if background throttled callbacks.
  elapsedNow += 31_000;
  fireEvent(window, new Event("focus"));
  await waitFor(() => expect(screen.getByText("Đã hết hạn giữ chỗ")).toBeInTheDocument());
  expect(screen.queryByRole("button", { name: /Mở thanh toán SePay VietQR/i })).toBeNull();
});

it("never increases a locked deadline after a delayed GET followed by a faster GET", async () => {
  const base = Date.parse("2026-12-20T00:00:00.000Z");
  let now = base;
  vi.spyOn(Date, "now").mockImplementation(() => now);
  vi.spyOn(performance, "now").mockImplementation(() => now - base);
  const orig = makeOrder({
    remainingSeconds: 600,
    serverNow: new Date(base).toISOString(),
    expiresAt: new Date(base + 600_000).toISOString(),
  });
  const held = createDeferred<Response>();
  vi.stubGlobal("fetch", vi.fn()
    .mockResolvedValueOnce(jsonResponse(orig))
    .mockImplementationOnce(() => held.promise)
    .mockResolvedValueOnce(jsonResponse({
      ...orig,
      serverNow: new Date(base + 21_000).toISOString(),
      remainingSeconds: 579,
    })));
  render(<OrderCheckoutView reservationId="res_4b_01" returnHint={null} />);
  await screen.findByText("Còn lại 10:00");
  now = base + 10_000;
  fireEvent.click(screen.getByRole("button", { name: /Kiểm tra trạng thái từ máy chủ/i }));
  now = base + 20_000;
  await act(async () => {
    held.resolve(jsonResponse({ ...orig, serverNow: new Date(now).toISOString(), remainingSeconds: 580 }));
  });
  expect(screen.getByText("Còn lại 09:30")).toBeInTheDocument();
  now = base + 21_000;
  fireEvent.click(screen.getByRole("button", { name: /Kiểm tra trạng thái từ máy chủ/i }));
  await waitFor(() => expect(screen.getByText("Còn lại 09:29")).toBeInTheDocument());
});

it("removes the old reservation's private details and ticket QR while the next reservation is unverified", async () => {
  const issued = makeOrder({
    status: "ISSUED", persistedStatus: "ISSUED", remainingSeconds: 0,
    canCheckout: false, ticket: { id: "ticket_a", qrToken: "SYNTHETIC-TOKEN-A", issuedAt: new Date().toISOString() },
    event: { ...makeOrder().event, title: "Private reservation A" },
  });
  const heldB = createDeferred<Response>();
  vi.stubGlobal("fetch", vi.fn()
    .mockResolvedValueOnce(jsonResponse(issued))
    .mockImplementationOnce(() => heldB.promise));
  const { rerender } = render(<OrderCheckoutView reservationId="res_4b_01" returnHint={null} />);
  await screen.findByText("Private reservation A");
  expect(screen.getByAltText("Mã QR vé ticket_a")).toBeInTheDocument();
  rerender(<OrderCheckoutView reservationId="res_b" returnHint={null} />);
  expect(screen.queryByText("Private reservation A")).toBeNull();
  expect(screen.queryByAltText("Mã QR vé ticket_a")).toBeNull();
  expect(screen.getByText(/Đang tải trạng thái đơn giữ vé/i)).toBeInTheDocument();
});

it("revokes payment actions when the verified owner probe degrades and sends no checkout mutation", async () => {
  navigationState.fixtureMode = false;
  navigationState.pathname = "/orders/res_4b_01";
  let authGet = 0;
  let postCount = 0;
  const orig = makeOrder();
  vi.stubGlobal("fetch", vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    if (url === "/api/auth/me") {
      authGet += 1;
      return Promise.resolve(authGet === 1
        ? jsonResponse({ id: "realA", displayName: "Attendee A", roles: [{ role: "ATTENDEE", scopeType: "GLOBAL", scopeId: null }] })
        : jsonResponse({ message: "Synthetic probe failure" }, 500));
    }
    if (url.endsWith("/checkout") && init?.method === "POST") {
      postCount += 1;
      return Promise.resolve(jsonResponse(makeLiveCheckout(orig)));
    }
    return Promise.resolve(jsonResponse(orig));
  }));
  const tree = () => <UniEventProvider><ApiRouteGuard requireSession><OrderCheckoutView reservationId="res_4b_01" returnHint={null} /></ApiRouteGuard></UniEventProvider>;
  const { rerender } = render(tree());
  fireEvent.click(await screen.findByRole("button", { name: /Mở thanh toán SePay VietQR/i }));
  await screen.findByRole("button", { name: /Chuyển tới cổng SePay/i });
  expect(postCount).toBe(1);
  navigationState.pathname = "/orders/res_4b_01?probe=2";
  rerender(tree());
  await waitFor(() => expect(authGet).toBe(2));
  await act(async () => { await Promise.resolve(); });
  // Assert actual mutation count even if the button was erroneously retained.
  const prepare = screen.queryByRole("button", { name: /Tạo lại phiên SePay VietQR/i });
  if (prepare) fireEvent.click(prepare);
  await act(async () => { await Promise.resolve(); });
  expect(postCount).toBe(1);
  expect(document.querySelectorAll("form[action]").length).toBe(0);
  expect(screen.queryByRole("button", { name: /Mở thanh toán|Tạo lại phiên SePay/i })).toBeNull();
});

});


describe("Final out-of-order payment refusal", () => {
it.each([409, 401, 403])("revokes payment on POST %i even when a newer-started GET returned HOLDING first", async (statusCode) => {
  const orig = makeOrder();
  const heldPost = createDeferred<Response>();
  const heldReconciliation = createDeferred<Response>();
  let posts = 0;
  let gets = 0;
  vi.stubGlobal("fetch", vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
    if (String(input).endsWith("/checkout") && init?.method === "POST") {
      posts += 1;
      return posts === 1 ? Promise.resolve(jsonResponse(makeLiveCheckout(orig))) : heldPost.promise;
    }
    gets += 1;
    return gets <= 2 ? Promise.resolve(jsonResponse(orig)) : heldReconciliation.promise;
  }));
  render(<OrderCheckoutView reservationId="res_4b_01" returnHint={null} />);
  fireEvent.click(await screen.findByRole("button", { name: /Mở thanh toán SePay VietQR/i }));
  await screen.findByRole("button", { name: /Chuyển tới cổng SePay/i });
  fireEvent.click(screen.getByRole("button", { name: /Tạo lại phiên SePay VietQR/i }));
  fireEvent.click(screen.getByRole("button", { name: /Kiểm tra trạng thái từ máy chủ/i }));
  await waitFor(() => expect(gets).toBe(2));
  await screen.findByText("Đã cập nhật trạng thái chính thức từ máy chủ.");
  await act(async () => {
    heldPost.resolve(jsonResponse({ message: "Synthetic server refusal" }, statusCode));
  });
  expect(document.querySelectorAll("form[action]").length).toBe(0);
  expect(document.querySelectorAll(".ue-copy-row").length).toBe(0);
  expect(screen.queryByRole("button", { name: /Chuyển tới cổng SePay/i })).toBeNull();
  expect(screen.queryByText(/Đã khởi tạo phiên SePay VietQR/i)).toBeNull();
});


});
