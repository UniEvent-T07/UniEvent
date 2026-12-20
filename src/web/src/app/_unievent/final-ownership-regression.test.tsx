// @vitest-environment jsdom

import "@testing-library/jest-dom/vitest";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import MyTicketsList from "../../components/payments/my-tickets-list";
import ProposalDetail from "../../components/proposals/proposal-detail";
import type { ProposalItem } from "../../lib/events-api";
import type { MyPendingReservation } from "../../lib/payments-api";
import type { Session } from "./fixtures";
import { ApiRouteGuard, ManagementPageShell, UniEventProvider, useUniEvent } from "./shell";

const navigation = vi.hoisted(() => ({ pathname: "/my-tickets" }));

vi.mock("next/navigation", () => ({
  usePathname: () => navigation.pathname,
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
  useSearchParams: () => new URLSearchParams(),
}));
vi.mock("./fixtures", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./fixtures")>()),
  fixtureMode: false,
}));

function jsonResponse(data: unknown, status = 200) {
  return new Response(JSON.stringify(data), { status, headers: { "Content-Type": "application/json" } });
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => { resolve = done; });
  return { promise, resolve };
}

const sessionA: Session = {
  id: "a", displayName: "A", roles: [{ role: "ORGANISER", scopeType: "CLUB", scopeId: "club_a" }],
};

function proposal(title = "Private proposal"): ProposalItem {
  return {
    id: "evt", clubId: "club_a", approvalUnitId: "unit_a", status: "APPROVED", title,
    description: "Synthetic description", poster: "/fixtures/event-poster.png", capacity: 30,
    eventStart: "2027-01-01T00:00:00Z", eventEnd: "2027-01-01T01:00:00Z", location: "Hall",
    createdAt: "2026-12-20T00:00:00Z", createdById: "a", createdBy: null,
    club: { id: "club_a", code: "CLUB_A", name: "Private club" },
    approvalUnit: { id: "unit_a", code: "UNIT_A", name: "Unit" },
    ticketTypes: [], reviewRounds: [],
  };
}

function Controls() {
  const context = useUniEvent();
  return (
    <div>
      <output data-testid="authority">{context.sessionAuthority}</output>
      <button onClick={context.reportUnauthorized}>Report401</button>
      <button onClick={() => void context.signOut()}>Logout</button>
      <button onClick={context.retrySession}>Probe</button>
    </div>
  );
}

function protectedApp(children: ReactNode = <p>PRIVATE A</p>) {
  return (
    <UniEventProvider>
      <Controls />
      <ApiRouteGuard requireSession>{children}</ApiRouteGuard>
    </UniEventProvider>
  );
}

beforeEach(() => { navigation.pathname = "/my-tickets"; });
afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

describe("Final acceptance: session authority and stale requests", () => {
  it("does not resurrect verification after reportUnauthorized with an older successful probe pending", async () => {
    let probes = 0;
    const pendingProbe = deferred<Response>();
    vi.stubGlobal("fetch", vi.fn(() => ++probes === 1 ? Promise.resolve(jsonResponse(sessionA)) : pendingProbe.promise));
    render(protectedApp());
    await waitFor(() => expect(screen.getByTestId("authority").textContent).toBe("verified"));
    fireEvent.click(screen.getByRole("button", { name: "Probe" }));
    await waitFor(() => expect(probes).toBe(2));
    fireEvent.click(screen.getByRole("button", { name: "Report401" }));
    expect(screen.getByTestId("authority").textContent).toBe("expired");
    expect(screen.queryByText("PRIVATE A")).toBeNull();
    await act(async () => { pendingProbe.resolve(jsonResponse(sessionA)); });
    expect(screen.getByTestId("authority").textContent).toBe("expired");
    expect(screen.queryByText("PRIVATE A")).toBeNull();
  });

  it("does not resurrect verification after logout with an older successful probe pending", async () => {
    let probes = 0;
    const pendingProbe = deferred<Response>();
    vi.stubGlobal("fetch", vi.fn((input: RequestInfo | URL) => {
      if (String(input) === "/api/auth/logout") return Promise.resolve(jsonResponse({}));
      return ++probes === 1 ? Promise.resolve(jsonResponse(sessionA)) : pendingProbe.promise;
    }));
    render(protectedApp());
    await waitFor(() => expect(screen.getByTestId("authority").textContent).toBe("verified"));
    fireEvent.click(screen.getByRole("button", { name: "Probe" }));
    await waitFor(() => expect(probes).toBe(2));
    fireEvent.click(screen.getByRole("button", { name: "Logout" }));
    await waitFor(() => expect(screen.getByTestId("authority").textContent).toBe("guest"));
    await act(async () => { pendingProbe.resolve(jsonResponse(sessionA)); });
    expect(screen.getByTestId("authority").textContent).toBe("guest");
    expect(screen.queryByText("PRIVATE A")).toBeNull();
  });

  it("does not publish a proposal while session authority is degraded", async () => {
    let probes = 0;
    let mutations = 0;
    const event = proposal();
    vi.stubGlobal("fetch", vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
      if (String(input) === "/api/auth/me") return Promise.resolve(++probes === 1 ? jsonResponse(sessionA) : jsonResponse({}, 500));
      if (init?.method === "POST") {
        mutations += 1;
        return Promise.resolve(jsonResponse({ event: { ...event, status: "PUBLISHED" }, publicUrl: "/events/evt" }));
      }
      return Promise.resolve(jsonResponse(event));
    }));
    render(<UniEventProvider><Controls /><ManagementPageShell><ProposalDetail eventId="evt" /></ManagementPageShell></UniEventProvider>);
    await screen.findByText("Private proposal");
    fireEvent.click(screen.getByRole("button", { name: "Probe" }));
    await waitFor(() => expect(screen.getByTestId("authority").textContent).toBe("degraded"));
    fireEvent.click(screen.getByRole("button", { name: "Công bố sự kiện" }));
    await act(async () => {});
    expect(mutations).toBe(0);
  });

  it("ignores a report-payment 401 from A after owner switched to B", async () => {
    const lateReport = deferred<Response>();
    let owner = sessionA;
    let reports = 0;
    const pending: MyPendingReservation = {
      id: "rA", status: "HOLDING", effectiveStatus: "HOLDING", priceVnd: 50_000, invoiceCode: "INV-A",
      createdAt: "2026-12-20T00:00:00Z", expiresAt: "2027-01-01T00:00:00Z", hasAllocation: true,
      hasOpenException: false, hasReportedPayment: false,
      event: { id: "eA", title: "A pending", eventStart: "2027-01-01T00:00:00Z", location: "Hall" },
      ticketType: { id: "tA", name: "Standard" },
    };
    vi.stubGlobal("fetch", vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
      if (String(input) === "/api/auth/me") return Promise.resolve(jsonResponse(owner));
      if (init?.method === "POST") { reports += 1; return lateReport.promise; }
      return Promise.resolve(jsonResponse({ tickets: [], pendingReservations: owner.id === "a" ? [pending] : [] }));
    }));
    render(protectedApp(<MyTicketsList />));
    fireEvent.click(await screen.findByRole("button", { name: "Báo đã chuyển khoản" }));
    fireEvent.change(screen.getByRole("textbox", { name: "Mã tham chiếu chuyển khoản hoặc ảnh biên lai" }), { target: { value: "SYNTHETIC" } });
    fireEvent.submit(screen.getByRole("button", { name: "Gửi báo cáo đối soát" }).closest("form")!);
    await waitFor(() => expect(reports).toBe(1));
    owner = { ...sessionA, id: "b", displayName: "B" };
    fireEvent.click(screen.getByRole("button", { name: "Probe" }));
    await waitFor(() => expect(screen.queryByText("A pending · Standard")).toBeNull());
    expect(screen.getByTestId("authority").textContent).toBe("verified");
    await act(async () => { lateReport.resolve(jsonResponse({ message: "Expired" }, 401)); });
    expect(screen.getByTestId("authority").textContent).toBe("verified");
  });

  it("does not fetch or reveal a private proposal before a cold owner context has been verified", async () => {
    let privateReads = 0;
    vi.stubGlobal("fetch", vi.fn((input: RequestInfo | URL) => {
      if (String(input) === "/api/auth/me") return Promise.resolve(jsonResponse({}, 500));
      privateReads += 1;
      return Promise.resolve(jsonResponse(proposal("Never verified private title")));
    }));
    render(<UniEventProvider><Controls /><ManagementPageShell><ProposalDetail eventId="evt" /></ManagementPageShell></UniEventProvider>);
    await waitFor(() => expect(screen.getByTestId("authority").textContent).toBe("unverified"));
    await act(async () => {});
    expect(privateReads).toBe(0);
    expect(screen.queryByText("Never verified private title")).toBeNull();
  });
});

it("blocks report-payment while degraded and preserves its draft through same-owner recovery", async () => {
  let authStatus = 200;
  let reports = 0;
  let postedBody: unknown;
  const pending: MyPendingReservation = {
    id: "rA", status: "HOLDING", effectiveStatus: "HOLDING", priceVnd: 50_000, invoiceCode: "INV-A",
    createdAt: "2026-12-20T00:00:00Z", expiresAt: "2027-01-01T00:00:00Z", hasAllocation: true,
    hasOpenException: false, hasReportedPayment: false,
    event: { id: "eA", title: "A pending", eventStart: "2027-01-01T00:00:00Z", location: "Hall" },
    ticketType: { id: "tA", name: "Standard" },
  };
  vi.stubGlobal("fetch", vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
    if (String(input) === "/api/auth/me") return Promise.resolve(jsonResponse(sessionA, authStatus));
    if (init?.method === "POST") {
      reports += 1;
      postedBody = JSON.parse(String(init.body));
      return Promise.resolve(jsonResponse({ exceptionId: "ex_a", alreadyReported: false }));
    }
    return Promise.resolve(jsonResponse({ tickets: [], pendingReservations: [pending] }));
  }));
  render(protectedApp(<MyTicketsList />));
  fireEvent.click(await screen.findByRole("button", { name: "Báo đã chuyển khoản" }));
  const evidence = screen.getByRole("textbox", { name: "Mã tham chiếu chuyển khoản hoặc ảnh biên lai" });
  const note = screen.getByRole("textbox", { name: "Ghi chú thêm" });
  fireEvent.change(evidence, { target: { value: "SYNTHETIC-REFERENCE" } });
  fireEvent.change(note, { target: { value: "Keep report draft" } });
  const form = screen.getByRole("button", { name: "Gửi báo cáo đối soát" }).closest("form")!;
  authStatus = 500;
  fireEvent.click(screen.getByRole("button", { name: "Probe" }));
  await waitFor(() => expect(screen.getByTestId("authority").textContent).toBe("degraded"));
  fireEvent.submit(form);
  await act(async () => {});
  expect(reports).toBe(0);
  expect(evidence).toHaveValue("SYNTHETIC-REFERENCE");
  expect(note).toHaveValue("Keep report draft");
  authStatus = 200;
  fireEvent.click(screen.getByRole("button", { name: "Probe" }));
  await waitFor(() => expect(screen.getByTestId("authority").textContent).toBe("verified"));
  expect(evidence).toHaveValue("SYNTHETIC-REFERENCE");
  expect(note).toHaveValue("Keep report draft");
  fireEvent.submit(form);
  await waitFor(() => expect(reports).toBe(1));
  expect(postedBody).toEqual({ evidenceReference: "SYNTHETIC-REFERENCE", note: "Keep report draft" });
});
