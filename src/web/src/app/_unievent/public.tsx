"use client";

import { authHref, authReturnTarget } from "./auth-links";
import Image from "next/image";
import Link from "next/link";
import { useEffect, useState, Suspense } from "react";
import type { FormEvent } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import {
  ArrowLeft,
  BarChart3,
  FlaskConical,
  KeyRound,
  QrCode,
  ShieldCheck,
  Ticket,
} from "lucide-react";
import {
  AlertBanner,
  BrandMark,
  EventCatalogueView,
  getTicketWindowLabel,
  type CatalogueEventCardData,
} from "../../components/ui";
import { fixtureMode, formatDate, formatMoney } from "./fixtures";
import type { Event, Session } from "./fixtures";
import { EventTickets } from "./booking";
import { Feedback, signInDestination, useUniEvent } from "./shell";

export function EventPoster({
  event,
  priority = false,
}: {
  event: Event;
  priority?: boolean;
}) {
  return (
    <div className="event-poster">
      <Image
        src={event.poster}
        alt={"Poster " + event.title}
        fill
        sizes="(max-width: 640px) 100vw, 440px"
        loading={priority ? "eager" : undefined}
        unoptimized={event.poster.startsWith("data:")}
      />
    </div>
  );
}

export function Catalogue() {
  const { fixtures } = useUniEvent();
  const published =
    fixtures?.events.filter((event) => event.status === "Published") ?? [];

  const cards: CatalogueEventCardData[] = published.map((event) => {
    const prices = event.tickets.map((ticket) => ticket.price);
    const minPrice = prices.length ? Math.min(...prices) : null;
    const distinctPrices = new Set(prices).size;
    const clubName = fixtures?.organisations.find(
      (org) => org.id === event.clubId,
    )?.name;
    const priceLabel =
      minPrice === null
        ? "Chưa mở vé"
        : minPrice === 0
          ? "Miễn phí"
          : distinctPrices > 1
            ? `Từ ${formatMoney(minPrice)}`
            : formatMoney(minPrice);
    return {
      id: event.id,
      title: event.title,
      poster: event.poster,
      dateLabel: `${formatDate(event.start)} (GMT+7)`,
      location: event.location,
      clubName,
      minPrice,
      priceLabel,
      isFree: minPrice === 0,
      ticketStateLabel: getTicketWindowLabel(event.tickets),
    };
  });

  return (
    <EventCatalogueView
      events={cards}
      loading={Boolean(fixtureMode && !fixtures)}
      sampleBadge={Boolean(fixtures)}
    />
  );
}

export function PublicEvent({
  eventId,
  initialTicket,
}: {
  eventId: string;
  initialTicket?: string;
}) {
  const { fixtures } = useUniEvent();
  const event = fixtures?.events.find(
    (item) => item.id === eventId && item.status === "Published",
  );
  return (
    <section data-screen="SC-F01-03" className="stack">
      <Link className="back-link" href="/">
        ← Sự kiện
      </Link>
      {fixtureMode && !fixtures ? (
        <Feedback>Đang tải sự kiện…</Feedback>
      ) : !event ? (
        <Feedback kind="error">Không tìm thấy sự kiện công khai.</Feedback>
      ) : (
        <>
          <div className="detail-heading">
            <EventPoster event={event} priority />
            <div className="stack">
              <h1>{event.title}</h1>
              <p>{event.description}</p>
              <dl className="facts">
                <div>
                  <dt>Thời gian</dt>
                  <dd>
                    {formatDate(event.start)} – {formatDate(event.end)} (GMT+7)
                  </dd>
                </div>
                <div>
                  <dt>Địa điểm</dt>
                  <dd>{event.location}</dd>
                </div>
                <div>
                  <dt>Đơn vị tổ chức</dt>
                  <dd>
                    {
                      fixtures?.organisations.find(
                        (item) => item.id === event.clubId,
                      )?.name
                    }
                  </dd>
                </div>
              </dl>
            </div>
          </div>
          {fixtures && (
            <EventTickets
              key={event.id + (initialTicket ?? "")}
              event={event}
              fixtures={fixtures}
              initialTicket={initialTicket}
            />
          )}
        </>
      )}
    </section>
  );
}

export function LoginPage() {
  return (
    <Suspense fallback={<Feedback>Đang tải đăng nhập…</Feedback>}>
      <Login />
    </Suspense>
  );
}

async function authPost(
  action: "login" | "microsoft",
  data: Record<string, string>,
) {
  return fetch("/api/auth/" + action, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(data),
  });
}

function MicrosoftIcon() {
  return (
    <svg width="18" height="18" viewBox="0 0 21 21" fill="none" aria-hidden="true">
      <rect x="1" y="1" width="9" height="9" rx="1.2" fill="#FFFFFF" fillOpacity="0.95" />
      <rect x="11" y="1" width="9" height="9" rx="1.2" fill="#99F6E4" />
      <rect x="1" y="11" width="9" height="9" rx="1.2" fill="#CCFBF1" />
      <rect x="11" y="11" width="9" height="9" rx="1.2" fill="#FFFFFF" fillOpacity="0.82" />
    </svg>
  );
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
    if (
      result !== "ok" ||
      auth.state !== "ready" ||
      auth.sample ||
      auth.session.demo
    )
      return;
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
        email: String(data.get("email")),
        password: String(data.get("password")),
      });
      if (response.status === 401 || response.status === 429) {
        setError(
          response.status === 429
            ? "Bạn đã thử quá nhiều lần. Vui lòng thử lại sau."
            : "Đăng nhập không thành công. Vui lòng kiểm tra thông tin và thử lại.",
        );
        return;
      }
      if (!response.ok) throw new Error();
      const me = await fetch("/api/auth/me", { cache: "no-store" });
      if (!me.ok) throw new Error();
      const session: Session = await me.json();
      window.location.replace(
        session.demo ? "/me" : next ?? signInDestination(session, false),
      );
    } catch {
      setError("Không thể mở phiên. Vui lòng thử lại.");
    } finally {
      setBusy(false);
    }
  }

  function sampleLogin(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (auth.state === "ready" && !auth.sample) {
      setSampleError(
        "Hãy đăng xuất khỏi phiên hiện tại trước khi dùng phiên mẫu.",
      );
      return;
    }
    const session = signInSample(sampleId);
    if (!session) {
      setSampleError("Không thể đăng nhập bằng tài khoản này.");
      return;
    }
    router.replace(next ?? signInDestination(session));
  }

  return (
    <section className="ue-auth-shell" data-screen="SC-F01-02">
      <div className="ue-auth-brand-pane" aria-hidden="true">
        <div className="ue-auth-brand-top">
          <div className="ue-auth-brand-badge">
            <BrandMark size={36} />
            <span>UniEvent Campus</span>
          </div>
          <h2 className="ue-auth-brand-title">
            Cổng sự kiện và vé điện tử dành cho sinh viên{" "}
            <span className="ue-nowrap">VNU-HCMUS</span>
          </h2>
          <p className="ue-auth-brand-desc">
            Kết nối sinh viên, CLB và đơn vị duyệt trong một trải nghiệm liền mạch — từ đề xuất sự kiện đến phát vé VietQR và check-in QR.
          </p>
        </div>

        <ul className="ue-auth-features">
          <li>
            <span className="ue-auth-feature-icon">
              <Ticket size={17} />
            </span>
            <div>
              <strong>Giữ chỗ &amp; thanh toán VietQR tự động</strong>
              <span>Xác nhận giao dịch minh bạch, nhận vé QR ký số ngay trong tài khoản.</span>
            </div>
          </li>
          <li>
            <span className="ue-auth-feature-icon">
              <QrCode size={17} />
            </span>
            <div>
              <strong>Soát vé nhanh trên trình duyệt di động</strong>
              <span>Quét check-in, check-out chính xác theo phân công từng sự kiện.</span>
            </div>
          </li>
          <li>
            <span className="ue-auth-feature-icon">
              <BarChart3 size={17} />
            </span>
            <div>
              <strong>Dashboard &amp; báo cáo cho CLB</strong>
              <span>Theo dõi số vé đã phát, doanh thu gộp và tỷ lệ check-in theo thời gian thực.</span>
            </div>
          </li>
        </ul>

        <p className="ue-auth-brand-foot">
          Hỗ trợ đăng nhập chính thức qua Microsoft với miền @student.hcmus.edu.vn và @hcmus.edu.vn.
        </p>
      </div>

      <div className="ue-auth-form-pane">
        <div className="ue-auth-mobile-banner">
          <BrandMark size={34} />
          <div>
            <strong>UniEvent · VNU-HCMUS</strong>
            <span>Sự kiện sinh viên &amp; vé điện tử QR</span>
          </div>
        </div>

        <div className="ue-auth-head">
          <h1>Đăng nhập</h1>
          <p>
            Đăng nhập bằng tài khoản Microsoft của trường để đặt vé hoặc quản lý sự kiện CLB.
          </p>
        </div>

        {params.get("expired") === "1" && (
          <AlertBanner kind="warning">
            Phiên đã hết hạn. Vui lòng đăng nhập lại.
          </AlertBanner>
        )}

        <div className="ue-auth-primary-box">
          <button
            type="button"
            className="ue-microsoft-btn"
            disabled={busy || (auth.state === "ready" && auth.sample)}
            onClick={microsoft}
          >
            <MicrosoftIcon />
            <span>Đăng nhập bằng Microsoft</span>
          </button>
          <p className="ue-auth-helper">
            Dùng tài khoản VNU-HCMUS.{" "}
            <Link href={authHref("/register", next)}>Thông tin tài khoản</Link>
          </p>
          {(result === "failed" ||
            (result === "ok" && auth.state === "guest")) && (
            <AlertBanner kind="error">
              Đăng nhập Microsoft chưa thành công. Kiểm tra tài khoản trường hoặc thử lại.
            </AlertBanner>
          )}
          {error && <AlertBanner kind="error">{error}</AlertBanner>}
        </div>

        <div className="ue-divider">
          <span>Hoặc tài khoản thử nghiệm</span>
        </div>

        <form className="ue-auth-secondary-card" onSubmit={login}>
          <div className="ue-auth-card-head">
            <h2>Tài khoản demo</h2>
            <span className="ue-auth-card-badge">
              <KeyRound size={12} aria-hidden="true" />
              <span>Cấp sẵn</span>
            </span>
          </div>
          <label>
            Email demo
            <input
              name="email"
              type="email"
              autoComplete="username"
              placeholder="Nhập email tài khoản demo"
              required
            />
          </label>
          <label>
            Mật khẩu
            <input
              name="password"
              type="password"
              autoComplete="current-password"
              placeholder="Nhập mật khẩu demo"
              required
            />
          </label>
          <button type="submit" className="secondary" disabled={busy}>
            {busy ? "Đang đăng nhập…" : "Đăng nhập tài khoản demo"}
          </button>
        </form>

        {fixtureMode && (
          <form className="ue-auth-fixture-card" onSubmit={sampleLogin}>
            <div className="ue-auth-card-head">
              <h2>Đăng nhập bằng dữ liệu mẫu</h2>
              <span className="ue-auth-fixture-badge">
                <FlaskConical size={12} aria-hidden="true" />
                <span>Phiên mẫu</span>
              </span>
            </div>
            <p>
              Phiên mẫu tách biệt với đăng nhập thật và chỉ áp dụng trong tab trình duyệt này.
            </p>
            <div className="stack compact">
              <label htmlFor="sample-account">Tài khoản mẫu</label>
              <select
                id="sample-account"
                value={sampleId}
                onChange={(event) => setSampleId(event.target.value)}
                required
              >
                <option value="">Chọn tài khoản</option>
                {fixtures?.accounts
                  .filter((account) => !account.locked && account.verified)
                  .map((account) => (
                    <option key={account.id} value={account.id}>
                      {account.displayName}
                    </option>
                  ))}
              </select>
            </div>
            {sampleError && (
              <AlertBanner kind="error">{sampleError}</AlertBanner>
            )}
            <div className="actions">
              <button type="submit" className="secondary" disabled={!sampleId}>
                Mở phiên mẫu
              </button>
              {process.env.NODE_ENV !== "production" && (
                <Link className="ue-auth-dev-link" href="/dev-login">
                  Đăng nhập thử cục bộ
                </Link>
              )}
            </div>
          </form>
        )}
      </div>
    </section>
  );
}

export function RegisterPage() {
  return (
    <Suspense fallback={<Feedback>Đang tải đăng ký…</Feedback>}>
      <Register />
    </Suspense>
  );
}

function Register() {
  const params = useSearchParams();
  const returnTarget = authReturnTarget(params.get("next"));
  return (
    <section className="auth-page panel stack">
      <div className="ue-account-profile-head">
        <span className="ue-kpi-icon ue-kpi-icon-teal" aria-hidden="true">
          <ShieldCheck size={20} />
        </span>
        <div>
          <h1>Tài khoản UniEvent</h1>
          <p className="muted-meta">Xác thực bằng tài khoản Microsoft VNU-HCMUS</p>
        </div>
      </div>
      <p>
        Chọn đăng nhập bằng Microsoft với tài khoản trường. UniEvent tạo hồ sơ người tham dự trong lần đăng nhập đầu tiên.
      </p>
      <div>
        <Link className="button" href={authHref("/login", returnTarget)}>
          <ArrowLeft size={16} aria-hidden="true" />
          <span>Về đăng nhập</span>
        </Link>
      </div>
    </section>
  );
}
