"use client";

import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import type { FormEvent } from "react";
import { ArrowLeft, Search, UserCheck, UserMinus, UserPlus } from "lucide-react";
import { useOptionalUniEvent } from "../../app/_unievent/shell";
import { ApiError } from "../../lib/events-api";
import {
  assignEventChecker,
  fetchEventCheckers,
  removeEventChecker,
  type EventCheckerAssignmentItem,
  type EventCheckersResponse,
} from "../../lib/roles-api";
import ConfirmModal from "../confirm-modal";

type ViewState =
  | { status: "loading" }
  | { status: "unauthenticated" }
  | { status: "forbidden"; message: string }
  | { status: "not-found" }
  | { status: "error"; message: string }
  | { status: "ready"; data: EventCheckersResponse };

type PendingAction =
  | { kind: "assign"; userId: string; userLabel: string }
  | { kind: "remove"; checker: EventCheckerAssignmentItem };

export default function EventCheckersManager({ eventId }: { eventId: string }) {
  const uniEvent = useOptionalUniEvent();
  const canMutate = !uniEvent || uniEvent.sessionAuthority === "verified";
  const reportUnauthorizedRef = useRef(uniEvent?.reportUnauthorized);
  useEffect(() => {
    reportUnauthorizedRef.current = uniEvent?.reportUnauthorized;
  }, [uniEvent]);

  const [view, setView] = useState<ViewState>({ status: "loading" });
  const [isSearching, setIsSearching] = useState(false);
  const [code, setCode] = useState("");
  const [lookupCode, setLookupCode] = useState("");
  const [pending, setPending] = useState<PendingAction | null>(null);
  const [isMutating, setIsMutating] = useState(false);
  const [actionMessage, setActionMessage] = useState("");
  const [actionError, setActionError] = useState("");
  const [reloadCount, setReloadCount] = useState(0);
  const headingRef = useRef<HTMLHeadingElement | null>(null);
  const statusBannerRef = useRef<HTMLParagraphElement | null>(null);
  const assignButtonRef = useRef<HTMLButtonElement | null>(null);
  const activeTriggerRef = useRef<HTMLButtonElement | null>(null);

  const handleCloseModal = useCallback(() => {
    setPending(null);
  }, []);

  useEffect(() => {
    const controller = new AbortController();

    async function load() {
      try {
        const data = await fetchEventCheckers(
          eventId,
          controller.signal,
          lookupCode,
        );
        if (controller.signal.aborted) return;
        setView({ status: "ready", data });
        setIsSearching(false);
      } catch (error) {
        if (controller.signal.aborted) return;
        setIsSearching(false);
        if (error instanceof ApiError) {
          if (error.status === 401) {
            setView({ status: "unauthenticated" });
            reportUnauthorizedRef.current?.();
            return;
          }
          if (error.status === 403) {
            setView({
              status: "forbidden",
              message:
                "Bạn không có quyền quản lý người soát vé cho sự kiện này.",
            });
            return;
          }
          if (error.status === 404) {
            setView({ status: "not-found" });
            return;
          }
          if (error.status < 500) {
            setView({ status: "error", message: error.message });
            return;
          }
        }
        setView({
          status: "error",
          message: "Không thể tải danh sách người soát vé. Vui lòng thử lại.",
        });
      }
    }

    void load();
    return () => controller.abort();
  }, [eventId, reloadCount, lookupCode]);

  function handleRetry() {
    setView({ status: "loading" });
    setReloadCount((n) => n + 1);
  }

  async function handleConfirmAction() {
    if (!pending || isMutating || !canMutate) return;
    setIsMutating(true);
    setActionError("");
    setActionMessage("");
    let nextMessage = "";
    try {
      if (pending.kind === "assign") {
        await assignEventChecker(eventId, pending.userId);
        nextMessage = `Đã gán ${pending.userLabel} làm người soát vé.`;
      } else {
        await removeEventChecker(eventId, pending.checker.id);
        nextMessage = `Đã gỡ quyền soát vé của ${pending.checker.user.displayName}.`;
      }
      const refreshed = await fetchEventCheckers(eventId);
      setCode("");
      setView({ status: "ready", data: refreshed });
      setActionMessage(nextMessage);
      setPending(null);
    } catch (error) {
      setPending(null);
      if (error instanceof ApiError && error.status === 401) {
        setView({ status: "unauthenticated" });
        reportUnauthorizedRef.current?.();
        return;
      }
      if (nextMessage || (error instanceof ApiError && error.status === 403)) {
        setView({
          status: "error",
          message: nextMessage
            ? `${nextMessage} Chưa tải lại được danh sách. Thử lại chỉ tải danh sách.`
            : "Bạn không còn quyền thực hiện thao tác này.",
        });
        return;
      }
      setActionError(
        error instanceof ApiError
          ? error.message
          : "Không thể cập nhật phân công soát vé. Vui lòng thử lại.",
      );
    } finally {
      setIsMutating(false);
    }
  }

  if (view.status === "loading") {
    return (
      <div className="panel">
        <p role="status">Đang tải danh sách người soát vé…</p>
      </div>
    );
  }

  if (view.status === "unauthenticated") {
    return (
      <div className="panel stack">
        <p className="error-message" role="alert">
          Bạn cần đăng nhập để quản lý người soát vé.
        </p>
        <Link
          href={`/login?next=${encodeURIComponent(`/organiser/events/${eventId}/checkers`)}`}
        >
          Đăng nhập
        </Link>
      </div>
    );
  }

  if (view.status === "forbidden") {
    return (
      <div className="panel stack">
        <p className="error-message" role="alert">
          {view.message}
        </p>
        <Link href="/proposals">Quay lại danh sách đề xuất</Link>
      </div>
    );
  }

  if (view.status === "not-found") {
    return (
      <div className="panel stack">
        <p className="error-message" role="alert">
          Không tìm thấy sự kiện.
        </p>
        <Link href="/proposals">Quay lại danh sách đề xuất</Link>
      </div>
    );
  }

  if (view.status === "error") {
    return (
      <div className="panel stack">
        <p className="error-message" role="alert">
          {view.message}
        </p>
        <div>
          <button type="button" onClick={handleRetry}>
            Thử lại
          </button>
        </div>
      </div>
    );
  }

  const { data } = view;
  const clubActive = data.event.club.status === "ACTIVE";
  const selectedUser = data.eligibleUsers.find((u) => u.id === code.trim());

  function handleAssignSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!selectedUser || !clubActive || !canMutate) return;
    activeTriggerRef.current = assignButtonRef.current;
    setActionError("");
    setPending({
      kind: "assign",
      userId: selectedUser.id,
      userLabel: selectedUser.displayName,
    });
  }

  return (
    <>
      <section className="ue-workspace-section" data-screen="SC-F01-07">
        <div className="ue-page-header">
          <Link
            className="ue-breadcrumb-back"
            href={`/proposals/${encodeURIComponent(data.event.id)}`}
          >
            <ArrowLeft size={16} aria-hidden="true" />
            Quay lại chi tiết sự kiện
          </Link>
          <div className="ue-page-header-row">
            <div className="ue-page-header-copy">
              <span className="ue-eyebrow">
                Người tổ chức · {data.event.club.name}
              </span>
              <h1 ref={headingRef} tabIndex={-1} className="ue-page-title">
                Phân công soát vé · {data.event.title}
              </h1>
            </div>
          </div>
        </div>

        {!clubActive && (
          <p className="error-message" role="alert">
            CLB đã ngừng hoạt động. Không thể gán thêm người soát vé cho sự kiện
            này.
          </p>
        )}

        {actionMessage && (
          <p
            ref={statusBannerRef}
            tabIndex={-1}
            className="success-message"
            role="status"
          >
            {actionMessage}
          </p>
        )}
        {actionError && (
          <p className="error-message" role="alert">
            {actionError}
          </p>
        )}

        <section
          className="panel stack"
          aria-labelledby="assigned-checkers-heading"
        >
          <div className="ue-section-title-row">
            <h2 id="assigned-checkers-heading" className="ue-subhead-title">
              Người soát vé được gán
            </h2>
            <span className="ue-count-pill">{data.checkers.length} người</span>
          </div>
          {data.checkers.length === 0 ? (
            <p className="muted-meta">
              Chưa có người soát vé nào được gán cho sự kiện này.
            </p>
          ) : (
            <div className="ue-member-list">
              {data.checkers.map((checker) => (
                <div key={checker.id} className="ue-member-row">
                  <div className="ue-member-info">
                    <span className="ue-avatar-md" aria-hidden="true">
                      <UserCheck size={16} />
                    </span>
                    <div className="ue-member-meta">
                      <strong>{checker.user.displayName}</strong>
                      <span>
                        <code>{checker.user.id}</code> ·{" "}
                        {checker.user.status === "ACTIVE"
                          ? "Đang hoạt động"
                          : checker.user.status === "LOCKED"
                            ? "Đã khóa"
                            : "Chưa xác minh"}
                      </span>
                    </div>
                  </div>
                  <button
                    type="button"
                    className="secondary"
                    disabled={isMutating || !canMutate}
                    aria-label={`Gỡ quyền soát vé của ${checker.user.displayName}`}
                    onClick={(event) => {
                      if (!canMutate) return;
                      activeTriggerRef.current = event.currentTarget;
                      setActionError("");
                      setPending({ kind: "remove", checker });
                    }}
                  >
                    <UserMinus size={15} aria-hidden="true" />
                    Gỡ quyền
                  </button>
                </div>
              ))}
            </div>
          )}
        </section>

        {clubActive && (
          <section className="ue-form-section">
            <div className="ue-form-section-head">
              <h2>Gán người soát vé mới</h2>
              <p>
                Nhờ người soát vé gửi mã hiển thị trong trang Tài khoản của họ.
              </p>
            </div>
            <form
              className="ue-filter-row"
              onSubmit={(e) => {
                e.preventDefault();
                if (!code.trim() || isMutating || isSearching) return;
                setActionError("");
                setActionMessage("");
                setIsSearching(true);
                setLookupCode(code.trim());
                setReloadCount((n) => n + 1);
              }}
            >
              <div className="ue-search-field">
                <label className="ue-field-label" htmlFor="checker-code">
                  Mã tài khoản
                </label>
                <input
                  id="checker-code"
                  value={code}
                  placeholder="Nhập mã tài khoản người soát vé…"
                  onChange={(e) => setCode(e.target.value)}
                  required
                />
              </div>
              <button
                type="submit"
                className="secondary"
                disabled={!code.trim() || isMutating || isSearching}
              >
                <Search size={15} aria-hidden="true" />
                {isSearching ? "Đang tìm…" : "Tìm tài khoản"}
              </button>
            </form>
            {!isSearching && lookupCode && lookupCode === code.trim() && (
              <p className="feedback" role="status">
                {selectedUser
                  ? `${selectedUser.displayName} (${selectedUser.id})`
                  : "Không tìm thấy tài khoản đủ điều kiện để gán."}
              </p>
            )}
            <form onSubmit={handleAssignSubmit}>
              <div>
                <button
                  ref={assignButtonRef}
                  type="submit"
                  disabled={!selectedUser || isMutating || !canMutate}
                >
                  <UserPlus size={15} aria-hidden="true" />
                  Gán người soát vé
                </button>
              </div>
            </form>
          </section>
        )}
      </section>

      <ConfirmModal
        open={pending !== null}
        titleId="confirm-checker-action-title"
        descId="confirm-checker-action-desc"
        title={
          pending?.kind === "remove"
            ? "Xác nhận gỡ quyền soát vé"
            : "Xác nhận gán người soát vé"
        }
        description={
          pending?.kind === "assign" ? (
            <>
              Gán <strong>{pending.userLabel}</strong> làm người soát vé cho sự
              kiện <strong>{data.event.title}</strong>?
            </>
          ) : pending?.kind === "remove" ? (
            <>
              Gỡ quyền soát vé của{" "}
              <strong>{pending.checker.user.displayName}</strong> khỏi sự kiện{" "}
              <strong>{data.event.title}</strong>? Phiên hiện tại của tài khoản
              sẽ mất quyền soát vé sự kiện này ngay ở yêu cầu tiếp theo.
            </>
          ) : null
        }
        confirmLabel={
          pending?.kind === "remove" ? "Xác nhận gỡ quyền" : "Xác nhận gán"
        }
        busyLabel="Đang lưu…"
        isBusy={isMutating}
        onConfirm={() => void handleConfirmAction()}
        onCancel={handleCloseModal}
        returnFocusRef={activeTriggerRef}
        fallbackFocusRef={statusBannerRef}
        secondaryFallbackFocusRef={headingRef}
      />
    </>
  );
}
