"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState, type FormEvent } from "react";
import {
  ApiError,
  fetchApiJson,
  fromDateTimeLocalInput,
  readPosterFile,
  toDateTimeLocalInput,
  type OrganiserClub,
  type ProposalItem,
} from "../../lib/events-api";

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

export default function ProposalForm({ eventId }: ProposalFormProps) {
  const router = useRouter();
  const isEdit = Boolean(eventId);

  const [loadState, setLoadState] = useState<LoadState>({ status: "loading" });
  const [clubs, setClubs] = useState<OrganiserClub[]>([]);
  const [existing, setExisting] = useState<ProposalItem | null>(null);

  const [clubId, setClubId] = useState("");
  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [eventStart, setEventStart] = useState("");
  const [eventEnd, setEventEnd] = useState("");
  const [location, setLocation] = useState("");
  const [capacity, setCapacity] = useState("");
  const [poster, setPoster] = useState("");
  const [posterRemoved, setPosterRemoved] = useState(false);

  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [formError, setFormError] = useState("");
  const [isSaving, setIsSaving] = useState(false);
  const [reloadCount, setReloadCount] = useState(0);

  useEffect(() => {
    const controller = new AbortController();

    async function run() {
      try {
        if (eventId) {
          const proposal = await fetchApiJson<ProposalItem>(
            `/api/proposals/${encodeURIComponent(eventId)}`,
            { signal: controller.signal },
          );
          setExisting(proposal);
          setClubId(proposal.clubId);
          setTitle(proposal.title);
          setDescription(proposal.description);
          setEventStart(toDateTimeLocalInput(proposal.eventStart));
          setEventEnd(toDateTimeLocalInput(proposal.eventEnd));
          setLocation(proposal.location);
          setCapacity(String(proposal.capacity));
          setPoster(proposal.poster);
          setPosterRemoved(false);
        } else {
          const loadedClubs = await fetchApiJson<OrganiserClub[]>(
            "/api/proposals/clubs",
            { signal: controller.signal },
          );
          const activeClubs = loadedClubs.filter((c) => c.status === "ACTIVE");
          setClubs(activeClubs);
          setClubId((prev) => prev || activeClubs[0]?.id || "");
        }
        setLoadState({ status: "ready" });
      } catch (error) {
        if (controller.signal.aborted) return;
        if (error instanceof ApiError) {
          if (error.status === 401) {
            setLoadState({ status: "unauthenticated" });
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
    return () => controller.abort();
  }, [eventId, reloadCount]);

  function handleRetry() {
    setLoadState({ status: "loading" });
    setReloadCount((n) => n + 1);
  }

  async function handlePosterChange(fileList: FileList | null) {
    const file = fileList?.[0];
    if (!file) return;
    const result = await readPosterFile(file);
    if (!result.ok) {
      setFieldErrors((prev) => ({ ...prev, poster: result.error }));
      return;
    }
    setPoster(result.dataUrl);
    setPosterRemoved(false);
    setFieldErrors((prev) => {
      const next = { ...prev };
      delete next.poster;
      return next;
    });
  }

  function validateClient(): {
    errors: Record<string, string>;
    parsedCapacity: number;
    isoStart: string;
    isoEnd: string;
  } {
    const errors: Record<string, string> = {};
    if (!isEdit && !clubId.trim()) {
      errors.clubId = "Vui lòng chọn CLB.";
    }
    if (!title.trim()) {
      errors.title = "Tiêu đề sự kiện không được để trống.";
    }
    if (!description.trim()) {
      errors.description = "Mô tả sự kiện không được để trống.";
    }
    const isoStart = fromDateTimeLocalInput(eventStart);
    if (!isoStart) {
      errors.eventStart = "Thời điểm bắt đầu không hợp lệ.";
    }
    const isoEnd = fromDateTimeLocalInput(eventEnd);
    if (!isoEnd) {
      errors.eventEnd = "Thời điểm kết thúc không hợp lệ.";
    } else if (isoStart && new Date(isoEnd) <= new Date(isoStart)) {
      errors.eventEnd = "Thời điểm kết thúc phải sau thời điểm bắt đầu.";
    }
    if (!location.trim()) {
      errors.location = "Địa điểm không được để trống.";
    }
    const parsedCapacity = Number(capacity);
    if (
      !capacity.trim() ||
      !Number.isFinite(parsedCapacity) ||
      !Number.isInteger(parsedCapacity) ||
      parsedCapacity <= 0
    ) {
      errors.capacity = "Sức chứa phải là số nguyên dương.";
    }
    const effectivePoster = posterRemoved ? "" : poster.trim();
    if (!effectivePoster) {
      errors.poster = "Poster sự kiện không được để trống.";
    }

    return { errors, parsedCapacity, isoStart, isoEnd };
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (isSaving) return;

    setFormError("");
    const { errors, parsedCapacity, isoStart, isoEnd } = validateClient();
    if (Object.keys(errors).length > 0) {
      setFieldErrors(errors);
      return;
    }

    setFieldErrors({});
    setIsSaving(true);

    try {
      if (isEdit && eventId) {
        const payload: Record<string, unknown> = {
          title: title.trim(),
          description: description.trim(),
          eventStart: isoStart,
          eventEnd: isoEnd,
          location: location.trim(),
          capacity: parsedCapacity,
        };
        if (posterRemoved) {
          payload.poster = "";
        } else if (existing && poster !== existing.poster) {
          payload.poster = poster;
        }
        const saved = await fetchApiJson<ProposalItem>(
          `/api/proposals/${encodeURIComponent(eventId)}`,
          {
            method: "PATCH",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(payload),
          },
        );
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
            poster,
          }),
        });
        router.push(`/proposals/${saved.id}`);
      }
    } catch (error) {
      if (error instanceof ApiError) {
        if (Object.keys(error.fieldErrors).length > 0) {
          setFieldErrors(error.fieldErrors);
        }
        setFormError(error.message);
      } else {
        setFormError("Không thể lưu đề xuất. Vui lòng thử lại.");
      }
      setIsSaving(false);
    }
  }

  function handleCancel() {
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
    return (
      <div className="panel stack">
        <p className="error-message" role="alert">
          Bạn cần đăng nhập để thao tác đề xuất.
        </p>
        <Link href="/me">Mở trang tài khoản</Link>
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

  const selectedClubObj = clubs.find((c) => c.id === clubId);

  return (
    <form className="panel stack form-grid" noValidate onSubmit={handleSubmit}>
      {!isEdit ? (
        <div className="field-group">
          <label htmlFor="proposal-club">Câu lạc bộ</label>
          <select
            id="proposal-club"
            name="clubId"
            value={clubId}
            onChange={(event) => setClubId(event.target.value)}
          >
            <option value="">Chọn CLB</option>
            {clubs.map((club) => (
              <option key={club.id} value={club.id}>
                {club.name}
              </option>
            ))}
          </select>
          {selectedClubObj?.approvalUnit && (
            <p className="muted-meta">
              Tuyến duyệt cố định: {selectedClubObj.approvalUnit.name}
            </p>
          )}
          {fieldErrors.clubId && (
            <p className="error-message" role="alert">
              {fieldErrors.clubId}
            </p>
          )}
        </div>
      ) : (
        existing && (
          <div className="field-group">
            <p className="muted-meta">
              CLB: <strong>{existing.club.name}</strong> · Tuyến duyệt gốc:{" "}
              <strong>{existing.approvalUnit.name}</strong>
            </p>
          </div>
        )
      )}

      <div className="field-group">
        <label htmlFor="proposal-title">Tiêu đề sự kiện</label>
        <input
          id="proposal-title"
          name="title"
          type="text"
          value={title}
          onChange={(event) => setTitle(event.target.value)}
        />
        {fieldErrors.title && (
          <p className="error-message" role="alert">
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
          onChange={(event) => setDescription(event.target.value)}
        />
        {fieldErrors.description && (
          <p className="error-message" role="alert">
            {fieldErrors.description}
          </p>
        )}
      </div>

      <div className="two-col">
        <div className="field-group">
          <label htmlFor="proposal-start">Thời gian bắt đầu</label>
          <input
            id="proposal-start"
            name="eventStart"
            type="datetime-local"
            value={eventStart}
            onChange={(event) => setEventStart(event.target.value)}
          />
          {fieldErrors.eventStart && (
            <p className="error-message" role="alert">
              {fieldErrors.eventStart}
            </p>
          )}
        </div>

        <div className="field-group">
          <label htmlFor="proposal-end">Thời gian kết thúc</label>
          <input
            id="proposal-end"
            name="eventEnd"
            type="datetime-local"
            value={eventEnd}
            onChange={(event) => setEventEnd(event.target.value)}
          />
          {fieldErrors.eventEnd && (
            <p className="error-message" role="alert">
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
            value={location}
            onChange={(event) => setLocation(event.target.value)}
          />
          {fieldErrors.location && (
            <p className="error-message" role="alert">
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
            onChange={(event) => setCapacity(event.target.value)}
          />
          {fieldErrors.capacity && (
            <p className="error-message" role="alert">
              {fieldErrors.capacity}
            </p>
          )}
        </div>
      </div>

      <div className="field-group">
        <label htmlFor="proposal-poster">Poster (PNG hoặc JPEG, tối đa 5 MiB)</label>
        <input
          id="proposal-poster"
          name="poster"
          type="file"
          accept="image/png,image/jpeg"
          onChange={(event) => void handlePosterChange(event.target.files)}
        />
        {poster && !posterRemoved && (
          <div className="stack">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={poster} alt="Xem trước poster" className="poster-preview" />
            {isEdit && (
              <button
                type="button"
                className="button-secondary"
                onClick={() => setPosterRemoved(true)}
              >
                Gỡ poster hiện tại
              </button>
            )}
          </div>
        )}
        {fieldErrors.poster && (
          <p className="error-message" role="alert">
            {fieldErrors.poster}
          </p>
        )}
      </div>

      {formError && (
        <p className="error-message" role="alert">
          {formError}
        </p>
      )}

      <div className="button-row">
        <button type="submit" disabled={isSaving}>
          {isSaving ? "Đang lưu…" : isEdit ? "Lưu thay đổi" : "Lưu bản nháp"}
        </button>
        <button
          type="button"
          className="button-secondary"
          disabled={isSaving}
          onClick={handleCancel}
        >
          Hủy bỏ
        </button>
      </div>
    </form>
  );
}
