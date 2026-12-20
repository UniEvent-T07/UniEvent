// @vitest-environment jsdom

import "@testing-library/jest-dom/vitest";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import ReviewDetail from "../../components/reviews/review-detail";
import type { ReviewDetailItem } from "../../lib/events-api";
import type { Session } from "./fixtures";
import { ManagementPageShell, UniEventProvider, useUniEvent } from "./shell";

vi.mock("next/navigation", () => ({
  usePathname: () => "/reviews/evt",
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
  useSearchParams: () => new URLSearchParams(),
}));
vi.mock("./fixtures", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./fixtures")>()), fixtureMode: false,
}));

function jsonResponse(data: unknown, status = 200) {
  return new Response(JSON.stringify(data), { status, headers: { "Content-Type": "application/json" } });
}

function Controls() {
  const context = useUniEvent();
  return <><output data-testid="authority">{context.sessionAuthority}</output><button data-testid="session-probe" onClick={context.retrySession}>Probe</button></>;
}

afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

it("blocks an already-open review confirmation during degradation and preserves the reason after same-owner recovery", async () => {
  const session: Session = { id: "approver_a", displayName: "Approver A", roles: [{ role: "APPROVER", scopeType: "APPROVAL_UNIT", scopeId: "unit_a" }] };
  const unit = { id: "unit_a", code: "UNIT_A", name: "Unit A" };
  const detail: ReviewDetailItem = {
    id: "evt", clubId: "club_a", approvalUnitId: "unit_a", club: { id: "club_a", code: "CLUB_A", name: "Club A" }, approvalUnit: unit,
    title: "Review authority test", description: "Synthetic review", eventStart: "2027-01-01T00:00:00Z", eventEnd: "2027-01-01T01:00:00Z",
    location: "Hall", capacity: 30, poster: "/fixtures/event-poster.png", status: "SUBMITTED", canDecide: true, ticketTypes: [], reviewRounds: [],
    currentPendingRound: { id: "round_a", roundNumber: 1, submittedById: "organiser_a", submittedBy: { id: "organiser_a", code: "ORG_A", displayName: "Organiser A" }, submittedAt: "2026-12-20T00:00:00Z", approvalUnit: unit, decision: null },
  };
  let authStatus = 200;
  let posts = 0;
  let postedBody: unknown;
  vi.stubGlobal("fetch", vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
    if (String(input) === "/api/auth/me") return Promise.resolve(jsonResponse(session, authStatus));
    if (init?.method === "POST") {
      posts += 1;
      postedBody = JSON.parse(String(init.body));
      return Promise.resolve(jsonResponse({ ...detail, status: "CHANGES_REQUESTED", currentPendingRound: null }));
    }
    return Promise.resolve(jsonResponse(detail));
  }));
  render(<UniEventProvider><Controls /><ManagementPageShell><ReviewDetail eventId="evt" /></ManagementPageShell></UniEventProvider>);
  await screen.findByText("Review authority test");
  const reason = screen.getByRole("textbox");
  fireEvent.change(reason, { target: { value: "Keep this review reason" } });
  fireEvent.click(screen.getByRole("button", { name: "Yêu cầu chỉnh sửa" }));
  await screen.findByRole("dialog");
  authStatus = 500;
  // Model a background/session probe while the confirmation is already open.
  fireEvent.click(screen.getByTestId("session-probe"));
  await waitFor(() => expect(screen.getByTestId("authority").textContent).toBe("degraded"));
  fireEvent.click(screen.getByRole("button", { name: "Xác nhận quyết định" }));
  await act(async () => {});
  expect(posts).toBe(0);
  expect(reason).toHaveValue("Keep this review reason");
  authStatus = 200;
  fireEvent.click(screen.getByTestId("session-probe"));
  await waitFor(() => expect(screen.getByTestId("authority").textContent).toBe("verified"));
  expect(reason).toHaveValue("Keep this review reason");
  fireEvent.click(screen.getByRole("button", { name: "Xác nhận quyết định" }));
  await waitFor(() => expect(posts).toBe(1));
  expect(postedBody).toEqual({ roundId: "round_a", decision: "CHANGES_REQUESTED", reason: "Keep this review reason" });
});
