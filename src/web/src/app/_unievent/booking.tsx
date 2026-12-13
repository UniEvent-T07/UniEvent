"use client";

import Image from "next/image";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import qrcode from "qrcode-generator";
import { formatDate, formatMoney, formatTimestamp, hasRole } from "./fixtures";
import type { Event, Fixtures, Session } from "./fixtures";
import { issue, orderLabel, remainingTickets, reservationStatus, reserve } from "./sales-fixtures";
import type { Reservation, Ticket } from "./sales-fixtures";
import { Feedback, useUniEvent } from "./shell";
import { Confirm, DataTable, Forbidden, StateError } from "./ui";

export const myTicketsPath = "/workspace/my-tickets";
const orderPath = "/workspace/orders/";

export function useClock() {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, []);
  return now;
}

export function SampleQr({ value, alt }: { value: string; alt: string }) {
  const qr = qrcode(0, "M");
  qr.addData(value);
  qr.make();
  return <Image className="sample-qr" src={qr.createDataURL(6, 24)} alt={alt} width={220} height={220} unoptimized />;
}

export function EventTickets({ event, fixtures, initialTicket }: {
  event: Event; fixtures: Fixtures; initialTicket?: string;
}) {
  const { auth, update } = useUniEvent();
  const router = useRouter();
  const now = useClock();
  const [selected, setSelected] = useState(initialTicket ?? "");
  const [error, setError] = useState("");
  const request = useRef<string | null>(null);
  const pending = useRef(false);
  const attendee = auth.state === "ready" && hasRole(auth.session, "ATTENDEE") ? auth.session : null;
  const ticket = event.tickets.find((item) => item.id === selected);
  function sold(type: Event["tickets"][number]) {
    return remainingTickets(fixtures.sales, type, now);
  }
  function status(type: Event["tickets"][number]) {
    if (Date.parse(type.salesStart) > now) return "Sắp mở bán";
    if (Date.parse(type.salesEnd) <= now) return "Đã đóng bán";
    return sold(type) ? "Đang mở bán" : "Hết vé";
  }

  function book() {
    if (!ticket || !attendee || pending.current) return;
    pending.current = true;
    const requestId = request.current ?? crypto.randomUUID();
    request.current = requestId;
    let destination = "";
    const error = update(null, event.title, (data) => {
      const order = reserve(data, attendee.id, event.id, ticket.id, requestId);
      const issued = data.sales.tickets.find((item) => item.reservationId === order.id);
      destination = issued ? myTicketsPath + "/" + issued.id : orderPath + order.id;
    });
    if (error) {
      setError(error);
      pending.current = false;
      return;
    }
    router.push(destination);
  }

  return <section className="stack" data-screen="SC-F05-01">
    <h2>Loại vé</h2>
    {event.tickets.length === 0 && <Feedback>Chưa có loại vé để hiển thị.</Feedback>}
    <div className="ticket-grid">{event.tickets.map((type) => {
      const state = status(type);
      const next = "/events/" + event.id + "?ticket=" + encodeURIComponent(type.id);
      return <article className="panel stack" key={type.id}>
        <div className="list-heading"><h3>{type.name}</h3><span className="badge neutral">{state}</span></div>
        <strong>{formatMoney(type.price)}</strong>
        <p>Còn {sold(type)} vé · Giới hạn {type.limit} vé mỗi tài khoản</p>
        <p>{formatDate(type.salesStart)} – {formatDate(type.salesEnd)} (GMT+7)</p>
        {state === "Đang mở bán" && <div>{attendee ?
          <button onClick={() => { request.current = null; setError(""); setSelected(type.id); }}>Chọn vé {type.name}</button> :
          auth.state === "ready" ? <p>Cần quyền Người tham dự để giữ vé.</p> :
          <Link className="button" href={"/login?" + new URLSearchParams({ next })}>Đăng nhập để giữ vé</Link>}</div>}
      </article>;
    })}</div>
    {ticket && attendee && <Confirm title="Xác nhận giữ một vé" label={ticket.price === 0 ? "Nhận vé miễn phí" : "Giữ vé và mở VietQR"}
      onConfirm={book} onClose={() => { setSelected(""); setError(""); }}>
      <p>{event.title} · {ticket.name} · 1 vé</p><p>{formatMoney(ticket.price)}</p>
      {ticket.price > 0 && <p>Đơn trả phí giữ suất 15 phút kể từ khi tạo.</p>}
      <StateError message={error} />
    </Confirm>}
  </section>;
}

export function Checkout({ fixtures, session, orderId }: { fixtures: Fixtures; session: Session; orderId: string }) {
  const { update } = useUniEvent();
  const now = useClock();
  const [error, setError] = useState("");
  const [unavailable, setUnavailable] = useState(false);
  const [message, setMessage] = useState("");
  const order = fixtures.sales.reservations.find((item) => item.id === orderId && item.attendeeId === session.id);
  if (!order) return <Forbidden />;
  const status = reservationStatus(order, now);
  const event = fixtures.events.find((item) => item.id === order.eventId);
  const ticket = fixtures.sales.tickets.find((item) => item.reservationId === order.id);
  const exceptions = fixtures.sales.exceptions.filter((item) => item.reservationId === order.id && !item.resolution);
  const seconds = Math.max(0, Math.ceil((Date.parse(order.expiresAt) - now) / 1000));
  const countdown = Math.floor(seconds / 60) + ":" + String(seconds % 60).padStart(2, "0");

  function simulate(action: "confirm" | "expire" | "issue") {
    const result = update(null, orderId, (data) => {
      const current = data.sales.reservations.find((item) => item.id === orderId && item.attendeeId === session.id);
      if (!current) throw new Error("Đơn không khả dụng.");
      if (action === "issue") {
        issue(data.sales, current);
        const exception = data.sales.exceptions.find((item) => item.reservationId === current.id && item.kind === "ISSUANCE_FAILURE" && !item.resolution);
        if (exception) exception.resolution = "Đã phát vé mẫu.";
      } else {
        if (reservationStatus(current) !== "HOLDING") throw new Error("Đơn đã đổi trạng thái.");
        current.status = action === "confirm" ? "CONFIRMED" : "EXPIRED";
        if (action === "confirm") current.confirmedAt = new Date().toISOString();
      }
    });
    setError(result);
    setMessage("");
  }

  return <section className="stack" data-screen="SC-F05-02">
    <Link className="back-link" href={myTicketsPath}>← Vé của tôi</Link>
    <div className="list-heading"><div><p className="scope-label">Người tham dự</p><h1>Thanh toán VietQR</h1></div>
      {!unavailable && <span className={"badge " + (status === "ISSUED" ? "success" : status === "EXPIRED" ? "error" : "waiting")}>{orderLabel(order, now)}</span>}</div>
    <section className="panel stack">
      <h2>{event?.title ?? "Đơn đặt vé"}</h2>
      <dl className="facts settlement">
        <div><dt>Mã hóa đơn</dt><dd>{order.invoice}</dd></div>
        <div><dt>Số tiền đã lưu</dt><dd>{formatMoney(order.amount)}</dd></div>
        {order.amount > 0 && <div><dt>Hạn giữ gốc (GMT+7)</dt><dd><time dateTime={order.expiresAt}>{formatTimestamp(order.expiresAt)}</time>
          {status === "HOLDING" && !unavailable && " · " + countdown}</dd></div>}
      </dl>
      {unavailable ? <Feedback kind="error">Chưa đọc được trạng thái của hóa đơn {order.invoice}. Hãy kiểm tra lại trước khi thao tác.</Feedback> :
        status === "HOLDING" ? <div className="payment-qr">
          <SampleQr value={"UNIEVENT-DEMO:" + order.invoice + ":" + order.amount} alt="Mã QR checkout mẫu, không dùng để chuyển khoản" />
          <div className="stack">
            <h3>SePay VietQR · Chuyển khoản VND</h3>
            <p>Mã minh họa, không dùng để chuyển khoản. Khi quay về, kiểm tra trạng thái theo đúng mã hóa đơn này.</p>
          </div>
        </div> : order.released ? <Feedback>Đã ghi nhận khoản hoàn ngoài hệ thống.</Feedback> :
        status === "CONFIRMED" ? <Feedback>Đã xác nhận thanh toán. Vé sẽ hiện trong Vé của tôi sau khi phát hành.</Feedback> :
        status === "EXPIRED" ? <Feedback>Hạn giữ đã qua. Có thể quay lại sự kiện để tạo đơn mới nếu còn vé.</Feedback> :
        ticket && <div><Link className="button" href={myTicketsPath + "/" + ticket.id}>Mở vé đã phát</Link></div>}
      {!unavailable && exceptions.length > 0 && <Feedback>Đơn có khoản cần đối soát. Hãy giữ mã hóa đơn khi liên hệ hỗ trợ.</Feedback>}
      <div className="actions">
        <button className="secondary" onClick={() => { setUnavailable(false); setMessage("Đã đọc lại trạng thái mẫu của " + order.invoice + "."); }}>
          {unavailable ? "Thử lại" : "Kiểm tra trạng thái"}
        </button>
        {event && status === "EXPIRED" && <Link href={"/events/" + event.id}>Về sự kiện</Link>}
      </div>
      <StateError message={error} />
      {message && <Feedback kind="success">{message}</Feedback>}
    </section>
    <details className="panel demo-tools"><summary>Điều khiển dữ liệu mẫu</summary>
      <div className="actions">
        {status === "HOLDING" && <>
          <button className="secondary" onClick={() => simulate("confirm")}>Mô phỏng xác nhận thanh toán</button>
          <button className="secondary" onClick={() => simulate("expire")}>Mô phỏng hết hạn</button>
        </>}
        {status === "CONFIRMED" && !order.released && !exceptions.some((item) => item.kind === "ISSUANCE_FAILURE") &&
          <button className="secondary" onClick={() => simulate("issue")}>Mô phỏng phát vé</button>}
        <button className="secondary" onClick={() => { setUnavailable(true); setMessage(""); }}>Mô phỏng lỗi đọc trạng thái</button>
      </div>
    </details>
  </section>;
}

export function MyTickets({ fixtures, session, ticketId }: { fixtures: Fixtures; session: Session; ticketId?: string }) {
  const now = useClock();
  const orders = fixtures.sales.reservations.filter((order) => order.attendeeId === session.id);
  const owned = fixtures.sales.tickets.filter((ticket) => orders.some((order) => order.id === ticket.reservationId));
  function eventFor(order: Reservation) {
    return fixtures.events.find((event) => event.id === order.eventId);
  }
  if (ticketId) {
    const ticket = owned.find((item) => item.id === ticketId);
    const order = orders.find((item) => item.id === ticket?.reservationId);
    if (!ticket || !order) return <Forbidden />;
    return <TicketDetail ticket={ticket} order={order} event={eventFor(order)} />;
  }
  const pending = orders.filter((order) => order.status !== "ISSUED");
  return <section className="stack" data-screen="SC-F06-01">
    <div><p className="scope-label">Người tham dự</p><h1>Vé của tôi</h1></div>
    <h2>Vé đã phát</h2>
    {owned.length ? <DataTable caption="Vé đã phát" headings={["Sự kiện", "Loại vé", "Trạng thái"]} rows={owned.map((ticket) => {
      const order = orders.find((item) => item.id === ticket.reservationId)!;
      const event = eventFor(order);
      return [<Link key={ticket.id} href={myTicketsPath + "/" + ticket.id}>{event?.title ?? ticket.id}</Link>,
        event?.tickets.find((type) => type.id === order.ticketTypeId)?.name ?? "—", "Đã phát vé"];
    })} /> : <Feedback>Bạn chưa có vé đã phát. <Link href="/">Xem sự kiện</Link></Feedback>}
    <h2>Đơn đang xử lý và đã hết hạn</h2>
    <DataTable caption="Đơn chưa phát vé" headings={["Hóa đơn", "Sự kiện", "Trạng thái"]} rows={pending.map((order) => [
      <Link key={order.id} href={orderPath + order.id}>{order.invoice}</Link>, eventFor(order)?.title,
      <span key="status" className={"badge " + (reservationStatus(order, now) === "EXPIRED" ? "error" : "waiting")}>{orderLabel(order, now)}</span>,
    ])} />
  </section>;
}

function TicketDetail({ ticket, order, event }: { ticket: Ticket; order: Reservation; event?: Event }) {
  return <section className="stack" data-screen="SC-F06-01">
    <Link className="back-link" href={myTicketsPath}>← Vé của tôi</Link>
    <h1>{event?.title ?? "Chi tiết vé"}</h1>
    <div className="panel payment-qr">
      <SampleQr value={ticket.qr} alt="QR vé đã phát" />
      <div className="stack">
        <span className="badge success">Đã phát vé</span>
        <dl className="facts">
          <div><dt>Loại vé</dt><dd>{event?.tickets.find((type) => type.id === order.ticketTypeId)?.name ?? "—"}</dd></div>
          {event && <><div><dt>Thời gian</dt><dd>{formatDate(event.start)} (GMT+7)</dd></div>
            <div><dt>Địa điểm</dt><dd>{event.location}</dd></div></>}
          <div><dt>Mã quét mẫu</dt><dd><code>{ticket.qr}</code></dd></div>
        </dl>
        <p>Xuất trình QR khi đến cổng. Mã này dùng cho lượt quét dữ liệu mẫu.</p>
      </div>
    </div>
  </section>;
}
