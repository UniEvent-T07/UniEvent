// @vitest-environment jsdom

import "@testing-library/jest-dom/vitest";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import AdministratorAccountsManager from "../../components/admin/admin-accounts-manager";
import ProposalForm from "../../components/proposals/proposal-form";
import PublicTicketTypes from "../events/[eventId]/tickets/public-ticket-types";
import QrScannerClient from "../scanner/qr-scanner-client";
import {
  ApiRouteGuard,
  ManagementPageShell,
  PublicEventSource,
  UniEventProvider,
  WorkspaceShell,
  useUniEvent,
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

beforeEach(() => {
  navigationState.pathname = "/proposals/new";
  sessionStorage.clear();
});

afterEach(() => {
  cleanup();
  sessionStorage.clear();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("Stage 4A P1 Regression Suite (REG-01, ISO-01, ISO-02, SCAN-01, SCAN-02)", () => {
  it("REG-01: ManagementPageShell does not remount ProposalForm or fire duplicate clubs GET when /api/auth/me resolves late", async () => {
    const authDeferred = createDeferred<Response>();
    let clubsFetchCount = 0;

    const fetchMock = vi.fn((input: RequestInfo | URL) => {
      const url = String(input);
      if (url === "/api/auth/me") return authDeferred.promise;
      if (url === "/api/proposals/clubs") {
        clubsFetchCount += 1;
        return Promise.resolve(
          jsonResponse([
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
          ]),
        );
      }
      return Promise.resolve(jsonResponse({}, 404));
    });
    vi.stubGlobal("fetch", fetchMock);

    render(
      <UniEventProvider>
        <ManagementPageShell>
          <ProposalForm />
        </ManagementPageShell>
      </UniEventProvider>,
    );

    // Before auth resolves, ProposalForm must NOT mount prematurely and fire /api/proposals/clubs
    await Promise.resolve();
    expect(clubsFetchCount).toBe(0);
    expect(screen.queryByLabelText(/Tiêu đề sự kiện/i)).toBeNull();

    // Now resolve /api/auth/me as Organiser
    authDeferred.resolve(
      jsonResponse({
        id: "usr_org_real",
        displayName: "Real Organiser",
        roles: [
          { role: "ORGANISER", scopeType: "CLUB", scopeId: "org_club_a" },
        ],
      }),
    );

    const titleInput = (await screen.findByLabelText(
      /Tiêu đề sự kiện/i,
    )) as HTMLInputElement;
    fireEvent.change(titleInput, {
      target: { value: "Hội thảo QA chuẩn bị gửi" },
    });

    await waitFor(() => expect(clubsFetchCount).toBe(1));
    expect(titleInput.value).toBe("Hội thảo QA chuẩn bị gửi");
  });

  it("REG-01 (authFirst & userSwitch): loads clubs once when auth resolves first and clears previous user form state when user changes", async () => {
    let clubsFetchCount = 0;
    let activeUserId = "usr_org_a";

    const fetchMock = vi.fn((input: RequestInfo | URL) => {
      const url = String(input);
      if (url === "/api/auth/me") {
        return Promise.resolve(
          jsonResponse({
            id: activeUserId,
            displayName: activeUserId === "usr_org_a" ? "Org A" : "Org B",
            roles: [
              { role: "ORGANISER", scopeType: "CLUB", scopeId: "org_club_a" },
            ],
          }),
        );
      }
      if (url === "/api/proposals/clubs") {
        clubsFetchCount += 1;
        return Promise.resolve(
          jsonResponse([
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
          ]),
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
    expect(clubsFetchCount).toBe(1);
    fireEvent.change(titleInput, { target: { value: "Bản nháp riêng Org A" } });
    expect(titleInput.value).toBe("Bản nháp riêng Org A");

    // Simulate switching to a different authenticated user across navigation
    activeUserId = "usr_org_b";
    navigationState.pathname = "/proposals/new?switch=1";
    rerender(
      <UniEventProvider>
        <ManagementPageShell>
          <ProposalForm />
        </ManagementPageShell>
      </UniEventProvider>,
    );

    await waitFor(() => {
      const nextInput = screen.getByLabelText(
        /Tiêu đề sự kiện/i,
      ) as HTMLInputElement;
      expect(nextInput.value).toBe("");
    });
  });

  it("ISO-01: active sample session blocks AdministratorAccountsManager before mount and emits zero /api/admin/accounts calls", async () => {
    navigationState.pathname = "/admin/accounts";
    sessionStorage.setItem(sessionKey, JSON.stringify("usr_admin"));
    const fetchMock = vi.fn(() =>
      Promise.resolve(jsonResponse({ accounts: [] })),
    );
    vi.stubGlobal("fetch", fetchMock);

    render(
      <UniEventProvider>
        <ManagementPageShell>
          <AdministratorAccountsManager />
        </ManagementPageShell>
      </UniEventProvider>,
    );

    await screen.findByTestId("sample-mode-api-block");
    expect(
      (fetchMock.mock.calls as unknown[][]).some(([url]) =>
        String(url).startsWith("/api/admin/"),
      ),
    ).toBe(false);
    expect(
      screen
        .getByRole("link", { name: /Mở màn hình dữ liệu mẫu tương ứng/i })
        .getAttribute("href"),
    ).toBe("/workspace/accounts");
  });

  it("ISO-01 (student API route): ApiRouteGuard blocks PublicTicketTypes under sample session with zero ticket/reservation API calls", async () => {
    navigationState.pathname = "/events/evt_published_paid/tickets";
    sessionStorage.setItem(sessionKey, JSON.stringify("usr_attendee"));
    const fetchMock = vi.fn(() => Promise.resolve(jsonResponse({})));
    vi.stubGlobal("fetch", fetchMock);

    render(
      <UniEventProvider>
        <ApiRouteGuard>
          <PublicTicketTypes eventId="evt_published_paid" />
        </ApiRouteGuard>
      </UniEventProvider>,
    );

    await screen.findByTestId("sample-mode-api-block");
    expect(fetchMock).not.toHaveBeenCalled();
    expect(
      screen
        .getByRole("link", { name: /Mở màn hình dữ liệu mẫu tương ứng/i })
        .getAttribute("href"),
    ).toBe("/events/evt_published_paid");
  });

  it("ISO-02 (stale sample recovery & mobile workspace sample label): recovers locked sample storage without calling real logout and labels fixture workspace on mobile", async () => {
    navigationState.pathname = "/workspace/proposals";
    sessionStorage.setItem(sessionKey, JSON.stringify("usr_attendee_locked"));
    const fetchMock = vi
      .fn()
      .mockResolvedValue(
        jsonResponse({
          id: "usr_real_org",
          displayName: "Real Organiser",
          roles: [
            { role: "ORGANISER", scopeType: "CLUB", scopeId: "org_club_a" },
          ],
        }),
      );
    vi.stubGlobal("fetch", fetchMock);

    function RecoveryHarness() {
      const { auth, sampleInvalid, clearSampleSession } = useUniEvent();
      return (
        <div>
          <span data-testid="state">{auth.state}</span>
          <span data-testid="invalid">{String(sampleInvalid)}</span>
          <button type="button" onClick={clearSampleSession}>
            Recover
          </button>
          {auth.state === "ready" && (
            <WorkspaceShell session={auth.session} sampleData>
              <p>Fixture body</p>
            </WorkspaceShell>
          )}
        </div>
      );
    }

    render(
      <UniEventProvider>
        <RecoveryHarness />
      </UniEventProvider>,
    );

    await waitFor(() =>
      expect(screen.getByTestId("invalid").textContent).toBe("true"),
    );
    expect(screen.getByTestId("state").textContent).toBe("expired");

    fireEvent.click(screen.getByRole("button", { name: "Recover" }));

    await waitFor(() =>
      expect(screen.getByTestId("state").textContent).toBe("ready"),
    );
    expect(
      fetchMock.mock.calls.some(([url]) => url === "/api/auth/logout"),
    ).toBe(false);
    // Real API session viewing fixture workspace still shows mobile "Dữ liệu mẫu" indicator
    expect(screen.getByText(/Dữ liệu mẫu/)).toBeInTheDocument();
  });

  it("ISO-02: PublicEventSource surfaces a visible session-unavailable warning when /api/auth/me returns 500 in fixture mode", async () => {
    navigationState.pathname = "/";
    const fetchMock = vi.fn(() =>
      Promise.resolve(new Response(null, { status: 500 })),
    );
    vi.stubGlobal("fetch", fetchMock);

    render(
      <UniEventProvider>
        <PublicEventSource sample={<p>Sample Catalogue</p>}>
          <p>Real Catalogue</p>
        </PublicEventSource>
      </UniEventProvider>,
    );

    await screen.findByText("Sample Catalogue");
    expect(
      screen.getByText(/Không thể kiểm tra phiên máy chủ/i),
    ).toBeInTheDocument();
  });

  it("SCAN-01: clears previous green VALID scan banner when a subsequent scan returns 400 INVALID_SCAN_INPUT", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(
        jsonResponse({
          serverNow: "2026-12-20T09:00:00.000Z",
          events: [
            {
              id: "evt_qa",
              title: "Hội thảo QA",
              eventStart: "2026-12-23T02:00:00.000Z",
              eventEnd: "2026-12-23T05:00:00.000Z",
              location: "Hội trường A",
              clubName: "CLB Công nghệ",
              status: "PUBLISHED",
              counts: {
                issuedTickets: 10,
                checkedInTickets: 1,
                checkedOutTickets: 0,
              },
            },
          ],
        }),
      )
      .mockResolvedValueOnce(
        jsonResponse({
          scanId: "scan_ok_1",
          serverTraceId: "trace_ok_1",
          eventId: "evt_qa",
          ticketId: "tkt_1",
          operation: "CHECK_IN",
          outcome: "VALID",
          reason: "CHECKED_IN_OK",
          state: "CHECKED_IN",
          recordedAt: "2026-12-20T09:01:00.000Z",
          checkedInAt: "2026-12-20T09:01:00.000Z",
          checkedOutAt: null,
          serverNow: "2026-12-20T09:01:00.000Z",
        }),
      )
      .mockResolvedValueOnce(
        jsonResponse({
          serverNow: "2026-12-20T09:01:01.000Z",
          event: {
            id: "evt_qa",
            title: "Hội thảo QA",
            eventStart: "2026-12-23T02:00:00.000Z",
            eventEnd: "2026-12-23T05:00:00.000Z",
            location: "Hội trường A",
            clubName: "CLB Công nghệ",
            status: "PUBLISHED",
            counts: {
              issuedTickets: 10,
              checkedInTickets: 2,
              checkedOutTickets: 0,
            },
          },
        }),
      )
      .mockResolvedValueOnce(
        jsonResponse(
          {
            code: "INVALID_SCAN_INPUT",
            message: "Dữ liệu quét QR không hợp lệ.",
          },
          400,
        ),
      );
    vi.stubGlobal("fetch", fetchMock);

    render(<QrScannerClient />);
    const input = await screen.findByLabelText(/Nhập mã QR vé đã ký/i);

    // 1st scan: VALID 200
    fireEvent.change(input, { target: { value: "UE1.tkt_1.evt_qa.sig" } });
    fireEvent.click(screen.getByRole("button", { name: /Xác thực mã QR/i }));
    await screen.findByTestId("scan-result-banner");
    const submitBtnAfterFirst = await screen.findByRole("button", {
      name: /Xác thực mã QR/i,
    });

    // 2nd scan: 400 INVALID_SCAN_INPUT
    fireEvent.change(input, { target: { value: "x".repeat(513) } });
    fireEvent.click(submitBtnAfterFirst);

    await screen.findByTestId("authority-error");
    expect(screen.queryByTestId("scan-result-banner")).toBeNull();
  });

  it("SCAN-02: allows stopping active camera and ends MediaStream track even while pendingReconcile is active", async () => {
    let trackState: MediaStreamTrackState = "live";
    const stopSpy = vi.fn(() => {
      trackState = "ended";
    });
    const fakeStream = {
      getTracks: () => [
        {
          get readyState() {
            return trackState;
          },
          stop: stopSpy,
        },
      ],
    } as unknown as MediaStream;

    vi.spyOn(HTMLMediaElement.prototype, "play").mockResolvedValue(undefined);
    Object.defineProperty(navigator, "mediaDevices", {
      configurable: true,
      value: {
        getUserMedia: vi.fn().mockResolvedValue(fakeStream),
      },
    });

    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(
        jsonResponse({
          serverNow: "2026-12-20T09:00:00.000Z",
          events: [
            {
              id: "evt_qa",
              title: "Hội thảo QA",
              eventStart: "2026-12-23T02:00:00.000Z",
              eventEnd: "2026-12-23T05:00:00.000Z",
              location: "Hội trường A",
              clubName: "CLB Công nghệ",
              status: "PUBLISHED",
              counts: {
                issuedTickets: 10,
                checkedInTickets: 1,
                checkedOutTickets: 0,
              },
            },
          ],
        }),
      )
      .mockResolvedValueOnce(
        jsonResponse({ message: "Internal Server Error" }, 500),
      );
    vi.stubGlobal("fetch", fetchMock);

    render(<QrScannerClient />);
    const openBtn = await screen.findByRole("button", { name: /Mở camera/i });
    fireEvent.click(openBtn);
    const stopBtn = await screen.findByRole<HTMLButtonElement>("button", {
      name: /Tắt camera/i,
    });
    await waitFor(() => expect(trackState).toBe("live"));

    // Trigger 500 scan -> pendingReconcile activates
    const input = screen.getByLabelText(/Nhập mã QR vé đã ký/i);
    fireEvent.change(input, { target: { value: "UE1.tkt_1.evt_qa.sig" } });
    fireEvent.click(screen.getByRole("button", { name: /Xác thực mã QR/i }));
    await screen.findByTestId("reconcile-banner");

    // Stop camera must remain enabled while scan button stays disabled
    expect(stopBtn.disabled).toBe(false);
    const readFrameBtn = await screen.findByRole<HTMLButtonElement>("button", {
      name: /Đọc QR từ camera/i,
    });
    expect(readFrameBtn.disabled).toBe(true);

    fireEvent.click(stopBtn);
    await waitFor(() => expect(stopSpy).toHaveBeenCalled());
    expect(trackState).toBe("ended");
    // Reconciliation state must still be preserved!
    expect(screen.getByTestId("reconcile-banner")).toBeInTheDocument();
  });

  it("A11Y-01 (mobile drawer modal): focuses drawer, sets inert on background, traps Tab/Shift+Tab, and restores focus on Escape", async () => {
    navigationState.pathname = "/proposals";
    const originalMatchMedia = window.matchMedia;
    vi.stubGlobal(
      "matchMedia",
      vi.fn().mockImplementation((query: string) => ({
        matches: query.includes("1024px"),
        media: query,
        onchange: null,
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
        addListener: vi.fn(),
        removeListener: vi.fn(),
        dispatchEvent: vi.fn(),
      })),
    );

    const session = {
      id: "usr_org_1",
      displayName: "Organiser A",
      roles: [{ role: "ORGANISER" as const, scopeType: "CLUB" as const, scopeId: "c1" }],
    };

    try {
      const { container } = render(
        <UniEventProvider>
          <WorkspaceShell session={session}>
            <button type="button">Background Action</button>
          </WorkspaceShell>
        </UniEventProvider>,
      );

      const trigger = screen.getByRole("button", { name: /^Điều hướng$/i });
      trigger.focus();
      fireEvent.click(trigger);

      const dialog = await screen.findByRole("dialog", {
        name: /Thanh điều hướng khu vực làm việc/i,
      });
      expect(dialog).toHaveAttribute("aria-modal", "true");

      const closeBtn = screen.getByRole("button", { name: /Đóng thanh điều hướng/i });
      await waitFor(() => expect(document.activeElement).toBe(closeBtn));

      // Background workspace-content must be inert while drawer is open
      const content = container.querySelector(".workspace-content") as HTMLElement;
      expect(content.inert).toBe(true);

      // Shift+Tab from first focusable wraps to last focusable inside dialog
      fireEvent.keyDown(document, { key: "Tab", shiftKey: true });
      expect(dialog.contains(document.activeElement)).toBe(true);
      expect(document.activeElement).not.toBe(closeBtn);

      // Tab from last focusable wraps back to first focusable (close button)
      fireEvent.keyDown(document, { key: "Tab", shiftKey: false });
      expect(document.activeElement).toBe(closeBtn);

      // Escape closes drawer, clears inert, and restores focus to trigger
      fireEvent.keyDown(document, { key: "Escape" });
      await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
      expect(content.inert).toBe(false);
      await waitFor(() => expect(document.activeElement).toBe(trigger));
    } finally {
      window.matchMedia = originalMatchMedia;
    }
  });
});
