// @vitest-environment jsdom

import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { UniEventProvider, useUniEvent } from "./shell";

const navigationState = vi.hoisted(() => ({ pathname: "/" }));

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

function Harness() {
  const { auth, signInSample, signOut } = useUniEvent();
  return (
    <div>
      <p data-testid="auth-state">{auth.state}</p>
      <p data-testid="auth-sample">
        {auth.state === "ready" ? String(auth.sample) : "none"}
      </p>
      <p data-testid="auth-user">
        {auth.state === "ready" ? auth.session.id : "none"}
      </p>
      <button
        type="button"
        onClick={() => signInSample("usr_organiser_club_a")}
      >
        Sign in Organiser
      </button>
      <button type="button" onClick={() => signInSample("usr_admin")}>
        Sign in Admin
      </button>
      <button type="button" onClick={() => void signOut()}>
        Sign out
      </button>
    </div>
  );
}

beforeEach(() => {
  navigationState.pathname = "/";
  sessionStorage.clear();
});

afterEach(() => {
  cleanup();
  sessionStorage.clear();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("Stage 2 UniEventProvider session, fixture isolation & navigation regression", () => {
  it("probes /api/auth/me once for guests and resolves 401 cleanly to guest state", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValue(new Response(null, { status: 401 }));
    vi.stubGlobal("fetch", fetchMock);

    render(
      <UniEventProvider>
        <Harness />
      </UniEventProvider>,
    );

    await waitFor(() =>
      expect(screen.getByTestId("auth-state").textContent).toBe("guest"),
    );
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock).toHaveBeenCalledWith(
      "/api/auth/me",
      expect.objectContaining({ cache: "no-store" }),
    );
  });

  it("restores a stored fixture session across hard reload and route transitions without firing /api/auth/me", async () => {
    sessionStorage.setItem(sessionKey, JSON.stringify("usr_admin"));
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);

    const { rerender } = render(
      <UniEventProvider>
        <Harness />
      </UniEventProvider>,
    );

    await waitFor(() =>
      expect(screen.getByTestId("auth-user").textContent).toBe("usr_admin"),
    );
    expect(screen.getByTestId("auth-sample").textContent).toBe("true");
    expect(fetchMock).not.toHaveBeenCalled();

    // Simulate client navigation across routes in fixture mode
    navigationState.pathname = "/workspace/accounts";
    rerender(
      <UniEventProvider>
        <Harness />
      </UniEventProvider>,
    );

    await waitFor(() =>
      expect(screen.getByTestId("auth-user").textContent).toBe("usr_admin"),
    );
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("switches fixture roles cleanly and clears fixture sessionStorage on signOut without calling /api/auth/logout", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValue(new Response(null, { status: 401 }));
    vi.stubGlobal("fetch", fetchMock);

    render(
      <UniEventProvider>
        <Harness />
      </UniEventProvider>,
    );

    await waitFor(() =>
      expect(screen.getByTestId("auth-state").textContent).toBe("guest"),
    );

    fireEvent.click(screen.getByRole("button", { name: "Sign in Organiser" }));
    await waitFor(() =>
      expect(screen.getByTestId("auth-user").textContent).toBe(
        "usr_organiser_club_a",
      ),
    );
    expect(JSON.parse(sessionStorage.getItem(sessionKey) ?? "null")).toBe(
      "usr_organiser_club_a",
    );

    // Role switching updates session cleanly
    fireEvent.click(screen.getByRole("button", { name: "Sign in Admin" }));
    await waitFor(() =>
      expect(screen.getByTestId("auth-user").textContent).toBe("usr_admin"),
    );

    // Sign out clears stored fixture session and never calls real logout endpoint
    fireEvent.click(screen.getByRole("button", { name: "Sign out" }));
    await waitFor(() =>
      expect(screen.getByTestId("auth-state").textContent).toBe("guest"),
    );
    expect(JSON.parse(sessionStorage.getItem(sessionKey) ?? "null")).toBeNull();
    expect(
      fetchMock.mock.calls.some(([url]) => url === "/api/auth/logout"),
    ).toBe(false);
  });

  it("handles real authenticated session and calls /api/auth/logout on signOut", async () => {
    const realSession = {
      id: "usr_real_1",
      displayName: "Real Organiser",
      roles: [
        { role: "ORGANISER", scopeType: "CLUB", scopeId: "org_club_a" },
      ],
    };
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(Response.json(realSession))
      .mockResolvedValueOnce(new Response(null, { status: 204 }));
    vi.stubGlobal("fetch", fetchMock);

    render(
      <UniEventProvider>
        <Harness />
      </UniEventProvider>,
    );

    await waitFor(() =>
      expect(screen.getByTestId("auth-user").textContent).toBe("usr_real_1"),
    );
    expect(screen.getByTestId("auth-sample").textContent).toBe("false");

    fireEvent.click(screen.getByRole("button", { name: "Sign out" }));
    await waitFor(() =>
      expect(screen.getByTestId("auth-state").textContent).toBe("guest"),
    );
    expect(fetchMock).toHaveBeenCalledWith("/api/auth/logout", {
      method: "POST",
    });
  });

  it("marks stale or locked fixture sessionStorage as expired rather than falling back silently", async () => {
    sessionStorage.setItem(sessionKey, JSON.stringify("usr_nonexistent_stale"));
    sessionStorage.removeItem(fixturesKey);
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);

    render(
      <UniEventProvider>
        <Harness />
      </UniEventProvider>,
    );

    await waitFor(() =>
      expect(screen.getByTestId("auth-state").textContent).toBe("expired"),
    );
    expect(screen.getByTestId("auth-user").textContent).toBe("none");
  });
});
