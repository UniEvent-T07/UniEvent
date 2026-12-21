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
import QrScannerClient from "../scanner/qr-scanner-client";
import PublicTicketTypes from "../events/[eventId]/tickets/public-ticket-types";
import PaymentExceptionDetailView from "../../components/payments/payment-exception-detail";
import MyTicketsList from "../../components/payments/my-tickets-list";
import AdministratorRolesManager from "../../components/roles/admin-roles-manager";
import EventCheckersManager from "../../components/roles/event-checkers-manager";
import ProposalForm from "../../components/proposals/proposal-form";
import { translateEventStatus } from "../../lib/ticket-types-api";
import { authReturnTarget } from "./auth-links";
import { createFixtures } from "./fixtures";
import { LoginPage } from "./public";
import { Workspace } from "./workspace";
import {
  AccountPage,
  ApiRouteGuard,
  ManagementPageShell,
  PublicHeader,
  UniEventProvider,
} from "./shell";

const navState = vi.hoisted(() => ({
  pathname: "/",
  search: "",
  replace: vi.fn(),
  push: vi.fn(),
}));

vi.mock("next/navigation", () => ({
  usePathname: () => navState.pathname,
  useRouter: () => ({ replace: navState.replace, push: navState.push }),
  useSearchParams: () => new URLSearchParams(navState.search),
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

function makeOrder(overrides: Record<string, unknown> = {}) {
  const now = Date.now();
  const sec =
    typeof overrides.remainingSeconds === "number"
      ? overrides.remainingSeconds
      : 300;
  return {
    id: "res_cm_01",
    attendeeId: "usr_attendee",
    ticketTypeId: "tt_std",
    requestCode: "req_cm_01",
    status: "HOLDING",
    persistedStatus: "HOLDING",
    priceVnd: 80_000,
    invoiceCode: "UE-CM-INV-01",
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
      id: "evt_published_paid",
      title: "Hội thảo AI Campus",
      eventStart: new Date(now + 72 * 3600_000).toISOString(),
      eventEnd: new Date(now + 74 * 3600_000).toISOString(),
      location: "Hội trường I",
      clubName: "CLB Công nghệ",
    },
    ticketType: {
      id: "tt_std",
      name: "Vé tiêu chuẩn",
      priceVnd: 80_000,
      salesStart: new Date(now - 3600_000).toISOString(),
      salesEnd: new Date(now + 3600_000).toISOString(),
    },
    ticket: null,
    ...overrides,
  };
}

function makeLiveCheckout(order: ReturnType<typeof makeOrder>) {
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
        merchant: "M_TEST",
        operation: "PURCHASE",
        payment_method: "BANK_TRANSFER",
        order_amount: String(order.priceVnd),
        currency: "VND",
        order_invoice_number: String(order.invoiceCode),
        signature: "sig_valid_hmac",
      },
      returnUrls: {},
      preparedAt: new Date().toISOString(),
    },
  };
}

beforeEach(() => {
  window.name = "";
  navState.pathname = "/";
  navState.search = "";
  navState.replace.mockReset();
  navState.push.mockReset();
  sessionStorage.clear();
  Object.defineProperty(HTMLDialogElement.prototype, "showModal", {
    configurable: true,
    value: vi.fn(function (this: HTMLDialogElement) {
      this.setAttribute("open", "");
    }),
  });
  Object.defineProperty(HTMLDialogElement.prototype, "close", {
    configurable: true,
    value: vi.fn(function (this: HTMLDialogElement) {
      this.removeAttribute("open");
    }),
  });
});

afterEach(() => {
  window.name = "";
  cleanup();
  sessionStorage.clear();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("Cross-Model Final Audit Regression Suite (CM-01 .. CM-14)", () => {
  it("CM-01a (PAY-01): never restores revoked checkout when reconciliation GET after POST 409 returns stale payable HOLDING", async () => {
    const holding = makeOrder();
    let postCount = 0;

    vi.stubGlobal(
      "fetch",
      vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        if (url.endsWith("/checkout") && init?.method === "POST") {
          postCount += 1;
          if (postCount === 1) {
            return Promise.resolve(jsonResponse(makeLiveCheckout(holding)));
          }
          return Promise.resolve(
            jsonResponse(
              {
                code: "RESERVATION_NOT_PAYABLE",
                message: "Đơn không còn đủ điều kiện thanh toán.",
              },
              409,
            ),
          );
        }
        // Stale read replica still returns payable HOLDING
        return Promise.resolve(jsonResponse(holding));
      }),
    );

    render(<OrderCheckoutView reservationId="res_cm_01" returnHint={null} />);
    fireEvent.click(
      await screen.findByRole("button", { name: /Mở thanh toán SePay VietQR/i }),
    );
    await screen.findByRole("button", { name: /Chuyển tới cổng SePay/i });

    fireEvent.click(
      screen.getByRole("button", { name: /Tạo lại phiên SePay VietQR/i }),
    );

    await waitFor(() =>
      expect(
        screen.getByText("Phiên thanh toán đã thu hồi"),
      ).toBeInTheDocument(),
    );
    expect(document.querySelectorAll("form[action]").length).toBe(0);
    expect(
      screen.queryByRole("button", { name: /Mở thanh toán|Tạo lại phiên/i }),
    ).toBeNull();
  });

  it("CM-01b (PAY-01): pre-refusal overlapping GET never overwrites POST 403 forbidden or revives POST 409 revoked checkout", async () => {
    const holding = makeOrder();
    const pendingPost = createDeferred<Response>();
    const overlappingGet = createDeferred<Response>();
    let postCount = 0;
    let getCount = 0;

    vi.stubGlobal(
      "fetch",
      vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        if (url.endsWith("/checkout") && init?.method === "POST") {
          postCount += 1;
          if (postCount === 1) {
            return Promise.resolve(jsonResponse(makeLiveCheckout(holding)));
          }
          return pendingPost.promise;
        }
        getCount += 1;
        if (getCount === 1) return Promise.resolve(jsonResponse(holding));
        return overlappingGet.promise;
      }),
    );

    render(<OrderCheckoutView reservationId="res_cm_01" returnHint={null} />);
    fireEvent.click(
      await screen.findByRole("button", { name: /Mở thanh toán SePay VietQR/i }),
    );
    await screen.findByRole("button", { name: /Chuyển tới cổng SePay/i });

    // Start POST #2 (seq=2), then start manual refresh GET (seq=3) while POST #2 is in flight
    fireEvent.click(
      screen.getByRole("button", { name: /Tạo lại phiên SePay VietQR/i }),
    );
    fireEvent.click(
      screen.getByRole("button", { name: /Kiểm tra trạng thái từ máy chủ/i }),
    );

    // POST #2 rejects with 403 first
    await act(async () => {
      pendingPost.resolve(
        jsonResponse({ message: "Forbidden" }, 403),
      );
      await Promise.resolve();
    });
    expect(
      await screen.findByText(/Không có quyền truy cập đơn đặt vé/i),
    ).toBeInTheDocument();

    // Now older overlapping GET (seq=3) resolves with stale 200 HOLDING
    await act(async () => {
      overlappingGet.resolve(jsonResponse(holding));
      await Promise.resolve();
    });

    expect(
      screen.getByText(/Không có quyền truy cập đơn đặt vé/i),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: /Mở thanh toán|Tạo lại phiên/i }),
    ).toBeNull();
  });

  it("CM-02a (REG-01): blocks sensitive admin/exception mutations while degraded, and exposes retry recovery in ApiRouteGuard", async () => {
    navState.pathname = "/orders/res_cm_01";
    const holding = makeOrder();
    let authCalls = 0;

    vi.stubGlobal(
      "fetch",
      vi.fn((input: RequestInfo | URL) => {
        const url = String(input);
        if (url === "/api/auth/me") {
          authCalls += 1;
          if (authCalls === 1) {
            return Promise.resolve(
              jsonResponse({
                id: "usr_attendee",
                displayName: "Attendee A",
                roles: [{ role: "ATTENDEE", scopeType: null, scopeId: null }],
              }),
            );
          }
          if (authCalls === 2) {
            return Promise.resolve(new Response(null, { status: 500 }));
          }
          return Promise.resolve(
            jsonResponse({
              id: "usr_attendee",
              displayName: "Attendee A",
              roles: [{ role: "ATTENDEE", scopeType: null, scopeId: null }],
            }),
          );
        }
        if (url.includes("/api/reservations/res_cm_01")) {
          return Promise.resolve(jsonResponse(holding));
        }
        return Promise.resolve(jsonResponse({}, 404));
      }),
    );

    const { rerender } = render(
      <UniEventProvider>
        <ApiRouteGuard requireSession>
          <OrderCheckoutView reservationId="res_cm_01" returnHint={null} />
        </ApiRouteGuard>
      </UniEventProvider>,
    );

    await screen.findByRole("button", { name: /Mở thanh toán SePay VietQR/i });

    // Simulate navigation / re-probe returning 500 -> degraded
    navState.pathname = "/orders/res_cm_01?return=cancel";
    rerender(
      <UniEventProvider>
        <ApiRouteGuard requireSession>
          <OrderCheckoutView reservationId="res_cm_01" returnHint="cancel" />
        </ApiRouteGuard>
      </UniEventProvider>,
    );

    // Checkout CTA is revoked while degraded AND ApiRouteGuard provides a retrySession button to recover!
    const retryAuthBtn = await screen.findByRole("button", {
      name: /Thử lại|Xác minh lại phiên/i,
    });
    expect(
      screen.queryByRole("button", { name: /Mở thanh toán SePay VietQR/i }),
    ).toBeNull();

    fireEvent.click(retryAuthBtn);
    expect(
      await screen.findByRole("button", { name: /Mở thanh toán SePay VietQR/i }),
    ).toBeInTheDocument();
  });

  it("CM-02b (REG-01): PaymentExceptionDetailView blocks mutations while degraded and revokes shared session boundary on POST 401", async () => {
    navState.pathname = "/payment-exceptions/pex_1";
    let authCalls = 0;
    let retryPostCalls = 0;
    let retryPostStatus = 401;

    const exceptionDetail = {
      id: "pex_1",
      kind: "ISSUANCE_FAILURE",
      status: "OPEN",
      reservationId: "res_1",
      receiptId: "rcpt_1",
      ticketId: null,
      invoiceCode: "INV-PEX-1",
      amountVnd: 100_000,
      reason: "TX-B error",
      resolutionNote: null,
      createdAt: new Date().toISOString(),
      resolvedAt: null,
      evidence: null,
      canRetryIssuance: true,
      canResendEmail: false,
      canRecordExternalRefund: true,
      hasIssuedTicket: false,
      externalRefund: null,
      policyReviews: [],
      auditEntries: [],
      reservation: {
        id: "res_1",
        status: "CONFIRMED",
        priceVnd: 100_000,
        invoiceCode: "INV-PEX-1",
        allocationRetained: true,
        attendee: {
          id: "usr_att",
          code: "usr_att",
          displayName: "Sinh viên PII",
          email: "pii@student.hcmus.edu.vn",
        },
        event: { id: "evt_1", title: "Sự kiện Mật" },
        ticketType: { id: "tt_1", name: "Vé VIP" },
      },
      receipt: {
        id: "rcpt_1",
        providerReference: "SEPAY-REF-1",
        invoiceCode: "INV-PEX-1",
        amountVnd: 100_000,
        currency: "VND",
        receivedAt: new Date(Date.now() - 120_000).toISOString(),
        reconciliationStatus: "MATCHED",
        isConfirmingReceipt: true,
        evidence: null,
      },
    };

    vi.stubGlobal(
      "fetch",
      vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        if (url === "/api/auth/me") {
          authCalls += 1;
          if (authCalls === 2) {
            return Promise.resolve(new Response(null, { status: 500 }));
          }
          return Promise.resolve(
            jsonResponse({
              id: "usr_admin",
              displayName: "Admin T07",
              roles: [{ role: "ADMINISTRATOR", scopeType: null, scopeId: null }],
            }),
          );
        }
        if (url === "/api/payment-exceptions/pex_1" && !init?.method) {
          return Promise.resolve(jsonResponse(exceptionDetail));
        }
        if (url.endsWith("/retry-issuance") && init?.method === "POST") {
          retryPostCalls += 1;
          return Promise.resolve(
            jsonResponse({ message: "Unauthorized" }, retryPostStatus),
          );
        }
        return Promise.resolve(jsonResponse({}, 404));
      }),
    );

    const { rerender } = render(
      <UniEventProvider>
        <PublicHeader />
        <ManagementPageShell>
          <PaymentExceptionDetailView exceptionId="pex_1" />
        </ManagementPageShell>
      </UniEventProvider>,
    );

    await screen.findByText(/INV-PEX-1/i);

    // Degrade session (A -> 500)
    navState.pathname = "/payment-exceptions/pex_1?tab=1";
    rerender(
      <UniEventProvider>
        <PublicHeader />
        <ManagementPageShell>
          <PaymentExceptionDetailView exceptionId="pex_1" />
        </ManagementPageShell>
      </UniEventProvider>,
    );
    await screen.findByText(/Tạm thời không xác minh lại được phiên máy chủ/i);

    // Retry issuance button must be disabled/blocked while degraded
    const retryBtn = screen.getByRole("button", { name: /Thử phát lại vé/i });
    expect(retryBtn).toBeDisabled();
    fireEvent.click(retryBtn);
    expect(retryPostCalls).toBe(0);

    // Recover session (500 -> A)
    fireEvent.click(screen.getByRole("button", { name: /^Thử lại$/i }));
    await waitFor(() =>
      expect(
        screen.queryByText(/Tạm thời không xác minh lại được phiên máy chủ/i),
      ).toBeNull(),
    );

    // Now trigger retry issuance and receive 401 -> must clear confidential record and expire shared shell!
    retryPostStatus = 401;
    fireEvent.click(screen.getByRole("button", { name: /Thử phát lại vé/i }));
    const confirmBtn = await screen.findByRole("button", {
      name: /^Xác nhận$/i,
      hidden: true,
    });
    fireEvent.click(confirmBtn);

    await waitFor(() =>
      expect(screen.queryByText(/INV-PEX-1/i)).toBeNull(),
    );
    expect(
      screen.getByText(/Phiên đăng nhập đã hết hạn/i),
    ).toBeInTheDocument();
  });

  it("CM-03 (SCAN-01 Camera Lifecycle & 401 Session Revocation): QrScannerClient discards late camera QR decode after camera turn-off and revokes shared session + stops camera on POST 401", async () => {
    let scanPosts = 0;
    const stopTrack = vi.fn();
    Object.defineProperty(navigator, "mediaDevices", {
      configurable: true,
      value: {
        getUserMedia: vi.fn().mockResolvedValue({
          getTracks: () => [{ stop: stopTrack }],
        }),
      },
    });
    vi.spyOn(HTMLMediaElement.prototype, "play").mockResolvedValue(undefined);

    const detectDeferred = createDeferred<Array<{ rawValue: string }>>();
    (
      window as Window & {
        BarcodeDetector?: unknown;
      }
    ).BarcodeDetector = class {
      detect() {
        return detectDeferred.promise;
      }
    };

    navState.pathname = "/scanner";
    vi.stubGlobal(
      "fetch",
      vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        if (url === "/api/auth/me") {
          return Promise.resolve(
            jsonResponse({
              id: "usr_checker_1",
              displayName: "Checker T07",
              roles: [
                {
                  role: "CHECKER",
                  scopeType: "EVENT",
                  scopeId: "evt_published_paid",
                },
              ],
            }),
          );
        }
        if (url === "/api/attendance/events") {
          return Promise.resolve(
            jsonResponse({
              serverNow: new Date().toISOString(),
              events: [
                {
                  id: "evt_published_paid",
                  title: "Sự kiện Được Giao",
                  clubName: "CLB A",
                  status: "PUBLISHED",
                  eventStart: new Date().toISOString(),
                  eventEnd: new Date().toISOString(),
                  location: "Hội trường A",
                  counts: {
                    issuedTickets: 5,
                    checkedInTickets: 0,
                    checkedOutTickets: 0,
                  },
                },
              ],
            }),
          );
        }
        if (url.includes("/scan") && init?.method === "POST") {
          scanPosts += 1;
          return Promise.resolve(
            jsonResponse({ message: "Unauthorized" }, 401),
          );
        }
        return Promise.resolve(jsonResponse({}, 404));
      }),
    );

    render(
      <UniEventProvider>
        <PublicHeader />
        <ApiRouteGuard requireSession>
          <QrScannerClient />
        </ApiRouteGuard>
      </UniEventProvider>,
    );

    await screen.findByText(/Sự kiện Được Giao/);
    const videoEl = screen.getByLabelText(
      "Khung hình camera quét mã QR",
    ) as HTMLVideoElement;
    Object.defineProperty(videoEl, "readyState", {
      configurable: true,
      value: 2,
    });
    Object.defineProperty(videoEl, "videoWidth", {
      configurable: true,
      value: 1280,
    });
    Object.defineProperty(videoEl, "videoHeight", {
      configurable: true,
      value: 720,
    });

    // Open camera, start frame decode, then turn camera OFF before BarcodeDetector resolves
    fireEvent.click(screen.getByRole("button", { name: /Mở camera/i }));
    const readFrameBtn = await screen.findByRole("button", {
      name: /Đọc QR từ camera/i,
    });
    fireEvent.click(readFrameBtn);
    fireEvent.click(screen.getByRole("button", { name: /Tắt camera/i }));

    await act(async () => {
      detectDeferred.resolve([
        { rawValue: "UE1.tkt_issued_unchecked.evt_published_paid.sig" },
      ]);
      await Promise.resolve();
    });

    // Stale frame resolved after camera was turned off MUST NOT post /scan!
    expect(scanPosts).toBe(0);
    expect(stopTrack).toHaveBeenCalled();

    // Now submit manual scan that receives 401 -> must expire shared UniEventProvider session!
    delete (window as Window & { BarcodeDetector?: unknown }).BarcodeDetector;
    const manualInput = screen.getByLabelText(/Nhập mã QR vé đã ký/i);
    fireEvent.change(manualInput, {
      target: { value: "UE1.tkt_issued_unchecked.evt_published_paid.sig" },
    });
    fireEvent.click(screen.getByRole("button", { name: /Xác thực mã QR/i }));

    await waitFor(() => expect(scanPosts).toBe(1));
    expect(
      await screen.findByText(/Phiên đăng nhập đã hết hạn/i),
    ).toBeInTheDocument();
  });

  it("CM-04 (ISO-01 Reverse Isolation): blocks real server session from rendering/writing /workspace/* sample views and keeps /me isolated from fixture storage", async () => {
    // Poison sessionStorage fixtures with a modified org name
    const poisoned = createFixtures();
    poisoned.organisations[0].name = "POISONED_FIXTURE_CLUB_NAME";
    sessionStorage.setItem(fixturesKey, JSON.stringify(poisoned));

    navState.pathname = "/workspace/my-tickets";
    vi.stubGlobal(
      "fetch",
      vi.fn((input: RequestInfo | URL) => {
        if (String(input) === "/api/auth/me") {
          return Promise.resolve(
            jsonResponse({
              id: "usr_real_1",
              displayName: "Sinh viên Thật",
              roles: [
                { role: "ATTENDEE", scopeType: null, scopeId: null },
                {
                  role: "ORGANISER",
                  scopeType: "CLUB",
                  scopeId: poisoned.organisations[0].id,
                },
              ],
            }),
          );
        }
        return Promise.resolve(jsonResponse({}, 404));
      }),
    );

    const { unmount } = render(
      <UniEventProvider>
        <Workspace path={["my-tickets"]} />
      </UniEventProvider>,
    );

    const block = await screen.findByTestId("server-mode-fixture-block");
    expect(block).toBeInTheDocument();
    expect(screen.queryByText(/UE-DEMO-101/i)).toBeNull();
    const realLink = screen.getByRole("link", {
      name: /Mở màn hình chính thức tương ứng/i,
    });
    expect(realLink.getAttribute("href")).toBe("/my-tickets");
    unmount();

    // Also check /me does NOT display POISONED_FIXTURE_CLUB_NAME for a real server session
    navState.pathname = "/me";
    render(
      <UniEventProvider>
        <AccountPage />
      </UniEventProvider>,
    );
    await screen.findByRole("heading", { name: "Sinh viên Thật" });
    expect(screen.queryByText(/POISONED_FIXTURE_CLUB_NAME/)).toBeNull();
  });

  it("CM-05 (Redirect Security & Storage-Denied Microsoft Login): rejects dot-segment/encoded/control-char return targets and allows Microsoft login when sessionStorage throws", async () => {
    expect(authReturnTarget("/workspace/../login")).toBeNull();
    expect(authReturnTarget("/workspace/../dev-login")).toBeNull();
    expect(authReturnTarget("/workspace/../api/events")).toBeNull();
    expect(authReturnTarget("/events/..")).toBeNull();
    expect(authReturnTarget("/events/%2e%2e")).toBeNull();
    expect(authReturnTarget("/proposals/evt_1%2f..%2fadmin")).toBeNull();
    expect(authReturnTarget("/scanner?eventId=evt_1\r\nSet-Cookie:x")).toBeNull();
    expect(authReturnTarget("/my-tickets/tkt_01")).toBe("/my-tickets/tkt_01");
    expect(authReturnTarget("/scanner?eventId=evt_published_paid")).toBe(
      "/scanner?eventId=evt_published_paid",
    );
    expect(
      authReturnTarget("/organiser/events/evt_published_paid/checkers?q=usr"),
    ).toBe("/organiser/events/evt_published_paid/checkers?q=usr");
    expect(authReturnTarget("/reviews/history?q=20%2F11")).toBe(
      "/reviews/history?q=20%2F11",
    );

    // Mock sessionStorage.setItem throwing SecurityError on /login
    navState.pathname = "/login";
    navState.search = "next=%2Fmy-tickets";
    const setItemSpy = vi
      .spyOn(Storage.prototype, "setItem")
      .mockImplementation(() => {
        throw new DOMException("Blocked", "SecurityError");
      });

    let microsoftPostCalled = false;
    vi.stubGlobal(
      "fetch",
      vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        if (url === "/api/auth/me") {
          return Promise.resolve(new Response(null, { status: 401 }));
        }
        if (url === "/api/auth/microsoft" && init?.method === "POST") {
          microsoftPostCalled = true;
          // Return 500 just to avoid triggering window.location.assign navigation in jsdom
          return Promise.resolve(new Response(null, { status: 500 }));
        }
        return Promise.resolve(jsonResponse({}, 404));
      }),
    );

    render(
      <UniEventProvider>
        <LoginPage />
      </UniEventProvider>,
    );

    const msBtn = await screen.findByRole("button", {
      name: /Đăng nhập bằng Microsoft/i,
    });
    fireEvent.click(msBtn);
    await waitFor(() => expect(microsoftPostCalled).toBe(true));
    setItemSpy.mockRestore();
  });

  it("CM-07 (F05/F06 Checkout Reachability): MyTicketsList links HOLDING orders to /orders/[id] and PublicTicketTypes keeps createdOrder when refresh GET fails", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn((input: RequestInfo | URL) => {
        if (String(input) === "/api/my-tickets") {
          return Promise.resolve(
            jsonResponse({
              tickets: [],
              pendingReservations: [
                {
                  id: "res_hold_99",
                  status: "HOLDING",
                  effectiveStatus: "HOLDING",
                  priceVnd: 50_000,
                  invoiceCode: "INV-99",
                  expiresAt: new Date(Date.now() + 600_000).toISOString(),
                  createdAt: new Date().toISOString(),
                  isRefundReleased: false,
                  hasReportedPayment: false,
                  event: {
                    id: "evt_1",
                    title: "Đêm nhạc Mùa Thu",
                    eventStart: new Date(Date.now() + 86400_000).toISOString(),
                    location: "Sân trường",
                  },
                  ticketType: { id: "tt_1", name: "Vé Cổng A" },
                },
              ],
            }),
          );
        }
        return Promise.resolve(jsonResponse({}, 404));
      }),
    );

    const { unmount } = render(<MyTicketsList />);
    const orderLink = await screen.findByRole("link", {
      name: /Tiếp tục thanh toán|Xem đơn/i,
    });
    expect(orderLink.getAttribute("href")).toBe("/orders/res_hold_99");
    unmount();

    // Defensive normalization when /api/my-tickets returns partial JSON omitting pendingReservations
    vi.stubGlobal(
      "fetch",
      vi.fn(() => Promise.resolve(jsonResponse({ tickets: [] }))),
    );
    const { unmount: unmountPartial } = render(<MyTicketsList />);
    expect(
      await screen.findByText(/Đơn chưa phát vé \(0\)/i),
    ).toBeInTheDocument();
    unmountPartial();

    // PublicTicketTypes keeps createdOrder link even if post-booking ticket-types refresh returns 500
    let publicGets = 0;
    const now = Date.now();
    vi.stubGlobal(
      "fetch",
      vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        if (url.includes("/api/events/evt_1/ticket-types")) {
          publicGets += 1;
          if (publicGets === 1) {
            return Promise.resolve(
              jsonResponse({
                serverTime: new Date(now).toISOString(),
                event: {
                  id: "evt_1",
                  title: "Đêm nhạc Mùa Thu",
                  description: "Mô tả",
                  eventStart: new Date(now + 86400_000).toISOString(),
                  eventEnd: new Date(now + 90000_000).toISOString(),
                  location: "Sân trường",
                  club: { id: "org_club_a", name: "CLB Âm nhạc" },
                },
                ticketTypes: [
                  {
                    id: "tt_1",
                    name: "Vé Cổng A",
                    priceVnd: 50_000,
                    quantity: 20,
                    availableCount: 10,
                    perAccountLimit: 1,
                    salesStart: new Date(now - 3600_000).toISOString(),
                    salesEnd: new Date(now + 3600_000).toISOString(),
                    salesState: "ON_SALE",
                  },
                ],
              }),
            );
          }
          return Promise.resolve(new Response(null, { status: 500 }));
        }
        if (url === "/api/reservations" && init?.method === "POST") {
          return Promise.resolve(
            jsonResponse(
              {
                reused: false,
                reservation: makeOrder({ id: "res_created_77" }),
              },
              201,
            ),
          );
        }
        return Promise.resolve(jsonResponse({}, 404));
      }),
    );

    render(<PublicTicketTypes eventId="evt_1" />);
    fireEvent.click(
      await screen.findByRole("button", { name: /Giữ 1 vé Vé Cổng A/i }),
    );
    fireEvent.click(
      await screen.findByRole("button", {
        name: /Xác nhận giữ 1 vé & mở thanh toán/i,
      }),
    );

    const checkoutLink = await screen.findByRole("link", {
      name: /Mở trang thanh toán SePay VietQR/i,
    });
    expect(checkoutLink.getAttribute("href")).toBe("/orders/res_created_77");
  });

  it("CM-09 (Focus Management): returns focus to row Revoke button on ConfirmModal cancel and keeps #checker-code mounted during search", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn((input: RequestInfo | URL) => {
        const url = String(input);
        if (url === "/api/admin/role-assignments") {
          return Promise.resolve(
            jsonResponse({
              users: [
                {
                  id: "u_1",
                  code: "u_1",
                  displayName: "Nguyễn Văn A",
                  email: "a@student.hcmus.edu.vn",
                  status: "ACTIVE",
                  emailVerified: true,
                },
              ],
              organisations: [
                {
                  id: "org_club_a",
                  code: "org_club_a",
                  name: "CLB A",
                  type: "CLUB",
                  status: "ACTIVE",
                },
              ],
              assignments: [
                {
                  id: "ra_1",
                  userId: "u_1",
                  role: "ORGANISER",
                  scopeType: "CLUB",
                  scopeId: "org_club_a",
                  scopeName: "CLB A",
                  scopeStatus: "ACTIVE",
                  user: {
                    id: "u_1",
                    code: "u_1",
                    displayName: "Nguyễn Văn A",
                    email: "a@student.hcmus.edu.vn",
                    status: "ACTIVE",
                  },
                },
              ],
            }),
          );
        }
        return Promise.resolve(jsonResponse({}, 404));
      }),
    );

    const { unmount } = render(<AdministratorRolesManager />);
    const revokeBtn = await screen.findByRole("button", {
      name: /Thu hồi Người tổ chức CLB A của Nguyễn Văn A/i,
    });
    revokeBtn.focus();
    fireEvent.click(revokeBtn);

    const cancelBtn = await screen.findByRole("button", {
      name: /^Hủy$/i,
      hidden: true,
    });
    fireEvent.click(cancelBtn);
    await waitFor(() => expect(document.activeElement).toBe(revokeBtn));
    unmount();

    // EventCheckersManager keeps #checker-code input mounted across lookup submit
    const delayedLookup = createDeferred<Response>();
    let checkerGets = 0;
    vi.stubGlobal(
      "fetch",
      vi.fn((input: RequestInfo | URL) => {
        if (String(input).startsWith("/api/organiser/events/evt_1/checkers")) {
          checkerGets += 1;
          if (checkerGets === 1) {
            return Promise.resolve(
              jsonResponse({
                event: {
                  id: "evt_1",
                  title: "Sự kiện A",
                  club: { id: "org_club_a", name: "CLB A", status: "ACTIVE" },
                },
                checkers: [],
                eligibleUsers: [],
              }),
            );
          }
          return delayedLookup.promise;
        }
        return Promise.resolve(jsonResponse({}, 404));
      }),
    );

    render(<EventCheckersManager eventId="evt_1" />);
    const codeInput = (await screen.findByLabelText(
      /Mã tài khoản/i,
    )) as HTMLInputElement;
    codeInput.focus();
    fireEvent.change(codeInput, { target: { value: "usr_checker_1" } });
    fireEvent.submit(codeInput.closest("form")!);

    // Input remains mounted and focused while lookup is in flight!
    expect(document.getElementById("checker-code")).toBe(codeInput);
    expect(document.activeElement).toBe(codeInput);

    await act(async () => {
      delayedLookup.resolve(
        jsonResponse({
          event: {
            id: "evt_1",
            title: "Sự kiện A",
            club: { id: "org_club_a", name: "CLB A", status: "ACTIVE" },
          },
          checkers: [],
          eligibleUsers: [
            {
              id: "usr_checker_1",
              code: "usr_checker_1",
              displayName: "Checker Một",
            },
          ],
        }),
      );
      await Promise.resolve();
    });
    expect(await screen.findByText(/Checker Một/)).toBeInTheDocument();
  });

  it("CM-11b (signOut vs in-flight 401 race): active signOut ignores concurrent reportUnauthorized 401 without redirecting to /login?expired=1", async () => {
    navState.pathname = "/me";
    const pendingLogout = createDeferred<Response>();

    vi.stubGlobal(
      "fetch",
      vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        if (url === "/api/auth/me") {
          return Promise.resolve(
            jsonResponse({
              id: "usr_attendee",
              displayName: "Người Dùng Đang Thoát",
              roles: [{ role: "ATTENDEE", scopeType: null, scopeId: null }],
            }),
          );
        }
        if (url === "/api/auth/logout" && init?.method === "POST") {
          return pendingLogout.promise;
        }
        if (url === "/api/my-tickets") {
          return Promise.resolve(new Response(null, { status: 401 }));
        }
        return Promise.resolve(jsonResponse({}, 404));
      }),
    );

    const { rerender } = render(
      <UniEventProvider>
        <AccountPage />
      </UniEventProvider>,
    );

    const logoutBtn = await screen.findByRole("button", { name: /Đăng xuất/i });
    fireEvent.click(logoutBtn);

    // While /api/auth/logout is still in flight, mount a sibling component that gets 401 and calls reportUnauthorized()
    rerender(
      <UniEventProvider>
        <AccountPage />
        <MyTicketsList />
      </UniEventProvider>,
    );
    await Promise.resolve();

    // Must NOT hijack active sign-out into /login?...&expired=1!
    expect(
      navState.replace.mock.calls.some(([arg]) =>
        String(arg).includes("expired=1"),
      ),
    ).toBe(false);

    await act(async () => {
      pendingLogout.resolve(new Response(null, { status: 204 }));
      await Promise.resolve();
    });
    expect(navState.replace).toHaveBeenCalledWith("/");
  });

  it("CM-10 (Demo Checker ID & F04 Status Label): displays session.id on /me for Demo sessions and translates CHANGES_REQUESTED to Vietnamese", async () => {
    expect(translateEventStatus("CHANGES_REQUESTED")).toBe("Cần chỉnh sửa");

    navState.pathname = "/me";
    vi.stubGlobal(
      "fetch",
      vi.fn((input: RequestInfo | URL) => {
        if (String(input) === "/api/auth/me") {
          return Promise.resolve(
            jsonResponse({
              id: "usr_demo_slot_4",
              displayName: "Demo Attendee 4",
              demo: true,
              demoRun: "run_demo_01",
              roles: [{ role: "ATTENDEE", scopeType: null, scopeId: null }],
            }),
          );
        }
        return Promise.resolve(jsonResponse({}, 404));
      }),
    );

    render(
      <UniEventProvider>
        <AccountPage />
      </UniEventProvider>,
    );

    await screen.findByRole("heading", { name: "Demo Attendee 4" });
    expect(screen.getByText("usr_demo_slot_4")).toBeInTheDocument();
  });

  it("CM-11 (Cold 500 -> B on /proposals/new): clears User A clubs and draft if cold 500 recovers as different Organiser B", async () => {
    navState.pathname = "/proposals/new";
    let authCalls = 0;
    let clubsCalls = 0;
    const secondAuth = createDeferred<Response>();

    vi.stubGlobal(
      "fetch",
      vi.fn((input: RequestInfo | URL) => {
        const url = String(input);
        if (url === "/api/auth/me") {
          authCalls += 1;
          if (authCalls === 1) {
            return Promise.resolve(new Response(null, { status: 500 }));
          }
          return secondAuth.promise;
        }
        if (url === "/api/proposals/clubs") {
          clubsCalls += 1;
          if (clubsCalls === 1) {
            return Promise.resolve(
              jsonResponse([
                {
                  id: "org_club_a",
                  code: "org_club_a",
                  name: "CLB Của User A",
                  status: "ACTIVE",
                  approvalUnitId: "org_unit_a",
                  approvalUnit: {
                    id: "org_unit_a",
                    code: "org_unit_a",
                    name: "Đơn vị A",
                    status: "ACTIVE",
                  },
                },
              ]),
            );
          }
          return Promise.resolve(
            jsonResponse([
              {
                id: "org_club_b",
                code: "org_club_b",
                name: "CLB Của User B",
                status: "ACTIVE",
                approvalUnitId: "org_unit_b",
                approvalUnit: {
                  id: "org_unit_b",
                  code: "org_unit_b",
                  name: "Đơn vị B",
                  status: "ACTIVE",
                },
              },
              {
                id: "org_club_newly_granted",
                code: "org_club_newly_granted",
                name: "CLB Mới Cấp Cho B",
                status: "ACTIVE",
                approvalUnitId: "org_unit_b",
                approvalUnit: {
                  id: "org_unit_b",
                  code: "org_unit_b",
                  name: "Đơn vị B",
                  status: "ACTIVE",
                },
              },
            ]),
          );
        }
        return Promise.resolve(jsonResponse({}, 404));
      }),
    );

    render(
      <UniEventProvider>
        <ManagementPageShell>
          <ProposalForm />
        </ManagementPageShell>
      </UniEventProvider>,
    );

    const titleInput = (await screen.findByLabelText(
      /Tiêu đề sự kiện/i,
    )) as HTMLInputElement;
    fireEvent.change(titleInput, { target: { value: "Nháp bí mật của A" } });
    expect(screen.getByText(/CLB Của User A/i)).toBeInTheDocument();

    // Retry session, resolving as Organiser B (org_club_b, NOT org_club_a!)
    fireEvent.click(screen.getByRole("button", { name: /Xác minh lại phiên/i }));
    await act(async () => {
      secondAuth.resolve(
        jsonResponse({
          id: "usr_org_b",
          displayName: "Organiser B",
          roles: [
            { role: "ORGANISER", scopeType: "CLUB", scopeId: "org_club_b" },
          ],
        }),
      );
      await Promise.resolve();
    });

    await waitFor(() =>
      expect(screen.getByText(/CLB Của User B/i)).toBeInTheDocument(),
    );
    expect(screen.getByText(/CLB Mới Cấp Cho B/i)).toBeInTheDocument();
    expect(screen.queryByText(/CLB Của User A/i)).toBeNull();
    expect(
      (screen.getByLabelText(/Tiêu đề sự kiện/i) as HTMLInputElement).value,
    ).toBe("");
    // Must converge in exactly 2 clubs GETs (1 preloaded under cold 500 + 1 reload for B), never looping even when B has a newly granted club!
    expect(clubsCalls).toBe(2);
  });

  it("CM-12 (window.name symmetry & corrupted poster validation): ignores non-token window.name substrings and flags empty/external fixture posters as corrupted", async () => {
    window.name = "opener_unievent.pa51.fixture-intent=1_suffix";
    navState.pathname = "/admin/audit";

    let auditFetched = false;
    vi.stubGlobal(
      "fetch",
      vi.fn((input: RequestInfo | URL) => {
        const url = String(input);
        if (url === "/api/auth/me") {
          return Promise.resolve(
            jsonResponse({
              id: "usr_admin",
              displayName: "Admin",
              roles: [{ role: "ADMINISTRATOR", scopeType: null, scopeId: null }],
            }),
          );
        }
        if (url.startsWith("/api/admin/audit-logs")) {
          auditFetched = true;
          return Promise.resolve(
            jsonResponse({ items: [], total: 0, page: 1, pageSize: 20, totalPages: 1 }),
          );
        }
        return Promise.resolve(jsonResponse({}, 404));
      }),
    );

    const { unmount } = render(
      <UniEventProvider>
        <ApiRouteGuard requireSession>
          <div data-testid="real-route-mounted">OK</div>
        </ApiRouteGuard>
      </UniEventProvider>,
    );

    expect(await screen.findByTestId("real-route-mounted")).toBeInTheDocument();
    expect(auditFetched).toBe(false);
    unmount();

    // Corrupted poster: empty string in stored fixtures must trigger fixturesCorrupted block
    window.name = "";
    const badFixtures = createFixtures();
    badFixtures.events[0].poster = "";
    sessionStorage.setItem(fixturesKey, JSON.stringify(badFixtures));
    sessionStorage.setItem(sessionKey, JSON.stringify("usr_organiser_club_a"));

    render(
      <UniEventProvider>
        <Workspace path={["proposals"]} />
      </UniEventProvider>,
    );

    expect(
      await screen.findByText(/Dữ liệu mẫu lưu trong trình duyệt không hợp lệ/i),
    ).toBeInTheDocument();
  });

  it("CM-13 (Fixture BR-19 & BR-10 Parity): allows full refund on EXTRA_TRANSFER pex_extra and blocks org deactivation when open payment exception exists", async () => {
    const seed = createFixtures();
    sessionStorage.setItem(fixturesKey, JSON.stringify(seed));
    sessionStorage.setItem(sessionKey, JSON.stringify("usr_admin"));
    navState.pathname = "/workspace/payment-exceptions/pex_extra";

    const { unmount } = render(
      <UniEventProvider>
        <Workspace path={["payment-exceptions", "pex_extra"]} />
      </UniEventProvider>,
    );

    // EXTRA_TRANSFER must expose "Ghi nhận khoản đã hoàn" even though res_issued_paid has an issued ticket!
    expect(
      await screen.findByRole("button", { name: /Ghi nhận khoản đã hoàn/i }),
    ).toBeInTheDocument();
    unmount();

    // BR-10: Create an active club whose only event is ended Published, WITH an open payment exception -> deactivation must still be blocked!
    const br10Seed = createFixtures();
    br10Seed.events.forEach((ev) => {
      if (ev.clubId === "org_club_a") {
        ev.status = "Published";
        ev.start = new Date(Date.now() - 72 * 3600_000).toISOString();
        ev.end = new Date(Date.now() - 48 * 3600_000).toISOString();
      }
    });
    // Ensure all non-issued reservations on org_club_a are released except an open payment exception remains
    br10Seed.sales.reservations.forEach((r) => {
      if (r.status !== "ISSUED") r.released = true;
    });
    sessionStorage.setItem(fixturesKey, JSON.stringify(br10Seed));
    navState.pathname = "/workspace/organisations";

    render(
      <UniEventProvider>
        <Workspace path={["organisations"]} />
      </UniEventProvider>,
    );

    await screen.findByText("CLB Công nghệ");
    // Because open payment exceptions exist on org_club_a's event, "Vô hiệu hóa" is replaced by the BR-10 blocker reason!
    const orgRow = screen.getByText("CLB Công nghệ").closest("tr")!;
    expect(orgRow.textContent).toMatch(/ngoại lệ thanh toán chưa giải quyết/i);
    expect(
      Array.from(orgRow.querySelectorAll("button")).some((b) =>
        /Vô hiệu hóa/i.test(b.textContent ?? ""),
      ),
    ).toBe(false);
  });
});
