"use client";

import { authHref, authReturnTarget } from "./auth-links";
import Image from "next/image";
import Link from "next/link";
import { useEffect, useState, Suspense } from "react";
import type { FormEvent } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { fixtureMode, formatDate, formatMoney } from "./fixtures";
import type { Event, Session } from "./fixtures";
import { EventTickets } from "./booking";
import { Feedback, signInDestination, useUniEvent } from "./shell";


export function EventPoster({ event, priority = false }: { event: Event; priority?: boolean }) {
  return <div className="event-poster">
    <Image src={event.poster} alt={"Poster " + event.title} fill sizes="(max-width: 640px) 100vw, 440px"
      loading={priority ? "eager" : undefined} unoptimized={event.poster.startsWith("data:")} />
  </div>;
}

export function Catalogue() {
  const { fixtures } = useUniEvent();
  const [search, setSearch] = useState("");
  const published = fixtures?.events.filter((event) => event.status === "Published") ?? [];
  const events = published.filter((event) => (event.title + " " + event.location)
    .toLocaleLowerCase("vi").includes(search.trim().toLocaleLowerCase("vi")));
  return <section data-screen="SC-F01-03">
    <div className="catalogue-hero">
      <div>
        <h1>Khám phá sự kiện sinh viên</h1>
        <p>Tìm hội thảo, ngày hội và hoạt động của các CLB trong trường.</p>
        <a className="button" href="#event-list">Xem sự kiện</a>
      </div>
      {published[0] && <Link href={"/events/" + published[0].id}>
        <EventPoster event={published[0]} priority />
      </Link>}
    </div>
    <section id="event-list" className="stack section-gap">
      <div className="list-heading">
        <div><h2>Sự kiện đã công bố</h2>{fixtures && <small>Dữ liệu mẫu</small>}</div>
        <label>Tìm sự kiện <input type="search" value={search} placeholder="Tên hoặc địa điểm"
          onChange={(event) => setSearch(event.target.value)} /></label>
      </div>
      {fixtureMode && !fixtures ? <Feedback>Đang tải danh sách sự kiện…</Feedback> : events.length === 0 ?
        <div className="panel empty-state"><p>{search ? "Không tìm thấy sự kiện phù hợp." : "Chưa có sự kiện công khai."}</p></div> :
        <div className="event-grid">{events.map((event) => <article className="event-card" key={event.id}>
          <Link href={"/events/" + event.id} className="event-card-link">
            <EventPoster event={event} />
            <div className="event-card-content">
              <span className="event-date">{formatDate(event.start)}</span>
              <h3>{event.title}</h3>
              <p>{event.location}</p>
              <strong>{event.tickets.length ? formatMoney(Math.min(...event.tickets.map((ticket) => ticket.price))) : "Chưa có loại vé"}</strong>
            </div>
          </Link>
        </article>)}</div>}
    </section>
  </section>;
}

export function PublicEvent({ eventId, initialTicket }: { eventId: string; initialTicket?: string }) {
  const { fixtures } = useUniEvent();
  const event = fixtures?.events.find((item) => item.id === eventId && item.status === "Published");
  return <section data-screen="SC-F01-03" className="stack">
    <Link className="back-link" href="/">← Sự kiện</Link>
    {fixtureMode && !fixtures ? <Feedback>Đang tải sự kiện…</Feedback> : !event ? <Feedback kind="error">Không tìm thấy sự kiện công khai.</Feedback> : <>
      <div className="detail-heading">
        <EventPoster event={event} priority />
        <div className="stack">
          <h1>{event.title}</h1>
          <p>{event.description}</p>
          <dl className="facts">
            <div><dt>Thời gian</dt><dd>{formatDate(event.start)} – {formatDate(event.end)} (GMT+7)</dd></div>
            <div><dt>Địa điểm</dt><dd>{event.location}</dd></div>
            <div><dt>Đơn vị tổ chức</dt><dd>{fixtures?.organisations.find((item) => item.id === event.clubId)?.name}</dd></div>
          </dl>
        </div>
      </div>
      {fixtures && <EventTickets key={event.id + (initialTicket ?? "")} event={event} fixtures={fixtures} initialTicket={initialTicket} />}
    </>}
  </section>;
}

export function LoginPage() {
  return <Suspense fallback={<Feedback>Đang tải đăng nhập…</Feedback>}><Login /></Suspense>;
}

async function authPost(action: "login" | "microsoft", data: Record<string, string>) {
  return fetch("/api/auth/" + action, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(data),
  });
}

function Login() {
  const { fixtures, signInSample, auth } = useUniEvent();
  const router = useRouter();
  const params = useSearchParams();
  const next = authReturnTarget(params.get("next"));
  const [sampleId, setSampleId] = useState("");
  const [error, setError] = useState("");
  const [sampleError, setSampleError] = useState("");
  const [busy, setBusy] = useState(false);

  const result = params.get("microsoft");
  useEffect(() => {
    if (result !== "ok" || auth.state !== "ready" || auth.sample || auth.session.demo) return;
    const target = authReturnTarget(sessionStorage.getItem("unievent-next"));
    sessionStorage.removeItem("unievent-next");
    window.location.replace(target ?? signInDestination(auth.session, false));
  }, [result, auth]);

  async function microsoft() {
    setBusy(true);
    setError("");
    try {
      sessionStorage.setItem("unievent-next", next ?? "");
      const response = await authPost("microsoft", {});
      if (!response.ok) throw new Error();
      const { url } = await response.json();
      window.location.assign(url);
    } catch {
      setError("Không thể mở trang Microsoft. Vui lòng thử lại.");
      setBusy(false);
    }
  }

  async function login(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (auth.state === "ready" && auth.sample) {
      setError("Hãy đăng xuất khỏi phiên mẫu trước khi đăng nhập.");
      return;
    }
    const data = new FormData(event.currentTarget);
    setBusy(true);
    setError("");
    try {
      const response = await authPost("login", {
        email: String(data.get("email")), password: String(data.get("password")),
      });
      if (response.status === 401 || response.status === 429) {
        setError(response.status === 429 ? "Bạn đã thử quá nhiều lần. Vui lòng thử lại sau." :
          "Đăng nhập không thành công. Vui lòng kiểm tra thông tin và thử lại.");
        return;
      }
      if (!response.ok) throw new Error();
      const me = await fetch("/api/auth/me", { cache: "no-store" });
      if (!me.ok) throw new Error();
      const session: Session = await me.json();
      window.location.replace(session.demo ? "/me" : next ?? signInDestination(session, false));
    } catch {
      setError("Không thể mở phiên. Vui lòng thử lại.");
    } finally {
      setBusy(false);
    }
  }

  function sampleLogin(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (auth.state === "ready" && !auth.sample) {
      setSampleError("Hãy đăng xuất khỏi phiên hiện tại trước khi dùng phiên mẫu.");
      return;
    }
    const session = signInSample(sampleId);
    if (!session) {
      setSampleError("Không thể đăng nhập bằng tài khoản này.");
      return;
    }
    router.replace(next ?? signInDestination(session));
  }
  return <section className="auth-page stack" data-screen="SC-F01-02">
    <h1>Đăng nhập</h1>
    {params.get("expired") === "1" && <Feedback>Phiên đã hết hạn. Vui lòng đăng nhập lại.</Feedback>}
    <div className="panel stack">
      <button type="button" disabled={busy || (auth.state === "ready" && auth.sample)} onClick={microsoft}>Đăng nhập bằng Microsoft</button>
      <p>Dùng tài khoản VNU-HCMUS. <Link href={authHref("/register", next)}>Thông tin tài khoản</Link></p>
      {(result === "failed" || (result === "ok" && auth.state === "guest")) && <Feedback kind="error">Đăng nhập Microsoft chưa thành công. Kiểm tra tài khoản trường hoặc thử lại.</Feedback>}
      {error && <Feedback kind="error">{error}</Feedback>}
    </div>
    <form className="panel stack" onSubmit={login}>
      <h2>Tài khoản demo</h2>
      <label>Email demo<input name="email" type="email" autoComplete="username" required /></label>
      <label>Mật khẩu<input name="password" type="password" autoComplete="current-password" required /></label>
      <button disabled={busy}>{busy ? "Đang đăng nhập…" : "Đăng nhập tài khoản demo"}</button>
    </form>
    {fixtureMode && <form className="panel stack" onSubmit={sampleLogin}>
      <h2>Đăng nhập bằng dữ liệu mẫu</h2>
      <p>Phiên mẫu chỉ dùng để rà giao diện trong tab này.</p>
      <div className="stack compact"><label htmlFor="sample-account">Tài khoản mẫu</label>
      <select id="sample-account" value={sampleId} onChange={(event) => setSampleId(event.target.value)} required>
        <option value="">Chọn tài khoản</option>
        {fixtures?.accounts.filter((account) => !account.locked && account.verified).map((account) =>
          <option key={account.id} value={account.id}>{account.displayName}</option>)}</select></div>
      {sampleError && <Feedback kind="error">{sampleError}</Feedback>}
      <div className="actions"><button className="secondary" disabled={!sampleId}>Mở phiên mẫu</button>
        {process.env.NODE_ENV !== "production" && <Link href="/dev-login">Đăng nhập thử qua API Setup v0</Link>}</div>
    </form>}
  </section>;
}

export function RegisterPage() {
  return <Suspense fallback={<Feedback>Đang tải đăng ký…</Feedback>}><Register /></Suspense>;
}

function Register() {
  const params = useSearchParams();
  const returnTarget = authReturnTarget(params.get("next"));
  return <section className="auth-page panel stack">
    <h1>Tài khoản UniEvent</h1>
    <p>Chọn đăng nhập bằng Microsoft với tài khoản trường. UniEvent tạo hồ sơ người tham dự trong lần đăng nhập đầu tiên.</p>
    <Link href={authHref("/login", returnTarget)}>Về đăng nhập</Link>
  </section>;
}
