"use client";

import Link from "next/link";
import { useState } from "react";
import type { FormEvent } from "react";
import { ArrowRight, Mail, Receipt, RefreshCw } from "lucide-react";
import { AlertBanner, EmptyState, PageHeader } from "../../components/ui";
import { formatDate, formatMoney, readDate } from "./fixtures";
import type { Fixtures } from "./fixtures";
import { exceptionLabels, issue } from "./sales-fixtures";
import { useUniEvent } from "./shell";
import { Confirm, StateError } from "./ui";

const path = "/workspace/payment-exceptions";

export function PaymentExceptions({
  fixtures,
  id,
}: {
  fixtures: Fixtures;
  id?: string;
}) {
  const { update } = useUniEvent();
  const [error, setError] = useState("");
  const [confirm, setConfirm] = useState(false);
  const [showRefund, setShowRefund] = useState(false);
  const item = fixtures.sales.exceptions.find((entry) => entry.id === id);
  const order = fixtures.sales.reservations.find(
    (entry) => entry.id === item?.reservationId,
  );
  const hasTicket = fixtures.sales.tickets.some(
    (ticket) => ticket.reservationId === order?.id,
  );
  // Under BR-19 & PA3 §5.3, EXTRA_TRANSFER is a separate receipt from the confirming receipt
  // and remains eligible for full external refund without releasing the ticket's allocation.
  const blocksRefundForIssuedTicket =
    hasTicket && item?.kind !== "EXTRA_TRANSFER";
  const retryIssue =
    item?.kind === "ISSUANCE_FAILURE" &&
    order?.status === "CONFIRMED" &&
    !order.released;
  const resend = item?.kind === "EMAIL_FAILURE" && hasTicket;

  const openCount = fixtures.sales.exceptions.filter((e) => !e.resolution).length;
  const resolvedCount = fixtures.sales.exceptions.length - openCount;

  function retry() {
    const result = update(
      retryIssue ? "Thử phát lại vé" : "Gửi lại email vé",
      id ?? "",
      (data) => {
        const current = data.sales.exceptions.find((entry) => entry.id === id);
        const associated = data.sales.reservations.find(
          (entry) => entry.id === current?.reservationId,
        );
        if (!current || current.resolution || !associated)
          throw new Error("Hồ sơ đã đổi trạng thái.");
        if (current.kind === "ISSUANCE_FAILURE") {
          issue(data.sales, associated);
          current.resolution = "Đã thử phát lại và phát thành công vé mẫu.";
        } else if (
          current.kind === "EMAIL_FAILURE" &&
          data.sales.tickets.some(
            (ticket) => ticket.reservationId === associated.id,
          )
        ) {
          current.resolution = "Đã ghi nhận gửi lại cùng vé trong dữ liệu mẫu.";
        } else throw new Error("Không thể thử lại thao tác này.");
      },
    );
    setConfirm(false);
    setError(result);
  }

  function recordRefund(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    let parsedAt = "";
    try {
      parsedAt = readDate(String(form.get("at")));
    } catch {
      setError("Thời điểm hoàn tiền không hợp lệ.");
      return;
    }
    const refund = {
      reference: String(form.get("reference")).trim(),
      at: parsedAt,
      proof: String(form.get("proof")).trim(),
      reason: String(form.get("reason")).trim(),
      notified: String(form.get("notified")).trim(),
      amount: Number(form.get("amount")),
    };
    const result = update(
      "Ghi nhận hoàn tiền ngoài hệ thống",
      id ?? "",
      (data) => {
        const current = data.sales.exceptions.find((entry) => entry.id === id);
        if (!current || current.resolution || current.kind === "EMAIL_FAILURE")
          throw new Error("Hồ sơ chưa đủ điều kiện ghi hoàn.");
        const associated = data.sales.reservations.find(
          (entry) => entry.id === current.reservationId,
        );
        const ticketBlocksRefund =
          current.kind !== "EXTRA_TRANSFER" &&
          data.sales.tickets.some(
            (ticket) => ticket.reservationId === associated?.id,
          );
        if (ticketBlocksRefund || refund.amount !== current.amount) {
          throw new Error(
            "Hồ sơ hoàn một phần hoặc liên quan đến vé đã phát cần xem xét riêng.",
          );
        }
        if (
          !refund.reference ||
          !refund.proof ||
          !refund.reason ||
          !refund.notified ||
          Date.parse(refund.at) > Date.now()
        ) {
          throw new Error(
            "Điền đủ chứng từ, lý do, mã chuyển khoản và bằng chứng thông báo. Thời điểm hoàn phải đã qua.",
          );
        }
        if (
          data.sales.exceptions.some(
            (entry) =>
              entry.refund &&
              (entry.refund.reference === refund.reference ||
                entry.refund.proof === refund.proof ||
                entry.receipt === current.receipt),
          )
        ) {
          throw new Error(
            "Biên nhận, chứng từ hoặc mã chuyển khoản đã được ghi hoàn.",
          );
        }
        current.refund = refund;
        current.resolution = "Đã ghi nhận hoàn toàn phần ngoài hệ thống.";
        if (
          current.kind === "ISSUANCE_FAILURE" &&
          associated?.status === "CONFIRMED"
        )
          associated.released = true;
      },
    );
    setError(result);
    if (!result) setShowRefund(false);
  }

  if (!id) {
    return (
      <section className="ue-workspace-section" data-screen="SC-F06-02">
        <PageHeader
          eyebrow="Quản trị viên · Đối soát thanh toán"
          title="Ngoại lệ thanh toán"
          description="Theo dõi các hồ sơ phát vé lỗi, email thất bại và hoàn tiền ngoài hệ thống trong dữ liệu mẫu."
        />

        <div
          className="ue-summary-strip ue-summary-strip-3"
          aria-label="Tổng quan ngoại lệ thanh toán"
        >
          <div className="ue-summary-tile">
            <span className="ue-summary-label">Tổng hồ sơ</span>
            <strong className="ue-summary-value">
              {fixtures.sales.exceptions.length}
            </strong>
          </div>
          <div className="ue-summary-tile">
            <span className="ue-summary-label">Chờ xử lý</span>
            <strong className="ue-summary-value">{openCount}</strong>
          </div>
          <div className="ue-summary-tile">
            <span className="ue-summary-label">Đã xử lý</span>
            <strong className="ue-summary-value">{resolvedCount}</strong>
          </div>
        </div>

        {fixtures.sales.exceptions.length === 0 ? (
          <EmptyState
            title="Không có hồ sơ ngoại lệ thanh toán"
            description="Tất cả biên nhận thanh toán đều đã được đối soát hợp lệ."
          />
        ) : (
          <div className="ue-table-card">
            <table className="ue-admin-table">
              <caption className="sr-only">Ngoại lệ thanh toán</caption>
              <thead>
                <tr>
                  <th scope="col">Hồ sơ &amp; Loại</th>
                  <th scope="col">Số tiền</th>
                  <th scope="col">Trạng thái</th>
                  <th scope="col" className="ue-admin-actions-cell">
                    Thao tác
                  </th>
                </tr>
              </thead>
              <tbody>
                {fixtures.sales.exceptions.map((entry) => (
                  <tr key={entry.id} className="ue-admin-row">
                    <td className="ue-admin-cell-main">
                      <div className="ue-admin-primary-cell">
                        <strong>
                          <Link
                            className="ue-row-title-link"
                            href={path + "/" + entry.id}
                          >
                            {exceptionLabels[entry.kind]}
                          </Link>
                        </strong>
                        <small>
                          <code>{entry.id}</code>
                        </small>
                      </div>
                    </td>
                    <td className="ue-admin-cell-meta" data-label="Số tiền">
                      <strong>{formatMoney(entry.amount)}</strong>
                    </td>
                    <td className="ue-admin-cell-badge">
                      <span
                        className={`badge ${entry.resolution ? "success" : "waiting"}`}
                      >
                        {entry.resolution ? "Đã xử lý" : "Chờ xử lý"}
                      </span>
                    </td>
                    <td className="ue-admin-actions-cell">
                      <div className="ue-admin-actions-wrap">
                        <Link
                          className="ue-row-action-link"
                          href={path + "/" + entry.id}
                        >
                          <span>Chi tiết</span>
                          <ArrowRight size={14} aria-hidden="true" />
                        </Link>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    );
  }

  return (
    <section className="ue-workspace-section" data-screen="SC-F06-02">
      <PageHeader
        eyebrow="Quản trị viên · Đối soát thanh toán"
        title={item ? exceptionLabels[item.kind] : "Chi tiết ngoại lệ thanh toán"}
        backHref={path}
        backLabel="Ngoại lệ thanh toán"
        actions={
          item ? (
            <span
              className={`badge ${item.resolution ? "success" : "waiting"}`}
            >
              {item.resolution ? "Đã xử lý" : "Chờ xử lý"}
            </span>
          ) : undefined
        }
      />

      {!item ? (
        <AlertBanner kind="error">Không tìm thấy hồ sơ.</AlertBanner>
      ) : (
        <>
          <section className="ue-form-section">
            <div className="ue-form-section-head">
              <h2>Thông tin hồ sơ</h2>
              <p>Đối chiếu mã biên nhận, hóa đơn và số tiền giao dịch.</p>
            </div>
            <dl className="facts settlement">
              <div>
                <dt>Mã hồ sơ</dt>
                <dd>
                  <code>{item.id}</code>
                </dd>
              </div>
              <div>
                <dt>Biên nhận</dt>
                <dd>
                  <code>{item.receipt}</code>
                </dd>
              </div>
              <div>
                <dt>Hóa đơn</dt>
                <dd>{order?.invoice ?? "Chưa liên kết với đơn"}</dd>
              </div>
              <div>
                <dt>Số tiền</dt>
                <dd>{formatMoney(item.amount)}</dd>
              </div>
            </dl>

            {item.resolution ? (
              <AlertBanner kind="success">{item.resolution}</AlertBanner>
            ) : (
              <div className="actions">
                {(retryIssue || resend) && (
                  <button type="button" onClick={() => setConfirm(true)}>
                    {retryIssue ? (
                      <RefreshCw size={15} aria-hidden="true" />
                    ) : (
                      <Mail size={15} aria-hidden="true" />
                    )}
                    <span>
                      {retryIssue ? "Thử phát lại vé" : "Gửi lại email vé"}
                    </span>
                  </button>
                )}
                {item.kind !== "EMAIL_FAILURE" &&
                  (blocksRefundForIssuedTicket ? (
                    <AlertBanner kind="info">
                      Khoản liên quan đến vé đã phát cần xem xét riêng.
                    </AlertBanner>
                  ) : (
                    <button
                      type="button"
                      className="secondary"
                      onClick={() => setShowRefund((open) => !open)}
                    >
                      <Receipt size={15} aria-hidden="true" />
                      <span>Ghi nhận khoản đã hoàn</span>
                    </button>
                  ))}
              </div>
            )}

            {item.refund && (
              <dl className="facts">
                <div>
                  <dt>Mã chuyển khoản hoàn</dt>
                  <dd>
                    <code>{item.refund.reference}</code>
                  </dd>
                </div>
                <div>
                  <dt>Thời điểm (GMT+7)</dt>
                  <dd>{formatDate(item.refund.at)}</dd>
                </div>
                <div>
                  <dt>Chứng từ · Lý do · Bằng chứng thông báo</dt>
                  <dd>
                    {item.refund.proof} · {item.refund.reason} ·{" "}
                    {item.refund.notified}
                  </dd>
                </div>
              </dl>
            )}
          </section>

          {showRefund && !item.resolution && !blocksRefundForIssuedTicket && (
            <form className="ue-form-section" onSubmit={recordRefund}>
              <div className="ue-form-section-head">
                <h2>Ghi nhận hoàn tiền ngoài hệ thống</h2>
                <p>
                  Chỉ ghi nhận khoản đã thực hiện bên ngoài, kèm chứng từ và
                  bằng chứng đã báo người trả.
                </p>
              </div>
              <div className="form-grid">
                <label className="stack compact">
                  <span>Số tiền đã hoàn (VND)</span>
                  <input
                    name="amount"
                    type="number"
                    min={1}
                    defaultValue={item.amount}
                    required
                  />
                </label>
                <label className="stack compact">
                  <span>Mã chuyển khoản</span>
                  <input name="reference" required />
                </label>
                <label className="stack compact">
                  <span>Thời điểm hoàn (GMT+7)</span>
                  <input name="at" type="datetime-local" required />
                </label>
                <label className="stack compact">
                  <span>Chứng từ</span>
                  <input name="proof" required />
                </label>
              </div>
              <label className="stack compact">
                <span>Lý do</span>
                <textarea name="reason" rows={2} required />
              </label>
              <label className="stack compact">
                <span>Bằng chứng đã báo người trả</span>
                <input name="notified" required />
              </label>
              <div className="actions">
                <button type="submit">Lưu hồ sơ hoàn</button>
                <button
                  className="secondary"
                  type="button"
                  onClick={() => {
                    setShowRefund(false);
                    setError("");
                  }}
                >
                  Hủy
                </button>
              </div>
            </form>
          )}

          <StateError message={error} />

          {confirm && (
            <Confirm
              title={retryIssue ? "Thử phát lại vé" : "Gửi lại email vé"}
              label="Xác nhận"
              onClose={() => setConfirm(false)}
              onConfirm={retry}
            >
              <p>
                {item.id} · {order?.invoice}
              </p>
            </Confirm>
          )}
        </>
      )}
    </section>
  );
}
