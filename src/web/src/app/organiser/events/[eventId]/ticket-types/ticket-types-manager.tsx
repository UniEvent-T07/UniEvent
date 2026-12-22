"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import type { FormEvent } from "react";
import { ExternalLink, Lock, Pencil, Plus, Unlock } from "lucide-react";
import { EventStatusBadge, PageHeader, type NormalizedEventStatus } from "../../../../../components/ui";
import { authHref, authReturnTarget } from "../../../../_unievent/auth-links";
import { useOptionalUniEvent } from "../../../../_unievent/shell";
import {
  TicketTypeApiError,
  createOrganiserTicketType,
  fetchOrganiserEventTicketTypes,
  formatVietnamDateTime,
  formatVnd,
  fromVietnamLocalInput,
  salesStateLabels,
  toVietnamLocalInput,
  translateEventStatus,
  translatePublishReadinessReason,
  translateTicketTypeError,
  translateTicketTypeFieldError,
  updateOrganiserTicketType,
  type OrganiserEventTicketTypesResponse,
  type OrganiserTicketTypeItem,
} from "../../../../../lib/ticket-types-api";

type ViewState =
  | { status: "loading" }
  | { status: "ready"; data: OrganiserEventTicketTypesResponse }
  | { status: "unauthorized" }
  | { status: "forbidden"; message: string }
  | { status: "not-found" }
  | { status: "error"; message: string };

interface FormState {
  editingId: string | null;
  name: string;
  priceVnd: string;
  quantity: string;
  perAccountLimit: string;
  salesStart: string;
  salesEnd: string;
}

function createEmptyForm(eventStartIso?: string): FormState {
  const defaultEnd = eventStartIso ? toVietnamLocalInput(eventStartIso) : "";
  return {
    editingId: null,
    name: "",
    priceVnd: "0",
    quantity: "10",
    perAccountLimit: "1",
    salesStart: "",
    salesEnd: defaultEnd,
  };
}

async function fetchManagerViewState(
  eventId: string,
  signal?: AbortSignal,
): Promise<ViewState | null> {
  try {
    const data = await fetchOrganiserEventTicketTypes(eventId, signal);
    return { status: "ready", data };
  } catch (error) {
    if (signal?.aborted) return null;
    if (error instanceof TicketTypeApiError) {
      if (error.status === 401) {
        return { status: "unauthorized" };
      }
      if (error.status === 403) {
        return { status: "forbidden", message: translateTicketTypeError(error) };
      }
      if (error.status === 404) {
        return { status: "not-found" };
      }
      return { status: "error", message: translateTicketTypeError(error) };
    }
    return {
      status: "error",
      message: "Không thể tải cấu hình loại vé. Vui lòng thử lại.",
    };
  }
}

export default function TicketTypesManager({ eventId }: { eventId: string }) {
  const uniEvent = useOptionalUniEvent();
  const canMutate = !uniEvent || uniEvent.sessionAuthority === "verified";
  const reportUnauthorizedRef = useRef(uniEvent?.reportUnauthorized);
  useEffect(() => {
    reportUnauthorizedRef.current = uniEvent?.reportUnauthorized;
  }, [uniEvent]);

  const [view, setView] = useState<ViewState>({ status: "loading" });
  const [showForm, setShowForm] = useState(false);
  const [form, setForm] = useState<FormState>(() => createEmptyForm());
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [submitError, setSubmitError] = useState("");
  const [statusNotice, setStatusNotice] = useState("");
  const [isSubmitting, setIsSubmitting] = useState(false);

  async function loadData(signal?: AbortSignal) {
    const nextView = await fetchManagerViewState(eventId, signal);
    if (nextView) {
      if (nextView.status === "unauthorized") {
        reportUnauthorizedRef.current?.();
      }
      setView(nextView);
    }
  }

  useEffect(() => {
    const controller = new AbortController();

    async function load() {
      const nextView = await fetchManagerViewState(eventId, controller.signal);
      if (nextView) {
        if (nextView.status === "unauthorized") {
          reportUnauthorizedRef.current?.();
        }
        setView(nextView);
      }
    }

    void load();
    return () => controller.abort();
  }, [eventId]);

  function openCreateForm(data: OrganiserEventTicketTypesResponse) {
    setForm(createEmptyForm(data.event.eventStart));
    setFieldErrors({});
    setSubmitError("");
    setStatusNotice("");
    setShowForm(true);
  }

  function openEditForm(item: OrganiserTicketTypeItem) {
    setForm({
      editingId: item.id,
      name: item.name,
      priceVnd: String(item.priceVnd),
      quantity: String(item.quantity),
      perAccountLimit: String(item.perAccountLimit),
      salesStart: toVietnamLocalInput(item.salesStart),
      salesEnd: toVietnamLocalInput(item.salesEnd),
    });
    setFieldErrors({});
    setSubmitError("");
    setStatusNotice("");
    setShowForm(true);
  }

  function closeForm() {
    setShowForm(false);
    setFieldErrors({});
    setSubmitError("");
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (isSubmitting || !canMutate) return;

    const nextFieldErrors: Record<string, string> = {};
    const trimmedName = form.name.trim();
    if (!trimmedName) {
      nextFieldErrors.name = "Tên loại vé không được để trống.";
    }

    const priceNum = Number(form.priceVnd);
    if (form.priceVnd.trim() === "" || !Number.isInteger(priceNum) || priceNum < 0) {
      nextFieldErrors.priceVnd = "Giá vé phải là số nguyên VND không âm (0 cho vé miễn phí).";
    }

    const quantityNum = Number(form.quantity);
    if (!Number.isInteger(quantityNum) || quantityNum < 1) {
      nextFieldErrors.quantity = "Số lượng phải là số nguyên dương.";
    }

    const limitNum = Number(form.perAccountLimit);
    if (!Number.isInteger(limitNum) || limitNum < 1) {
      nextFieldErrors.perAccountLimit = "Giới hạn mỗi tài khoản phải là số nguyên dương.";
    }

    const parsedSalesStart = fromVietnamLocalInput(form.salesStart);
    if (!form.salesStart) {
      nextFieldErrors.salesStart = "Vui lòng chọn giờ mở bán.";
    } else if (!parsedSalesStart) {
      nextFieldErrors.salesStart = "Giờ mở bán không hợp lệ (cần định dạng năm 4 chữ số).";
    }

    const parsedSalesEnd = fromVietnamLocalInput(form.salesEnd);
    if (!form.salesEnd) {
      nextFieldErrors.salesEnd = "Vui lòng chọn giờ đóng bán.";
    } else if (!parsedSalesEnd) {
      nextFieldErrors.salesEnd = "Giờ đóng bán không hợp lệ (cần định dạng năm 4 chữ số).";
    }

    if (Object.keys(nextFieldErrors).length > 0) {
      setFieldErrors(nextFieldErrors);
      setSubmitError("Vui lòng kiểm tra lại các trường bị lỗi.");
      return;
    }

    setIsSubmitting(true);
    setFieldErrors({});
    setSubmitError("");
    setStatusNotice("");

    try {
      const payload = {
        name: trimmedName,
        priceVnd: priceNum,
        quantity: quantityNum,
        perAccountLimit: limitNum,
        salesStart: parsedSalesStart!,
        salesEnd: parsedSalesEnd!,
      };
      if (form.editingId) {
        await updateOrganiserTicketType(eventId, form.editingId, payload);
        setStatusNotice("Đã cập nhật loại vé thành công.");
      } else {
        await createOrganiserTicketType(eventId, payload);
        setStatusNotice("Đã thêm loại vé mới thành công.");
      }
      setShowForm(false);
      await loadData();
    } catch (error) {
      if (error instanceof TicketTypeApiError) {
        if (error.status === 401) {
          setShowForm(false);
          setView({ status: "unauthorized" });
          reportUnauthorizedRef.current?.();
          return;
        }
        setSubmitError(translateTicketTypeError(error));
        if (error.fieldErrors) {
          const translated: Record<string, string> = {};
          for (const [field, message] of Object.entries(error.fieldErrors)) {
            translated[field] = translateTicketTypeFieldError(field, message);
          }
          setFieldErrors(translated);
        }
      } else {
        setSubmitError("Không thể lưu cấu hình loại vé. Vui lòng thử lại.");
      }
    } finally {
      setIsSubmitting(false);
    }
  }

  if (view.status === "loading") {
    return (
      <section className="panel">
        <p role="status">Đang tải cấu hình loại vé…</p>
      </section>
    );
  }

  if (view.status === "unauthorized") {
    return (
      <section className="panel signed-out">
        <h2>Cần đăng nhập để cấu hình loại vé</h2>
        <p>Vui lòng đăng nhập bằng tài khoản người tổ chức của CLB quản lý sự kiện.</p>
        <Link
          href={authHref(
            "/login",
            authReturnTarget(`/organiser/events/${eventId}/ticket-types`),
          )}
        >
          Đi tới trang đăng nhập
        </Link>
      </section>
    );
  }

  if (view.status === "forbidden") {
    return (
      <section className="panel">
        <h2>Không có quyền truy cập</h2>
        <p className="error-message" role="alert">
          {view.message}
        </p>
      </section>
    );
  }

  if (view.status === "not-found") {
    return (
      <section className="panel">
        <h2>Không tìm thấy sự kiện</h2>
        <p>Sự kiện yêu cầu không tồn tại hoặc không khả dụng.</p>
      </section>
    );
  }

  if (view.status === "error") {
    return (
      <section className="panel">
        <h2>Không thể tải dữ liệu</h2>
        <p className="error-message" role="alert">
          {view.message}
        </p>
        <button
          type="button"
          onClick={() => {
            setView({ status: "loading" });
            void loadData();
          }}
        >
          Thử lại
        </button>
      </section>
    );
  }

  const { data } = view;
  const capacityPercent =
    data.event.capacity > 0
      ? Math.min(100, Math.round((data.allocatedQuantity / data.event.capacity) * 100))
      : 0;

  return (
    <div className="ue-workspace-section">
      <PageHeader
        backHref={`/proposals/${encodeURIComponent(data.event.id)}`}
        backLabel="Quay lại đề xuất"
        eyebrow={`Cấu hình loại vé · ${data.event.club.name}`}
        title={data.event.title}
        description={`${data.event.location} · Bắt đầu (GMT+7): ${formatVietnamDateTime(data.event.eventStart)}`}
        actions={
          <div className="ue-header-btn-group">
            <EventStatusBadge
              status={data.event.status as NormalizedEventStatus}
              label={translateEventStatus(data.event.status)}
            />
            {data.event.status === "PUBLISHED" && (
              <Link
                className="button secondary"
                href={`/events/${encodeURIComponent(data.event.id)}/tickets`}
              >
                <ExternalLink size={15} aria-hidden="true" />
                Xem trang vé công khai
              </Link>
            )}
          </div>
        }
      />

      <section className="ue-capacity-panel">
        <div className="capacity-block" aria-label="Phân bổ sức chứa sự kiện">
          <div className="capacity-labels">
            <span>
              Đã phân bổ: <strong>{data.allocatedQuantity}</strong> /{" "}
              {data.event.capacity} vé
            </span>
            <span>
              Còn lại: <strong>{data.remainingCapacity}</strong> vé
            </span>
          </div>
          <div
            className="capacity-track"
            role="progressbar"
            aria-valuenow={data.allocatedQuantity}
            aria-valuemin={0}
            aria-valuemax={data.event.capacity}
          >
            <div
              className="capacity-fill"
              style={{ width: `${capacityPercent}%` }}
            />
          </div>
        </div>

        {data.configurationLocked ? (
          <div className="lock-banner lock-banner-locked" role="status">
            <Lock
              size={14}
              aria-hidden="true"
              style={{ verticalAlign: "text-bottom", marginRight: "0.35rem" }}
            />
            <strong>Đã khóa cấu hình vé:</strong> Mốc mở bán sớm nhất của sự
            kiện (
            {data.earliestSalesStart
              ? formatVietnamDateTime(data.earliestSalesStart)
              : "—"}{" "}
            GMT+7) đã đến. Không thể thêm hoặc chỉnh sửa bất kỳ loại vé nào nữa.
          </div>
        ) : (
          <div className="lock-banner lock-banner-open" role="status">
            <Unlock
              size={14}
              aria-hidden="true"
              style={{ verticalAlign: "text-bottom", marginRight: "0.35rem" }}
            />
            <strong>Đang mở cấu hình vé:</strong>{" "}
            {data.earliestSalesStart
              ? `Có thể thêm hoặc sửa loại vé trước mốc mở bán sớm nhất (${formatVietnamDateTime(data.earliestSalesStart)} GMT+7).`
              : "Chưa có loại vé nào. Hãy thêm ít nhất một loại vé có giờ mở bán trong tương lai."}
          </div>
        )}

        {!data.publishReadiness.ready && (
          <div className="readiness-box">
            <strong>Điều kiện công bố:</strong>
            <ul>
              {data.publishReadiness.reasons.map((reason) => (
                <li key={reason}>{translatePublishReadinessReason(reason)}</li>
              ))}
            </ul>
          </div>
        )}
      </section>

      {statusNotice && (
        <p className="success-message" role="status">
          {statusNotice}
        </p>
      )}

      {showForm && (
        <section
          className="ue-form-section"
          aria-label={form.editingId ? "Sửa loại vé" : "Thêm loại vé"}
        >
          <div className="ue-form-section-head">
            <h2>{form.editingId ? "Chỉnh sửa loại vé" : "Thêm loại vé mới"}</h2>
            <p>
              Thiết lập tên vé, mức giá VND, số lượng, giới hạn mỗi tài khoản và
              khung giờ mở bán (GMT+7).
            </p>
          </div>
          <form className="ticket-form" onSubmit={handleSubmit} noValidate>
            <div className="form-field">
              <label htmlFor="tt-name">Tên loại vé</label>
              <input
                id="tt-name"
                name="name"
                type="text"
                required
                value={form.name}
                disabled={isSubmitting}
                aria-invalid={Boolean(fieldErrors.name)}
                aria-describedby={fieldErrors.name ? "err-tt-name" : undefined}
                onChange={(e) => setForm({ ...form, name: e.target.value })}
              />
              {fieldErrors.name && (
                <p id="err-tt-name" className="error-message" role="alert">
                  {fieldErrors.name}
                </p>
              )}
            </div>

            <div className="form-grid">
              <div className="form-field">
                <label htmlFor="tt-price">
                  Giá vé (VND — 0 cho vé miễn phí)
                </label>
                <input
                  id="tt-price"
                  name="priceVnd"
                  type="number"
                  min={0}
                  step={1}
                  required
                  value={form.priceVnd}
                  disabled={isSubmitting}
                  aria-invalid={Boolean(fieldErrors.priceVnd)}
                  aria-describedby={fieldErrors.priceVnd ? "err-tt-price" : undefined}
                  onChange={(e) => setForm({ ...form, priceVnd: e.target.value })}
                />
                {fieldErrors.priceVnd && (
                  <p id="err-tt-price" className="error-message" role="alert">
                    {fieldErrors.priceVnd}
                  </p>
                )}
              </div>

              <div className="form-field">
                <label htmlFor="tt-quantity">Số lượng vé</label>
                <input
                  id="tt-quantity"
                  name="quantity"
                  type="number"
                  min={1}
                  step={1}
                  required
                  value={form.quantity}
                  disabled={isSubmitting}
                  aria-invalid={Boolean(fieldErrors.quantity)}
                  aria-describedby={fieldErrors.quantity ? "err-tt-quantity" : undefined}
                  onChange={(e) => setForm({ ...form, quantity: e.target.value })}
                />
                {fieldErrors.quantity && (
                  <p id="err-tt-quantity" className="error-message" role="alert">
                    {fieldErrors.quantity}
                  </p>
                )}
              </div>

              <div className="form-field">
                <label htmlFor="tt-limit">Giới hạn mỗi tài khoản</label>
                <input
                  id="tt-limit"
                  name="perAccountLimit"
                  type="number"
                  min={1}
                  step={1}
                  required
                  value={form.perAccountLimit}
                  disabled={isSubmitting}
                  aria-invalid={Boolean(fieldErrors.perAccountLimit)}
                  aria-describedby={fieldErrors.perAccountLimit ? "err-tt-limit" : undefined}
                  onChange={(e) => setForm({ ...form, perAccountLimit: e.target.value })}
                />
                {fieldErrors.perAccountLimit && (
                  <p id="err-tt-limit" className="error-message" role="alert">
                    {fieldErrors.perAccountLimit}
                  </p>
                )}
              </div>
            </div>

            <div className="form-grid">
              <div className="form-field">
                <label htmlFor="tt-sales-start">Giờ mở bán (GMT+7)</label>
                <input
                  id="tt-sales-start"
                  name="salesStart"
                  type="datetime-local"
                  required
                  value={form.salesStart}
                  disabled={isSubmitting}
                  aria-invalid={Boolean(fieldErrors.salesStart)}
                  aria-describedby={fieldErrors.salesStart ? "err-tt-sales-start" : undefined}
                  onChange={(e) => setForm({ ...form, salesStart: e.target.value })}
                />
                {fieldErrors.salesStart && (
                  <p id="err-tt-sales-start" className="error-message" role="alert">
                    {fieldErrors.salesStart}
                  </p>
                )}
              </div>

              <div className="form-field">
                <label htmlFor="tt-sales-end">
                  Giờ đóng bán (GMT+7, không sau giờ bắt đầu sự kiện)
                </label>
                <input
                  id="tt-sales-end"
                  name="salesEnd"
                  type="datetime-local"
                  required
                  value={form.salesEnd}
                  disabled={isSubmitting}
                  aria-invalid={Boolean(fieldErrors.salesEnd)}
                  aria-describedby={fieldErrors.salesEnd ? "err-tt-sales-end" : undefined}
                  onChange={(e) => setForm({ ...form, salesEnd: e.target.value })}
                />
                {fieldErrors.salesEnd && (
                  <p id="err-tt-sales-end" className="error-message" role="alert">
                    {fieldErrors.salesEnd}
                  </p>
                )}
              </div>
            </div>

            {submitError && (
              <p className="error-message" role="alert">
                {submitError}
              </p>
            )}

            <div className="form-actions">
              <button type="submit" disabled={isSubmitting || !canMutate}>
                {isSubmitting
                  ? "Đang lưu…"
                  : form.editingId
                    ? "Lưu thay đổi"
                    : "Lưu loại vé"}
              </button>
              <button
                type="button"
                className="button-secondary"
                onClick={closeForm}
                disabled={isSubmitting}
              >
                Hủy
              </button>
            </div>
          </form>
        </section>
      )}

      <section className="panel stack">
        <div className="ue-subhead-row">
          <h2 className="ue-subhead-title">
            Danh sách loại vé ({data.ticketTypes.length})
          </h2>
          <button
            type="button"
            disabled={data.configurationLocked || !canMutate}
            onClick={() => {
              if (!canMutate) return;
              openCreateForm(data);
            }}
          >
            <Plus size={16} aria-hidden="true" />
            Thêm loại vé
          </button>
        </div>

        {data.ticketTypes.length === 0 ? (
          <div className="empty-state">
            <h3>Chưa có loại vé nào</h3>
            <p>Cần ít nhất một loại vé hợp lệ trước khi công bố sự kiện.</p>
          </div>
        ) : (
          <div className="table-region">
            <table className="ticket-table">
              <thead>
                <tr>
                  <th scope="col">Loại vé</th>
                  <th scope="col">Giá (VND)</th>
                  <th scope="col">Số lượng / Còn lại</th>
                  <th scope="col">Giới hạn / TK</th>
                  <th scope="col">Thời gian bán (GMT+7)</th>
                  <th scope="col">Trạng thái</th>
                  <th scope="col">Thao tác</th>
                </tr>
              </thead>
              <tbody>
                {data.ticketTypes.map((item) => (
                  <tr key={item.id}>
                    <td>
                      <span className="cell-label" aria-hidden="true">Loại vé</span>
                      <strong>{item.name}</strong>
                    </td>
                    <td>
                      <span className="cell-label" aria-hidden="true">Giá (VND)</span>
                      {formatVnd(item.priceVnd)}
                    </td>
                    <td>
                      <span className="cell-label" aria-hidden="true">Số lượng / Còn lại</span>
                      {item.quantity} (còn {item.availableCount} · giữ{" "}
                      {item.heldCount} · chờ phát {item.confirmedUnissuedCount} ·
                      đã phát {item.issuedCount})
                    </td>
                    <td>
                      <span className="cell-label" aria-hidden="true">Giới hạn / TK</span>
                      {item.perAccountLimit}
                    </td>
                    <td>
                      <span className="cell-label" aria-hidden="true">Thời gian bán (+07:00)</span>
                      {formatVietnamDateTime(item.salesStart)} –{" "}
                      {formatVietnamDateTime(item.salesEnd)}
                    </td>
                    <td>
                      <span className="cell-label" aria-hidden="true">Trạng thái</span>
                      <span className="status-badge">
                        {salesStateLabels[item.salesState]}
                      </span>
                    </td>
                    <td>
                      <span className="cell-label" aria-hidden="true">Thao tác</span>
                      <button
                        type="button"
                        className="button-secondary"
                        disabled={data.configurationLocked || !canMutate}
                        onClick={() => {
                          if (!canMutate) return;
                          openEditForm(item);
                        }}
                      >
                        <Pencil size={14} aria-hidden="true" />
                        Sửa
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}
