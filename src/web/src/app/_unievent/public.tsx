"use client";

import Image from "next/image";
import Link from "next/link";
import { useEffect, useState, Suspense } from "react";
import type { FormEvent } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { fixtureMode, formatDate, formatMoney } from "./fixtures";
import type { Event } from "./fixtures";
import { EventTickets } from "./booking";
import { Feedback, signInDestination, useUniEvent } from "./shell";
import { FieldError, fieldError, useFieldErrors } from "./ui";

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

function authReturnTarget(next: string | null) {
  const allowedPaths = /^\/(?:me|events\/[^/?#]+|workspace(?:\/[^/?#]+)*)(?:\?[^#]*)?$/;
  return next && allowedPaths.test(next) && !next.includes("\\") ? next : null;
}

function authHref(path: "/login" | "/register", next: string | null) {
  return next ? path + "?" + new URLSearchParams({ next }) : path;
}

function Login() {
  const { fixtures, signInSample, auth } = useUniEvent();
  const router = useRouter();
  const params = useSearchParams();
  const next = authReturnTarget(params.get("next"));
  const [sampleId, setSampleId] = useState("");
  const [error, setError] = useState("");
  const [sampleError, setSampleError] = useState("");
  function sampleLogin(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (auth.state === "ready" && !auth.sample) {
      setSampleError("Hãy đăng xuất khỏi phiên Setup v0 trước khi dùng phiên mẫu.");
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
    <form className="panel stack" onSubmit={(event) => {
      event.preventDefault();
      setError("Đăng nhập bằng mật khẩu chưa được kết nối trong Setup v0.");
    }}>
      <label>Email trường<input name="email" type="email" autoComplete="username" required /></label>
      <label>Mật khẩu<input name="password" type="password" autoComplete="current-password" required /></label>
      {error && <Feedback kind="error">{error}</Feedback>}
      <div className="actions"><button>Đăng nhập</button><Link href={authHref("/register", next)}>Đăng ký tài khoản</Link></div>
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
  const { fixtures, verifySampleAccount } = useUniEvent();
  const params = useSearchParams();
  const returnTarget = authReturnTarget(params.get("next"));
  const [verification, setVerification] = useState<{ name: string; email: string; at: number } | null>(null);
  const [now, setNow] = useState(0);
  const [verified, setVerified] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const { errors, show } = useFieldErrors();
  useEffect(() => {
    if (!verification || verified) return;
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [verification, verified]);
  function register(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    const name = String(data.get("name") ?? "").trim();
    const email = String(data.get("email") ?? "").trim();
    const password = String(data.get("password") ?? "");
    const next: Record<string, string> = {};
    if (!name || name.length > 150) next.name = "Nhập tên hiển thị từ 1 đến 150 ký tự.";
    if (!/^[^@\s]+@(?:student\.)?hcmus\.edu\.vn$/i.test(email)) next.email = "Dùng email student.hcmus.edu.vn hoặc hcmus.edu.vn.";
    else if (fixtures?.accounts.some((account) => account.email.toLowerCase() === email.toLowerCase())) next.email = "Email này đã được dùng trong dữ liệu mẫu.";
    if (password.length < 15 || password.length > 128) next.password = "Nhập mật khẩu từ 15 đến 128 ký tự.";
    if (show(event.currentTarget, next) || !fixtureMode) return;
    const at = Date.now();
    setNow(at);
    setVerification({ name, email, at });
  }
  const expired = verification !== null && now >= verification.at + 900000;
  return <section className="auth-page stack" data-screen="SC-F01-01">
    <h1>Đăng ký tài khoản</h1>
    {!fixtureMode ? <Feedback>Đăng ký qua email chưa được kết nối trong Setup v0.</Feedback> :
      !verification ? <form className="panel stack" onSubmit={register}>
        <Feedback>Dữ liệu mẫu. Dùng email và mật khẩu giả lập để rà luồng xác minh.</Feedback>
        <label>Tên hiển thị<input name="name" required maxLength={150} {...fieldError(errors, "name")} />
          <FieldError name="name" errors={errors} /></label>
        <label>Email trường<input name="email" type="email" required {...fieldError(errors, "email")} />
          <FieldError name="email" errors={errors} /></label>
        <div className="stack compact"><label htmlFor="registration-password">Mật khẩu</label>
          <input id="registration-password" name="password" type="password" autoComplete="new-password" required
            maxLength={128} aria-invalid={Boolean(errors.password)}
            aria-describedby={errors.password ? "password-help password-error" : "password-help"} />
          <small id="password-help">15–128 ký tự</small>
          <FieldError name="password" errors={errors} />
        </div>
        <div><button disabled={!fixtures}>Tạo tài khoản</button></div>
      </form> : <div className="panel stack">
        {verified ? <Feedback kind="success">Đã xác minh email mẫu. Bạn có thể mở phiên mẫu ở trang đăng nhập.</Feedback> : <>
          <Feedback kind={expired ? "error" : "info"}>{expired ? "Liên kết mẫu đã hết hạn." : "Chờ xác minh email mẫu " + verification.email + "."}</Feedback>
          <p>Liên kết mẫu có hiệu lực 15 phút. Có thể gửi lại sau 60 giây.</p>
          <div className="actions">
            <button disabled={expired} onClick={() => {
              const at = Date.now();
              setNow(at);
              if (at >= verification.at + 900000) return;
              const result = verifySampleAccount(verification.name, verification.email);
              setError(result);
              if (!result) setVerified(true);
            }}>Mở liên kết xác minh mẫu</button>
            <button className="secondary" disabled={now < verification.at + 60000} onClick={() => {
              const at = Date.now();
              setNow(at);
              if (at < verification.at + 60000) return;
              setVerification({ ...verification, at });
              setError("");
              setMessage("Đã tạo liên kết xác minh mẫu mới.");
            }}>Gửi lại</button>
          </div>
          {message && <p role="status">{message}</p>}
          {error && <Feedback kind="error">{error}</Feedback>}
        </>}
      </div>}
    <Link href={authHref("/login", returnTarget)}>Về đăng nhập</Link>
  </section>;
}
