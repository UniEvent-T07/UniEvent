// @vitest-environment jsdom
import "@testing-library/jest-dom/vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { useEffect } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createFixtures, type Fixtures } from "./fixtures";
import { ApiRouteGuard, UniEventProvider, useUniEvent } from "./shell";

vi.mock("next/navigation", () => ({
  usePathname: () => "/my-tickets",
  useRouter: () => ({ replace: vi.fn(), push: vi.fn() }),
  useSearchParams: () => new URLSearchParams(),
}));
vi.mock("./fixtures", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./fixtures")>()),
  fixtureMode: true,
}));
const sessionKey = "unievent.pa51.session.v1";
const fixturesKey = "unievent.pa51.fixtures.v1";
function response(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
}
function SessionControls() {
  const { auth, signInSample } = useUniEvent();
  return <>
    <output data-testid="authority">{auth.state}</output>
    <output data-testid="sample">{auth.state === "ready" ? String(auth.sample) : "none"}</output>
    <button onClick={() => signInSample("usr_attendee")}>Select fixture</button>
  </>;
}
function PrivateProbe() {
  useEffect(() => { void fetch("/api/private-probe"); }, []);
  return <div>Private probe mounted</div>;
}
function guardedPage() {
  return <UniEventProvider><SessionControls /><ApiRouteGuard requireSession><PrivateProbe /></ApiRouteGuard></UniEventProvider>;
}
beforeEach(() => { sessionStorage.clear(); window.name = ""; });
afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.unstubAllGlobals(); sessionStorage.clear(); window.name = ""; });

describe("Final acceptance: persistent fixture intent and nested recovery", () => {
  it("keeps fixture intent on reload when the selected session could not be persisted", async () => {
    let serverReady = false;
    const fetchMock = vi.fn((input: RequestInfo | URL) => Promise.resolve(
      String(input) === "/api/auth/me"
        ? response({ id: "realA", displayName: "Real A", roles: [{ role: "ATTENDEE", scopeType: null, scopeId: null }] }, serverReady ? 200 : 401)
        : response({}),
    ));
    vi.stubGlobal("fetch", fetchMock);
    const write = Storage.prototype.setItem;
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(function(this: Storage, key: string, value: string) {
      if (key === sessionKey) throw new DOMException("Storage full", "QuotaExceededError");
      write.call(this, key, value);
    });
    const first = render(guardedPage());
    await waitFor(() => expect(screen.getByTestId("authority")).toHaveTextContent("guest"));
    fireEvent.click(screen.getByRole("button", { name: "Select fixture" }));
    expect(screen.getByTestId("sample")).toHaveTextContent("true");
    expect(window.name).toContain("unievent.pa51.fixture-intent=1");
    expect(sessionStorage.getItem(sessionKey)).toBeNull();
    first.unmount();
    fetchMock.mockClear();
    serverReady = true;
    render(guardedPage());
    await waitFor(() => expect(screen.getByTestId("authority")).not.toHaveTextContent("loading"));
    expect(screen.getByTestId("sample-mode-api-block")).toBeInTheDocument();
    expect(fetchMock).not.toHaveBeenCalled();
    expect(screen.queryByText("Private probe mounted")).toBeNull();
    // The recovery action is the explicit mode change; only then may real calls run.
    fireEvent.click(screen.getByRole("button", { name: /Thoát phiên mẫu để dùng API thật|Tiếp tục với phiên máy chủ thật/ }));
    await screen.findByText("Private probe mounted");
    expect(window.name).not.toContain("unievent.pa51.fixture-intent=1");
    expect(fetchMock.mock.calls.some(([input]) => String(input) === "/api/private-probe")).toBe(true);
  });

  it.each([
    ["missing event start", (f: Fixtures) => { Reflect.deleteProperty(f.events[0], "start"); }],
    ["invalid event start", (f: Fixtures) => { f.events[0].start = "invalid-date"; }],
    ["missing event poster", (f: Fixtures) => { Reflect.deleteProperty(f.events[0], "poster"); }],
    ["missing rounds in current fixtures", (f: Fixtures) => { Reflect.deleteProperty(f.events[0], "rounds"); }],
    ["invalid review round timestamp", (f: Fixtures) => { f.events[0].rounds[0].submittedAt = "invalid-date"; }],
    ["missing checker IDs in current fixtures", (f: Fixtures) => { Reflect.deleteProperty(f.events[0], "checkerIds"); }],
    ["missing account email", (f: Fixtures) => { Reflect.deleteProperty(f.accounts[0], "email"); }],
    ["invalid sales ticket issued date", (f: Fixtures) => { f.sales.tickets[0].issuedAt = "invalid-date"; }],
    ["missing reservation expiry", (f: Fixtures) => { Reflect.deleteProperty(f.sales.reservations[0], "expiresAt"); }],
    ["malformed refund details", (f: Fixtures) => { Reflect.set(f.sales.exceptions[0], "refund", {}); }],
  ] as const)("blocks APIs and offers recovery for %s", async (_label, corrupt) => {
    const fixtures = createFixtures();
    corrupt(fixtures);
    sessionStorage.setItem(sessionKey, JSON.stringify("usr_attendee"));
    sessionStorage.setItem(fixturesKey, JSON.stringify(fixtures));
    const fetchMock = vi.fn(() => Promise.resolve(response({})));
    vi.stubGlobal("fetch", fetchMock);
    render(guardedPage());
    await waitFor(() => expect(screen.getByTestId("authority")).not.toHaveTextContent("loading"));
    expect(screen.getByTestId("sample-mode-api-block")).toHaveTextContent("Dữ liệu hoặc phiên mẫu trong trình duyệt không hợp lệ");
    expect(screen.getByRole("button", { name: /Khôi phục dữ liệu mẫu mặc định/ })).toBeInTheDocument();
    expect(screen.queryByText("Private probe mounted")).toBeNull();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("keeps valid current fixtures usable and does not probe real APIs", async () => {
    sessionStorage.setItem(sessionKey, JSON.stringify("usr_attendee"));
    sessionStorage.setItem(fixturesKey, JSON.stringify(createFixtures()));
    const fetchMock = vi.fn(() => Promise.resolve(response({})));
    vi.stubGlobal("fetch", fetchMock);
    render(guardedPage());
    await waitFor(() => expect(screen.getByTestId("sample")).toHaveTextContent("true"));
    expect(screen.getByTestId("sample-mode-api-block")).toHaveTextContent("Đang dùng phiên dữ liệu mẫu");
    expect(screen.queryByRole("button", { name: /Khôi phục dữ liệu mẫu mặc định/ })).toBeNull();
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
