"use client";

import Link from "next/link";
import { authHref, authReturnTarget } from "./auth-links";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { Suspense, createContext, useContext, useEffect, useRef, useState } from "react";
import type { ReactNode } from "react";
import {
  AlertTriangle,
  BarChart3,
  Building2,
  CalendarDays,
  ClipboardCheck,
  FileText,
  FlaskConical,
  LayoutDashboard,
  LogIn,
  LogOut,
  Menu,
  PanelLeft,
  QrCode,
  RefreshCw,
  ScrollText,
  ShieldCheck,
  Ticket,
  UserCircle,
  Users,
  X,
} from "lucide-react";
import { BrandMark } from "../../components/ui/brand-mark";
import { roleLabels, scopeLabels } from "../role-assignment";
import { createFixtures, fixtureMode, hasRole } from "./fixtures";
import type { Fixtures, Session } from "./fixtures";
import { createSalesFixtures } from "./sales-fixtures";
import { DemoControls } from "./demo-controls";

const fixturesKey = "unievent.pa51.fixtures.v1";
const sessionKey = "unievent.pa51.session.v1";
const tabFixtureIntentToken = "unievent.pa51.fixture-intent=1";
const tabServerModeToken = "unievent.pa51.server-mode=1";
const VALID_ROLES = new Set([
  "ATTENDEE",
  "ORGANISER",
  "APPROVER",
  "CHECKER",
  "ADMINISTRATOR",
]);

type Auth =
  | { state: "loading" | "guest" | "unavailable" | "expired" }
  | { state: "ready"; session: Session; sample: boolean };
export type SessionAuthority =
  | "loading"
  | "verified"
  | "degraded"
  | "unverified"
  | "guest"
  | "expired"
  | "sample";
type SampleStorageStatus = "pending" | "absent" | "id" | "corrupted" | "denied";
type FixturesStorageStatus = "absent" | "valid" | "corrupted" | "denied";
type Update = (current: Fixtures) => void;
type Context = {
  auth: Auth;
  sessionAuthority: SessionAuthority;
  fixtures: Fixtures | null;
  sampleInvalid: boolean;
  sampleCorrupted: boolean;
  fixturesCorrupted: boolean;
  sampleStoragePending: boolean;
  fixtureIntent: boolean;
  dataModeBlocked: boolean;
  tabHadFixtureIntent: boolean;
  sessionBoundaryKey: string;
  sessionProbeDegraded: boolean;
  signInSample: (id: string) => Session | undefined;
  clearSampleSession: () => void;
  resetCorruptedFixtures: () => void;
  confirmServerMode: () => void;
  resetServerSessionBoundary: () => void;
  reportUnauthorized: () => void;
  signOut: () => Promise<void>;
  retrySession: () => void;
  update: (action: string | null, target: string, apply: Update) => string;
};
const UniEventContext = createContext<Context | null>(null);

export function sessionOwnerKey(session: Session, sample: boolean): string {
  const mode = sample ? "sample" : session.demo ? "demo" : "regular";
  const run = session.demo ? (session.demoRun ?? "") : "";
  return `${mode}:${session.id}:${run}`;
}

export function useUniEvent() {
  const context = useContext(UniEventContext);
  if (!context) throw new Error("UniEventProvider is missing");
  return context;
}

export function useOptionalUniEvent() {
  return useContext(UniEventContext);
}

type StoredSessionInspection =
  | { kind: "absent" }
  | { kind: "id"; id: string }
  | { kind: "corrupted" }
  | { kind: "denied" };

type StoredFixturesInspection =
  | { kind: "absent" }
  | { kind: "valid"; value: Fixtures }
  | { kind: "corrupted" }
  | { kind: "denied" };

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function hasWindowNameToken(token: string): boolean {
  if (!fixtureMode || typeof window === "undefined") return false;
  try {
    if (typeof window.name !== "string" || !window.name) return false;
    return window.name
      .split(";")
      .some((part) => part.trim() === token);
  } catch {
    return false;
  }
}

function setWindowNameToken(token: string, active: boolean) {
  if (!fixtureMode || typeof window === "undefined") return;
  try {
    const current = typeof window.name === "string" ? window.name : "";
    const rawParts = current.length > 0 ? current.split(";") : [];
    const filtered = rawParts.filter(
      (part) => part.length > 0 && part.trim() !== token,
    );
    if (active) filtered.push(token);
    window.name = filtered.join(";");
  } catch {
    // Ignore when browser restricts window.name writes.
  }
}

function readTabFixtureIntent(): boolean {
  return hasWindowNameToken(tabFixtureIntentToken);
}

function setTabFixtureIntent(active: boolean) {
  setWindowNameToken(tabFixtureIntentToken, active);
}

function readTabServerMode(): boolean {
  return hasWindowNameToken(tabServerModeToken);
}

function setTabServerMode(active: boolean) {
  setWindowNameToken(tabServerModeToken, active);
}

function inspectSessionStorage(): StoredSessionInspection {
  if (!fixtureMode) return { kind: "absent" };
  try {
    const raw = sessionStorage.getItem(sessionKey);
    if (raw === null) return { kind: "absent" };
    const parsed: unknown = JSON.parse(raw);
    if (typeof parsed === "string" && parsed.trim().length > 0) {
      return { kind: "id", id: parsed };
    }
    return { kind: "corrupted" };
  } catch (error) {
    if (error instanceof SyntaxError) return { kind: "corrupted" };
    return { kind: "denied" };
  }
}

function isValidRoleAssignment(value: unknown): boolean {
  if (!isPlainRecord(value)) return false;
  if (typeof value.role !== "string" || !VALID_ROLES.has(value.role)) {
    return false;
  }
  if (
    value.scopeType !== undefined &&
    value.scopeType !== null &&
    typeof value.scopeType !== "string"
  ) {
    return false;
  }
  if (
    value.scopeId !== undefined &&
    value.scopeId !== null &&
    typeof value.scopeId !== "string"
  ) {
    return false;
  }
  return true;
}

function isValidAccount(value: unknown): boolean {
  if (!isPlainRecord(value)) return false;
  return (
    typeof value.id === "string" &&
    value.id.trim().length > 0 &&
    typeof value.displayName === "string" &&
    typeof value.email === "string" &&
    typeof value.locked === "boolean" &&
    typeof value.verified === "boolean" &&
    Array.isArray(value.roles) &&
    value.roles.every(isValidRoleAssignment)
  );
}

function isValidOrganisation(value: unknown): boolean {
  if (!isPlainRecord(value)) return false;
  return (
    typeof value.id === "string" &&
    typeof value.name === "string" &&
    (value.approvalUnitId === undefined || typeof value.approvalUnitId === "string") &&
    (value.kind === "CLUB" || value.kind === "APPROVAL_UNIT") &&
    typeof value.active === "boolean"
  );
}

function isValidFixtureTicket(value: unknown): boolean {
  if (!isPlainRecord(value)) return false;
  return (
    typeof value.id === "string" &&
    typeof value.name === "string" &&
    typeof value.price === "number" &&
    Number.isFinite(value.price) &&
    typeof value.quantity === "number" &&
    Number.isFinite(value.quantity) &&
    typeof value.limit === "number" &&
    Number.isFinite(value.limit) &&
    typeof value.allocated === "number" &&
    Number.isFinite(value.allocated) &&
    isValidDate(value.salesStart) &&
    isValidDate(value.salesEnd)
  );
}

function isValidDate(value: unknown): boolean {
  return typeof value === "string" && Number.isFinite(Date.parse(value));
}

function isValidReviewRound(value: unknown): boolean {
  return isPlainRecord(value) &&
    Number.isInteger(value.number) &&
    isValidDate(value.submittedAt) &&
    (value.decision === undefined || ["Approved", "Rejected", "Changes Requested"].includes(String(value.decision))) &&
    (value.reason === undefined || typeof value.reason === "string");
}

function isValidFixturePoster(value: unknown): value is string {
  if (typeof value !== "string") return false;
  const trimmed = value.trim();
  if (!trimmed || /[\u0000-\u001F\u007F]/.test(trimmed)) return false;
  if (trimmed.startsWith("/") && !trimmed.startsWith("//") && !/\s/.test(trimmed)) {
    return true;
  }
  return /^data:image\/(?:png|jpeg|jpg|webp|gif|svg\+xml);base64,[A-Za-z0-9+/=\s]+$/i.test(
    trimmed,
  );
}

function isValidFixtureEvent(value: unknown, legacy: boolean): boolean {
  if (!isPlainRecord(value)) return false;
  return (
    typeof value.id === "string" &&
    typeof value.title === "string" &&
    typeof value.description === "string" &&
    typeof value.location === "string" &&
    isValidFixturePoster(value.poster) &&
    typeof value.clubId === "string" &&
    typeof value.unitId === "string" &&
    typeof value.capacity === "number" && Number.isFinite(value.capacity) &&
    isValidDate(value.start) && isValidDate(value.end) &&
    ["Draft", "Submitted", "Approved", "Rejected", "Changes Requested", "Published"].includes(String(value.status)) &&
    Array.isArray(value.tickets) &&
    value.tickets.every(isValidFixtureTicket) &&
    ((legacy && value.rounds === undefined) ||
      (Array.isArray(value.rounds) && value.rounds.every(isValidReviewRound))) &&
    ((legacy && value.checkerIds === undefined) ||
      (Array.isArray(value.checkerIds) &&
        value.checkerIds.every((id) => typeof id === "string")))
  );
}

function isValidAuditEntry(value: unknown): boolean {
  if (!isPlainRecord(value)) return false;
  return (
    typeof value.id === "string" &&
    isValidDate(value.at) &&
    typeof value.actor === "string" &&
    typeof value.action === "string" &&
    typeof value.target === "string"
  );
}

function isValidSalesFixtures(value: unknown): boolean {
  if (!isPlainRecord(value)) return false;
  if (!Array.isArray(value.reservations) || !Array.isArray(value.tickets)) {
    return false;
  }
  const reservationsValid = value.reservations.every(
    (item) =>
      isPlainRecord(item) &&
      typeof item.id === "string" &&
      typeof item.attendeeId === "string" &&
      typeof item.eventId === "string" &&
      typeof item.ticketTypeId === "string" &&
      typeof item.requestId === "string" && typeof item.invoice === "string" &&
      typeof item.amount === "number" && Number.isFinite(item.amount) &&
      isValidDate(item.expiresAt) &&
      (item.confirmedAt === undefined || isValidDate(item.confirmedAt)) &&
      (item.released === undefined || typeof item.released === "boolean") &&
      ["HOLDING", "CONFIRMED", "ISSUED", "EXPIRED"].includes(String(item.status)),
  );
  const ticketsValid = value.tickets.every(
    (item) =>
      isPlainRecord(item) &&
      typeof item.id === "string" &&
      typeof item.reservationId === "string" &&
      typeof item.qr === "string" && isValidDate(item.issuedAt) &&
      (item.checkIn === undefined || isValidDate(item.checkIn)) &&
      (item.checkOut === undefined || isValidDate(item.checkOut)),
  );
  const exceptionsValid =
    value.exceptions === undefined ||
    (Array.isArray(value.exceptions) &&
      value.exceptions.every(
        (item) =>
          isPlainRecord(item) &&
          typeof item.id === "string" &&
          ["LATE_PAYMENT", "MISMATCH", "EXTRA_TRANSFER", "ISSUANCE_FAILURE", "EMAIL_FAILURE"].includes(String(item.kind)) &&
          typeof item.receipt === "string" &&
          typeof item.amount === "number" && Number.isFinite(item.amount) &&
          (item.reservationId === undefined || typeof item.reservationId === "string") &&
          (item.resolution === undefined || typeof item.resolution === "string") &&
          (item.refund === undefined || (isPlainRecord(item.refund) &&
            typeof item.refund.reference === "string" && isValidDate(item.refund.at) &&
            typeof item.refund.amount === "number" && Number.isFinite(item.refund.amount) &&
            typeof item.refund.proof === "string" && typeof item.refund.reason === "string" &&
            typeof item.refund.notified === "string")),
      ));
  return reservationsValid && ticketsValid && exceptionsValid;
}

function isValidFixtures(value: unknown): value is Fixtures {
  if (!isPlainRecord(value)) return false;
  if (
    !Array.isArray(value.accounts) ||
    !Array.isArray(value.organisations) ||
    !Array.isArray(value.events) ||
    !Array.isArray(value.audit)
  ) {
    return false;
  }
  if (
    !value.accounts.every(isValidAccount) ||
    !value.organisations.every(isValidOrganisation) ||
    !value.events.every((event) => isValidFixtureEvent(event, value.sales === undefined)) ||
    !value.audit.every(isValidAuditEntry)
  ) {
    return false;
  }
  if (value.sales !== undefined && !isValidSalesFixtures(value.sales)) {
    return false;
  }
  return true;
}

function inspectFixturesStorage(): StoredFixturesInspection {
  if (!fixtureMode) return { kind: "absent" };
  try {
    const raw = sessionStorage.getItem(fixturesKey);
    if (raw === null) return { kind: "absent" };
    const parsed: unknown = JSON.parse(raw);
    if (!isValidFixtures(parsed)) return { kind: "corrupted" };
    return { kind: "valid", value: parsed };
  } catch (error) {
    if (error instanceof SyntaxError) return { kind: "corrupted" };
    return { kind: "denied" };
  }
}

function writeStorage(key: string, value: unknown) {
  try {
    sessionStorage.setItem(key, JSON.stringify(value));
  } catch {
    // The preview remains usable in memory when storage is unavailable.
  }
}

function removeStorage(key: string) {
  try {
    sessionStorage.removeItem(key);
  } catch {
    // Ignore when storage is unavailable.
  }
}

function initialsOf(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return "U";
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
}

export function UniEventProvider({ children }: { children: ReactNode }) {
  const pathname = usePathname();
  const [fixtures, setFixtures] = useState<Fixtures | null>(null);
  const latest = useRef<Fixtures | null>(null);
  const [sampleId, setSampleId] = useState<string | null>(null);
  const [sampleStorageStatus, setSampleStorageStatus] =
    useState<SampleStorageStatus>(fixtureMode ? "pending" : "absent");
  const [fixturesStorageStatus, setFixturesStorageStatus] =
    useState<FixturesStorageStatus>("absent");
  const [tabHadFixtureIntent, setTabHadFixtureIntent] = useState(false);
  const [explicitServerMode, setExplicitServerMode] = useState(false);
  const [apiAuth, setApiAuth] = useState<Auth>({ state: "loading" });
  const [attempt, setAttempt] = useState(0);
  const [boundaryEpoch, setBoundaryEpoch] = useState(0);
  const [sessionProbeDegraded, setSessionProbeDegraded] = useState(false);
  const signedIn = useRef(false);
  const lastVerifiedOwnerKeyRef = useRef<string | null>(null);
  const prevAuthKindRef = useRef<Auth["state"]>("loading");
  const sessionProbeRef = useRef<AbortController | null>(null);
  const boundaryEpochRef = useRef(0);
  const signingOutRef = useRef(false);

  function advanceBoundary() {
    boundaryEpochRef.current += 1;
    setBoundaryEpoch(boundaryEpochRef.current);
  }

  function revokeSessionProbe() {
    sessionProbeRef.current?.abort();
    sessionProbeRef.current = null;
  }

  useEffect(() => {
    if (!fixtureMode) return;
    let active = true;
    queueMicrotask(() => {
      if (!active) return;
      const fixturesInspected = inspectFixturesStorage();
      setFixturesStorageStatus(fixturesInspected.kind);
      const validStored =
        fixturesInspected.kind === "valid" ? fixturesInspected.value : undefined;
      const seed = createFixtures();
      const data: Fixtures =
        validStored && !validStored.sales
          ? {
              ...validStored,
              accounts: [
                ...validStored.accounts,
                ...seed.accounts.filter(
                  (account) =>
                    !validStored.accounts.some(
                      (existing) => existing.id === account.id,
                    ),
                ),
              ],
              events: validStored.events.map((event) => ({
                ...event,
                rounds: Array.isArray(event.rounds) ? event.rounds : [],
                checkerIds: Array.isArray(event.checkerIds)
                  ? event.checkerIds
                  : [],
                tickets: Array.isArray(event.tickets)
                  ? event.tickets.map((ticket) =>
                      ticket.id === "tt_locked" || ticket.id === "tt_free_open"
                        ? { ...ticket, allocated: 0 }
                        : ticket,
                    )
                  : [],
              })),
              sales: createSalesFixtures(),
            }
          : validStored
            ? {
                ...validStored,
                sales: {
                  ...validStored.sales,
                  exceptions: Array.isArray(validStored.sales.exceptions)
                    ? validStored.sales.exceptions
                    : [],
                },
              }
            : seed;
      if (fixturesInspected.kind === "absent" || (validStored && !validStored.sales)) {
        writeStorage(fixturesKey, data);
      }
      latest.current = data;
      setFixtures(data);

      const inspected = inspectSessionStorage();
      const hadTabIntent = readTabFixtureIntent();
      const hadExplicitServer = readTabServerMode();
      if (inspected.kind === "id") {
        setTabServerMode(false);
        setTabFixtureIntent(true);
        setTabHadFixtureIntent(true);
      } else if (inspected.kind === "denied") {
        if (hadExplicitServer && !hadTabIntent) {
          setExplicitServerMode(true);
        }
        setTabHadFixtureIntent(hadTabIntent);
      } else if (inspected.kind === "absent") {
        // A missing persisted ID cannot erase explicit fixture intent. Writes
        // may have failed while reads still work, or storage may be evicted.
        if (hadExplicitServer && !hadTabIntent) {
          setExplicitServerMode(true);
        }
        setTabHadFixtureIntent(hadTabIntent);
      } else {
        setTabServerMode(false);
        setTabHadFixtureIntent(true);
      }
      setSampleStorageStatus(inspected.kind);
      setSampleId(inspected.kind === "id" ? inspected.id : null);
    });
    return () => {
      active = false;
    };
  }, []);

  const sampleCorrupted = fixtureMode && sampleStorageStatus === "corrupted";
  const fixturesCorrupted =
    fixtureMode && fixturesStorageStatus === "corrupted";
  const sampleStoragePending =
    fixtureMode && sampleStorageStatus === "pending";
  const dataModeBlocked =
    fixtureMode &&
    (sampleStorageStatus === "denied" ||
      (sampleStorageStatus === "absent" && tabHadFixtureIntent)) &&
    !explicitServerMode &&
    sampleId === null;
  const fixtureIntent =
    fixtureMode && (sampleId !== null || sampleCorrupted);

  useEffect(() => {
    if (fixtureMode) {
      if (sampleStorageStatus === "pending") return;
      if (fixtureIntent || dataModeBlocked) return;
      if (!explicitServerMode) {
        const inspected = inspectSessionStorage();
        if (
          inspected.kind === "id" ||
          inspected.kind === "corrupted" ||
          inspected.kind === "denied"
        ) {
          return;
        }
      }
    }
    const controller = new AbortController();
    sessionProbeRef.current = controller;
    async function loadSession() {
      try {
        const response = await fetch("/api/auth/me", {
          cache: "no-store",
          signal: controller.signal,
        });
        if (controller.signal.aborted) return;
        if (response.status === 401) {
          setSessionProbeDegraded(false);
          const hadOwnerOrUnverified =
            lastVerifiedOwnerKeyRef.current !== null ||
            prevAuthKindRef.current === "unavailable";
          lastVerifiedOwnerKeyRef.current = null;
          const nextState: Auth["state"] = signedIn.current
            ? "expired"
            : "guest";
          prevAuthKindRef.current = nextState;
          if (hadOwnerOrUnverified) {
            advanceBoundary();
          }
          setApiAuth({ state: nextState });
          return;
        }
        if (!response.ok) throw new Error();
        const session: Session = await response.json();
        if (controller.signal.aborted) return;
        setSessionProbeDegraded(false);
        const nextOwnerKey = sessionOwnerKey(session, false);
        const prevOwnerKey = lastVerifiedOwnerKeyRef.current;
        const prevKind = prevAuthKindRef.current;
        const shouldResetBoundary =
          (prevOwnerKey !== null && prevOwnerKey !== nextOwnerKey) ||
          prevKind === "guest" ||
          prevKind === "expired";
        lastVerifiedOwnerKeyRef.current = nextOwnerKey;
        signedIn.current = true;
        prevAuthKindRef.current = "ready";
        if (shouldResetBoundary) {
          advanceBoundary();
        }
        setApiAuth({ state: "ready", session, sample: false });
      } catch {
        if (controller.signal.aborted) return;
        if (lastVerifiedOwnerKeyRef.current !== null) {
          // Transient 5xx/network probe failure after a verified session:
          // keep the verified shell/form intact and surface retry feedback.
          setSessionProbeDegraded(true);
          return;
        }
        prevAuthKindRef.current = "unavailable";
        setApiAuth({ state: "unavailable" });
      }
    }
    void loadSession();
    return () => controller.abort();
  }, [
    pathname,
    attempt,
    sampleId,
    sampleStorageStatus,
    fixtureIntent,
    dataModeBlocked,
    explicitServerMode,
  ]);

  const sample = fixtures?.accounts.find(
    (account) =>
      Boolean(account) &&
      account.id === sampleId &&
      account.verified &&
      !account.locked,
  );
  const sampleInvalid = Boolean(
    fixtureMode &&
      (sampleCorrupted ||
        (sampleId && fixturesCorrupted) ||
        (sampleId && fixtures && !sample)),
  );
  const auth: Auth = sampleStoragePending
    ? { state: "loading" }
    : dataModeBlocked
      ? { state: "guest" }
      : sampleCorrupted || (sampleId && fixturesCorrupted)
        ? { state: "expired" }
        : sampleId
          ? sample
            ? { state: "ready", session: sample, sample: true }
            : { state: "expired" }
          : apiAuth;

  const sessionAuthority: SessionAuthority =
    sampleStoragePending || auth.state === "loading"
      ? "loading"
      : auth.state === "ready"
        ? auth.sample
          ? "sample"
          : sessionProbeDegraded
            ? "degraded"
            : "verified"
        : auth.state === "unavailable"
          ? "unverified"
          : auth.state;

  function signInSample(id: string) {
    const account = latest.current?.accounts.find(
      (item) => Boolean(item) && item.id === id && item.verified && !item.locked,
    );
    if (!fixtureMode || !account) return;
    revokeSessionProbe();
    setExplicitServerMode(false);
    setTabServerMode(false);
    setTabFixtureIntent(true);
    setTabHadFixtureIntent(true);
    setSampleStorageStatus("id");
    setSampleId(id);
    advanceBoundary();
    writeStorage(sessionKey, id);
    return account;
  }

  function resetCorruptedFixtures() {
    if (!fixtureMode) return;
    const fresh = createFixtures();
    latest.current = fresh;
    setFixtures(fresh);
    setFixturesStorageStatus("valid");
    writeStorage(fixturesKey, fresh);
    advanceBoundary();
  }

  function clearSampleSession() {
    revokeSessionProbe();
    removeStorage(sessionKey);
    setTabFixtureIntent(false);
    setTabServerMode(inspectSessionStorage().kind === "denied");
    setTabHadFixtureIntent(false);
    if (fixturesStorageStatus === "corrupted") {
      const fresh = createFixtures();
      latest.current = fresh;
      setFixtures(fresh);
      setFixturesStorageStatus("valid");
      writeStorage(fixturesKey, fresh);
    }
    setSampleId(null);
    setExplicitServerMode(true);
    setSampleStorageStatus("absent");
    setSessionProbeDegraded(false);
    lastVerifiedOwnerKeyRef.current = null;
    prevAuthKindRef.current = "loading";
    advanceBoundary();
    setApiAuth({ state: "loading" });
    setAttempt((value) => value + 1);
  }

  function confirmServerMode() {
    revokeSessionProbe();
    removeStorage(sessionKey);
    setTabFixtureIntent(false);
    setTabServerMode(inspectSessionStorage().kind === "denied");
    setTabHadFixtureIntent(false);
    setSampleId(null);
    setExplicitServerMode(true);
    setSessionProbeDegraded(false);
    lastVerifiedOwnerKeyRef.current = null;
    prevAuthKindRef.current = "loading";
    advanceBoundary();
    setApiAuth({ state: "loading" });
    setAttempt((value) => value + 1);
  }

  function resetServerSessionBoundary() {
    revokeSessionProbe();
    setSessionProbeDegraded(false);
    lastVerifiedOwnerKeyRef.current = null;
    prevAuthKindRef.current = "loading";
    advanceBoundary();
    setApiAuth({ state: "loading" });
    setAttempt((value) => value + 1);
  }

  function reportUnauthorized() {
    if (signingOutRef.current) return;
    if (sampleId || sampleCorrupted || dataModeBlocked) return;
    // A response owned by an unmounted boundary must not expire its successor.
    if (boundaryEpoch !== boundaryEpochRef.current) return;
    revokeSessionProbe();
    setSessionProbeDegraded(false);
    lastVerifiedOwnerKeyRef.current = null;
    prevAuthKindRef.current = "expired";
    advanceBoundary();
    setApiAuth({ state: "expired" });
  }

  async function signOut() {
    if (sampleId || sampleCorrupted || dataModeBlocked) {
      clearSampleSession();
      return;
    }
    signingOutRef.current = true;
    revokeSessionProbe();
    try {
      const response = await fetch("/api/auth/logout", { method: "POST" });
      if (!response.ok && response.status !== 401) throw new Error();
      revokeSessionProbe();
      signedIn.current = false;
      lastVerifiedOwnerKeyRef.current = null;
      prevAuthKindRef.current = "guest";
      setSessionProbeDegraded(false);
      advanceBoundary();
      setApiAuth({ state: "guest" });
    } finally {
      signingOutRef.current = false;
    }
  }

  function update(action: string | null, target: string, apply: Update) {
    if (!latest.current || auth.state !== "ready" || !auth.sample)
      return "Phiên hoặc dữ liệu mẫu không còn khả dụng.";
    try {
      const next = structuredClone(latest.current);
      apply(next);
      if (action)
        next.audit.unshift({
          id: crypto.randomUUID(),
          at: new Date().toISOString(),
          actor: auth.session.displayName,
          action,
          target,
        });
      latest.current = next;
      writeStorage(fixturesKey, next);
      setFixtures(next);
      return "";
    } catch (error) {
      return error instanceof Error ? error.message : "Không thể lưu thao tác.";
    }
  }

  return (
    <UniEventContext.Provider
      value={{
        auth,
        sessionAuthority,
        fixtures,
        sampleInvalid,
        sampleCorrupted,
        fixturesCorrupted,
        sampleStoragePending,
        fixtureIntent,
        dataModeBlocked,
        tabHadFixtureIntent,
        sessionBoundaryKey: `session-${boundaryEpoch}`,
        sessionProbeDegraded,
        signInSample,
        clearSampleSession,
        resetCorruptedFixtures,
        confirmServerMode,
        resetServerSessionBoundary,
        reportUnauthorized,
        signOut,
        update,
        retrySession: () => setAttempt((value) => value + 1),
      }}
    >
      {children}
    </UniEventContext.Provider>
  );
}

export type RoleLinkItem = {
  href: string;
  name: string;
  visible: boolean;
  group: "personal" | "organiser" | "approver" | "checker" | "admin";
};

export function roleLinks(session: Session, sample: boolean) {
  return [
    {
      href: sample ? "/workspace/my-tickets" : "/my-tickets",
      name: "Vé của tôi",
      visible: hasRole(session, "ATTENDEE"),
      group: "personal" as const,
    },
    {
      href: sample ? "/workspace/proposals" : "/proposals",
      name: "Đề xuất và sự kiện",
      visible: hasRole(session, "ORGANISER"),
      group: "organiser" as const,
    },
    {
      href: "/workspace/reports",
      name: "Báo cáo sự kiện",
      visible: hasRole(session, "ORGANISER"),
      group: "organiser" as const,
    },
    {
      href: sample ? "/workspace/reviews" : "/reviews",
      name: "Hàng đợi duyệt",
      visible: hasRole(session, "APPROVER"),
      group: "approver" as const,
    },
    {
      href: sample ? "/workspace/checker" : "/scanner",
      name: "Soát vé",
      visible: hasRole(session, "CHECKER"),
      group: "checker" as const,
    },
    {
      href: sample ? "/workspace/roles" : "/admin/roles",
      name: "Cấp quyền",
      visible: hasRole(session, "ADMINISTRATOR"),
      group: "admin" as const,
    },
    {
      href: sample ? "/workspace/organisations" : "/admin/organisations",
      name: "Tổ chức",
      visible: hasRole(session, "ADMINISTRATOR"),
      group: "admin" as const,
    },
    {
      href: sample ? "/workspace/accounts" : "/admin/accounts",
      name: "Quản lý tài khoản",
      visible: hasRole(session, "ADMINISTRATOR"),
      group: "admin" as const,
    },
    {
      href: sample ? "/workspace/audit" : "/admin/audit",
      name: "Nhật ký thao tác",
      visible: hasRole(session, "ADMINISTRATOR"),
      group: "admin" as const,
    },
    {
      href: sample ? "/workspace/payment-exceptions" : "/payment-exceptions",
      name: "Ngoại lệ thanh toán",
      visible: hasRole(session, "ADMINISTRATOR"),
      group: "admin" as const,
    },
  ].filter((link) => link.visible);
}

function NavIcon({ href }: { href: string }) {
  const props = { size: 17, strokeWidth: 1.9, "aria-hidden": true as const };
  if (href === "/me") return <UserCircle {...props} />;
  if (href.includes("my-tickets")) return <Ticket {...props} />;
  if (href.includes("proposals")) return <FileText {...props} />;
  if (href.includes("reports")) return <BarChart3 {...props} />;
  if (href.includes("reviews")) return <ClipboardCheck {...props} />;
  if (href.includes("scanner") || href.includes("checker")) return <QrCode {...props} />;
  if (href.includes("roles")) return <ShieldCheck {...props} />;
  if (href.includes("organisations")) return <Building2 {...props} />;
  if (href.includes("accounts")) return <Users {...props} />;
  if (href.includes("audit")) return <ScrollText {...props} />;
  if (href.includes("payment-exceptions")) return <AlertTriangle {...props} />;
  return <LayoutDashboard {...props} />;
}

export function signInDestination(session: Session, sample = true) {
  const roles = new Set(session.roles.map(({ role }) => role));
  if (roles.size === 1 && roles.has("ATTENDEE")) return "/";
  if (roles.size === 1 && roles.has("CHECKER"))
    return sample ? "/workspace/checker" : "/scanner";
  return "/me";
}

export function HeaderLogin() {
  const pathname = usePathname();
  const params = useSearchParams();
  const next =
    pathname === "/register" || pathname === "/login"
      ? params.get("next")
      : pathname + (params.size ? "?" + params.toString() : "");
  const active = pathname === "/login";
  return (
    <Link
      href={authHref("/login", authReturnTarget(next))}
      className={`ue-header-login-btn ${active ? "is-active" : ""}`}
      aria-current={active ? "page" : undefined}
    >
      <LogIn size={16} aria-hidden="true" />
      <span>Đăng nhập</span>
    </Link>
  );
}

export function toFixtureEquivalentPath(path: string | null): string | null {
  if (!path) return null;
  const cleanPath = path.split("?")[0];
  if (cleanPath === "/admin/roles") return "/workspace/roles";
  if (cleanPath === "/admin/organisations") return "/workspace/organisations";
  if (cleanPath === "/admin/accounts") return "/workspace/accounts";
  if (cleanPath === "/admin/audit") return "/workspace/audit";
  if (cleanPath === "/payment-exceptions") return "/workspace/payment-exceptions";
  if (cleanPath.startsWith("/payment-exceptions/")) {
    return `/workspace${cleanPath}`;
  }
  if (cleanPath === "/proposals") return "/workspace/proposals";
  if (cleanPath === "/proposals/new") return "/workspace/proposals/new";
  if (cleanPath.startsWith("/proposals/")) {
    return `/workspace${cleanPath}`;
  }
  const ticketTypesMatch = /^\/organiser\/events\/([^/]+)\/ticket-types$/.exec(
    cleanPath,
  );
  if (ticketTypesMatch) {
    return `/workspace/proposals/${ticketTypesMatch[1]}/tickets`;
  }
  const checkersMatch = /^\/organiser\/events\/([^/]+)\/checkers$/.exec(
    cleanPath,
  );
  if (checkersMatch) {
    return `/workspace/proposals/${checkersMatch[1]}/staff`;
  }
  if (cleanPath === "/reviews" || cleanPath.startsWith("/reviews/")) {
    return `/workspace${cleanPath}`;
  }
  if (cleanPath === "/scanner") {
    const queryIndex = path.indexOf("?");
    if (queryIndex !== -1) {
      const search = new URLSearchParams(path.slice(queryIndex + 1));
      const eventId = search.get("eventId");
      if (eventId && /^[A-Za-z0-9_-]{1,80}$/.test(eventId)) {
        return `/workspace/checker?eventId=${encodeURIComponent(eventId)}`;
      }
    }
    return "/workspace/checker";
  }
  if (cleanPath === "/my-tickets" || cleanPath.startsWith("/my-tickets/")) {
    return `/workspace${cleanPath}`;
  }
  if (cleanPath.startsWith("/orders/")) return `/workspace${cleanPath}`;
  const eventTicketsMatch = /^\/events\/([^/]+)\/tickets$/.exec(cleanPath);
  if (eventTicketsMatch) return `/events/${eventTicketsMatch[1]}`;
  return null;
}

export function toServerEquivalentPath(path: string | null): string | null {
  if (!path) return null;
  const queryIndex = path.indexOf("?");
  const cleanPath = queryIndex === -1 ? path : path.slice(0, queryIndex);
  const rawQuery = queryIndex === -1 ? "" : path.slice(queryIndex + 1);

  if (cleanPath === "/workspace") return "/me";
  if (cleanPath === "/workspace/reports" || cleanPath.startsWith("/workspace/reports/")) {
    return path;
  }
  if (cleanPath === "/workspace/roles") return "/admin/roles";
  if (cleanPath === "/workspace/organisations") return "/admin/organisations";
  if (cleanPath === "/workspace/accounts") return "/admin/accounts";
  if (cleanPath === "/workspace/audit") return "/admin/audit";
  if (
    cleanPath === "/workspace/payment-exceptions" ||
    cleanPath.startsWith("/workspace/payment-exceptions/")
  ) {
    return cleanPath.slice("/workspace".length);
  }
  if (
    cleanPath === "/workspace/my-tickets" ||
    cleanPath.startsWith("/workspace/my-tickets/")
  ) {
    return cleanPath.slice("/workspace".length);
  }
  if (cleanPath.startsWith("/workspace/orders/")) {
    return cleanPath.slice("/workspace".length);
  }
  const proposalTicketsMatch = /^\/workspace\/proposals\/([A-Za-z0-9_-]+)\/tickets$/.exec(
    cleanPath,
  );
  if (proposalTicketsMatch) {
    return `/organiser/events/${proposalTicketsMatch[1]}/ticket-types`;
  }
  const proposalStaffMatch = /^\/workspace\/proposals\/([A-Za-z0-9_-]+)\/staff$/.exec(
    cleanPath,
  );
  if (proposalStaffMatch) {
    return `/organiser/events/${proposalStaffMatch[1]}/checkers`;
  }
  if (
    cleanPath === "/workspace/proposals" ||
    cleanPath === "/workspace/proposals/new" ||
    /^\/workspace\/proposals\/[A-Za-z0-9_-]+(?:\/edit)?$/.test(cleanPath)
  ) {
    return cleanPath.slice("/workspace".length);
  }
  const reviewItemHistoryMatch = /^\/workspace\/reviews\/([A-Za-z0-9_-]+)\/history$/.exec(
    cleanPath,
  );
  if (reviewItemHistoryMatch) {
    return `/reviews/${reviewItemHistoryMatch[1]}`;
  }
  if (
    cleanPath === "/workspace/reviews" ||
    cleanPath === "/workspace/reviews/history" ||
    /^\/workspace\/reviews\/[A-Za-z0-9_-]+$/.test(cleanPath)
  ) {
    return cleanPath.slice("/workspace".length);
  }
  if (cleanPath === "/workspace/checker") {
    if (rawQuery) {
      const search = new URLSearchParams(rawQuery);
      const eventId = search.get("eventId");
      if (eventId && /^[A-Za-z0-9_-]{1,80}$/.test(eventId)) {
        return `/scanner?eventId=${encodeURIComponent(eventId)}`;
      }
    }
    return "/scanner";
  }
  return null;
}

// A Setup v0 session must see the same published events as the proposal API.
export function PublicEventSource({
  sample,
  children,
}: {
  sample: ReactNode;
  children: ReactNode;
}) {
  const {
    auth,
    retrySession,
    clearSampleSession,
    confirmServerMode,
    sampleInvalid,
    dataModeBlocked,
    tabHadFixtureIntent,
  } = useUniEvent();
  if (!fixtureMode) return children;
  if (auth.state === "loading")
    return <Feedback>Đang tải thông tin tài khoản…</Feedback>;
  if (auth.state === "ready" && !auth.sample) return children;
  return (
    <>
      {dataModeBlocked && (
        <div className="ue-alert ue-alert-warning" role="status">
          <div className="ue-alert-body ue-alert-inline-row">
            <span>
              {tabHadFixtureIntent
                ? "Trình duyệt đang chặn đọc lưu trữ của phiên dữ liệu mẫu. Đang giữ chế độ dữ liệu mẫu cục bộ và không gọi API máy chủ."
                : "Trình duyệt đang chặn đọc sessionStorage nên chưa thể xác định chế độ phiên. Chọn tiếp tục với máy chủ nếu bạn muốn đọc dữ liệu thật."}
            </span>
            <button
              type="button"
              className="secondary"
              onClick={confirmServerMode}
            >
              <span>Tiếp tục với phiên máy chủ thật</span>
            </button>
          </div>
        </div>
      )}
      {auth.state === "unavailable" && (
        <div className="ue-alert ue-alert-warning" role="status">
          <div className="ue-alert-body ue-alert-inline-row">
            <span>
              Không thể kiểm tra phiên máy chủ. Đang hiển thị danh mục dữ liệu mẫu
              cục bộ.
            </span>
            <button
              type="button"
              className="secondary"
              onClick={retrySession}
            >
              <RefreshCw size={14} aria-hidden="true" />
              <span>Thử lại</span>
            </button>
          </div>
        </div>
      )}
      {auth.state === "expired" && sampleInvalid && (
        <div className="ue-alert ue-alert-warning" role="status">
          <div className="ue-alert-body ue-alert-inline-row">
            <span>
              Phiên dữ liệu mẫu đã lưu không còn hợp lệ hoặc tài khoản đã bị khóa.
            </span>
            <button
              type="button"
              className="secondary"
              onClick={clearSampleSession}
            >
              <span>Thoát phiên mẫu</span>
            </button>
          </div>
        </div>
      )}
      {sample}
    </>
  );
}

export function PublicHeader() {
  const { auth } = useUniEvent();
  const pathname = usePathname() ?? "";
  const [openNavPath, setOpenNavPath] = useState("");
  const mobileBtnRef = useRef<HTMLButtonElement>(null);
  const mobileOpen = pathname === openNavPath;
  const links = auth.state === "ready" ? roleLinks(auth.session, auth.sample) : [];
  const apiLinks = links.filter(
    ({ href }) =>
      href === "/proposals" ||
      href === "/reviews" ||
      href.startsWith("/admin/") ||
      href === "/my-tickets" ||
      href === "/payment-exceptions" ||
      href === "/scanner" ||
      (auth.state === "ready" && !auth.sample && href === "/workspace/reports"),
  );
  const isEventsActive = pathname === "/" || pathname.startsWith("/events/");
  const isWorkspaceRoute =
    pathname === "/me" ||
    pathname.startsWith("/workspace") ||
    pathname.startsWith("/proposals") ||
    pathname.startsWith("/reviews") ||
    pathname.startsWith("/organiser") ||
    pathname.startsWith("/scanner") ||
    pathname.startsWith("/admin") ||
    pathname.startsWith("/payment-exceptions");
  const isWorkspaceActive = isWorkspaceRoute && pathname !== "/me";
  const isAccountActive = pathname === "/me";

  function isLinkActive(href: string) {
    return pathname === href || pathname.startsWith(href + "/");
  }

  const hasExtraMobileNav =
    auth.state === "ready" &&
    !isWorkspaceRoute &&
    (apiLinks.length > 0 || links.length > 0);
  const workspaceEntryHref =
    apiLinks.find((l) => l.href !== "/my-tickets")?.href ??
    apiLinks[0]?.href ??
    links[0]?.href;
  const collapseDesktopApiLinks = !isWorkspaceRoute && apiLinks.length > 3;
  const myTicketsApiLink = apiLinks.find((l) => l.href === "/my-tickets");

  useEffect(() => {
    if (!mobileOpen) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        setOpenNavPath("");
        mobileBtnRef.current?.focus();
      }
    };
    document.addEventListener("keydown", onKey);
    let cleanupMq: (() => void) | undefined;
    if (typeof window !== "undefined" && typeof window.matchMedia === "function") {
      const mq = window.matchMedia("(max-width: 768px)");
      const onMqChange = () => {
        if (!mq.matches) setOpenNavPath("");
      };
      mq.addEventListener("change", onMqChange);
      cleanupMq = () => mq.removeEventListener("change", onMqChange);
    }
    return () => {
      document.removeEventListener("keydown", onKey);
      cleanupMq?.();
    };
  }, [mobileOpen]);

  return (
    <header
      className="site-header"
      onKeyDown={(event) => {
        if (event.key === "Escape" && mobileOpen) {
          event.preventDefault();
          setOpenNavPath("");
          mobileBtnRef.current?.focus();
        }
      }}
    >
      <nav aria-label="Điều hướng chính" className="site-nav">
        <Link className="site-name" href="/" onClick={() => setOpenNavPath("")}>
          <BrandMark size={32} />
          <span className="ue-wordmark">
            <strong>UniEvent</strong>
            <span className="ue-wordmark-sub">VNU-HCMUS</span>
          </span>
        </Link>

        {/* Desktop navigation */}
        <div className="nav-links ue-desktop-nav">
          <Link
            href="/"
            className="ue-nav-pill"
            aria-current={isEventsActive ? "page" : undefined}
          >
            <CalendarDays size={16} aria-hidden="true" />
            <span>Sự kiện</span>
          </Link>

          {auth.state === "ready" ? (
            <>
              {isWorkspaceRoute && workspaceEntryHref ? (
                <Link
                  href={workspaceEntryHref}
                  className="ue-nav-pill"
                  aria-current={isWorkspaceActive ? "page" : undefined}
                >
                  <LayoutDashboard size={16} aria-hidden="true" />
                  <span>Khu vực làm việc</span>
                </Link>
              ) : collapseDesktopApiLinks && workspaceEntryHref ? (
                <>
                  {myTicketsApiLink && (
                    <Link
                      href={myTicketsApiLink.href}
                      className="ue-nav-pill"
                      aria-current={isLinkActive(myTicketsApiLink.href) ? "page" : undefined}
                    >
                      <Ticket size={16} aria-hidden="true" />
                      <span>{myTicketsApiLink.name}</span>
                    </Link>
                  )}
                  <Link
                    href={workspaceEntryHref}
                    className="ue-nav-pill"
                    aria-current={isWorkspaceActive ? "page" : undefined}
                  >
                    <LayoutDashboard size={16} aria-hidden="true" />
                    <span>Khu vực làm việc</span>
                  </Link>
                </>
              ) : (
                <>
                  {apiLinks.map(({ href, name }) => (
                    <Link
                      key={href}
                      href={href}
                      className="ue-nav-pill"
                      aria-current={isLinkActive(href) ? "page" : undefined}
                    >
                      <span>{name}</span>
                    </Link>
                  ))}
                  {!apiLinks.length && links.length > 0 && (
                    <Link
                      href={links[0].href}
                      className="ue-nav-pill"
                      aria-current={isWorkspaceActive ? "page" : undefined}
                    >
                      <LayoutDashboard size={16} aria-hidden="true" />
                      <span>Khu vực làm việc</span>
                    </Link>
                  )}
                </>
              )}
              <Link
                href="/me"
                className="ue-account-chip"
                aria-current={isAccountActive ? "page" : undefined}
              >
                <span className="ue-avatar-sm" aria-hidden="true">
                  {initialsOf(auth.session.displayName)}
                </span>
                <span>Tài khoản</span>
                {auth.session.demo && <strong className="ue-demo-tag">Demo</strong>}
              </Link>
            </>
          ) : (
            <Suspense fallback={<span className="ue-header-login-btn">Đăng nhập</span>}>
              <HeaderLogin />
            </Suspense>
          )}
        </div>

        {/* Mobile compact right actions */}
        <div className="ue-mobile-header-actions">
          {auth.state !== "ready" ? (
            <>
              <Link
                href="/"
                className="ue-mobile-compact-link"
                aria-current={isEventsActive ? "page" : undefined}
              >
                Sự kiện
              </Link>
              <Suspense fallback={<span className="ue-header-login-btn">Đăng nhập</span>}>
                <HeaderLogin />
              </Suspense>
            </>
          ) : (
            <>
              {isWorkspaceRoute && (
                <Link
                  href="/"
                  className="ue-mobile-compact-link"
                  aria-current={isEventsActive ? "page" : undefined}
                >
                  Sự kiện
                </Link>
              )}
              <Link
                href="/me"
                className="ue-avatar-btn"
                aria-current={isAccountActive ? "page" : undefined}
                onClick={() => setOpenNavPath("")}
              >
                <span aria-hidden="true">
                  {initialsOf(auth.session.displayName)}
                </span>
                <span className="sr-only">Tài khoản</span>
              </Link>
              {hasExtraMobileNav && (
                <button
                  ref={mobileBtnRef}
                  type="button"
                  className="ue-icon-menu-btn"
                  aria-expanded={mobileOpen}
                  aria-controls="mobile-site-nav"
                  aria-label={mobileOpen ? "Đóng menu điều hướng" : "Mở menu điều hướng"}
                  onClick={() => setOpenNavPath(mobileOpen ? "" : pathname)}
                >
                  {mobileOpen ? <X size={20} aria-hidden="true" /> : <Menu size={20} aria-hidden="true" />}
                </button>
              )}
            </>
          )}
        </div>
      </nav>

      {/* Mobile slide-down menu for authenticated users outside WorkspaceShell */}
      {auth.state === "ready" && mobileOpen && !isWorkspaceRoute && (
        <div id="mobile-site-nav" className="ue-mobile-nav-panel">
          <div className="ue-mobile-nav-inner">
            <div className="ue-mobile-user-meta">
              <span className="ue-avatar-sm" aria-hidden="true">
                {initialsOf(auth.session.displayName)}
              </span>
              <div>
                <strong>{auth.session.displayName}</strong>
                <span>{auth.sample ? "Phiên dữ liệu mẫu" : "Phiên đã đăng nhập"}</span>
              </div>
            </div>
            <Link
              href="/"
              className="ue-mobile-nav-item"
              aria-current={isEventsActive ? "page" : undefined}
              onClick={() => setOpenNavPath("")}
            >
              <CalendarDays size={17} aria-hidden="true" />
              <span>Sự kiện</span>
            </Link>
            {apiLinks.map(({ href, name }) => (
              <Link
                key={href}
                href={href}
                className="ue-mobile-nav-item"
                aria-current={isLinkActive(href) ? "page" : undefined}
                onClick={() => setOpenNavPath("")}
              >
                <NavIcon href={href} />
                <span>{name}</span>
              </Link>
            ))}
            {!apiLinks.length && links.length > 0 && (
              <Link
                href={links[0].href}
                className="ue-mobile-nav-item"
                aria-current={isWorkspaceActive ? "page" : undefined}
                onClick={() => setOpenNavPath("")}
              >
                <LayoutDashboard size={17} aria-hidden="true" />
                <span>Khu vực làm việc</span>
              </Link>
            )}
            <Link
              href="/me"
              className="ue-mobile-nav-item"
              aria-current={isAccountActive ? "page" : undefined}
              onClick={() => setOpenNavPath("")}
            >
              <UserCircle size={17} aria-hidden="true" />
              <span>Tài khoản</span>
            </Link>
          </div>
        </div>
      )}
    </header>
  );
}

export function SiteFooter() {
  return (
    <footer className="site-footer">
      <div className="site-footer-inner">
        <div className="site-footer-brand">
          <span className="ue-footer-brand-name">
            <BrandMark size={22} />
            <strong>UniEvent</strong>
          </span>
          <span className="ue-footer-sep" aria-hidden="true">·</span>
          <span>
            ĐH Khoa học Tự nhiên, <span className="ue-nowrap">ĐHQG-HCM</span>
          </span>
        </div>
        <p className="site-footer-note">
          Hệ thống quản lý sự kiện và vé điện tử · Nhóm T07
        </p>
      </div>
    </footer>
  );
}

export function PublicDemoControls() {
  const { auth } = useUniEvent();
  return auth.state === "ready" && !auth.sample ? (
    <DemoControls
      key={sessionOwnerKey(auth.session, false)}
      session={auth.session}
    />
  ) : null;
}

export function Feedback({
  children,
  kind = "info",
}: {
  children: ReactNode;
  kind?: "info" | "error" | "success";
}) {
  return (
    <div
      className={"feedback " + kind}
      role={kind === "error" ? "alert" : "status"}
    >
      {children}
    </div>
  );
}

export function AccessRequired({
  children,
}: {
  children: (session: Session) => ReactNode;
}) {
  const {
    auth,
    retrySession,
    dataModeBlocked,
    tabHadFixtureIntent,
    confirmServerMode,
    fixturesCorrupted,
    resetCorruptedFixtures,
    clearSampleSession,
  } = useUniEvent();
  const pathname = usePathname();
  const router = useRouter();
  const loginPath =
    "/login?" +
    new URLSearchParams({
      next: pathname,
      ...(auth.state === "expired" ? { expired: "1" } : {}),
    });
  useEffect(() => {
    if (!dataModeBlocked && !fixturesCorrupted && auth.state === "expired") {
      router.replace(loginPath);
    }
  }, [auth.state, dataModeBlocked, fixturesCorrupted, loginPath, router]);
  if (dataModeBlocked) {
    return (
      <section
        className="ue-form-section"
        role="alert"
        data-testid="sample-mode-api-block"
      >
        <h1>
          {tabHadFixtureIntent
            ? "Không thể đọc phiên dữ liệu mẫu đã chọn"
            : "Không xác định được nguồn dữ liệu của tab này"}
        </h1>
        <p>
          Trình duyệt đang chặn quyền đọc lưu trữ phiên mẫu. Hãy chọn lại nguồn
          dữ liệu rõ ràng trước khi tiếp tục.
        </p>
        <div className="actions">
          <Link className="button" href={loginPath}>
            Mở lại trang đăng nhập
          </Link>
          <button
            type="button"
            className="secondary"
            onClick={confirmServerMode}
          >
            Tiếp tục với phiên máy chủ thật
          </button>
        </div>
      </section>
    );
  }
  if (fixturesCorrupted) {
    return (
      <section
        className="ue-form-section"
        role="alert"
        data-testid="sample-mode-api-block"
      >
        <h1>Dữ liệu mẫu lưu trong trình duyệt không hợp lệ</h1>
        <p>
          Cấu trúc dữ liệu mẫu trong tab đã bị hỏng. Bạn có thể khôi phục dữ
          liệu mẫu mặc định hoặc thoát phiên mẫu để dùng API thật.
        </p>
        <div className="actions">
          <button type="button" onClick={resetCorruptedFixtures}>
            Khôi phục dữ liệu mẫu mặc định
          </button>
          <button
            type="button"
            className="secondary"
            onClick={clearSampleSession}
          >
            Thoát phiên mẫu để dùng API thật
          </button>
        </div>
      </section>
    );
  }
  if (auth.state === "ready") return children(auth.session);
  if (auth.state === "loading")
    return <Feedback>Đang tải thông tin tài khoản…</Feedback>;
  if (auth.state === "unavailable")
    return (
      <Feedback kind="error">
        Không thể tải phiên.{" "}
        <button className="secondary" onClick={retrySession}>
          Thử lại
        </button>{" "}
        <Link href="/login">Đăng nhập</Link>
      </Feedback>
    );
  return (
    <Feedback>
      <p>
        {auth.state === "expired"
          ? "Phiên đã hết hạn hoặc quyền truy cập đã bị thu hồi."
          : "Bạn cần đăng nhập để mở trang này."}
      </p>
      <Link className="button" href={loginPath}>
        Đăng nhập
      </Link>
    </Feedback>
  );
}

const GROUP_TITLES: Record<RoleLinkItem["group"], string> = {
  organiser: "Tổ chức sự kiện",
  approver: "Phê duyệt",
  checker: "Soát vé",
  admin: "Quản trị hệ thống",
  personal: "Cá nhân",
};

const GROUP_ORDER: RoleLinkItem["group"][] = [
  "organiser",
  "approver",
  "checker",
  "admin",
  "personal",
];

function WorkspaceChrome({
  session,
  sampleData,
}: {
  session: Session;
  sampleData?: boolean;
}) {
  const pathname = usePathname();
  const [openMenuPath, setOpenMenuPath] = useState("");
  const [isMobileViewport, setIsMobileViewport] = useState(false);
  const menu = useRef<HTMLButtonElement>(null);
  const sidebarRef = useRef<HTMLElement>(null);
  const closeBtnRef = useRef<HTMLButtonElement>(null);
  const restoreFocusRef = useRef(false);
  const menuOpen = pathname === openMenuPath;
  const drawerDialogOpen = menuOpen && isMobileViewport;
  const { auth } = useUniEvent();
  const isSampleSession = auth.state === "ready" && auth.sample;
  const showingSample = sampleData ?? isSampleSession;
  const allRoleLinks = roleLinks(session, isSampleSession);

  useEffect(() => {
    if (typeof window === "undefined" || typeof window.matchMedia !== "function") {
      return;
    }
    const mq = window.matchMedia("(max-width: 1024px)");
    const sync = () => {
      setIsMobileViewport(mq.matches);
      if (!mq.matches) setOpenMenuPath("");
    };
    sync();
    mq.addEventListener("change", sync);
    return () => mq.removeEventListener("change", sync);
  }, []);

  useEffect(() => {
    if (!drawerDialogOpen) return;

    const backgroundNodes = Array.from(
      document.querySelectorAll<HTMLElement>(
        '.skip-link, header.site-header, section[aria-label="Phiên demo"], footer.site-footer, .ue-workspace-mobile-bar, .workspace-content',
      ),
    );
    const prevInert = backgroundNodes.map((node) => node.inert);
    for (const node of backgroundNodes) {
      node.inert = true;
    }

    const triggerEl = menu.current;
    closeBtnRef.current?.focus();

    function onKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") {
        event.preventDefault();
        restoreFocusRef.current = true;
        setOpenMenuPath("");
        return;
      }
      if (event.key !== "Tab" || !sidebarRef.current) return;
      const focusables = Array.from(
        sidebarRef.current.querySelectorAll<HTMLElement>(
          'button:not([disabled]), a[href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])',
        ),
      ).filter((el) => {
        if (el.hasAttribute("hidden") || el.getAttribute("aria-hidden") === "true") {
          return false;
        }
        const style = window.getComputedStyle(el);
        return style.display !== "none" && style.visibility !== "hidden";
      });
      if (focusables.length === 0) return;
      const first = focusables[0];
      const last = focusables[focusables.length - 1];
      const active = document.activeElement;
      if (event.shiftKey) {
        if (active === first || !sidebarRef.current.contains(active)) {
          event.preventDefault();
          last.focus();
        }
      } else if (active === last || !sidebarRef.current.contains(active)) {
        event.preventDefault();
        first.focus();
      }
    }

    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("keydown", onKeyDown);
      backgroundNodes.forEach((node, idx) => {
        node.inert = prevInert[idx] ?? false;
      });
      if (restoreFocusRef.current) {
        restoreFocusRef.current = false;
        triggerEl?.focus();
      }
    };
  }, [drawerDialogOpen]);

  const uniqueRoleSummary = Array.from(
    new Set(session.roles.map((r) => roleLabels[r.role])),
  ).join(" · ");

  const groupedLinks = GROUP_ORDER.map((group) => {
    const items = [
      ...allRoleLinks.filter((item) => item.group === group),
      ...(group === "personal"
        ? [{ href: "/me", name: "Tài khoản", visible: true, group: "personal" as const }]
        : []),
    ];
    return { group, title: GROUP_TITLES[group], items };
  }).filter((section) => section.items.length > 0);

  return (
    <>
      {/* Mobile workspace bar */}
      <div className="ue-workspace-mobile-bar">
        <button
          ref={menu}
          type="button"
          className="secondary ue-workspace-drawer-trigger"
          aria-expanded={drawerDialogOpen}
          aria-controls="workspace-navigation"
          onClick={() => setOpenMenuPath(menuOpen ? "" : pathname)}
        >
          <PanelLeft size={17} aria-hidden="true" />
          <span>Điều hướng</span>
        </button>
        <div className="ue-workspace-mobile-user">
          <strong>{session.displayName}</strong>
          {uniqueRoleSummary && (
            <span>
              {uniqueRoleSummary}
              {showingSample ? " · Dữ liệu mẫu" : ""}
            </span>
          )}
        </div>
      </div>

      {/* Backdrop for mobile drawer */}
      {drawerDialogOpen && (
        <div
          className="ue-drawer-backdrop"
          aria-hidden="true"
          onClick={() => {
            restoreFocusRef.current = true;
            setOpenMenuPath("");
          }}
        />
      )}

      <aside
        ref={sidebarRef}
        id="workspace-navigation"
        role={drawerDialogOpen ? "dialog" : undefined}
        aria-modal={drawerDialogOpen ? true : undefined}
        className={drawerDialogOpen ? "workspace-sidebar open" : "workspace-sidebar"}
        aria-label="Thanh điều hướng khu vực làm việc"
      >
        <div className="ue-sidebar-header">
          <div className="ue-sidebar-identity">
            <span className="ue-avatar-md" aria-hidden="true">
              {initialsOf(session.displayName)}
            </span>
            <div className="ue-sidebar-user-text">
              <strong>{session.displayName}</strong>
              <span>
                {uniqueRoleSummary || "Tài khoản UniEvent"}
                {showingSample ? " · Mẫu" : ""}
              </span>
            </div>
          </div>
          <button
            ref={closeBtnRef}
            type="button"
            className="ue-drawer-close"
            aria-label="Đóng thanh điều hướng"
            onClick={() => {
              restoreFocusRef.current = true;
              setOpenMenuPath("");
            }}
          >
            <X size={18} aria-hidden="true" />
          </button>
        </div>

        <nav aria-label="Khu vực làm việc" className="ue-sidebar-nav">
          {groupedLinks.map((section) => (
            <div key={section.group} className="ue-sidebar-group">
              <p className="ue-sidebar-group-title">{section.title}</p>
              <div className="ue-sidebar-group-links">
                {section.items.map(({ href, name }) => {
                  const active =
                    pathname === href || pathname.startsWith(href + "/");
                  return (
                    <Link
                      key={href}
                      href={href}
                      className="ue-sidebar-link"
                      onClick={() => setOpenMenuPath("")}
                      aria-current={active ? "page" : undefined}
                    >
                      <NavIcon href={href} />
                      <span>{name}</span>
                    </Link>
                  );
                })}
              </div>
            </div>
          ))}
        </nav>

        <div className="ue-sidebar-footer">
          <Link
            href="/"
            className="ue-sidebar-back-public"
            onClick={() => setOpenMenuPath("")}
          >
            <CalendarDays size={15} aria-hidden="true" />
            <span>Về danh mục sự kiện</span>
          </Link>
        </div>
      </aside>
    </>
  );
}

export function WorkspaceShell({
  children,
  session,
  sampleData,
}: {
  children: ReactNode;
  session: Session;
  sampleData?: boolean;
}) {
  return (
    <div className="workspace">
      <WorkspaceChrome session={session} sampleData={sampleData} />
      <div className="workspace-content">{children}</div>
    </div>
  );
}

type SampleBlockReason =
  | "active"
  | "invalid"
  | "corrupted"
  | "storage-denied"
  | "ambiguous-denied";

function SampleModeApiEquivalentLink({ pathname }: { pathname: string | null }) {
  const params = useSearchParams();
  const search = params.toString();
  const fullPath = pathname
    ? search
      ? `${pathname}?${search}`
      : pathname
    : null;
  const sampleHref = toFixtureEquivalentPath(fullPath) ?? "/me";
  return (
    <Link className="button" href={sampleHref}>
      Mở màn hình dữ liệu mẫu tương ứng
    </Link>
  );
}

function ProtectedSignInLink({ expired }: { expired: boolean }) {
  const pathname = usePathname();
  const params = useSearchParams();
  const search = params.toString();
  const currentPath = pathname
    ? search
      ? `${pathname}?${search}`
      : pathname
    : "/";
  const returnTarget = authReturnTarget(currentPath);
  const href = expired
    ? `/login?${new URLSearchParams({
        ...(returnTarget ? { next: returnTarget } : {}),
        expired: "1",
      }).toString()}`
    : authHref("/login", returnTarget);
  return (
    <Link className="button" href={href}>
      Đăng nhập
    </Link>
  );
}

function ProtectedSignInRequired({ expired }: { expired: boolean }) {
  return (
    <section className="ue-form-section signed-out" role="alert">
      <h1>
        {expired
          ? "Phiên đăng nhập đã hết hạn"
          : "Cần đăng nhập để tiếp tục"}
      </h1>
      <p>
        {expired
          ? "Phiên của bạn đã hết hạn hoặc bị thu hồi. Vui lòng đăng nhập lại để truy cập dữ liệu tài khoản."
          : "Bạn cần đăng nhập bằng tài khoản hợp lệ để truy cập màn hình này."}
      </p>
      <div className="actions">
        <Suspense
          fallback={
            <Link className="button" href="/login">
              Đăng nhập
            </Link>
          }
        >
          <ProtectedSignInLink expired={expired} />
        </Suspense>
      </div>
    </section>
  );
}

function SampleModeApiBlock({
  reason = "active",
}: {
  reason?: SampleBlockReason;
}) {
  const pathname = usePathname();
  const {
    clearSampleSession,
    confirmServerMode,
    resetCorruptedFixtures,
    fixturesCorrupted,
  } = useUniEvent();
  const fallbackHref = toFixtureEquivalentPath(pathname) ?? "/me";

  const heading =
    reason === "storage-denied"
      ? "Không thể đọc phiên dữ liệu mẫu đã chọn"
      : reason === "ambiguous-denied"
        ? "Cần xác nhận nguồn dữ liệu cho tab này"
        : reason === "corrupted"
          ? "Dữ liệu hoặc phiên mẫu trong trình duyệt không hợp lệ"
          : reason === "invalid"
            ? "Phiên dữ liệu mẫu đã lưu không còn khả dụng"
            : "Đang dùng phiên dữ liệu mẫu";
  const body =
    reason === "storage-denied"
      ? "Tab này đã chọn phiên dữ liệu mẫu nhưng trình duyệt hiện đang chặn đọc sessionStorage. Màn hình API thật đã bị chặn trước khi gửi yêu cầu để không tự chuyển ngầm sang phiên máy chủ."
      : reason === "ambiguous-denied"
        ? "Trình duyệt đang chặn đọc sessionStorage nên hệ thống không thể xác minh tab này có đang giữ phiên dữ liệu mẫu hay không. Vui lòng chọn rõ nguồn dữ liệu trước khi gửi yêu cầu nghiệp vụ."
        : reason === "corrupted"
          ? "Dữ liệu mẫu hoặc phiên mẫu lưu trong tab bị hỏng nên màn hình API thật đã bị chặn trước khi gửi yêu cầu để tránh thao tác nhầm dưới phiên máy chủ khác."
          : reason === "invalid"
            ? "Tài khoản mẫu đã lưu không tồn tại, chưa xác minh hoặc đã bị khóa. Màn hình API thật vẫn bị chặn trước khi gửi yêu cầu cho tới khi bạn thoát phiên mẫu."
            : "Màn hình API thật này đã bị chặn trước khi gửi yêu cầu để đảm bảo phiên dữ liệu mẫu không đọc hoặc ghi nhầm dữ liệu trên máy chủ.";

  return (
    <section
      className="ue-form-section"
      role="alert"
      data-testid="sample-mode-api-block"
    >
      <div className="ue-account-profile-head">
        <span className="ue-kpi-icon ue-kpi-icon-teal" aria-hidden="true">
          <FlaskConical size={20} />
        </span>
        <div>
          <h1>{heading}</h1>
          <p className="muted-meta">
            Cách ly dữ liệu mẫu khỏi API máy chủ thật
          </p>
        </div>
      </div>
      <p>{body}</p>
      <div className="actions">
        {reason === "active" && (
          <Suspense
            fallback={
              <Link className="button" href={fallbackHref}>
                Mở màn hình dữ liệu mẫu tương ứng
              </Link>
            }
          >
            <SampleModeApiEquivalentLink pathname={pathname} />
          </Suspense>
        )}
        {reason === "corrupted" && fixturesCorrupted && (
          <button
            type="button"
            className="secondary"
            onClick={resetCorruptedFixtures}
          >
            <RefreshCw size={15} aria-hidden="true" />
            <span>Khôi phục dữ liệu mẫu mặc định</span>
          </button>
        )}
        {reason === "ambiguous-denied" ? (
          <>
            <button
              type="button"
              onClick={confirmServerMode}
            >
              <span>Tiếp tục với phiên máy chủ thật</span>
            </button>
            <Link className="button secondary" href="/login">
              Chọn phiên dữ liệu mẫu
            </Link>
          </>
        ) : (
          <button
            type="button"
            className={reason === "active" ? "secondary" : "button"}
            onClick={clearSampleSession}
          >
            <LogOut size={16} aria-hidden="true" />
            <span>Thoát phiên mẫu để dùng API thật</span>
          </button>
        )}
      </div>
    </section>
  );
}

export function ApiRouteGuard({
  children,
  requireSession = false,
}: {
  children: ReactNode;
  requireSession?: boolean;
}) {
  const ctx = useOptionalUniEvent();
  if (!ctx) return <>{children}</>;
  if (ctx.sampleStoragePending) {
    return (
      <div className="panel" data-testid="session-loading">
        <p role="status">Đang kiểm tra phiên đăng nhập…</p>
      </div>
    );
  }
  if (ctx.dataModeBlocked) {
    return (
      <SampleModeApiBlock
        reason={ctx.tabHadFixtureIntent ? "storage-denied" : "ambiguous-denied"}
      />
    );
  }
  if (ctx.fixtureIntent) {
    const reason: SampleBlockReason =
      ctx.sampleCorrupted || ctx.fixturesCorrupted
        ? "corrupted"
        : ctx.auth.state === "ready" && ctx.auth.sample
          ? "active"
          : "invalid";
    return <SampleModeApiBlock reason={reason} />;
  }
  if ((requireSession || fixtureMode) && ctx.auth.state === "loading") {
    return (
      <div className="panel" data-testid="session-loading">
        <p role="status">Đang kiểm tra phiên đăng nhập…</p>
      </div>
    );
  }
  if (requireSession && ctx.auth.state === "unavailable") {
    return (
      <section className="ue-form-section" role="alert">
        <h1>Không thể xác minh phiên đăng nhập</h1>
        <p>
          Hệ thống tạm thời chưa kiểm tra được trạng thái phiên từ máy chủ. Vui
          lòng thử lại trước khi mở dữ liệu tài khoản.
        </p>
        <div className="actions">
          <button type="button" onClick={ctx.retrySession}>
            <RefreshCw size={15} aria-hidden="true" />
            <span>Thử lại</span>
          </button>
          <Suspense
            fallback={
              <Link className="button secondary" href="/login">
                Đăng nhập
              </Link>
            }
          >
            <ProtectedSignInLink expired={false} />
          </Suspense>
        </div>
      </section>
    );
  }
  if (
    requireSession &&
    (ctx.auth.state === "guest" || ctx.auth.state === "expired")
  ) {
    return <ProtectedSignInRequired expired={ctx.auth.state === "expired"} />;
  }
  return (
    <div key={ctx.sessionBoundaryKey} className="ue-session-boundary">
      {ctx.sessionProbeDegraded ? (
        <div className="ue-alert ue-alert-warning" role="status">
          <div className="ue-alert-body ue-alert-inline-row">
            <span>
              Tạm thời không xác minh lại được phiên máy chủ. Thao tác thay đổi
              dữ liệu đang tạm khóa cho đến khi xác minh lại phiên.
            </span>
            <button
              type="button"
              className="secondary"
              onClick={ctx.retrySession}
            >
              <RefreshCw size={14} aria-hidden="true" />
              <span>Thử lại</span>
            </button>
          </div>
        </div>
      ) : null}
      {children}
    </div>
  );
}

export function ManagementPageShell({ children }: { children: ReactNode }) {
  const pathname = usePathname();
  const ctx = useOptionalUniEvent();
  if (!ctx) return <>{children}</>;
  // Only the blank new-proposal draft may mount before initial verification.
  // Private records and editors of existing records require a verified owner.
  if (ctx.auth.state === "unavailable" && pathname.split("?")[0] !== "/proposals/new") {
    return <ApiRouteGuard requireSession>{children}</ApiRouteGuard>;
  }
  if (ctx.sampleStoragePending) {
    return (
      <div className="panel" data-testid="session-loading">
        <p role="status">Đang kiểm tra phiên đăng nhập…</p>
      </div>
    );
  }
  if (ctx.dataModeBlocked) {
    return (
      <SampleModeApiBlock
        reason={ctx.tabHadFixtureIntent ? "storage-denied" : "ambiguous-denied"}
      />
    );
  }
  if (ctx.fixtureIntent) {
    if (ctx.sampleCorrupted || ctx.fixturesCorrupted) {
      return <SampleModeApiBlock reason="corrupted" />;
    }
    if (ctx.auth.state === "ready" && ctx.auth.sample) {
      return (
        <WorkspaceShell session={ctx.auth.session} sampleData>
          <SampleModeApiBlock reason="active" />
        </WorkspaceShell>
      );
    }
    return <SampleModeApiBlock reason="invalid" />;
  }
  if (ctx.auth.state === "loading") {
    return (
      <div className="panel" data-testid="session-loading">
        <p role="status">Đang kiểm tra phiên đăng nhập…</p>
      </div>
    );
  }
  if (ctx.auth.state === "guest" || ctx.auth.state === "expired") {
    return <ProtectedSignInRequired expired={ctx.auth.state === "expired"} />;
  }
  const activeSession =
    ctx.auth.state === "ready" && !ctx.auth.sample ? ctx.auth.session : null;
  return (
    <div className={activeSession ? "workspace" : "ue-workspace-single"}>
      {activeSession ? <WorkspaceChrome session={activeSession} /> : null}
      <div className="workspace-content">
        {ctx.sessionProbeDegraded || ctx.auth.state === "unavailable" ? (
          <div className="ue-alert ue-alert-warning" role="status">
            <div className="ue-alert-body ue-alert-inline-row">
              <span>
                {ctx.sessionProbeDegraded
                  ? "Tạm thời không xác minh lại được phiên máy chủ. Dữ liệu đang nhập vẫn được giữ nguyên."
                  : "Chưa xác minh được phiên máy chủ. Bản nháp đang được giữ tạm; hãy thử lại để xác minh phiên trước khi lưu."}
              </span>
              <button
                type="button"
                className="secondary"
                onClick={ctx.retrySession}
              >
                <RefreshCw size={14} aria-hidden="true" />
                <span>
                  {ctx.sessionProbeDegraded ? "Thử lại" : "Xác minh lại phiên"}
                </span>
              </button>
            </div>
          </div>
        ) : null}
        <div key={ctx.sessionBoundaryKey} className="ue-session-boundary">
          {children}
        </div>
      </div>
    </div>
  );
}

export function AccountPage() {
  return (
    <section data-screen="SC-F01-02">
      <AccessRequired>
        {(session) => (
          <WorkspaceShell session={session}>
            <AccountDetails session={session} />
          </WorkspaceShell>
        )}
      </AccessRequired>
    </section>
  );
}

function AccountRoleIcon({ role }: { role: Session["roles"][number]["role"] }) {
  const props = { size: 16, strokeWidth: 1.9, "aria-hidden": true as const };
  if (role === "ADMINISTRATOR") return <ShieldCheck {...props} />;
  if (role === "ORGANISER") return <FileText {...props} />;
  if (role === "APPROVER") return <ClipboardCheck {...props} />;
  if (role === "CHECKER") return <QrCode {...props} />;
  return <Ticket {...props} />;
}

function AccountDetails({ session }: { session: Session }) {
  const { auth, fixtures, signOut } = useUniEvent();
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const isSample = auth.state === "ready" && auth.sample;

  return (
    <div className="ue-workspace-section">
      <header className="ue-page-header">
        <div className="ue-page-header-row">
          <div className="ue-page-header-copy">
            <p className="ue-eyebrow">Hồ sơ phiên làm việc</p>
            <h1 className="ue-page-title">Tài khoản</h1>
            <p className="ue-page-subtitle">
              Thông tin tài khoản hiện hành và các vai trò được phân quyền trên UniEvent.
            </p>
          </div>
          <div className="ue-page-actions">
            <button
              type="button"
              className="secondary"
              disabled={busy}
              onClick={async () => {
                setBusy(true);
                setError("");
                try {
                  await signOut();
                  router.replace("/");
                } catch {
                  setError("Không thể đăng xuất. Vui lòng thử lại.");
                  setBusy(false);
                }
              }}
            >
              <LogOut size={16} aria-hidden="true" />
              <span>{busy ? "Đang đăng xuất…" : "Đăng xuất"}</span>
            </button>
          </div>
        </div>
      </header>

      {error && <Feedback kind="error">{error}</Feedback>}

      <section className="ue-account-profile-card">
        <div className="ue-account-profile-head">
          <span className="ue-avatar-lg" aria-hidden="true">
            {initialsOf(session.displayName)}
          </span>
          <div className="stack compact">
            <h2>{session.displayName}</h2>
            <div className="ue-pass-badges">
              <span className={`badge ${isSample ? "neutral" : "success"}`}>
                {isSample
                  ? "Phiên dữ liệu mẫu"
                  : session.demo
                    ? "Tài khoản demo"
                    : "Phiên xác thực"}
              </span>
              <span className="badge info">
                {session.roles.length} quyền đang hiệu lực
              </span>
            </div>
            {auth.state === "ready" && !auth.sample && (
              <p className="muted-meta">
                Mã tài khoản · <code>{session.id}</code>
              </p>
            )}
          </div>
        </div>

        {isSample && (
          <Feedback>
            Đang dùng phiên dữ liệu mẫu trong tab trình duyệt này. Thao tác chỉ lưu cục bộ và không gửi lên máy chủ.
          </Feedback>
        )}

        <div className="stack compact">
          <h3>Quyền được cấp</h3>
          {session.roles.length === 0 ? (
            <p className="muted-meta">Tài khoản này chưa được cấp quyền.</p>
          ) : (
            <ul className="ue-role-grid">
              {session.roles.map(({ role, scopeType, scopeId }) => (
                <li
                  key={JSON.stringify([role, scopeType, scopeId])}
                  className="ue-role-card"
                >
                  <span className="ue-role-card-icon">
                    <AccountRoleIcon role={role} />
                  </span>
                  <div className="ue-role-card-body">
                    <strong>{roleLabels[role]}</strong>
                    {scopeType && scopeId ? (
                      <span>
                        {scopeLabels[scopeType]} ·{" "}
                        {(isSample
                          ? (fixtures?.organisations.find(
                              (item) => item.id === scopeId,
                            )?.name ??
                            fixtures?.events.find((item) => item.id === scopeId)
                              ?.title)
                          : undefined) ?? scopeId}
                      </span>
                    ) : (
                      <span>Phạm vi toàn hệ thống</span>
                    )}
                  </div>
                </li>
              ))}
            </ul>
          )}
        </div>
      </section>
    </div>
  );
}
