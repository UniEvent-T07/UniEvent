"use client";

import { authHref, authReturnTarget } from "./auth-links";
import Image from "next/image";
import Link from "next/link";
import { useEffect, useState, Suspense } from "react";
import type { FormEvent } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import {
  ArrowLeft,
  ArrowRight,
  BarChart3,
  Building2,
  Calendar,
  FlaskConical,
  KeyRound,
  MapPin,
  QrCode,
  ShieldCheck,
  Ticket,
  Users,
} from "lucide-react";
import {
  AlertBanner,
  BrandMark,
  EmptyState,
  EventCatalogueView,
  formatEventPriceRange,
  getTicketWindowLabel,
  summarizePublicTicketAvailability,
  useSalesWindowNow,
  type CatalogueEventCardData,
} from "../../components/ui";
import { fixtureMode, formatDate } from "./fixtures";
import type { Event, Session } from "./fixtures";
import { EventTickets, useClock } from "./booking";
import { remainingTickets } from "./sales-fixtures";
import {
  Feedback,
  signInDestination,
  toFixtureEquivalentPath,
  toServerEquivalentPath,
  useUniEvent,
} from "./shell";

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
  const allTicketWindows = published.flatMap((event) => event.tickets);
  const now = useSalesWindowNow(allTicketWindows);

  const cards: CatalogueEventCardData[] = published.map((event) => {
    const prices = event.tickets.map((ticket) => ticket.price);
    const minPrice = prices.length ? Math.min(...prices) : null;
    const hasFreeTickets = prices.some((price) => price === 0);
    const hasPaidTickets = prices.some((price) => price > 0);
    const clubName = fixtures?.organisations.find(
      (org) => org.id === event.clubId,
    )?.name;
    const ticketAvailability = fixtures
      ? event.tickets.map((ticket) => ({
          salesStart: ticket.salesStart,
          salesEnd: ticket.salesEnd,
          availableCount: remainingTickets(fixtures.sales, ticket, now),
        }))
      : event.tickets;
    return {
      id: event.id,
      title: event.title,
      poster: event.poster,
      dateLabel: `${formatDate(event.start)} (GMT+7)`,
      location: event.location,
      clubName,
      minPrice,
      priceLabel: formatEventPriceRange(prices),
      isFree: hasFreeTickets && !hasPaidTickets,
      hasFreeTickets,
      hasPaidTickets,
      ticketStateLabel: getTicketWindowLabel(ticketAvailability, now),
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
  const now = useClock();
  const event = fixtures?.events.find(
    (item) => item.id === eventId && item.status === "Published",
  );
  const clubName = event
    ? fixtures?.organisations.find((item) => item.id === event.clubId)?.name
    : undefined;
  const prices = event?.tickets.map((ticket) => ticket.price) ?? [];
  const hasFreeOnly =
    prices.length > 0 && prices.every((price) => price === 0);
  const priceSummary = formatEventPriceRange(prices);
  const availability =
    event && fixtures
      ? summarizePublicTicketAvailability(
          event.tickets.map((ticket) => ({
            salesStart: ticket.salesStart,
            salesEnd: ticket.salesEnd,
            availableCount: remainingTickets(fixtures.sales, ticket, now),
          })),
          now,
        )
      : null;

  return (
    <section data-screen="SC-F01-03" className="ue-event-detail-shell">
      <div className="ue-detail-topbar">
        <Link className="ue-breadcrumb-back" href="/">
          <ArrowLeft size={16} aria-hidden="true" />
          Sự kiện
        </Link>
        {fixtures && (
          <span className="ue-mode-pill">
            <FlaskConical size={13} aria-hidden="true" />
            Dữ liệu mẫu
          </span>
        )}
      </div>

      {fixtureMode && !fixtures ? (
        <Feedback>Đang tải sự kiện…</Feedback>
      ) : !event ? (
        <EmptyState
          title="Không tìm thấy sự kiện công khai"
          description="Sự kiện không tồn tại hoặc chưa được công bố trong dữ liệu mẫu."
          action={
            <Link className="button" href="/">
              Về danh mục sự kiện
            </Link>
          }
        />
      ) : (
        <>
          <div className="ue-event-detail-grid">
            <div className="ue-detail-main">
              <div className="ue-detail-poster-frame">
                <Image
                  src={event.poster}
                  alt={"Poster " + event.title}
                  fill
                  sizes="(max-width: 1024px) 100vw, 760px"
                  className="ue-detail-poster-img"
                  loading="eager"
                  unoptimized={event.poster.startsWith("data:")}
                />
              </div>

              <article className="ue-detail-body-card">
                {clubName && (
                  <span className="ue-detail-org-pill">
                    <Building2 size={14} aria-hidden="true" />
                    {clubName}
                  </span>
                )}
                <h1 className="ue-detail-title">{event.title}</h1>

                <div className="ue-mobile-quick-meta">
                  <span>
                    <Calendar size={14} aria-hidden="true" />
                    {formatDate(event.start)} (GMT+7)
                  </span>
                  <span>
                    <MapPin size={14} aria-hidden="true" />
                    {event.location}
                  </span>
                </div>

                {event.tickets.length > 0 && (
                  <div className="ue-mobile-quick-cta">
                    <div className="ue-mobile-quick-cta-copy">
                      <span
                        className={`ue-price-summary-val ${hasFreeOnly ? "is-free" : ""}`}
                      >
                        {priceSummary}
                      </span>
                      {availability && (
                        <span className="muted-meta">
                          {availability.summaryText}
                        </span>
                      )}
                    </div>
                    {availability?.hasBookableSeats ? (
                      <a className="button ue-full-cta" href="#event-tickets">
                        <Ticket size={16} aria-hidden="true" />
                        Xem loại vé &amp; giữ chỗ
                        <ArrowRight size={15} aria-hidden="true" />
                      </a>
                    ) : (
                      <a
                        className="button secondary ue-full-cta"
                        href="#event-tickets"
                      >
                        <Ticket size={16} aria-hidden="true" />
                        Xem thông tin loại vé
                        <ArrowRight size={15} aria-hidden="true" />
                      </a>
                    )}
                  </div>
                )}

                <p className="ue-detail-desc">{event.description}</p>
              </article>
            </div>

            <aside className="ue-detail-aside" aria-label="Thông tin sự kiện và đặt vé">
              <div className="ue-info-card">
                <dl className="ue-info-list">
                  <div className="ue-info-item">
                    <dt className="ue-info-term">
                      <span className="ue-info-icon" aria-hidden="true">
                        <Calendar size={18} />
                      </span>
                      <span>Thời gian (GMT+7)</span>
                    </dt>
                    <dd className="ue-info-value">
                      {formatDate(event.start)} – {formatDate(event.end)}
                    </dd>
                  </div>
                  <div className="ue-info-item">
                    <dt className="ue-info-term">
                      <span className="ue-info-icon" aria-hidden="true">
                        <MapPin size={18} />
                      </span>
                      <span>Địa điểm</span>
                    </dt>
                    <dd className="ue-info-value">{event.location}</dd>
                  </div>
                  {clubName && (
                    <div className="ue-info-item">
                      <dt className="ue-info-term">
                        <span className="ue-info-icon" aria-hidden="true">
                          <Building2 size={18} />
                        </span>
                        <span>Đơn vị tổ chức</span>
                      </dt>
                      <dd className="ue-info-value">{clubName}</dd>
                    </div>
                  )}
                  <div className="ue-info-item">
                    <dt className="ue-info-term">
                      <span className="ue-info-icon" aria-hidden="true">
                        <Users size={18} />
                      </span>
                      <span>Sức chứa</span>
                    </dt>
                    <dd className="ue-info-value">{event.capacity} chỗ</dd>
                  </div>
                </dl>

                <div className="ue-booking-cta-box">
                  <div className="ue-price-summary-row">
                    <span className="ue-price-summary-label">Giá vé</span>
                    <span
                      className={`ue-price-summary-val ${hasFreeOnly ? "is-free" : ""}`}
                    >
                      {priceSummary}
                    </span>
                  </div>
                  {availability && (
                    <p className="muted-meta">{availability.summaryText}</p>
                  )}
                  {event.tickets.length > 0 &&
                    (availability?.hasBookableSeats ? (
                      <a className="button ue-full-cta" href="#event-tickets">
                        <Ticket size={16} aria-hidden="true" />
                        Xem loại vé &amp; giữ chỗ
                        <ArrowRight size={15} aria-hidden="true" />
                      </a>
                    ) : (
                      <a
                        className="button secondary ue-full-cta"
                        href="#event-tickets"
                      >
                        <Ticket size={16} aria-hidden="true" />
                        Xem thông tin loại vé
                        <ArrowRight size={15} aria-hidden="true" />
                      </a>
                    ))}
                </div>
              </div>
            </aside>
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

function safeReadOAuthNext(): string | null {
  try {
    const raw = sessionStorage.getItem("unievent-next");
    sessionStorage.removeItem("unievent-next");
    return authReturnTarget(raw);
  } catch {
    return null;
  }
}

function safeWriteOAuthNext(target: string | null) {
  try {
    sessionStorage.setItem("unievent-next", target ?? "");
  } catch {
    // Allow Microsoft OAuth initiation even when browser blocks sessionStorage.
  }
}

function Login() {
  const {
    fixtures,
    signInSample,
    clearSampleSession,
    confirmServerMode,
    dataModeBlocked,
    tabHadFixtureIntent,
    sampleInvalid,
    auth,
  } = useUniEvent();
  const router = useRouter();
  const params = useSearchParams();
  const next = authReturnTarget(params.get("next"));
  const serverNext = toServerEquivalentPath(next) ?? next;
  const [sampleId, setSampleId] = useState("");
  const [error, setError] = useState("");
  const [sampleError, setSampleError] = useState("");
  const [busy, setBusy] = useState(false);
  const availableSampleAccounts =
    fixtures?.accounts.filter(
      (account) => Boolean(account) && !account.locked && account.verified,
    ) ?? [];
  const selectedSampleAccount =
    availableSampleAccounts.find((account) => account.id === sampleId) ?? null;

  const result = params.get("microsoft");
  useEffect(() => {
    if (
      result !== "ok" ||
      dataModeBlocked ||
      auth.state !== "ready" ||
      auth.sample ||
      auth.session.demo
    )
      return;
    const storedNext = safeReadOAuthNext();
    const target = toServerEquivalentPath(storedNext) ?? storedNext;
    window.location.replace(target ?? signInDestination(auth.session, false));
  }, [result, auth, dataModeBlocked]);

  async function microsoft() {
    if (auth.state === "ready" && auth.sample) {
      setError("Hãy đăng xuất khỏi phiên mẫu trước khi đăng nhập.");
      return;
    }
    if (dataModeBlocked) {
      setError(
        "Vui lòng bấm 'Tiếp tục với phiên máy chủ thật' ở thông báo phía trên trước khi đăng nhập.",
      );
      return;
    }
    if (sampleInvalid) clearSampleSession();
    setBusy(true);
    setError("");
    try {
      safeWriteOAuthNext(serverNext);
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
    if (dataModeBlocked) {
      setError(
        "Vui lòng bấm 'Tiếp tục với phiên máy chủ thật' ở thông báo phía trên trước khi đăng nhập.",
      );
      return;
    }
    if (sampleInvalid) clearSampleSession();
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
        session.demo
          ? "/me"
          : serverNext ?? signInDestination(session, false),
      );
    } catch {
      setError("Không thể mở phiên. Vui lòng thử lại.");
    } finally {
      setBusy(false);
    }
  }

  function sampleLogin(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (auth.state === "loading") {
      setSampleError("Đang kiểm tra trạng thái phiên. Vui lòng thử lại sau giây lát.");
      return;
    }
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
    const safeSampleTarget =
      toFixtureEquivalentPath(next) ?? next ?? signInDestination(session);
    router.replace(safeSampleTarget);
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

        {dataModeBlocked && (
          <AlertBanner kind="warning">
            <div className="stack compact">
              <span>
                {tabHadFixtureIntent
                  ? "Tab này đang giữ ý định dùng dữ liệu mẫu nhưng không đọc được sessionStorage. Chọn tiếp tục với phiên máy chủ thật trước khi đăng nhập tài khoản thật."
                  : "Trình duyệt đang chặn đọc sessionStorage nên chưa xác minh được chế độ dữ liệu. Chọn tiếp tục với phiên máy chủ thật trước khi đăng nhập."}
              </span>
              <div>
                <button
                  type="button"
                  className="secondary"
                  onClick={confirmServerMode}
                >
                  Tiếp tục với phiên máy chủ thật
                </button>
              </div>
            </div>
          </AlertBanner>
        )}

        {(params.get("expired") === "1" || sampleInvalid) && (
          <AlertBanner kind="warning">
            <div className="stack compact">
              <span>
                {sampleInvalid
                  ? "Phiên dữ liệu mẫu đã lưu không còn hợp lệ hoặc tài khoản đã bị khóa."
                  : "Phiên đã hết hạn. Vui lòng đăng nhập lại."}
              </span>
              {sampleInvalid && (
                <div>
                  <button
                    type="button"
                    className="secondary"
                    onClick={clearSampleSession}
                  >
                    Thoát phiên mẫu không hợp lệ
                  </button>
                </div>
              )}
            </div>
          </AlertBanner>
        )}

        <div className="ue-auth-primary-box">
          <button
            type="button"
            className="ue-microsoft-btn"
            disabled={
              busy ||
              dataModeBlocked ||
              (auth.state === "ready" && auth.sample)
            }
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
            (!dataModeBlocked && result === "ok" && auth.state === "guest")) && (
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
          <button
            type="submit"
            className="secondary"
            disabled={
              busy ||
              dataModeBlocked ||
              (auth.state === "ready" && auth.sample)
            }
          >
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
                {availableSampleAccounts.map((account) => (
                  <option key={account.id} value={account.id}>
                    {account.displayName}
                  </option>
                ))}
              </select>
              {selectedSampleAccount && (
                <p
                  className="muted-meta ue-selected-sample-summary"
                  data-testid="selected-sample-account-name"
                  aria-live="polite"
                >
                  Đang chọn: <strong>{selectedSampleAccount.displayName}</strong>
                </p>
              )}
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
    <section className="ue-register-card" data-screen="SC-F01-01">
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

      <ul className="ue-register-steps">
        <li>
          <span className="ue-step-num" aria-hidden="true">1</span>
          <span>Sử dụng email Microsoft thuộc trường (@student.hcmus.edu.vn hoặc @hcmus.edu.vn).</span>
        </li>
        <li>
          <span className="ue-step-num" aria-hidden="true">2</span>
          <span>Tài khoản được cấp vai trò Người tham dự mặc định để đặt vé và xem QR điện tử.</span>
        </li>
        <li>
          <span className="ue-step-num" aria-hidden="true">3</span>
          <span>Vai trò Người tổ chức, Người duyệt hoặc Soát vé do Quản trị viên hoặc CLB phân công theo phạm vi.</span>
        </li>
      </ul>

      <div className="actions">
        <Link className="button" href={authHref("/login", returnTarget)}>
          <ArrowLeft size={16} aria-hidden="true" />
          <span>Về đăng nhập</span>
        </Link>
      </div>
    </section>
  );
}
