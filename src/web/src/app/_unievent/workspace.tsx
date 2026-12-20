"use client";

import Link from "next/link";
import { FlaskConical, RefreshCw } from "lucide-react";
import { Administration } from "./administration";
import { Checkout, MyTickets } from "./booking";
import { fixtureMode, hasRole } from "./fixtures";
import type { Session } from "./fixtures";
import {
  ProposalDetail,
  ProposalEditor,
  ProposalList,
  ReviewDetail,
  ReviewList,
} from "./proposals";
import { PaymentExceptions } from "./payment-exceptions";
import { LiveReport, LiveReportIndex } from "./live-report";
import { Report, ReportIndex } from "./reporting";
import { Scanner } from "./scanner";
import {
  AccessRequired,
  Feedback,
  WorkspaceShell,
  toServerEquivalentPath,
  useUniEvent,
} from "./shell";
import { Forbidden } from "./ui";

const administration = ["roles", "organisations", "accounts", "audit"];

export function Workspace({
  path,
  club,
  eventId,
}: {
  path: string[];
  club?: string;
  eventId?: string;
}) {
  const { auth, sessionBoundaryKey, sessionProbeDegraded, retrySession } =
    useUniEvent();
  const usesFixtureData =
    fixtureMode &&
    auth.state === "ready" &&
    auth.sample;
  return (
    <AccessRequired>
      {(session) => (
        <WorkspaceShell session={session} sampleData={usesFixtureData}>
          {usesFixtureData && (
            <div className="ue-fixture-strip" role="status">
              <FlaskConical size={14} aria-hidden="true" />
              <span>Dữ liệu mẫu · chỉ lưu trong tab này</span>
            </div>
          )}
          {sessionProbeDegraded && (
            <div className="ue-alert ue-alert-warning" role="status">
              <div className="ue-alert-body ue-alert-inline-row">
                <span>
                  Tạm thời không xác minh lại được phiên máy chủ. Thao tác xuất
                  hoặc thay đổi dữ liệu đang tạm khóa.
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
          <WorkspaceContent
            key={sessionBoundaryKey}
            path={path}
            club={club}
            eventId={eventId}
            session={session}
          />
        </WorkspaceShell>
      )}
    </AccessRequired>
  );
}

function WorkspaceContent({
  path,
  club,
  eventId,
  session,
}: {
  path: string[];
  club?: string;
  eventId?: string;
  session: Session;
}) {
  const { fixtures, auth } = useUniEvent();
  const [section, id, tab] = path;
  if (!section)
    return (
      <div className="stack">
        <h1>Khu vực làm việc</h1>
        <Link href="/me">Mở tài khoản và các quyền được cấp</Link>
      </div>
    );
  if (path.length > 3) return <Missing />;
  const role =
    section === "proposals" || section === "reports"
      ? "ORGANISER"
      : section === "reviews"
        ? "APPROVER"
        : section === "checker"
          ? "CHECKER"
          : section === "my-tickets" || section === "orders"
            ? "ATTENDEE"
            : administration.includes(section) ||
                section === "payment-exceptions"
              ? "ADMINISTRATOR"
              : null;
  if (!role) return <Missing />;
  if (!hasRole(session, role)) return <Forbidden />;
  if (section === "reports" && auth.state === "ready" && !auth.sample) {
    if (tab) return <Missing />;
    return id ? (
      <LiveReport key={session.id} eventId={id} />
    ) : (
      <LiveReportIndex key={session.id} />
    );
  }
  if (auth.state === "ready" && !auth.sample) {
    const query = eventId
      ? `?eventId=${encodeURIComponent(eventId)}`
      : club
        ? `?club=${encodeURIComponent(club)}`
        : "";
    const workspaceRaw = `/workspace/${path.join("/")}${query}`;
    const serverHref = toServerEquivalentPath(workspaceRaw) ?? "/me";
    return (
      <section
        className="ue-form-section"
        role="alert"
        data-testid="server-mode-fixture-block"
      >
        <h1>Đang đăng nhập bằng phiên máy chủ thật</h1>
        <p>
          Đường dẫn <code>/workspace/{path.join("/")}</code> chỉ dành cho chế độ
          dữ liệu mẫu cục bộ. Hệ thống đã chặn hiển thị dữ liệu mẫu để không
          trộn lẫn với phiên máy chủ hiện tại của bạn.
        </p>
        <div className="actions">
          <Link className="button" href={serverHref}>
            Mở màn hình chính thức tương ứng
          </Link>
          <Link className="button secondary" href="/me">
            Về trang Tài khoản
          </Link>
        </div>
      </section>
    );
  }
  if (!fixtureMode)
    return <Feedback>API cho khu vực này đang chờ tích hợp.</Feedback>;
  if (!fixtures) return <Feedback>Đang tải dữ liệu mẫu…</Feedback>;

  if (section === "checker")
    return id ? (
      <Missing />
    ) : (
      <Scanner
        key={eventId ?? "default"}
        fixtures={fixtures}
        session={session}
        initialEventId={eventId}
      />
    );
  if (section === "my-tickets")
    return tab ? (
      <Missing />
    ) : (
      <MyTickets fixtures={fixtures} session={session} ticketId={id} />
    );
  if (section === "orders")
    return id && !tab ? (
      <Checkout
        key={id}
        orderId={id}
        fixtures={fixtures}
        session={session}
      />
    ) : (
      <Missing />
    );
  if (section === "payment-exceptions")
    return tab ? (
      <Missing />
    ) : (
      <PaymentExceptions key={id ?? "index"} fixtures={fixtures} id={id} />
    );
  if (section === "reports") {
    if (tab) return <Missing />;
    return id ? (
      <Report key={id} fixtures={fixtures} session={session} eventId={id} />
    ) : (
      <ReportIndex fixtures={fixtures} session={session} />
    );
  }
  if (role === "ADMINISTRATOR")
    return id ? (
      <Missing />
    ) : (
      <Administration key={section} section={section} fixtures={fixtures} />
    );
  if (section === "proposals") {
    if (!id) return <ProposalList fixtures={fixtures} session={session} />;
    if (id === "new" && !tab)
      return (
        <ProposalEditor
          key="new"
          fixtures={fixtures}
          session={session}
          initialClub={club}
        />
      );
    if (tab && !["edit", "tickets", "staff"].includes(tab)) return <Missing />;
    const event = fixtures.events.find((item) => item.id === id);
    if (!event || !hasRole(session, role, event.clubId)) return <Forbidden />;
    return tab === "edit" ? (
      <ProposalEditor
        key={id}
        event={event}
        fixtures={fixtures}
        session={session}
      />
    ) : (
      <ProposalDetail
        key={id}
        event={event}
        tab={tab}
        fixtures={fixtures}
        session={session}
      />
    );
  }

  if (!tab && (!id || id === "history"))
    return (
      <ReviewList
        fixtures={fixtures}
        session={session}
        history={id === "history"}
      />
    );
  if (tab && tab !== "history") return <Missing />;
  const event = fixtures.events.find((item) => item.id === id);
  if (!event || !hasRole(session, role, event.unitId) || !event.rounds.length)
    return <Forbidden />;
  if (tab === "history" && !event.rounds.some((item) => item.decision))
    return <Missing />;
  return (
    <ReviewDetail
      key={id + (tab ?? "")}
      event={event}
      fixtures={fixtures}
      session={session}
      history={tab === "history"}
    />
  );
}

function Missing() {
  return (
    <Feedback kind="error">
      Không tìm thấy màn hình. <Link href="/me">Về Tài khoản</Link>
    </Feedback>
  );
}
