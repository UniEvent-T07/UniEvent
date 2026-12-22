"use client";

import Link from "next/link";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { Mail, RotateCcw, Search } from "lucide-react";
import { useOptionalUniEvent } from "../../app/_unievent/shell";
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
import { EmptyState } from "../ui";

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
  const uniEvent = useOptionalUniEvent();
  const canMutate = !uniEvent || uniEvent.sessionAuthority === "verified";
  const reportUnauthorizedRef = useRef(uniEvent?.reportUnauthorized);
  useEffect(() => {
    reportUnauthorizedRef.current = uniEvent?.reportUnauthorized;
  }, [uniEvent]);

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
  const [resendingTicketId, setResendingTicketId] = useState<string | null>(
    null,
  );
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
            reportUnauthorizedRef.current?.();
            return;
          }
          if (error.status === 403) {
            setState({ status: "forbidden" });
            return;
          }
        }
        setState({
          status: "error",
          message:
            "Không thể tải danh sách ngoại lệ thanh toán. Vui lòng thử lại.",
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
    if (resendingTicketId || !canMutate) return;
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
      if (error instanceof ApiError && error.status === 401) {
        setState({ status: "unauthenticated" });
        reportUnauthorizedRef.current?.();
        return;
      }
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
      <div className="ue-form-section">
        <p role="status">Đang tải danh sách ngoại lệ thanh toán…</p>
      </div>
    );
  }

  if (state.status === "unauthenticated") {
    return (
      <div className="ue-form-section">
        <p className="feedback error" role="alert">
          Bạn cần đăng nhập bằng tài khoản Quản trị viên để xem ngoại lệ thanh
          toán.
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
      <div className="ue-form-section">
        <p className="feedback error" role="alert">
          Chỉ tài khoản Quản trị viên đang hoạt động mới có quyền truy cập mục
          Ngoại lệ thanh toán.
        </p>
        <div>
          <Link className="button secondary" href="/me">
            Xem quyền hiện tại
          </Link>
        </div>
      </div>
    );
  }

  if (state.status === "error") {
    return (
      <div className="ue-form-section">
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

  const openCount = state.exceptions.filter((e) => e.status === "OPEN").length;
  const resolvedCount = state.exceptions.length - openCount;

  return (
    <div className="ue-workspace-section" data-screen="SC-F06-02">
      <div className="ue-summary-strip" aria-label="Tổng quan ngoại lệ">
        <div className="ue-summary-tile">
          <span className="ue-summary-label">Hồ sơ ngoại lệ</span>
          <strong className="ue-summary-value">{state.exceptions.length}</strong>
        </div>
        <div className="ue-summary-tile">
          <span className="ue-summary-label">Chờ xử lý</span>
          <strong className="ue-summary-value">{openCount}</strong>
        </div>
        <div className="ue-summary-tile">
          <span className="ue-summary-label">Đã xử lý</span>
          <strong className="ue-summary-value">{resolvedCount}</strong>
        </div>
        <div className="ue-summary-tile">
          <span className="ue-summary-label">Email lỗi</span>
          <strong className="ue-summary-value">
            {state.failedEmailDispatches.length}
          </strong>
        </div>
      </div>

      <form className="ue-form-section" onSubmit={handleSearch}>
        <div className="ue-form-section-head">
          <h2>Tra cứu hồ sơ ngoại lệ</h2>
          <p>
            Lọc theo trạng thái, loại ngoại lệ, mã giao dịch SePay hoặc mã hóa đơn.
          </p>
        </div>
        <div className="form-grid">
          <label className="stack compact">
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
          <label className="stack compact">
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
              <option value="REPORTED_NO_IPN">
                Báo đã trả nhưng thiếu IPN
              </option>
            </select>
          </label>
          <label className="stack compact">
            <span>Mã giao dịch SePay</span>
            <input
              value={providerReference}
              onChange={(e) => setProviderReference(e.target.value)}
              placeholder="providerReference"
            />
          </label>
          <label className="stack compact">
            <span>Mã hóa đơn</span>
            <input
              value={invoiceCode}
              onChange={(e) => setInvoiceCode(e.target.value)}
              placeholder="invoiceCode"
            />
          </label>
        </div>
        <div className="actions">
          <button type="submit">
            <Search size={15} aria-hidden="true" />
            <span>Tra cứu</span>
          </button>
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
            <RotateCcw size={15} aria-hidden="true" />
            <span>Xóa bộ lọc</span>
          </button>
        </div>
      </form>

      <section className="stack compact" aria-labelledby="exceptions-table-heading">
        <h2 id="exceptions-table-heading" className="ue-subhead-title">
          Hồ sơ ngoại lệ ({state.exceptions.length})
        </h2>
        {state.exceptions.length === 0 ? (
          <EmptyState
            title="Không tìm thấy hồ sơ ngoại lệ thanh toán phù hợp"
            description="Thử điều chỉnh điều kiện lọc hoặc xóa bộ lọc để xem toàn bộ danh sách."
          />
        ) : (
          <div
            className="ue-table-card"
            role="region"
            aria-label="Danh sách ngoại lệ thanh toán"
          >
            <table className="ue-admin-table">
              <caption className="sr-only">
                Danh sách ngoại lệ thanh toán
              </caption>
              <thead>
                <tr>
                  <th scope="col">Hồ sơ</th>
                  <th scope="col">Loại</th>
                  <th scope="col">Hóa đơn / Giao dịch</th>
                  <th scope="col">Số tiền</th>
                  <th scope="col">Thời điểm tạo</th>
                  <th scope="col">Trạng thái</th>
                </tr>
              </thead>
              <tbody>
                {state.exceptions.map((item) => (
                  <tr key={item.id} className="ue-admin-row">
                    <td className="ue-admin-cell-main">
                      <div className="ue-admin-primary-cell">
                        <strong>
                          <Link
                            className="ue-row-title-link"
                            href={`/payment-exceptions/${item.id}`}
                          >
                            <code>{item.id}</code>
                          </Link>
                        </strong>
                        <small>{EXCEPTION_KIND_LABELS[item.kind]}</small>
                      </div>
                    </td>
                    <td className="ue-admin-cell-meta" data-label="Loại">
                      {EXCEPTION_KIND_LABELS[item.kind]}
                    </td>
                    <td
                      className="ue-admin-cell-meta"
                      data-label="Hóa đơn / Giao dịch"
                    >
                      <div>{item.invoiceCode ?? "Chưa khớp đơn"}</div>
                      {item.providerReference && (
                        <small className="ue-admin-sub">
                          <code>{item.providerReference}</code>
                        </small>
                      )}
                    </td>
                    <td className="ue-admin-cell-meta" data-label="Số tiền">
                      <strong>
                        {item.amountVnd !== null
                          ? formatVnd(item.amountVnd)
                          : "—"}
                      </strong>
                    </td>
                    <td
                      className="ue-admin-cell-meta"
                      data-label="Thời điểm tạo"
                    >
                      {formatDateTimeGmt7(item.createdAt)}
                    </td>
                    <td className="ue-admin-cell-badge">
                      <span
                        className={`badge ${
                          item.status === "RESOLVED" ? "success" : "waiting"
                        }`}
                      >
                        {EXCEPTION_STATUS_LABELS[item.status]}
                      </span>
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
        <section
          className="ue-form-section"
          aria-labelledby="failed-emails-heading"
        >
          <div className="ue-form-section-head">
            <h2 id="failed-emails-heading">
              Vé gửi email thất bại ({state.failedEmailDispatches.length})
            </h2>
            <p>Khởi tạo gửi lại đúng vé đã phát hành tới email người tham dự.</p>
          </div>
          <div className="ue-exception-item-list">
            {state.failedEmailDispatches.map((item) => (
              <div key={item.dispatchId} className="ue-exception-item">
                <div className="ue-exception-item-body">
                  <strong>
                    {item.eventTitle} · {item.ticketTypeName} ·{" "}
                    <code>{item.ticketId}</code>
                  </strong>
                  <small className="ue-admin-sub">
                    Người nhận: {item.recipientEmail} · Mã lỗi:{" "}
                    {item.errorCode ?? "MAIL_ERROR"} ·{" "}
                    {formatDateTimeGmt7(item.initiatedAt)}
                  </small>
                </div>
                <button
                  type="button"
                  className="secondary"
                  disabled={resendingTicketId !== null || !canMutate}
                  onClick={() => void handleDirectResend(item.ticketId)}
                >
                  <Mail size={15} aria-hidden="true" />
                  <span>
                    {resendingTicketId === item.ticketId
                      ? "Đang gửi lại…"
                      : "Gửi lại email vé"}
                  </span>
                </button>
              </div>
            ))}
          </div>
        </section>
      )}

      {state.anomalyEvidences.length > 0 && (
        <section
          className="ue-form-section"
          aria-labelledby="anomaly-evidence-heading"
        >
          <div className="ue-form-section-head">
            <h2 id="anomaly-evidence-heading">
              Bằng chứng IPN bất thường không gắn biên nhận mới (
              {state.anomalyEvidences.length})
            </h2>
          </div>
          <div className="ue-exception-item-list">
            {state.anomalyEvidences.map((item) => (
              <div key={item.id} className="ue-exception-item">
                <div className="ue-exception-item-body">
                  <strong>
                    {item.kind} · <code>{item.id}</code>
                  </strong>
                  <p>{item.reason}</p>
                  <small className="ue-admin-sub">
                    Mã giao dịch: {item.providerReference ?? "Thiếu"} · Hóa đơn:{" "}
                    {item.invoiceCode ?? "Không rõ"} ·{" "}
                    {formatDateTimeGmt7(item.createdAt)}
                  </small>
                </div>
              </div>
            ))}
          </div>
        </section>
      )}

      {state.policyReviews.length > 0 && (
        <section
          className="ue-form-section"
          aria-labelledby="policy-reviews-heading"
        >
          <div className="ue-form-section-head">
            <h2 id="policy-reviews-heading">
              Chứng từ hoàn tiền chờ xem xét chính sách (
              {state.policyReviews.length})
            </h2>
          </div>
          <div className="ue-exception-item-list">
            {state.policyReviews.map((review) => (
              <div key={review.id} className="ue-exception-item">
                <div className="ue-exception-item-body">
                  <strong>
                    {review.reasonCode} · <code>{review.transferReference}</code>
                  </strong>
                  <p>
                    {formatVnd(review.amountVnd)} · Chứng từ:{" "}
                    {review.transferEvidence} · Lý do: {review.reason}
                  </p>
                </div>
                <span className="badge waiting">{review.policyStatus}</span>
              </div>
            ))}
          </div>
        </section>
      )}
    </div>
  );
}
