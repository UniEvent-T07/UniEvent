"use client";

import Link from "next/link";
import { useEffect, useState, type FormEvent } from "react";
import { ApiError, formatDateTimeGmt7, formatVnd } from "../../lib/events-api";
import {
  EXCEPTION_KIND_LABELS,
  EXCEPTION_STATUS_LABELS,
  fetchPaymentExceptions,
  resendTicketEmailByTicketId,
  type FailedEmailDispatchItem,
  type PaymentAnomalyEvidenceItem,
  type PaymentExceptionSummary,
  type PolicyReviewItem,
} from "../../lib/payments-api";

type State =
  | { status: "loading" }
  | { status: "unauthenticated" }
  | { status: "forbidden" }
  | { status: "error"; message: string }
  | {
      status: "ready";
      exceptions: PaymentExceptionSummary[];
      anomalyEvidences: PaymentAnomalyEvidenceItem[];
      policyReviews: PolicyReviewItem[];
      failedEmailDispatches: FailedEmailDispatchItem[];
    };

export default function PaymentExceptionsList() {
  const [state, setState] = useState<State>({ status: "loading" });
  const [statusFilter, setStatusFilter] = useState("");
  const [kindFilter, setKindFilter] = useState("");
  const [providerReference, setProviderReference] = useState("");
  const [invoiceCode, setInvoiceCode] = useState("");
  const [appliedFilters, setAppliedFilters] = useState({
    status: "",
    kind: "",
    providerReference: "",
    invoiceCode: "",
  });
  const [reloadCount, setReloadCount] = useState(0);
  const [resendingTicketId, setResendingTicketId] = useState<string | null>(null);
  const [resendFeedback, setResendFeedback] = useState<{
    kind: "success" | "error";
    message: string;
  } | null>(null);

  useEffect(() => {
    const controller = new AbortController();

    async function run() {
      try {
        const data = await fetchPaymentExceptions(
          appliedFilters,
          controller.signal,
        );
        setState({
          status: "ready",
          exceptions: data.exceptions,
          anomalyEvidences: data.anomalyEvidences,
          policyReviews: data.policyReviews,
          failedEmailDispatches: data.failedEmailDispatches ?? [],
        });
      } catch (error) {
        if (controller.signal.aborted) return;
        if (error instanceof ApiError) {
          if (error.status === 401) {
            setState({ status: "unauthenticated" });
            return;
          }
          if (error.status === 403) {
            setState({ status: "forbidden" });
            return;
          }
        }
        setState({
          status: "error",
          message: "Không thể tải danh sách ngoại lệ thanh toán. Vui lòng thử lại.",
        });
      }
    }

    void run();
    return () => controller.abort();
  }, [appliedFilters, reloadCount]);

  function handleSearch(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setState({ status: "loading" });
    setAppliedFilters({
      status: statusFilter,
      kind: kindFilter,
      providerReference,
      invoiceCode,
    });
  }

  function handleRetry() {
    setState({ status: "loading" });
    setReloadCount((n) => n + 1);
  }

  async function handleDirectResend(ticketId: string) {
    if (resendingTicketId) return;
    setResendingTicketId(ticketId);
    setResendFeedback(null);
    try {
      const result = await resendTicketEmailByTicketId(ticketId);
      setResendFeedback({
        kind: result.accepted ? "success" : "error",
        message: result.accepted
          ? `Đã khởi tạo gửi lại email cho vé ${result.ticketId} tới ${result.recipientEmail}.`
          : `Gửi lại email cho vé ${result.ticketId} thất bại (${result.errorCode ?? "MAIL_ERROR"}).`,
      });
      setReloadCount((n) => n + 1);
    } catch (error) {
      setResendFeedback({
        kind: "error",
        message:
          error instanceof ApiError
            ? error.message
            : "Không thể gửi lại email vé. Vui lòng thử lại.",
      });
    } finally {
      setResendingTicketId(null);
    }
  }

  if (state.status === "loading") {
    return (
      <div className="panel">
        <p role="status">Đang tải danh sách ngoại lệ thanh toán…</p>
      </div>
    );
  }

  if (state.status === "unauthenticated") {
    return (
      <div className="panel stack">
        <p className="feedback error" role="alert">
          Bạn cần đăng nhập bằng tài khoản Quản trị viên để xem ngoại lệ thanh toán.
        </p>
        <div>
          <Link className="button" href="/login?next=/payment-exceptions">
            Đăng nhập
          </Link>
        </div>
      </div>
    );
  }

  if (state.status === "forbidden") {
    return (
      <div className="panel stack">
        <p className="feedback error" role="alert">
          Chỉ tài khoản Quản trị viên đang hoạt động mới có quyền truy cập mục Ngoại lệ thanh toán.
        </p>
        <Link href="/me">Xem quyền hiện tại</Link>
      </div>
    );
  }

  if (state.status === "error") {
    return (
      <div className="panel stack">
        <p className="feedback error" role="alert">
          {state.message}
        </p>
        <div>
          <button type="button" onClick={handleRetry}>
            Thử lại
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="stack" data-screen="SC-F06-02">
      <form className="panel stack" onSubmit={handleSearch}>
        <div className="form-grid">
          <label className="stack">
            <span>Trạng thái</span>
            <select
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value)}
            >
              <option value="">Tất cả</option>
              <option value="OPEN">Chờ xử lý</option>
              <option value="RESOLVED">Đã xử lý</option>
            </select>
          </label>
          <label className="stack">
            <span>Loại ngoại lệ</span>
            <select
              value={kindFilter}
              onChange={(e) => setKindFilter(e.target.value)}
            >
              <option value="">Tất cả</option>
              <option value="ISSUANCE_FAILURE">Lỗi phát hành vé</option>
              <option value="LATE_PAYMENT">Thanh toán trễ hạn</option>
              <option value="MISMATCH">Sai khớp / Chưa khớp đơn</option>
              <option value="EXTRA_TRANSFER">Khoản chuyển thêm</option>
              <option value="REPORTED_NO_IPN">Báo đã trả nhưng thiếu IPN</option>
            </select>
          </label>
          <label className="stack">
            <span>Mã giao dịch SePay</span>
            <input
              value={providerReference}
              onChange={(e) => setProviderReference(e.target.value)}
              placeholder="providerReference"
            />
          </label>
          <label className="stack">
            <span>Mã hóa đơn</span>
            <input
              value={invoiceCode}
              onChange={(e) => setInvoiceCode(e.target.value)}
              placeholder="invoiceCode"
            />
          </label>
        </div>
        <div className="actions">
          <button type="submit">Tra cứu</button>
          <button
            type="button"
            className="secondary"
            onClick={() => {
              setStatusFilter("");
              setKindFilter("");
              setProviderReference("");
              setInvoiceCode("");
              setState({ status: "loading" });
              setAppliedFilters({
                status: "",
                kind: "",
                providerReference: "",
                invoiceCode: "",
              });
            }}
          >
            Xóa bộ lọc
          </button>
        </div>
      </form>

      <section className="stack" aria-labelledby="exceptions-table-heading">
        <h2 id="exceptions-table-heading">
          Hồ sơ ngoại lệ ({state.exceptions.length})
        </h2>
        {state.exceptions.length === 0 ? (
          <div className="panel">
            <p>Không tìm thấy hồ sơ ngoại lệ thanh toán phù hợp.</p>
          </div>
        ) : (
          <div className="table-region" tabIndex={0} role="region" aria-label="Danh sách ngoại lệ thanh toán">
            <table>
              <caption className="sr-only">Danh sách ngoại lệ thanh toán</caption>
              <thead>
                <tr>
                  <th scope="col">Hồ sơ</th>
                  <th scope="col">Loại</th>
                  <th scope="col">Hóa đơn / Giao dịch</th>
                  <th scope="col">Số tiền</th>
                  <th scope="col">Trạng thái</th>
                  <th scope="col">Thời điểm tạo</th>
                </tr>
              </thead>
              <tbody>
                {state.exceptions.map((item) => (
                  <tr key={item.id}>
                    <td>
                      <span className="cell-label" aria-hidden="true">Hồ sơ</span>
                      <Link href={`/payment-exceptions/${item.id}`}>
                        <code>{item.id}</code>
                      </Link>
                    </td>
                    <td>
                      <span className="cell-label" aria-hidden="true">Loại</span>
                      {EXCEPTION_KIND_LABELS[item.kind]}
                    </td>
                    <td>
                      <span className="cell-label" aria-hidden="true">Hóa đơn / Giao dịch</span>
                      <div>{item.invoiceCode ?? "Chưa khớp đơn"}</div>
                      {item.providerReference && (
                        <small className="muted">{item.providerReference}</small>
                      )}
                    </td>
                    <td>
                      <span className="cell-label" aria-hidden="true">Số tiền</span>
                      {item.amountVnd !== null ? formatVnd(item.amountVnd) : "—"}
                    </td>
                    <td>
                      <span className="cell-label" aria-hidden="true">Trạng thái</span>
                      <span
                        className={`badge ${
                          item.status === "RESOLVED" ? "success" : "waiting"
                        }`}
                      >
                        {EXCEPTION_STATUS_LABELS[item.status]}
                      </span>
                    </td>
                    <td>
                      <span className="cell-label" aria-hidden="true">Thời điểm tạo</span>
                      {formatDateTimeGmt7(item.createdAt)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {resendFeedback && (
        <div
          className={`feedback ${resendFeedback.kind}`}
          role={resendFeedback.kind === "error" ? "alert" : "status"}
        >
          {resendFeedback.message}
        </div>
      )}

      {state.failedEmailDispatches.length > 0 && (
        <section className="stack" aria-labelledby="failed-emails-heading">
          <h2 id="failed-emails-heading">
            Vé gửi email thất bại ({state.failedEmailDispatches.length})
          </h2>
          <div className="panel stack">
            {state.failedEmailDispatches.map((item) => (
              <div key={item.dispatchId} className="list-heading">
                <div className="stack">
                  <strong>
                    {item.eventTitle} · {item.ticketTypeName} · <code>{item.ticketId}</code>
                  </strong>
                  <small className="muted">
                    Người nhận: {item.recipientEmail} · Mã lỗi: {item.errorCode ?? "MAIL_ERROR"} ·{" "}
                    {formatDateTimeGmt7(item.initiatedAt)}
                  </small>
                </div>
                <button
                  type="button"
                  className="secondary"
                  disabled={resendingTicketId !== null}
                  onClick={() => void handleDirectResend(item.ticketId)}
                >
                  {resendingTicketId === item.ticketId
                    ? "Đang gửi lại…"
                    : "Gửi lại email vé"}
                </button>
              </div>
            ))}
          </div>
        </section>
      )}

      {state.anomalyEvidences.length > 0 && (
        <section className="stack" aria-labelledby="anomaly-evidence-heading">
          <h2 id="anomaly-evidence-heading">
            Bằng chứng IPN bất thường không gắn biên nhận mới ({state.anomalyEvidences.length})
          </h2>
          <div className="panel stack">
            {state.anomalyEvidences.map((item) => (
              <div key={item.id} className="stack">
                <strong>
                  {item.kind} · <code>{item.id}</code>
                </strong>
                <p>{item.reason}</p>
                <small className="muted">
                  Mã giao dịch: {item.providerReference ?? "Thiếu"} · Hóa đơn:{" "}
                  {item.invoiceCode ?? "Không rõ"} · {formatDateTimeGmt7(item.createdAt)}
                </small>
              </div>
            ))}
          </div>
        </section>
      )}

      {state.policyReviews.length > 0 && (
        <section className="stack" aria-labelledby="policy-reviews-heading">
          <h2 id="policy-reviews-heading">
            Chứng từ hoàn tiền chờ xem xét chính sách ({state.policyReviews.length})
          </h2>
          <div className="panel stack">
            {state.policyReviews.map((review) => (
              <div key={review.id} className="stack">
                <div className="list-heading">
                  <strong>
                    {review.reasonCode} · <code>{review.transferReference}</code>
                  </strong>
                  <span className="badge waiting">{review.policyStatus}</span>
                </div>
                <p>
                  {formatVnd(review.amountVnd)} · Chứng từ: {review.transferEvidence} · Lý do:{" "}
                  {review.reason}
                </p>
              </div>
            ))}
          </div>
        </section>
      )}
    </div>
  );
}
