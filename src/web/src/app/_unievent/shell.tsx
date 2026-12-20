"use client";

import Link from "next/link";
import { authHref, authReturnTarget } from "./auth-links";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { Suspense, createContext, useContext, useEffect, useRef, useState } from "react";
import type { ReactNode } from "react";
import { roleLabels, scopeLabels } from "../role-assignment";
import { createFixtures, fixtureMode, hasRole } from "./fixtures";
import type { Fixtures, Session } from "./fixtures";
import { createSalesFixtures } from "./sales-fixtures";
import { DemoControls } from "./demo-controls";

const fixturesKey = "unievent.pa51.fixtures.v1";
const sessionKey = "unievent.pa51.session.v1";
type Auth = { state: "loading" | "guest" | "unavailable" | "expired" } |
  { state: "ready"; session: Session; sample: boolean };
type Update = (current: Fixtures) => void;
type Context = {
  auth: Auth; fixtures: Fixtures | null; signInSample: (id: string) => Session | undefined;
  signOut: () => Promise<void>; retrySession: () => void;
  update: (action: string | null, target: string, apply: Update) => string;
};
const UniEventContext = createContext<Context | null>(null);

export function useUniEvent() {
  const context = useContext(UniEventContext);
  if (!context) throw new Error("UniEventProvider is missing");
  return context;
}

function readStorage<T>(key: string): T | undefined {
  try {
    const value = sessionStorage.getItem(key);
    return value ? JSON.parse(value) as T : undefined;
  } catch {
    return undefined;
  }
}

function writeStorage(key: string, value: unknown) {
  try {
    sessionStorage.setItem(key, JSON.stringify(value));
  } catch {
    // The preview remains usable in memory when storage is unavailable.
  }
}

export function UniEventProvider({ children }: { children: ReactNode }) {
  const pathname = usePathname();
  const [fixtures, setFixtures] = useState<Fixtures | null>(null);
  const latest = useRef<Fixtures | null>(null);
  const [sampleId, setSampleId] = useState<string | null>(null);
  const [apiAuth, setApiAuth] = useState<Auth>({ state: "loading" });
  const [attempt, setAttempt] = useState(0);
  const signedIn = useRef(false);

  useEffect(() => {
    if (!fixtureMode) return;
    let active = true;
    queueMicrotask(() => {
      if (!active) return;
      const stored = readStorage<Fixtures>(fixturesKey);
      const seed = createFixtures();
      const data = stored && !stored.sales ? {
        ...stored,
        accounts: [...stored.accounts, ...seed.accounts.filter((account) =>
          !stored.accounts.some((existing) => existing.id === account.id))],
        events: stored.events.map((event) => ({
          ...event,
          tickets: event.tickets.map((ticket) =>
            ticket.id === "tt_locked" || ticket.id === "tt_free_open" ? { ...ticket, allocated: 0 } : ticket),
        })),
        sales: createSalesFixtures(),
      } : stored ?? seed;
      if (data !== stored) writeStorage(fixturesKey, data);
      latest.current = data;
      setFixtures(data);
      setSampleId(readStorage<string>(sessionKey) ?? null);
    });
    return () => { active = false; };
  }, []);

  useEffect(() => {
    if (sampleId) return;
    const controller = new AbortController();
    async function loadSession() {
      try {
        const response = await fetch("/api/auth/me", { cache: "no-store", signal: controller.signal });
        if (controller.signal.aborted) return;
        if (response.status === 401) {
          setApiAuth({ state: signedIn.current ? "expired" : "guest" });
          return;
        }
        if (!response.ok) throw new Error();
        const session: Session = await response.json();
        if (controller.signal.aborted) return;
        signedIn.current = true;
        setApiAuth({ state: "ready", session, sample: false });
      } catch {
        if (!controller.signal.aborted) setApiAuth({ state: "unavailable" });
      }
    }
    void loadSession();
    return () => controller.abort();
  }, [pathname, attempt, sampleId]);

  const sample = fixtures?.accounts.find((account) => account.id === sampleId && account.verified && !account.locked);
  const auth: Auth = sampleId
    ? sample ? { state: "ready", session: sample, sample: true } : { state: "expired" }
    : apiAuth;

  function signInSample(id: string) {
    const account = latest.current?.accounts.find((item) => item.id === id && item.verified && !item.locked);
    if (!fixtureMode || !account) return;
    setSampleId(id);
    writeStorage(sessionKey, id);
    return account;
  }

  async function signOut() {
    if (sampleId) {
      writeStorage(sessionKey, null);
      setSampleId(null);
      return;
    }
    const response = await fetch("/api/auth/logout", { method: "POST" });
    if (!response.ok && response.status !== 401) throw new Error();
    signedIn.current = false;
    setApiAuth({ state: "guest" });
  }

  function update(action: string | null, target: string, apply: Update) {
    if (!latest.current || auth.state !== "ready") return "Phiên hoặc dữ liệu mẫu không còn khả dụng.";
    try {
      const next = structuredClone(latest.current);
      apply(next);
      if (action) next.audit.unshift({ id: crypto.randomUUID(), at: new Date().toISOString(),
        actor: auth.session.displayName, action, target });
      latest.current = next;
      writeStorage(fixturesKey, next);
      setFixtures(next);
      return "";
    } catch (error) {
      return error instanceof Error ? error.message : "Không thể lưu thao tác.";
    }
  }

  return <UniEventContext.Provider value={{
    auth, fixtures, signInSample, signOut, update, retrySession: () => setAttempt((value) => value + 1),
  }}>{children}</UniEventContext.Provider>;
}

export function roleLinks(session: Session, sample: boolean) {
  return [
    { href: sample ? "/workspace/my-tickets" : "/my-tickets", name: "Vé của tôi", visible: hasRole(session, "ATTENDEE") },
    { href: sample ? "/workspace/proposals" : "/proposals", name: "Đề xuất và sự kiện", visible: hasRole(session, "ORGANISER") },
    { href: "/workspace/reports", name: "Báo cáo sự kiện", visible: hasRole(session, "ORGANISER") },
    { href: sample ? "/workspace/reviews" : "/reviews", name: "Hàng đợi duyệt", visible: hasRole(session, "APPROVER") },
    { href: sample ? "/workspace/checker" : "/scanner", name: "Soát vé", visible: hasRole(session, "CHECKER") },
    { href: sample ? "/workspace/roles" : "/admin/roles", name: "Cấp quyền", visible: hasRole(session, "ADMINISTRATOR") },
    { href: sample ? "/workspace/organisations" : "/admin/organisations", name: "Tổ chức", visible: hasRole(session, "ADMINISTRATOR") },
    { href: sample ? "/workspace/accounts" : "/admin/accounts", name: "Quản lý tài khoản", visible: hasRole(session, "ADMINISTRATOR") },
    { href: sample ? "/workspace/audit" : "/admin/audit", name: "Nhật ký thao tác", visible: hasRole(session, "ADMINISTRATOR") },
    { href: sample ? "/workspace/payment-exceptions" : "/payment-exceptions", name: "Ngoại lệ thanh toán", visible: hasRole(session, "ADMINISTRATOR") },
  ].filter((link) => link.visible);
}

export function signInDestination(session: Session, sample = true) {
  const roles = new Set(session.roles.map(({ role }) => role));
  if (roles.size === 1 && roles.has("ATTENDEE")) return "/";
  if (roles.size === 1 && roles.has("CHECKER")) return sample ? "/workspace/checker" : "/scanner";
  return "/me";
}

export function HeaderLogin() {
  const pathname = usePathname();
  const params = useSearchParams();
  const next = pathname === "/register" || pathname === "/login"
    ? params.get("next")
    : pathname + (params.size ? "?" + params.toString() : "");
  return (
    <Link
      href={authHref("/login", authReturnTarget(next))}
      aria-current={pathname === "/login" ? "page" : undefined}
    >
      Đăng nhập
    </Link>
  );
}

// A Setup v0 session must see the same published events as the proposal API.
export function PublicEventSource({ sample, children }: { sample: ReactNode; children: ReactNode }) {
  const { auth } = useUniEvent();
  if (!fixtureMode) return children;
  if (auth.state === "loading") return <Feedback>Đang tải thông tin tài khoản…</Feedback>;
  return auth.state === "ready" && !auth.sample ? children : sample;
}

export function PublicHeader() {
  const { auth } = useUniEvent();
  const pathname = usePathname() ?? "";
  const links = auth.state === "ready" ? roleLinks(auth.session, auth.sample) : [];
  const apiLinks = links.filter(({ href }) =>
    href === "/proposals" ||
    href === "/reviews" ||
    href.startsWith("/admin/") ||
    href === "/my-tickets" ||
    href === "/payment-exceptions" ||
    href === "/scanner" ||
    (auth.state === "ready" && !auth.sample && href === "/workspace/reports")
  );
  const isNavActive = (href: string) =>
    href === "/"
      ? pathname === "/" || pathname.startsWith("/events/")
      : pathname === href || pathname.startsWith(href + "/");

  return <header className="site-header">
    <nav aria-label="Điều hướng chính" className="site-nav">
      <Link className="site-name" href="/"><span className="brand-mark" aria-hidden="true">U</span>UniEvent</Link>
      <div className="nav-links">
        <Link href="/" aria-current={isNavActive("/") ? "page" : undefined}>Sự kiện</Link>
        {process.env.NODE_ENV !== "production" && auth.state !== "ready" &&
          <Link href="/dev-login" aria-current={isNavActive("/dev-login") ? "page" : undefined}>Đăng nhập thử</Link>}
        {auth.state === "ready" ? <>
          {auth.session.demo && <span className="badge waiting">Demo</span>}
          {apiLinks.map(({ href, name }) => (
            <Link key={href} href={href} aria-current={isNavActive(href) ? "page" : undefined}>{name}</Link>
          ))}
          {!apiLinks.length && links.length > 0 && (
            <Link href={links[0].href} aria-current={pathname.startsWith("/workspace") ? "page" : undefined}>Khu vực làm việc</Link>
          )}
          <Link href="/me" aria-current={isNavActive("/me") ? "page" : undefined}>Tài khoản</Link>
        </> : <Suspense fallback={<span>Đăng nhập</span>}><HeaderLogin /></Suspense>}
      </div>
    </nav>
  </header>;
}

export function PublicDemoControls() {
  const { auth } = useUniEvent();
  return auth.state === "ready" && !auth.sample ? <DemoControls session={auth.session} /> : null;
}

export function Feedback({ children, kind = "info" }: { children: ReactNode; kind?: "info" | "error" | "success" }) {
  return <div className={"feedback " + kind} role={kind === "error" ? "alert" : "status"}>{children}</div>;
}

export function AccessRequired({ children }: { children: (session: Session) => ReactNode }) {
  const { auth, retrySession } = useUniEvent();
  const pathname = usePathname();
  const router = useRouter();
  const loginPath = "/login?" + new URLSearchParams({
    next: pathname, ...(auth.state === "expired" ? { expired: "1" } : {}),
  });
  useEffect(() => {
    if (auth.state === "expired") router.replace(loginPath);
  }, [auth.state, loginPath, router]);
  if (auth.state === "ready") return children(auth.session);
  if (auth.state === "loading") return <Feedback>Đang tải thông tin tài khoản…</Feedback>;
  if (auth.state === "unavailable") return <Feedback kind="error">Không thể tải phiên. <button className="secondary" onClick={retrySession}>Thử lại</button> <Link href="/login">Đăng nhập</Link></Feedback>;
  return <Feedback>
    <p>{auth.state === "expired" ? "Phiên đã hết hạn hoặc quyền truy cập đã bị thu hồi." : "Bạn cần đăng nhập để mở trang này."}</p>
    <Link className="button" href={loginPath}>Đăng nhập</Link>
  </Feedback>;
}

export function WorkspaceShell({ children, session }: { children: ReactNode; session: Session }) {
  const pathname = usePathname();
  const [openMenuPath, setOpenMenuPath] = useState("");
  const menu = useRef<HTMLButtonElement>(null);
  const menuOpen = pathname === openMenuPath;
  const { auth } = useUniEvent();
  const links = [{ href: "/me", name: "Tài khoản" }, ...roleLinks(session, auth.state === "ready" && auth.sample)];
  return <div className="workspace" onKeyDown={(event) => {
    if (event.key === "Escape" && menuOpen) {
      event.preventDefault();
      setOpenMenuPath("");
      menu.current?.focus();
    }
  }}>
    <button ref={menu} className="workspace-menu secondary" aria-expanded={menuOpen}
      aria-controls="workspace-navigation" onClick={() => setOpenMenuPath(menuOpen ? "" : pathname)}>Menu</button>
    <aside id="workspace-navigation" className={menuOpen ? "workspace-sidebar open" : "workspace-sidebar"}>
      <strong>{session.displayName}</strong>
      <nav aria-label="Khu vực làm việc">
        {links.map(({ href, name }) => {
          const active = pathname === href || pathname.startsWith(href + "/");
          return <Link key={href} href={href} onClick={() => setOpenMenuPath("")} aria-current={active ? "page" : undefined}>{name}</Link>;
        })}
      </nav>
    </aside>
    <div className="workspace-content">{children}</div>
  </div>;
}

export function AccountPage() {
  return <section data-screen="SC-F01-02"><AccessRequired>{(session) =>
    <WorkspaceShell session={session}><AccountDetails session={session} /></WorkspaceShell>
  }</AccessRequired></section>;
}

function AccountDetails({ session }: { session: Session }) {
  const { auth, fixtures, signOut } = useUniEvent();
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  return <>
    <h1>Tài khoản</h1>
    <section className="panel stack">
      <h2>{session.displayName}</h2>
      {auth.state === "ready" && !auth.sample && !session.demo && <p>Mã tài khoản · <code>{session.id}</code></p>}
      {auth.state === "ready" && auth.sample && <Feedback>Đang dùng phiên mẫu trong trình duyệt.</Feedback>}
      <h3>Quyền được cấp</h3>
      {session.roles.length === 0 ? <p>Tài khoản này chưa được cấp quyền.</p> : <ul className="role-list">
        {session.roles.map(({ role, scopeType, scopeId }) => <li key={JSON.stringify([role, scopeType, scopeId])}>
          <strong>{roleLabels[role]}</strong>
          {scopeType && scopeId && <span>{scopeLabels[scopeType]} · {
            fixtures?.organisations.find((item) => item.id === scopeId)?.name ??
            fixtures?.events.find((item) => item.id === scopeId)?.title ?? scopeId
          }</span>}
        </li>)}
      </ul>}
      {error && <Feedback kind="error">{error}</Feedback>}
      <div><button disabled={busy} onClick={async () => {
        setBusy(true);
        setError("");
        try { await signOut(); router.replace("/"); }
        catch { setError("Không thể đăng xuất. Vui lòng thử lại."); setBusy(false); }
      }}>{busy ? "Đang đăng xuất…" : "Đăng xuất"}</button></div>
    </section>
  </>;
}
