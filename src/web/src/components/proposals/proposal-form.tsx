"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { authHref, authReturnTarget } from "../../app/_unievent/auth-links";
import { useOptionalUniEvent } from "../../app/_unievent/shell";
import {
  ApiError,
  EVENT_STATUS_LABELS,
  fetchApiJson,
  formatDateTimeGmt7,
  fromDateTimeLocalInput,
  localizeEventApiError,
  localizeEventApiFieldErrors,
  readPosterFile,
  toDateTimeLocalInput,
  type OrganiserClub,
  type ProposalItem,
} from "../../lib/events-api";
import { StatusBadge } from "../public-catalogue";

type ProposalFormProps = {
  eventId?: string;
};

type LoadState =
  | { status: "loading" }
  | { status: "unauthenticated" }
  | { status: "forbidden" }
  | { status: "not-found" }
  | { status: "error"; message: string }
  | { status: "ready" };

type SelectedPosterState =
  | { status: "idle" }
  | { status: "reading"; seq: number }
  | { status: "ready"; dataUrl: string }
  | { status: "error"; error: string };

const FIELD_ELEMENT_IDS: ReadonlyArray<readonly [string, string]> = [
  ["clubId", "proposal-club"],
  ["title", "proposal-title"],
  ["description", "proposal-description"],
  ["eventStart", "proposal-start"],
  ["eventEnd", "proposal-end"],
  ["location", "proposal-location"],
  ["capacity", "proposal-capacity"],
  ["poster", "proposal-poster"],
];

function focusFirstInvalidField(errors: Record<string, string>) {
  for (const [key, elementId] of FIELD_ELEMENT_IDS) {
    if (errors[key]) {
      const el = document.getElementById(elementId);
      if (el instanceof HTMLElement) {
        el.focus();
      }
      return;
    }
  }
}

export default function ProposalForm({ eventId }: ProposalFormProps) {
  const router = useRouter();
  const uniEvent = useOptionalUniEvent();
  const sessionAuthority = uniEvent?.sessionAuthority;
  const reportUnauthorizedRef = useRef(uniEvent?.reportUnauthorized);
  const sessionAuthorityRef = useRef(sessionAuthority);
  const preloadedWhileUnverifiedRef = useRef(false);
  useEffect(() => {
    reportUnauthorizedRef.current = uniEvent?.reportUnauthorized;
    sessionAuthorityRef.current = sessionAuthority;
  }, [sessionAuthority, uniEvent]);
  const sessionVerifiedForWrite =
    !uniEvent || sessionAuthority === "verified";
  const isEdit = Boolean(eventId);

  const [prevEventId, setPrevEventId] = useState(eventId);
  const [loadState, setLoadState] = useState<LoadState>({ status: "loading" });
  const [clubs, setClubs] = useState<OrganiserClub[]>([]);
  const [existing, setExisting] = useState<ProposalItem | null>(null);

  const [clubId, setClubId] = useState("");
  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [eventStart, setEventStart] = useState("");
  const [eventEnd, setEventEnd] = useState("");
  const [initialStartInput, setInitialStartInput] = useState("");
  const [initialEndInput, setInitialEndInput] = useState("");
  const [location, setLocation] = useState("");
  const [capacity, setCapacity] = useState("");
  const [savedPoster, setSavedPoster] = useState("");
  const [selectedPoster, setSelectedPoster] = useState<SelectedPosterState>({
    status: "idle",
  });
  const [posterRemoved, setPosterRemoved] = useState(false);

  const posterInputRef = useRef<HTMLInputElement | null>(null);
  const posterReadSeqRef = useRef(0);
  const isReadingPosterRef = useRef(false);
  const formSessionRef = useRef(0);
  const activeEventIdRef = useRef<string | null>(eventId ?? null);
  const submitEpochRef = useRef(0);
  const isSubmittingRef = useRef(false);
  const isCancelledRef = useRef(false);

  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [formError, setFormError] = useState("");
  const [isSaving, setIsSaving] = useState(false);
  const [reloadCount, setReloadCount] = useState(0);

  if (prevEventId !== eventId) {
    setPrevEventId(eventId);
    setLoadState({ status: "loading" });
    setExisting(null);
    setSelectedPoster({ status: "idle" });
    setPosterRemoved(false);
    setFieldErrors({});
    setFormError("");
    setIsSaving(false);
  }

  useEffect(() => {
    const controller = new AbortController();
    const effectSession = ++formSessionRef.current;
    activeEventIdRef.current = eventId ?? null;
    isCancelledRef.current = false;
    isSubmittingRef.current = false;
    isReadingPosterRef.current = false;
    posterReadSeqRef.current += 1;
    submitEpochRef.current += 1;

    async function run() {
      try {
        if (eventId) {
          const proposal = await fetchApiJson<ProposalItem>(
            `/api/proposals/${encodeURIComponent(eventId)}`,
            { signal: controller.signal },
          );
          if (controller.signal.aborted || formSessionRef.current !== effectSession) {
            return;
          }
          const startInput = toDateTimeLocalInput(proposal.eventStart);
          const endInput = toDateTimeLocalInput(proposal.eventEnd);
          setExisting(proposal);
          setClubId(proposal.clubId);
          setTitle(proposal.title);
          setDescription(proposal.description);
          setEventStart(startInput);
          setEventEnd(endInput);
          setInitialStartInput(startInput);
          setInitialEndInput(endInput);
          setLocation(proposal.location);
          setCapacity(String(proposal.capacity));
          setSavedPoster(proposal.poster);
          setSelectedPoster({ status: "idle" });
          setPosterRemoved(false);
          setFieldErrors({});
          setFormError("");
          setIsSaving(false);
        } else {
          const loadedClubs = await fetchApiJson<OrganiserClub[]>(
            "/api/proposals/clubs",
            { signal: controller.signal },
          );
          if (controller.signal.aborted || formSessionRef.current !== effectSession) {
            return;
          }
          const activeClubs = loadedClubs.filter((c) => c.status === "ACTIVE");
          preloadedWhileUnverifiedRef.current =
            sessionAuthorityRef.current !== undefined &&
            sessionAuthorityRef.current !== "verified";
          setClubs(activeClubs);
          setClubId((prev) => prev || activeClubs[0]?.id || "");
          setSavedPoster("");
          setSelectedPoster({ status: "idle" });
          setPosterRemoved(false);
          setFieldErrors({});
          setFormError("");
          setIsSaving(false);
        }
        setLoadState({ status: "ready" });
      } catch (error) {
        if (controller.signal.aborted || formSessionRef.current !== effectSession) {
          return;
        }
        if (error instanceof ApiError) {
          if (error.status === 401) {
            setLoadState({ status: "unauthenticated" });
            reportUnauthorizedRef.current?.();
            return;
          }
          if (error.status === 403) {
            setLoadState({ status: "forbidden" });
            return;
          }
          if (error.status === 404) {
            setLoadState({ status: "not-found" });
            return;
          }
        }
        setLoadState({
          status: "error",
          message: "Không thể tải dữ liệu biểu mẫu đề xuất.",
        });
      }
    }

    void run();
    return () => {
      controller.abort();
      isCancelledRef.current = true;
      isSubmittingRef.current = false;
      isReadingPosterRef.current = false;
      posterReadSeqRef.current += 1;
      submitEpochRef.current += 1;
      formSessionRef.current += 1;
    };
  }, [eventId, reloadCount]);

  function handleRetry() {
    setLoadState({ status: "loading" });
    setReloadCount((n) => n + 1);
  }

  // CM-11 (Cold 500 -> B on /proposals/new): if clubs were preloaded while initial /api/auth/me
  // failed with 500, and verification subsequently resolves to a different user whose active
  // ORGANISER scopes do not cover the preloaded clubs, clear the previous owner's draft & reload.
  const verifiedAuthSession =
    uniEvent?.auth.state === "ready" && !uniEvent.auth.sample
      ? uniEvent.auth.session
      : null;
  useEffect(() => {
    if (
      isEdit ||
      !preloadedWhileUnverifiedRef.current ||
      sessionAuthority !== "verified" ||
      !verifiedAuthSession ||
      loadState.status !== "ready"
    ) {
      return;
    }
    preloadedWhileUnverifiedRef.current = false;
    const ownedClubIds = new Set(
      verifiedAuthSession.roles
        .filter((r) => r.role === "ORGANISER" && r.scopeType === "CLUB" && r.scopeId)
        .map((r) => String(r.scopeId)),
    );
    const hasUnownedPreloadedClub =
      clubs.length > 0 && clubs.some((c) => !ownedClubIds.has(c.id));
    if (hasUnownedPreloadedClub || (clubs.length > 0 && ownedClubIds.size === 0)) {
      queueMicrotask(() => {
        setClubs([]);
        setClubId("");
        setTitle("");
        setDescription("");
        setEventStart("");
        setEventEnd("");
        setLocation("");
        setCapacity("");
        setSavedPoster("");
        setSelectedPoster({ status: "idle" });
        setPosterRemoved(false);
        setFieldErrors({});
        setFormError("");
        if (posterInputRef.current) {
          posterInputRef.current.value = "";
        }
        setLoadState({ status: "loading" });
        setReloadCount((n) => n + 1);
      });
    }
  }, [clubs, isEdit, loadState.status, sessionAuthority, verifiedAuthSession]);

  function clearSelectedPosterFile() {
    if (isSaving || isSubmittingRef.current) return;
    posterReadSeqRef.current += 1;
    isReadingPosterRef.current = false;
    setSelectedPoster({ status: "idle" });
    if (posterInputRef.current) {
      posterInputRef.current.value = "";
    }
    setFieldErrors((prev) => {
      const next = { ...prev };
      delete next.poster;
      return next;
    });
  }

  async function handlePosterChange(fileList: FileList | null) {
    if (isSaving || isSubmittingRef.current || isCancelledRef.current) return;
    const file = fileList?.[0];
    if (!file) return;

    const readSession = formSessionRef.current;
    const seq = ++posterReadSeqRef.current;
    isReadingPosterRef.current = true;
    setSelectedPoster({ status: "reading", seq });
    setPosterRemoved(false);
    setFieldErrors((prev) => {
      const next = { ...prev };
      delete next.poster;
      return next;
    });

    const result = await readPosterFile(file);
    if (
      isCancelledRef.current ||
      formSessionRef.current !== readSession ||
      posterReadSeqRef.current !== seq
    ) {
      return;
    }
    isReadingPosterRef.current = false;
    if (!result.ok) {
      setSelectedPoster({ status: "error", error: result.error });
      setFieldErrors((prev) => ({ ...prev, poster: result.error }));
      return;
    }
    setSelectedPoster({ status: "ready", dataUrl: result.dataUrl });
    setFieldErrors((prev) => {
      const next = { ...prev };
      delete next.poster;
      return next;
    });
  }

  function validateClient(
    effectivePosterValue: string,
    posterErrorOverride: string,
  ): {
    errors: Record<string, string>;
    parsedCapacity: number;
    isoStart: string;
    isoEnd: string;
    startChanged: boolean;
    endChanged: boolean;
  } {
    const errors: Record<string, string> = {};
    if (!isEdit && !clubId.trim()) {
      errors.clubId = "Vui lòng chọn CLB.";
    }
    if (!title.trim()) {
      errors.title = "Tiêu đề sự kiện không được để trống.";
    } else if (title.trim().length > 200) {
      errors.title = "Tiêu đề sự kiện không được vượt quá 200 ký tự.";
    }
    if (!description.trim()) {
      errors.description = "Mô tả sự kiện không được để trống.";
    }

    const startChanged = !(
      isEdit &&
      existing &&
      eventStart === initialStartInput
    );
    const endChanged = !(isEdit && existing && eventEnd === initialEndInput);

    const isoStart = startChanged
      ? fromDateTimeLocalInput(eventStart)
      : existing!.eventStart;
    if (!isoStart) {
      errors.eventStart = "Thời điểm bắt đầu không hợp lệ.";
    }

    const isoEnd = endChanged
      ? fromDateTimeLocalInput(eventEnd)
      : existing!.eventEnd;
    if (!isoEnd) {
      errors.eventEnd = "Thời điểm kết thúc không hợp lệ.";
    } else if (isoStart && new Date(isoEnd) <= new Date(isoStart)) {
      errors.eventEnd = "Thời điểm kết thúc phải sau thời điểm bắt đầu.";
    }

    if (!location.trim()) {
      errors.location = "Địa điểm không được để trống.";
    } else if (location.trim().length > 300) {
      errors.location = "Địa điểm không được vượt quá 300 ký tự.";
    }

    const parsedCapacity = Number(capacity);
    if (
      !capacity.trim() ||
      !Number.isFinite(parsedCapacity) ||
      !Number.isInteger(parsedCapacity) ||
      parsedCapacity <= 0 ||
      parsedCapacity > 2_147_483_647
    ) {
      errors.capacity = "Sức chứa phải là số nguyên dương (tối đa 2.147.483.647).";
    }

    if (posterErrorOverride) {
      errors.poster = posterErrorOverride;
    } else {
      const effectivePoster = posterRemoved ? "" : effectivePosterValue.trim();
      if (!effectivePoster) {
        errors.poster = "Poster sự kiện không được để trống.";
      }
    }

    return {
      errors,
      parsedCapacity,
      isoStart,
      isoEnd,
      startChanged,
      endChanged,
    };
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (
      isSubmittingRef.current ||
      isSaving ||
      isCancelledRef.current ||
      isReadingPosterRef.current ||
      selectedPoster.status === "reading"
    ) {
      return;
    }

    setFormError("");

    if (!sessionVerifiedForWrite) {
      setFormError(
        "Phiên đăng nhập chưa được xác minh với máy chủ. Bản nháp vẫn được giữ nguyên; vui lòng bấm Thử lại ở thanh thông báo để xác minh phiên trước khi lưu.",
      );
      return;
    }

    const replacementDataUrl =
      selectedPoster.status === "ready" ? selectedPoster.dataUrl : null;
    const activePosterError =
      selectedPoster.status === "error" ? selectedPoster.error : "";
    const effectivePoster =
      replacementDataUrl ?? (posterRemoved ? "" : savedPoster);

    const {
      errors,
      parsedCapacity,
      isoStart,
      isoEnd,
      startChanged,
      endChanged,
    } = validateClient(effectivePoster, activePosterError);
    if (Object.keys(errors).length > 0) {
      setFieldErrors(errors);
      focusFirstInvalidField(errors);
      return;
    }

    const requestSession = formSessionRef.current;
    const requestEpoch = ++submitEpochRef.current;
    const requestEventId = eventId ?? null;
    const isStaleResponse = () =>
      isCancelledRef.current ||
      formSessionRef.current !== requestSession ||
      submitEpochRef.current !== requestEpoch ||
      activeEventIdRef.current !== requestEventId;

    isSubmittingRef.current = true;
    setFieldErrors({});
    setIsSaving(true);

    try {
      if (isEdit && eventId) {
        const payload: Record<string, unknown> = {
          title: title.trim(),
          description: description.trim(),
          location: location.trim(),
          capacity: parsedCapacity,
        };
        if (startChanged) {
          payload.eventStart = isoStart;
        }
        if (endChanged) {
          payload.eventEnd = isoEnd;
        }
        if (posterRemoved) {
          payload.poster = "";
        } else if (replacementDataUrl !== null) {
          payload.poster = replacementDataUrl;
        }
        const saved = await fetchApiJson<ProposalItem>(
          `/api/proposals/${encodeURIComponent(eventId)}`,
          {
            method: "PATCH",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(payload),
          },
        );
        if (isStaleResponse()) return;
        router.push(`/proposals/${saved.id}`);
      } else {
        const saved = await fetchApiJson<ProposalItem>("/api/proposals", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            clubId,
            title: title.trim(),
            description: description.trim(),
            eventStart: isoStart,
            eventEnd: isoEnd,
            location: location.trim(),
            capacity: parsedCapacity,
            poster: effectivePoster,
          }),
        });
        if (isStaleResponse()) return;
        router.push(`/proposals/${saved.id}`);
      }
    } catch (error) {
      if (isStaleResponse()) return;
      if (error instanceof ApiError) {
        if (error.status === 401) {
          setIsSaving(false);
          isSubmittingRef.current = false;
          setLoadState({ status: "unauthenticated" });
          reportUnauthorizedRef.current?.();
          return;
        }
        const localizedFields = localizeEventApiFieldErrors(error.fieldErrors);
        if (Object.keys(localizedFields).length > 0) {
          setFieldErrors(localizedFields);
          focusFirstInvalidField(localizedFields);
        }
        setFormError(
          localizeEventApiError(
            error,
            "Không thể lưu đề xuất. Vui lòng thử lại.",
          ),
        );
      } else {
        setFormError("Không thể lưu đề xuất. Vui lòng thử lại.");
      }
      setIsSaving(false);
      isSubmittingRef.current = false;
    }
  }

  function handleCancel() {
    if (isSaving || isSubmittingRef.current) return;
    isCancelledRef.current = true;
    isSubmittingRef.current = false;
    isReadingPosterRef.current = false;
    posterReadSeqRef.current += 1;
    submitEpochRef.current += 1;
    formSessionRef.current += 1;
    if (isEdit && eventId) {
      router.push(`/proposals/${eventId}`);
    } else {
      router.push("/proposals");
    }
  }

  if (loadState.status === "loading") {
    return (
      <div className="panel">
        <p role="status">Đang tải biểu mẫu…</p>
      </div>
    );
  }

  if (loadState.status === "unauthenticated") {
    const returnPath =
      isEdit && eventId
        ? `/proposals/${encodeURIComponent(eventId)}/edit`
        : "/proposals/new";
    return (
      <div className="panel stack">
        <p className="error-message" role="alert">
          Bạn cần đăng nhập để thao tác đề xuất.
        </p>
        <div>
          <Link
            className="button-link"
            href={authHref("/login", authReturnTarget(returnPath))}
          >
            Đăng nhập
          </Link>
        </div>
      </div>
    );
  }

  if (loadState.status === "forbidden") {
    return (
      <div className="panel stack">
        <p className="error-message" role="alert">
          Bạn không có quyền chỉnh sửa hoặc tạo đề xuất cho CLB này.
        </p>
        <Link href="/proposals">Quay lại danh sách đề xuất</Link>
      </div>
    );
  }

  if (loadState.status === "not-found") {
    return (
      <div className="panel stack">
        <p className="error-message" role="alert">
          Không tìm thấy đề xuất.
        </p>
        <Link href="/proposals">Quay lại danh sách đề xuất</Link>
      </div>
    );
  }

  if (loadState.status === "error") {
    return (
      <div className="panel stack">
        <p className="error-message" role="alert">
          {loadState.message}
        </p>
        <button type="button" onClick={handleRetry}>
          Thử lại
        </button>
      </div>
    );
  }

  if (
    isEdit &&
    existing &&
    existing.status !== "DRAFT" &&
    existing.status !== "CHANGES_REQUESTED"
  ) {
    return (
      <div className="panel stack">
        <div className="toolbar">
          <div className="stack">
            <p className="muted-meta">
              CLB: <strong>{existing.club.name}</strong> · Tuyến duyệt gốc:{" "}
              <strong>{existing.approvalUnit.name}</strong>
            </p>
            <h2>{existing.title}</h2>
          </div>
          <StatusBadge status={existing.status} />
        </div>
        <p className="error-message" role="alert">
          Đề xuất ở trạng thái &ldquo;{EVENT_STATUS_LABELS[existing.status]}&rdquo;
          không thể chỉnh sửa.
        </p>
        <div>
          <Link className="button-link" href={`/proposals/${existing.id}`}>
            Quay lại chi tiết đề xuất
          </Link>
        </div>
      </div>
    );
  }

  const latestChangesRequestedRound =
    isEdit && existing && existing.status === "CHANGES_REQUESTED"
      ? [...existing.reviewRounds]
          .reverse()
          .find(
            (round) =>
              round.decision?.decision === "CHANGES_REQUESTED" &&
              Boolean(round.decision.reason),
          ) ?? null
      : null;

  const selectedClubObj = clubs.find((c) => c.id === clubId);
  const isReadingPoster = selectedPoster.status === "reading";

  return (
    <form className="ue-form-shell" noValidate onSubmit={handleSubmit}>
      <section className="ue-form-section">
        <div className="ue-form-section-head">
          <h2>Thông tin sự kiện</h2>
          <p>Xác định câu lạc bộ tổ chức, tên sự kiện và nội dung mô tả hiển thị công khai.</p>
        </div>

        {!isEdit ? (
          <div className="field-group">
            <label htmlFor="proposal-club">Câu lạc bộ</label>
            <select
              id="proposal-club"
              name="clubId"
              value={clubId}
              aria-invalid={Boolean(fieldErrors.clubId)}
              aria-describedby={fieldErrors.clubId ? "err-clubId" : undefined}
              onChange={(event) => setClubId(event.target.value)}
            >
              <option value="">Chọn CLB</option>
              {clubs.map((club) => (
                <option key={club.id} value={club.id}>
                  {club.name}
                </option>
              ))}
            </select>
            {clubs.length === 0 && (
              <p className="error-message" role="alert">
                Hiện bạn không có Câu lạc bộ đang hoạt động để tạo đề xuất.
              </p>
            )}
            {selectedClubObj?.approvalUnit && (
              <p className="muted-meta">
                Tuyến duyệt cố định: {selectedClubObj.approvalUnit.name}
              </p>
            )}
            {selectedClubObj &&
              selectedClubObj.approvalUnit?.status &&
              selectedClubObj.approvalUnit.status !== "ACTIVE" && (
                <p className="error-message" role="alert">
                  Đơn vị duyệt gốc của CLB này hiện đang ngưng hoạt động, không
                  thể tạo hoặc gửi đề xuất.
                </p>
              )}
            {fieldErrors.clubId && (
              <p id="err-clubId" className="error-message" role="alert">
                {fieldErrors.clubId}
              </p>
            )}
          </div>
        ) : (
          existing && (
            <div className="field-group stack">
              <p className="muted-meta">
                CLB: <strong>{existing.club.name}</strong> · Tuyến duyệt gốc:{" "}
                <strong>{existing.approvalUnit.name}</strong>
              </p>
              {latestChangesRequestedRound?.decision && (
                <div
                  className="ue-alert ue-alert-warning"
                  role="region"
                  aria-label="Yêu cầu chỉnh sửa từ đơn vị duyệt"
                >
                  <div className="ue-alert-body stack compact">
                    <strong>
                      Yêu cầu chỉnh sửa vòng {latestChangesRequestedRound.roundNumber} ·{" "}
                      {latestChangesRequestedRound.approvalUnit.name} ·{" "}
                      {formatDateTimeGmt7(latestChangesRequestedRound.decision.decidedAt)}
                    </strong>
                    <p>{latestChangesRequestedRound.decision.reason}</p>
                  </div>
                </div>
              )}
            </div>
          )
        )}

        <div className="field-group">
          <label htmlFor="proposal-title">Tiêu đề sự kiện</label>
          <input
            id="proposal-title"
            name="title"
            type="text"
            maxLength={200}
            value={title}
            aria-invalid={Boolean(fieldErrors.title)}
            aria-describedby={fieldErrors.title ? "err-title" : undefined}
            onChange={(event) => setTitle(event.target.value)}
          />
          {fieldErrors.title && (
            <p id="err-title" className="error-message" role="alert">
              {fieldErrors.title}
            </p>
          )}
        </div>

        <div className="field-group">
          <label htmlFor="proposal-description">Mô tả sự kiện</label>
          <textarea
            id="proposal-description"
            name="description"
            rows={4}
            value={description}
            aria-invalid={Boolean(fieldErrors.description)}
            aria-describedby={
              fieldErrors.description ? "err-description" : undefined
            }
            onChange={(event) => setDescription(event.target.value)}
          />
          {fieldErrors.description && (
            <p id="err-description" className="error-message" role="alert">
              {fieldErrors.description}
            </p>
          )}
        </div>
      </section>

      <section className="ue-form-section">
        <div className="ue-form-section-head">
          <h2>Thời gian, địa điểm và sức chứa</h2>
          <p>Mọi mốc thời gian sử dụng múi giờ Việt Nam (GMT+7).</p>
        </div>

        <div className="two-col">
          <div className="field-group">
            <label htmlFor="proposal-start">Thời gian bắt đầu (GMT+7)</label>
            <input
              id="proposal-start"
              name="eventStart"
              type="datetime-local"
              value={eventStart}
              aria-invalid={Boolean(fieldErrors.eventStart)}
              aria-describedby={
                fieldErrors.eventStart ? "err-eventStart" : undefined
              }
              onChange={(event) => setEventStart(event.target.value)}
            />
            {fieldErrors.eventStart && (
              <p id="err-eventStart" className="error-message" role="alert">
                {fieldErrors.eventStart}
              </p>
            )}
          </div>

          <div className="field-group">
            <label htmlFor="proposal-end">Thời gian kết thúc (GMT+7)</label>
            <input
              id="proposal-end"
              name="eventEnd"
              type="datetime-local"
              value={eventEnd}
              aria-invalid={Boolean(fieldErrors.eventEnd)}
              aria-describedby={
                fieldErrors.eventEnd ? "err-eventEnd" : undefined
              }
              onChange={(event) => setEventEnd(event.target.value)}
            />
            {fieldErrors.eventEnd && (
              <p id="err-eventEnd" className="error-message" role="alert">
                {fieldErrors.eventEnd}
              </p>
            )}
          </div>
        </div>

        <div className="two-col">
          <div className="field-group">
            <label htmlFor="proposal-location">Địa điểm</label>
            <input
              id="proposal-location"
              name="location"
              type="text"
              maxLength={300}
              value={location}
              aria-invalid={Boolean(fieldErrors.location)}
              aria-describedby={
                fieldErrors.location ? "err-location" : undefined
              }
              onChange={(event) => setLocation(event.target.value)}
            />
            {fieldErrors.location && (
              <p id="err-location" className="error-message" role="alert">
                {fieldErrors.location}
              </p>
            )}
          </div>

          <div className="field-group">
            <label htmlFor="proposal-capacity">Sức chứa</label>
            <input
              id="proposal-capacity"
              name="capacity"
              type="number"
              min={1}
              step={1}
              value={capacity}
              aria-invalid={Boolean(fieldErrors.capacity)}
              aria-describedby={
                fieldErrors.capacity ? "err-capacity" : undefined
              }
              onChange={(event) => setCapacity(event.target.value)}
            />
            {fieldErrors.capacity && (
              <p id="err-capacity" className="error-message" role="alert">
                {fieldErrors.capacity}
              </p>
            )}
          </div>
        </div>
      </section>

      <section className="ue-form-section">
        <div className="ue-form-section-head">
          <h2>Hình ảnh sự kiện</h2>
          <p>Ảnh bìa tỷ lệ ngang 16:9 giúp sự kiện nổi bật trên trang danh mục.</p>
        </div>

        <div className="field-group">
          <label htmlFor="proposal-poster">
            Poster (PNG hoặc JPEG, tối đa 5 MiB)
          </label>
          <input
            ref={posterInputRef}
            id="proposal-poster"
            name="poster"
            type="file"
            accept="image/png,image/jpeg"
            disabled={isSaving}
            aria-invalid={Boolean(fieldErrors.poster)}
            aria-describedby={fieldErrors.poster ? "err-poster" : undefined}
            onChange={(event) => void handlePosterChange(event.target.files)}
          />
          {selectedPoster.status === "reading" && (
            <p role="status">Đang đọc tệp ảnh poster…</p>
          )}
          {selectedPoster.status !== "idle" && (
            <div>
              <button
                type="button"
                className="button-secondary"
                disabled={isSaving}
                onClick={clearSelectedPosterFile}
              >
                Bỏ tệp poster đã chọn
              </button>
            </div>
          )}
          {(() => {
            const previewSrc =
              selectedPoster.status === "ready"
                ? selectedPoster.dataUrl
                : !posterRemoved
                  ? savedPoster
                  : "";
            if (!previewSrc) return null;
            return (
              <div className="stack compact">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img
                  src={previewSrc}
                  alt="Xem trước poster"
                  className="poster-preview"
                />
                {isEdit && (
                  <button
                    type="button"
                    className="button-secondary"
                    disabled={isSaving}
                    onClick={() => {
                      clearSelectedPosterFile();
                      setPosterRemoved(true);
                    }}
                  >
                    Gỡ poster hiện tại
                  </button>
                )}
              </div>
            );
          })()}
          {fieldErrors.poster && (
            <p id="err-poster" className="error-message" role="alert">
              {fieldErrors.poster}
            </p>
          )}
        </div>
      </section>

      {formError && (
        <p className="error-message" role="alert">
          {formError}
        </p>
      )}

      <div className="ue-action-bar">
        <div className="ue-action-bar-copy">
          <strong>{isEdit ? "Cập nhật đề xuất" : "Lưu bản nháp"}</strong>
          <span>
            {isEdit
              ? "Thay đổi sẽ được lưu ngay vào đề xuất hiện tại."
              : "Bạn có thể tiếp tục chỉnh sửa và cấu hình vé trước khi gửi duyệt."}
          </span>
        </div>
        <div className="button-row">
          <button
            type="button"
            className="button-secondary"
            disabled={isSaving}
            onClick={handleCancel}
          >
            Hủy bỏ
          </button>
          <button
            type="submit"
            disabled={isSaving || isReadingPoster}
            aria-disabled={!sessionVerifiedForWrite || undefined}
          >
            {isSaving
              ? "Đang lưu…"
              : isEdit
                ? "Lưu thay đổi"
                : "Lưu bản nháp"}
          </button>
        </div>
      </div>
    </form>
  );
}
