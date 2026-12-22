"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { ArrowRight, BarChart3 } from "lucide-react";
import {
  DashboardMetricsPanel,
  EmptyState,
  OrganizerDashboardView,
  PageHeader,
} from "../../components/ui";
import { formatTimestamp, hasRole, localDate } from "./fixtures";
import type { Fixtures, Session } from "./fixtures";
import { useUniEvent } from "./shell";
import { Forbidden } from "./ui";

function reportingRows(data: Fixtures, eventId: string) {
  return data.sales.tickets.flatMap((ticket) => {
    const order = data.sales.reservations.find(
      (item) => item.id === ticket.reservationId && item.eventId === eventId,
    );
    return order ? [{ order, ticket }] : [];
  });
}

function snapshot(data: Fixtures, eventId: string) {
  const rows = reportingRows(data, eventId);
  const revenue = data.sales.reservations
    .filter((order) => order.eventId === eventId && order.confirmedAt)
    .reduce((sum, order) => sum + order.amount, 0);
  const checked = rows.filter(({ ticket }) => ticket.checkIn).length;
  return {
    issued: rows.length,
    revenue,
    rate: rows.length ? (checked / rows.length) * 100 : 0,
    at: new Date().toISOString(),
  };
}

function csvCell(value: string) {
  const safe = /^(?:\s*[=+\-@]|[\t\r\n])/.test(value) ? "'" + value : value;
  return '"' + safe.replaceAll('"', '""') + '"';
}

function isoVietnam(value?: string) {
  if (!value) return "";
  const seconds = new Date(value).toISOString().slice(16, 19);
  return localDate(value) + seconds + "+07:00";
}

export function csvFor(data: Fixtures, eventId: string) {
  const event = data.events.find((item) => item.id === eventId);
  if (!event) throw new Error("Không tìm thấy sự kiện.");
  const header =
    "ticket_id,event_title,ticket_type,attendee_name,attendee_email,payment_status,issued_at,check_in_at,check_out_at,attendance_state";
  const rows = reportingRows(data, eventId).map(({ order, ticket }) => {
    if (order.amount < 0 || (order.amount > 0) !== Boolean(order.confirmedAt)) {
      throw new Error("Giá vé và xác nhận thanh toán không khớp.");
    }
    const attendee = data.accounts.find(
      (account) => account.id === order.attendeeId,
    );
    const type = event.tickets.find((item) => item.id === order.ticketTypeId);
    return [
      ticket.id,
      event.title,
      type?.name ?? "",
      attendee?.displayName ?? "",
      attendee?.email ?? "",
      order.amount > 0 ? "PAID" : "FREE",
      isoVietnam(ticket.issuedAt),
      isoVietnam(ticket.checkIn),
      isoVietnam(ticket.checkOut),
      ticket.checkOut
        ? "Checked Out"
        : ticket.checkIn
          ? "Checked In"
          : "Not Checked In",
    ]
      .map(csvCell)
      .join(",");
  });
  return "\uFEFF" + [header, ...rows].join("\r\n") + "\r\n";
}

export function ReportIndex({
  fixtures,
  session,
}: {
  fixtures: Fixtures;
  session: Session;
}) {
  const events = fixtures.events.filter((event) =>
    hasRole(session, "ORGANISER", event.clubId),
  );
  return (
    <section className="ue-workspace-section" data-screen="SC-F08-01">
      <PageHeader
        eyebrow="Người tổ chức"
        title="Báo cáo sự kiện"
        description="Chọn sự kiện thuộc CLB để theo dõi số vé đã phát, doanh thu gộp và tỷ lệ check-in."
      />
      {events.length ? (
        <div className="stack">
          <h2 className="ue-subhead-title">Chọn sự kiện</h2>
          <div className="ue-report-index-grid">
            {events.map((event) => (
              <Link
                key={event.id}
                href={"/workspace/reports/" + event.id}
                className="ue-report-event-card"
              >
                <div className="ue-kpi-label-group">
                  <span className="ue-kpi-icon ue-kpi-icon-teal" aria-hidden="true">
                    <BarChart3 size={17} />
                  </span>
                  <strong>{event.title}</strong>
                </div>
                <ArrowRight size={17} aria-hidden="true" />
              </Link>
            ))}
          </div>
        </div>
      ) : (
        <EmptyState
          icon={<BarChart3 size={24} />}
          title="Chưa có sự kiện trong phạm vi được cấp"
          description="Các sự kiện thuộc CLB của bạn sẽ xuất hiện tại đây để theo dõi thống kê và xuất CSV."
        />
      )}
    </section>
  );
}

export function Report({
  fixtures,
  session,
  eventId,
}: {
  fixtures: Fixtures;
  session: Session;
  eventId: string;
}) {
  const { update } = useUniEvent();
  const [current, setCurrent] = useState<ReturnType<typeof snapshot> | null>(
    null,
  );
  const [unavailable, setUnavailable] = useState(false);
  const [revision, setRevision] = useState(0);
  const [exportError, setExportError] = useState("");
  const [exportDone, setExportDone] = useState(false);
  const [failExport, setFailExport] = useState(false);
  const event = fixtures.events.find(
    (item) => item.id === eventId && hasRole(session, "ORGANISER", item.clubId),
  );

  useEffect(() => {
    if (unavailable || !event) return;
    const timer = window.setTimeout(
      () => setCurrent(snapshot(fixtures, eventId)),
      150,
    );
    return () => window.clearTimeout(timer);
  }, [event, eventId, fixtures, revision, unavailable]);

  if (!event) return <Forbidden />;
  const reportEvent = event;
  const clubName = fixtures.organisations.find(
    (item) => item.id === event.clubId,
  )?.name;

  function download() {
    setExportDone(false);
    let csv = "";
    if (failExport) {
      setFailExport(false);
      setExportError("Không thể xuất CSV mẫu. Hãy thử lại.");
      return;
    }
    const result = update("Xuất CSV", reportEvent.title, (data) => {
      const latest = data.events.find((item) => item.id === eventId);
      if (!latest || !hasRole(session, "ORGANISER", latest.clubId))
        throw new Error("Không có quyền xuất báo cáo này.");
      csv = csvFor(data, eventId);
    });
    setExportError(result);
    if (result) return;
    const objectUrl = URL.createObjectURL(
      new Blob([csv], { type: "text/csv;charset=utf-8" }),
    );
    const anchor = document.createElement("a");
    anchor.href = objectUrl;
    anchor.download = "unievent-" + eventId + ".csv";
    document.body.append(anchor);
    anchor.click();
    anchor.remove();
    window.setTimeout(() => URL.revokeObjectURL(objectUrl), 1000);
    setExportDone(true);
  }

  return (
    <OrganizerDashboardView
      dataMode="sample"
      clubName={clubName}
      eventTitle={event.title}
      loading={!current && !unavailable}
      unavailable={unavailable}
      unavailableMessage={
        current
          ? "Không thể làm mới. Đang hiển thị bản xem gần nhất."
          : "Không thể lấy số liệu."
      }
      emptyNotice={
        current && current.issued === 0 && current.revenue === 0
          ? "Chưa có vé hoặc thanh toán xác nhận."
          : undefined
      }
      snapshot={current}
      formattedTimestamp={current ? formatTimestamp(current.at) : undefined}
      onRefresh={() => {
        setUnavailable(false);
        setRevision((value) => value + 1);
      }}
      onExportCsv={download}
      exportDisabled={!current}
      exportError={exportError || undefined}
      exportSuccess={
        exportDone ? "Đã tạo tệp CSV và ghi nhật ký mẫu." : undefined
      }
      extraFooter={
        <details className="panel demo-tools">
          <summary>Điều khiển dữ liệu mẫu</summary>
          <div className="actions">
            <button
              type="button"
              className="secondary"
              onClick={() => setUnavailable(true)}
            >
              Mô phỏng lỗi làm mới
            </button>
            <button
              type="button"
              className="secondary"
              onClick={() => {
                setCurrent(null);
                setUnavailable(true);
              }}
            >
              Mô phỏng lỗi tải lần đầu
            </button>
            <button
              type="button"
              className="secondary"
              onClick={() => setFailExport(true)}
            >
              Mô phỏng lỗi xuất lần tiếp theo
            </button>
          </div>
          {failExport && (
            <p role="status">Lần xuất tiếp theo sẽ trả lỗi mẫu.</p>
          )}
        </details>
      }
    />
  );
}

export function Metrics({
  current,
  unavailable,
  dataMode = "sample",
}: {
  current: ReturnType<typeof snapshot>;
  unavailable: boolean;
  dataMode?: "live" | "sample";
}) {
  return (
    <DashboardMetricsPanel
      current={current}
      unavailable={unavailable}
      formattedTimestamp={formatTimestamp(current.at)}
      dataMode={dataMode}
    />
  );
}
