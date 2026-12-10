"use client";

import Link from "next/link";
import { useState } from "react";
import type { FormEvent } from "react";
import { formatDate, formatMoney, readDate } from "./fixtures";
import type { Fixtures } from "./fixtures";
import { exceptionLabels, issue } from "./sales-fixtures";
import { Feedback, useUniEvent } from "./shell";
import { Confirm, DataTable, StateError } from "./ui";

const path = "/workspace/payment-exceptions";

export function PaymentExceptions({ fixtures, id }: { fixtures: Fixtures; id?: string }) {
  const { update } = useUniEvent();
  const [error, setError] = useState("");
  const [confirm, setConfirm] = useState(false);
  const [showRefund, setShowRefund] = useState(false);
  const item = fixtures.sales.exceptions.find((entry) => entry.id === id);
  const order = fixtures.sales.reservations.find((entry) => entry.id === item?.reservationId);
  const hasTicket = fixtures.sales.tickets.some((ticket) => ticket.reservationId === order?.id);
  const retryIssue = item?.kind === "ISSUANCE_FAILURE" && order?.status === "CONFIRMED" && !order.released;
  const resend = item?.kind === "EMAIL_FAILURE" && hasTicket;

  function retry() {
    const result = update(retryIssue ? "Thử phát lại vé" : "Gửi lại email vé", id ?? "", (data) => {
      const current = data.sales.exceptions.find((entry) => entry.id === id);
      const associated = data.sales.reservations.find((entry) => entry.id === current?.reservationId);
      if (!current || current.resolution || !associated) throw new Error("Hồ sơ đã đổi trạng thái.");
      if (current.kind === "ISSUANCE_FAILURE") {
        issue(data.sales, associated);
        current.resolution = "Đã thử phát lại và phát thành công vé mẫu.";
      } else if (current.kind === "EMAIL_FAILURE" && data.sales.tickets.some((ticket) => ticket.reservationId === associated.id)) {
        current.resolution = "Đã ghi nhận gửi lại cùng vé trong dữ liệu mẫu.";
      } else throw new Error("Không thể thử lại thao tác này.");
    });
    setConfirm(false);
    setError(result);
  }

  function recordRefund(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const refund = {
      reference: String(form.get("reference")).trim(), at: readDate(String(form.get("at"))),
      proof: String(form.get("proof")).trim(), reason: String(form.get("reason")).trim(),
      notified: String(form.get("notified")).trim(), amount: Number(form.get("amount")),
    };
    const result = update("Ghi nhận hoàn tiền ngoài hệ thống", id ?? "", (data) => {
      const current = data.sales.exceptions.find((entry) => entry.id === id);
      if (!current || current.resolution || current.kind === "EMAIL_FAILURE") throw new Error("Hồ sơ chưa đủ điều kiện ghi hoàn.");
      const associated = data.sales.reservations.find((entry) => entry.id === current.reservationId);
      if (data.sales.tickets.some((ticket) => ticket.reservationId === associated?.id) || refund.amount !== current.amount) {
        throw new Error("Hồ sơ hoàn một phần hoặc liên quan đến vé đã phát cần xem xét riêng.");
      }
      if (!refund.reference || !refund.proof || !refund.reason || !refund.notified || Date.parse(refund.at) > Date.now()) {
        throw new Error("Điền đủ chứng từ, lý do, mã chuyển khoản và bằng chứng thông báo. Thời điểm hoàn phải đã qua.");
      }
      if (data.sales.exceptions.some((entry) => entry.refund &&
        (entry.refund.reference === refund.reference || entry.receipt === current.receipt))) {
        throw new Error("Biên nhận hoặc mã chuyển khoản đã được ghi hoàn.");
      }
      current.refund = refund;
      current.resolution = "Đã ghi nhận hoàn toàn phần ngoài hệ thống.";
      if (current.kind === "ISSUANCE_FAILURE" && associated?.status === "CONFIRMED") associated.released = true;
    });
    setError(result);
    if (!result) setShowRefund(false);
  }

  return <section className="stack" data-screen="SC-F06-02">
    {id && <Link className="back-link" href={path}>← Ngoại lệ thanh toán</Link>}
    <div><p className="scope-label">Quản trị viên</p><h1>{id ? "Chi tiết ngoại lệ thanh toán" : "Ngoại lệ thanh toán"}</h1></div>
    {!id ? <DataTable caption="Ngoại lệ thanh toán" headings={["Hồ sơ", "Loại", "Số tiền", "Trạng thái"]}
      rows={fixtures.sales.exceptions.map((entry) => [
        <Link key={entry.id} href={path + "/" + entry.id}>{entry.id}</Link>,
        exceptionLabels[entry.kind], formatMoney(entry.amount),
        <span key="status" className={"badge " + (entry.resolution ? "success" : "waiting")}>{entry.resolution ? "Đã xử lý" : "Chờ xử lý"}</span>,
      ])} /> : !item ? <Feedback kind="error">Không tìm thấy hồ sơ.</Feedback> : <>
      <section className="panel stack">
        <div className="list-heading"><h2>{exceptionLabels[item.kind]}</h2>
          <span className={"badge " + (item.resolution ? "success" : "waiting")}>{item.resolution ? "Đã xử lý" : "Chờ xử lý"}</span></div>
        <dl className="facts settlement">
          <div><dt>Mã hồ sơ</dt><dd>{item.id}</dd></div>
          <div><dt>Biên nhận</dt><dd>{item.receipt}</dd></div>
          <div><dt>Hóa đơn</dt><dd>{order?.invoice ?? "Chưa liên kết với đơn"}</dd></div>
          <div><dt>Số tiền</dt><dd>{formatMoney(item.amount)}</dd></div>
        </dl>
        {item.resolution ? <Feedback kind="success">{item.resolution}</Feedback> : <div className="stack">
          {(retryIssue || resend) && <div><button onClick={() => setConfirm(true)}>{retryIssue ? "Thử phát lại vé" : "Gửi lại email vé"}</button></div>}
          {item.kind !== "EMAIL_FAILURE" && (hasTicket ?
            <p>Khoản liên quan đến vé đã phát cần xem xét riêng.</p> :
            <div><button className="secondary" onClick={() => setShowRefund(true)}>Ghi nhận khoản đã hoàn</button></div>)}
        </div>}
        {item.refund && <dl className="facts">
          <div><dt>Mã chuyển khoản hoàn</dt><dd>{item.refund.reference}</dd></div>
          <div><dt>Thời điểm (GMT+7)</dt><dd>{formatDate(item.refund.at)}</dd></div>
          <div><dt>Chứng từ · Lý do · Bằng chứng thông báo</dt><dd>{item.refund.proof} · {item.refund.reason} · {item.refund.notified}</dd></div>
        </dl>}
      </section>
      {showRefund && !item.resolution && !hasTicket && <form className="panel stack" onSubmit={recordRefund}>
        <h2>Ghi nhận hoàn tiền ngoài hệ thống</h2>
        <Feedback>Chỉ ghi nhận khoản đã thực hiện bên ngoài, kèm chứng từ và bằng chứng đã báo người trả.</Feedback>
        <div className="form-grid">
          <label>Số tiền đã hoàn (VND)<input name="amount" type="number" min={1} defaultValue={item.amount} required /></label>
          <label>Mã chuyển khoản<input name="reference" required /></label>
          <label>Thời điểm hoàn (GMT+7)<input name="at" type="datetime-local" required /></label>
          <label>Chứng từ<input name="proof" required /></label>
        </div>
        <label>Lý do<textarea name="reason" rows={2} required /></label>
        <label>Bằng chứng đã báo người trả<input name="notified" required /></label>
        <div className="actions"><button>Lưu hồ sơ hoàn</button>
          <button className="secondary" type="button" onClick={() => { setShowRefund(false); setError(""); }}>Hủy</button></div>
      </form>}
      <StateError message={error} />
      {confirm && <Confirm title={retryIssue ? "Thử phát lại vé" : "Gửi lại email vé"}
        label="Xác nhận" onClose={() => setConfirm(false)} onConfirm={retry}>
        <p>{item.id} · {order?.invoice}</p>
      </Confirm>}
    </>}
  </section>;
}
