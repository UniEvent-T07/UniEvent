"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { formatTimestamp, hasRole, localDate } from "./fixtures";
import type { Fixtures, Session } from "./fixtures";
import { Feedback, useUniEvent } from "./shell";
import { Forbidden, StateError } from "./ui";

function reportingRows(data: Fixtures, eventId: string) {
  return data.sales.tickets.flatMap((ticket) => {
    const order = data.sales.reservations.find((item) => item.id === ticket.reservationId && item.eventId === eventId);
    return order ? [{ order, ticket }] : [];
  });
}

function snapshot(data: Fixtures, eventId: string) {
  const rows = reportingRows(data, eventId);
  const revenue = data.sales.reservations.filter((order) => order.eventId === eventId && order.confirmedAt)
    .reduce((sum, order) => sum + order.amount, 0);
  const checked = rows.filter(({ ticket }) => ticket.checkIn).length;
  return { issued: rows.length, revenue, rate: rows.length ? checked / rows.length * 100 : 0, at: new Date().toISOString() };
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
  const header = "ticket_id,event_title,ticket_type,attendee_name,attendee_email,payment_status,issued_at,check_in_at,check_out_at,attendance_state";
  const rows = reportingRows(data, eventId).map(({ order, ticket }) => {
    if (order.amount < 0 || (order.amount > 0) !== Boolean(order.confirmedAt)) {
      throw new Error("Giá vé và xác nhận thanh toán không khớp.");
    }
    const attendee = data.accounts.find((account) => account.id === order.attendeeId);
    const type = event.tickets.find((item) => item.id === order.ticketTypeId);
    return [ticket.id, event.title, type?.name ?? "", attendee?.displayName ?? "", attendee?.email ?? "",
      order.amount > 0 ? "PAID" : "FREE", isoVietnam(ticket.issuedAt), isoVietnam(ticket.checkIn),
      isoVietnam(ticket.checkOut), ticket.checkOut ? "Checked Out" : ticket.checkIn ? "Checked In" : "Not Checked In",
    ].map(csvCell).join(",");
  });
  return "\uFEFF" + [header, ...rows].join("\r\n") + "\r\n";
}

export function ReportIndex({ fixtures, session }: { fixtures: Fixtures; session: Session }) {
  const events = fixtures.events.filter((event) => hasRole(session, "ORGANISER", event.clubId));
  return <section className="stack" data-screen="SC-F08-01">
    <div><p className="scope-label">Người tổ chức</p><h1>Báo cáo sự kiện</h1></div>
    {events.length ? <><h2>Chọn sự kiện</h2><ul className="role-list">{events.map((event) =>
      <li key={event.id}><Link href={"/workspace/reports/" + event.id}>{event.title}</Link></li>)}</ul></> :
      <Feedback>Chưa có sự kiện trong phạm vi được cấp.</Feedback>}
  </section>;
}

export function Report({ fixtures, session, eventId }: { fixtures: Fixtures; session: Session; eventId: string }) {
  const { update } = useUniEvent();
  const [current, setCurrent] = useState<ReturnType<typeof snapshot> | null>(null);
  const [unavailable, setUnavailable] = useState(false);
  const [revision, setRevision] = useState(0);
  const [exportError, setExportError] = useState("");
  const [exportDone, setExportDone] = useState(false);
  const [failExport, setFailExport] = useState(false);
  const event = fixtures.events.find((item) => item.id === eventId && hasRole(session, "ORGANISER", item.clubId));

  useEffect(() => {
    if (unavailable || !event) return;
    const timer = window.setTimeout(() => setCurrent(snapshot(fixtures, eventId)), 150);
    return () => window.clearTimeout(timer);
  }, [event, eventId, fixtures, revision, unavailable]);

  if (!event) return <Forbidden />;
  const reportEvent = event;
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
      if (!latest || !hasRole(session, "ORGANISER", latest.clubId)) throw new Error("Không có quyền xuất báo cáo này.");
      csv = csvFor(data, eventId);
    });
    setExportError(result);
    if (result) return;
    const objectUrl = URL.createObjectURL(new Blob([csv], { type: "text/csv;charset=utf-8" }));
    const anchor = document.createElement("a");
    anchor.href = objectUrl;
    anchor.download = "unievent-" + eventId + ".csv";
    document.body.append(anchor);
    anchor.click();
    anchor.remove();
    window.setTimeout(() => URL.revokeObjectURL(objectUrl), 1000);
    setExportDone(true);
  }

  return <section className="stack" data-screen="SC-F08-01">
    <Link className="back-link" href="/workspace/reports">← Báo cáo sự kiện</Link>
    <div><p className="scope-label">Người tổ chức · {fixtures.organisations.find((item) => item.id === event.clubId)?.name}</p>
      <h1>{event.title}</h1></div>
    <h2>Tổng quan tham dự</h2>
    {unavailable ? <Feedback kind="error">{current ? "Không thể làm mới. Đang hiển thị bản xem gần nhất." : "Không thể lấy số liệu."}</Feedback> :
      !current ? <Feedback>Đang tải số liệu…</Feedback> : current.issued === 0 && current.revenue === 0 && <Feedback>Chưa có vé hoặc thanh toán xác nhận.</Feedback>}
    {current && <Metrics current={current} unavailable={unavailable} />}
    <section className="panel stack">
      <div className="actions">
        <button className="secondary" onClick={() => { setUnavailable(false); setRevision((value) => value + 1); }}>
          {unavailable ? "Thử lại số liệu" : "Làm mới số liệu"}
        </button>
        <button onClick={download}>Xuất CSV</button>
      </div>
      <StateError message={exportError} />
      {exportDone && <Feedback kind="success">Đã tạo tệp CSV và ghi nhật ký mẫu.</Feedback>}
    </section>
    <details className="panel demo-tools"><summary>Điều khiển dữ liệu mẫu</summary>
      <div className="actions">
        <button className="secondary" onClick={() => setUnavailable(true)}>Mô phỏng lỗi làm mới</button>
        <button className="secondary" onClick={() => { setCurrent(null); setUnavailable(true); }}>Mô phỏng lỗi tải lần đầu</button>
        <button className="secondary" onClick={() => setFailExport(true)}>Mô phỏng lỗi xuất lần tiếp theo</button>
      </div>
      {failExport && <p role="status">Lần xuất tiếp theo sẽ trả lỗi mẫu.</p>}
    </details>
  </section>;
}

export function Metrics({ current, unavailable }: { current: ReturnType<typeof snapshot>; unavailable: boolean }) {
  return <>
      <p>{unavailable ? "Bản xem gần nhất" : "Cập nhật lúc"} {formatTimestamp(current.at)} (GMT+7)</p>
      <div className="metric-grid">
        <section className="panel metric"><h3>Vé đã phát</h3><strong>{current.issued.toLocaleString("vi-VN")}</strong></section>
        <section className="panel metric"><h3>Doanh thu gộp</h3><strong>{current.revenue.toLocaleString("vi-VN")} VND</strong></section>
        <section className="panel metric"><h3>Tỷ lệ check-in</h3><strong>{current.rate.toLocaleString("vi-VN", { minimumFractionDigits: 1, maximumFractionDigits: 1 })}%</strong></section>
      </div>
    </>;
}
