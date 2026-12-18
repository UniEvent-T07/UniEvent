"use client";

import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import { authHref } from "../_unievent/auth-links";
import {
  AttendanceApiError,
  attendanceStateLabels,
  fetchScannerEvent,
  formatVietnamTimestamp,
  listAssignedScannerEvents,
  operationLabels,
  outcomeLabels,
  reconcileTicketScan,
  scanReasonMessages,
  submitTicketScan,
  type AttendanceOperation,
  type ReconcileResultDto,
  type ScanResultDto,
  type ScannerEventSummary,
} from "../../lib/attendance-api";

type BarcodeDetectorCtor = new (options: { formats: string[] }) => {
  detect: (source: HTMLVideoElement) => Promise<{ rawValue: string }[]>;
};

interface MeasuredScanEntry {
  result: ScanResultDto;
  t0Ms: number;
  t1Ms: number | null;
  t0Iso: string;
  t1Iso: string | null;
  elapsedMsRaw: number | null;
}

interface PendingReconcileState {
  eventId: string;
  operation: AttendanceOperation;
  qrPayload: string;
  scanId: string;
  errorMessage: string;
}

type LoaderState =
  | { status: "loading" }
  | { status: "unauthenticated"; message: string }
  | { status: "forbidden"; message: string }
  | { status: "error"; message: string }
  | { status: "ready"; events: ScannerEventSummary[] };

function createScanId(): string {
  const rand =
    typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
      ? crypto.randomUUID().slice(0, 8)
      : Math.random().toString(36).slice(2, 10);
  return `scan_${Date.now()}_${rand}`;
}

async function waitForNextPaint(): Promise<void> {
  if (typeof window === "undefined" || typeof window.requestAnimationFrame !== "function") {
    return;
  }
  await new Promise<void>((resolve) => {
    window.requestAnimationFrame(() => {
      window.requestAnimationFrame(() => resolve());
    });
  });
}

async function loadInitialScannerData(
  initialEventId: string | undefined,
  signal: AbortSignal,
): Promise<{
  loader: LoaderState;
  directEventForbidden: string | null;
  selectedEventId: string;
}> {
  try {
    const { events } = await listAssignedScannerEvents(signal);
    if (initialEventId) {
      const assignedMatch = events.find((e) => e.id === initialEventId);
      if (assignedMatch) {
        return {
          loader: { status: "ready", events },
          directEventForbidden: null,
          selectedEventId: assignedMatch.id,
        };
      }
      // Verify server-side authority on direct unassigned event link (TC-F07-04)
      try {
        const detail = await fetchScannerEvent(initialEventId, signal);
        const merged = [detail.event, ...events];
        return {
          loader: { status: "ready", events: merged },
          directEventForbidden: null,
          selectedEventId: detail.event.id,
        };
      } catch (eventErr) {
        if (signal.aborted) {
          return {
            loader: { status: "loading" },
            directEventForbidden: null,
            selectedEventId: "",
          };
        }
        const denialMessage =
          eventErr instanceof AttendanceApiError
            ? eventErr.message
            : "Bạn không có quyền soát vé cho sự kiện được yêu cầu.";
        return {
          loader: { status: "ready", events },
          directEventForbidden: denialMessage,
          selectedEventId: events[0]?.id ?? "",
        };
      }
    }

    return {
      loader: { status: "ready", events },
      directEventForbidden: null,
      selectedEventId: events[0]?.id ?? "",
    };
  } catch (error) {
    if (signal.aborted) {
      return {
        loader: { status: "loading" },
        directEventForbidden: null,
        selectedEventId: "",
      };
    }
    if (error instanceof AttendanceApiError) {
      if (error.status === 401) {
        return {
          loader: {
            status: "unauthenticated",
            message: "Vui lòng đăng nhập bằng tài khoản Người soát vé (Checker) để tiếp tục.",
          },
          directEventForbidden: null,
          selectedEventId: "",
        };
      }
      if (error.status === 403) {
        return {
          loader: {
            status: "forbidden",
            message:
              error.message ||
              "Tài khoản hiện tại không có quyền Người soát vé (Checker).",
          },
          directEventForbidden: null,
          selectedEventId: "",
        };
      }
      return {
        loader: { status: "error", message: error.message },
        directEventForbidden: null,
        selectedEventId: "",
      };
    }
    return {
      loader: {
        status: "error",
        message: "Không thể kết nối máy chủ soát vé. Vui lòng thử lại.",
      },
      directEventForbidden: null,
      selectedEventId: "",
    };
  }
}

export default function QrScannerClient({
  initialEventId,
}: {
  initialEventId?: string;
}) {
  const [loader, setLoader] = useState<LoaderState>({ status: "loading" });
  const [directEventForbidden, setDirectEventForbidden] = useState<string | null>(
    null,
  );
  const [selectedEventId, setSelectedEventId] = useState<string>("");
  const [operation, setOperation] = useState<AttendanceOperation>("CHECK_IN");
  const [manualQr, setManualQr] = useState<string>("");
  const [busy, setBusy] = useState<boolean>(false);
  const [cameraActive, setCameraActive] = useState<boolean>(false);
  const [cameraError, setCameraError] = useState<string | null>(null);
  const [latestScan, setLatestScan] = useState<MeasuredScanEntry | null>(null);
  const [recentScans, setRecentScans] = useState<MeasuredScanEntry[]>([]);
  const [pendingReconcile, setPendingReconcile] =
    useState<PendingReconcileState | null>(null);
  const [reconcileResult, setReconcileResult] =
    useState<ReconcileResultDto | null>(null);
  const [reconciling, setReconciling] = useState<boolean>(false);
  const [authorityError, setAuthorityError] = useState<string | null>(null);
  const [copyStatus, setCopyStatus] = useState<string | null>(null);

  const videoRef = useRef<HTMLVideoElement | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    async function run() {
      const outcome = await loadInitialScannerData(
        initialEventId,
        controller.signal,
      );
      if (controller.signal.aborted) return;
      setLoader(outcome.loader);
      setDirectEventForbidden(outcome.directEventForbidden);
      setSelectedEventId(outcome.selectedEventId);
    }
    void run();
    return () => controller.abort();
  }, [initialEventId]);

  useEffect(() => {
    if (!cameraActive) return;
    let cancelled = false;
    let stream: MediaStream | undefined;
    const videoNode = videoRef.current;

    async function openCamera() {
      try {
        if (!navigator.mediaDevices?.getUserMedia) {
          throw new Error("CAMERA_UNAVAILABLE");
        }
        stream = await navigator.mediaDevices.getUserMedia({
          video: { facingMode: { ideal: "environment" } },
          audio: false,
        });
        if (cancelled) {
          stream.getTracks().forEach((track) => track.stop());
          return;
        }
        if (videoNode) {
          videoNode.srcObject = stream;
        }
      } catch (err) {
        if (!cancelled) {
          stream?.getTracks().forEach((track) => track.stop());
          const errName =
            err instanceof Error ? err.name : "";
          const denied =
            errName === "NotAllowedError" || errName === "PermissionDeniedError";
          setCameraError(
            denied
              ? "Quyền truy cập camera đã bị từ chối. Vui lòng cấp quyền camera trong cài đặt trình duyệt rồi nhấn 'Mở camera' lại, hoặc nhập mã QR bên dưới."
              : "Không thể mở camera trên thiết bị này. Kiểm tra quyền camera hoặc nhập mã QR bên dưới.",
          );
          setCameraActive(false);
        }
      }
    }

    void openCamera();
    return () => {
      cancelled = true;
      stream?.getTracks().forEach((track) => track.stop());
      if (videoNode) {
        videoNode.srcObject = null;
      }
    };
  }, [cameraActive]);

  const refreshSelectedEventSummary = useCallback(async (eventId: string) => {
    try {
      const { event } = await fetchScannerEvent(eventId);
      setLoader((prev) => {
        if (prev.status !== "ready") return prev;
        return {
          status: "ready",
          events: prev.events.map((item) =>
            item.id === event.id ? event : item,
          ),
        };
      });
    } catch {
      // Non-fatal counter refresh error; scan outcome already displayed.
    }
  }, []);

  const performScan = useCallback(
    async (rawQrPayload: string) => {
      const qrPayload = rawQrPayload.trim();
      if (!selectedEventId || !qrPayload || busy || pendingReconcile) {
        return;
      }

      const scanId = createScanId();
      const t0Ms = performance.now();
      const t0Iso = new Date().toISOString();
      setBusy(true);
      setAuthorityError(null);
      setReconcileResult(null);
      setCopyStatus(null);

      try {
        const result = await submitTicketScan(selectedEventId, {
          operation,
          qrPayload,
          scanId,
        });

        const initialEntry: MeasuredScanEntry = {
          result,
          t0Ms,
          t1Ms: null,
          t0Iso,
          t1Iso: null,
          elapsedMsRaw: null,
        };
        setLatestScan(initialEntry);
        setRecentScans((prev) => [initialEntry, ...prev].slice(0, 15));

        await waitForNextPaint();
        const t1Ms = performance.now();
        const t1Iso = new Date().toISOString();
        const elapsedMsRaw = Math.max(0, t1Ms - t0Ms);

        const measuredEntry: MeasuredScanEntry = {
          result,
          t0Ms,
          t1Ms,
          t0Iso,
          t1Iso,
          elapsedMsRaw,
        };
        setLatestScan((prev) =>
          prev?.result.scanId === result.scanId ? measuredEntry : prev,
        );
        setRecentScans((prev) =>
          prev.map((item) =>
            item.result.scanId === result.scanId ? measuredEntry : item,
          ),
        );

        if (result.outcome === "VALID") {
          void refreshSelectedEventSummary(selectedEventId);
        }
      } catch (error) {
        if (error instanceof AttendanceApiError) {
          if (error.status === 401 || error.status === 403) {
            setLatestScan(null);
            setAuthorityError(error.message);
            return;
          }
          if (error.status >= 400 && error.status < 500) {
            setAuthorityError(error.message);
            return;
          }
        }
        // Network error or 5xx (TC-F07-12 / TC-F07-13): never claim success; require reconcile check before blind retry.
        const technicalMessage =
          error instanceof AttendanceApiError
            ? `Lỗi hệ thống (${error.status}): ${error.message}. Chưa xác nhận được kết quả ghi nhận.`
            : "Mất kết nối hoặc chưa nhận được phản hồi từ máy chủ. Chưa xác nhận được lượt quét này.";
        setLatestScan(null);
        setPendingReconcile({
          eventId: selectedEventId,
          operation,
          qrPayload,
          scanId,
          errorMessage: technicalMessage,
        });
      } finally {
        setBusy(false);
      }
    },
    [busy, operation, pendingReconcile, refreshSelectedEventSummary, selectedEventId],
  );

  async function handleReadCameraFrame() {
    if (busy || pendingReconcile) return;
    const DetectorCtor = (
      window as Window & { BarcodeDetector?: BarcodeDetectorCtor }
    ).BarcodeDetector;
    if (!DetectorCtor || !videoRef.current) {
      setCameraError(
        "Trình duyệt này chưa hỗ trợ BarcodeDetector để giải mã QR trực tiếp từ camera. Bạn có thể dùng Chrome trên Android hoặc nhập mã QR bên dưới.",
      );
      return;
    }

    setBusy(true);
    setCameraError(null);
    try {
      const detector = new DetectorCtor({ formats: ["qr_code"] });
      const detected = await detector.detect(videoRef.current);
      const firstValue = detected[0]?.rawValue?.trim();
      if (firstValue) {
        setBusy(false);
        await performScan(firstValue);
        return;
      }
      setCameraError(
        "Chưa nhận diện được mã QR trong khung hình. Đưa mã vào giữa khung và thử lại.",
      );
    } catch {
      setCameraError(
        "Không đọc được khung hình từ camera. Thử lại hoặc nhập mã QR bên dưới.",
      );
    } finally {
      setBusy(false);
    }
  }

  async function handleReconcilePending() {
    if (!pendingReconcile || reconciling) return;
    setReconciling(true);
    setAuthorityError(null);
    try {
      const status = await reconcileTicketScan(
        pendingReconcile.eventId,
        pendingReconcile.qrPayload,
      );
      setReconcileResult(status);
      setPendingReconcile(null);
      void refreshSelectedEventSummary(pendingReconcile.eventId);
    } catch (error) {
      const msg =
        error instanceof AttendanceApiError
          ? error.message
          : "Chưa thể đối soát trạng thái từ máy chủ. Vui lòng kiểm tra kết nối mạng và thử lại.";
      setAuthorityError(msg);
    } finally {
      setReconciling(false);
    }
  }

  if (loader.status === "loading") {
    return (
      <section className="stack" data-screen="SC-F07-01">
        <div>
          <p className="scope-label">Người soát vé</p>
          <h1>Soát vé QR</h1>
        </div>
        <div className="panel">
          <p role="status">Đang tải danh sách sự kiện được giao…</p>
        </div>
      </section>
    );
  }

  if (loader.status === "unauthenticated" || loader.status === "forbidden" || loader.status === "error") {
    const loginPath = authHref(
      "/login",
      initialEventId
        ? `/scanner?eventId=${encodeURIComponent(initialEventId)}`
        : "/scanner",
    );
    return (
      <section className="stack" data-screen="SC-F07-01">
        <div>
          <p className="scope-label">Người soát vé</p>
          <h1>Soát vé QR</h1>
        </div>
        <div className="panel stack">
          <div className="feedback error" role="alert">
            <p>{loader.message}</p>
          </div>
          {loader.status === "unauthenticated" && (
            <p>
              <Link href={loginPath}>Đi tới trang đăng nhập</Link>
            </p>
          )}
        </div>
      </section>
    );
  }

  async function handleCopyEvidenceJson() {
    if (recentScans.length === 0 || !navigator.clipboard?.writeText) {
      setCopyStatus("Trình duyệt không hỗ trợ sao chép tự động vào clipboard.");
      return;
    }
    const payload = recentScans.map((entry) => ({
      scanId: entry.result.scanId,
      serverTraceId: entry.result.serverTraceId,
      eventId: entry.result.eventId,
      ticketId: entry.result.ticketId,
      operation: entry.result.operation,
      displayedOperation: operationLabels[entry.result.operation],
      outcome: entry.result.outcome,
      displayedOutcome: outcomeLabels[entry.result.outcome],
      reason: entry.result.reason,
      state: entry.result.state,
      recordedAt: entry.result.recordedAt,
      checkedInAt: entry.result.checkedInAt,
      checkedOutAt: entry.result.checkedOutAt,
      t0Ms: entry.t0Ms,
      t1Ms: entry.t1Ms,
      elapsedMsRaw: entry.elapsedMsRaw,
      t0Iso: entry.t0Iso,
      t1Iso: entry.t1Iso,
    }));
    try {
      await navigator.clipboard.writeText(JSON.stringify(payload, null, 2));
      setCopyStatus(`Đã sao chép bằng chứng JSON cho ${payload.length} lượt quét gần đây.`);
    } catch {
      setCopyStatus("Không thể sao chép vào clipboard. Vui lòng thử lại.");
    }
  }

  const assignedEvents = loader.events;
  const activeEvent =
    assignedEvents.find((item) => item.id === selectedEventId) ?? null;

  return (
    <section className="stack" data-screen="SC-F07-01">
      <div>
        <p className="scope-label">Người soát vé (F07)</p>
        <h1>Soát vé QR</h1>
      </div>

      {directEventForbidden && (
        <div className="feedback error" role="alert" data-testid="unassigned-event-alert">
          <p>{directEventForbidden}</p>
          {assignedEvents.length > 0 && (
            <button
              type="button"
              className="secondary"
              onClick={() => setDirectEventForbidden(null)}
            >
              Chuyển sang sự kiện được giao
            </button>
          )}
        </div>
      )}

      {assignedEvents.length === 0 ? (
        <div className="panel empty-state">
          <h2>Chưa có sự kiện được giao</h2>
          <p>
            Bạn chưa được gán vai trò Người soát vé cho sự kiện nào đang hoạt động.
          </p>
        </div>
      ) : (
        <div className="panel stack scanner-panel">
          <div className="form-grid">
            <div className="stack compact">
              <label htmlFor="f07-scanner-event">Sự kiện được giao</label>
              <select
                id="f07-scanner-event"
                value={selectedEventId}
                disabled={busy || Boolean(pendingReconcile)}
                onChange={(e) => {
                  setSelectedEventId(e.target.value);
                  setLatestScan(null);
                  setReconcileResult(null);
                  setAuthorityError(null);
                  setDirectEventForbidden(null);
                }}
              >
                {assignedEvents.map((ev) => (
                  <option key={ev.id} value={ev.id}>
                    {ev.title} · {ev.clubName}
                  </option>
                ))}
              </select>
            </div>

            <div className="stack compact">
              <label htmlFor="f07-scanner-operation">Thao tác quét</label>
              <select
                id="f07-scanner-operation"
                value={operation}
                disabled={busy || Boolean(pendingReconcile)}
                onChange={(e) => {
                  setOperation(e.target.value as AttendanceOperation);
                  setLatestScan(null);
                }}
              >
                <option value="CHECK_IN">Check-in</option>
                <option value="CHECK_OUT">Check-out</option>
              </select>
            </div>
          </div>

          {activeEvent && (
            <div className="metric-grid" aria-label="Thống kê điểm danh sự kiện">
              <div className="metric">
                <small>Vé đã phát hành</small>
                <strong>{activeEvent.counts.issuedTickets}</strong>
              </div>
              <div className="metric">
                <small>Đã check-in</small>
                <strong>{activeEvent.counts.checkedInTickets}</strong>
              </div>
              <div className="metric">
                <small>Đã check-out</small>
                <strong>{activeEvent.counts.checkedOutTickets}</strong>
              </div>
            </div>
          )}

          <div className="scanner-preview">
            <video
              ref={videoRef}
              hidden={!cameraActive}
              autoPlay
              muted
              playsInline
              aria-label="Khung hình camera quét mã QR"
            />
            <div className="scanner-frame" aria-hidden="true" />
            {!cameraActive && <p>Camera đang tắt</p>}
          </div>

          <div className="actions">
            <button
              type="button"
              className="secondary"
              disabled={busy || Boolean(pendingReconcile)}
              onClick={() => {
                setCameraError(null);
                setCameraActive((prev) => !prev);
              }}
            >
              {cameraActive ? "Tắt camera" : "Mở camera"}
            </button>
            {cameraActive && (
              <button
                type="button"
                disabled={busy || Boolean(pendingReconcile)}
                onClick={() => void handleReadCameraFrame()}
              >
                {busy ? "Đang xác thực…" : "Đọc QR từ camera"}
              </button>
            )}
          </div>

          {cameraError && (
            <div className="feedback error" role="alert" data-testid="camera-error">
              <p>{cameraError}</p>
            </div>
          )}

          {authorityError && (
            <div className="feedback error" role="alert" data-testid="authority-error">
              <p>{authorityError}</p>
            </div>
          )}

          {pendingReconcile && (
            <div className="feedback error stack" role="alert" data-testid="reconcile-banner">
              <p>{pendingReconcile.errorMessage}</p>
              <p>
                Để tránh quét trùng khi mạng gián đoạn, vui lòng kiểm tra trạng thái lưu trên máy chủ trước khi quét tiếp (Mã lượt quét:{" "}
                <code>{pendingReconcile.scanId}</code>).
              </p>
              <div className="actions">
                <button
                  type="button"
                  disabled={reconciling}
                  onClick={() => void handleReconcilePending()}
                >
                  {reconciling
                    ? "Đang kiểm tra trạng thái…"
                    : "Kiểm tra trạng thái từ máy chủ"}
                </button>
              </div>
            </div>
          )}

          {reconcileResult && (
            <div className="feedback stack" role="status" data-testid="reconcile-result">
              <strong>Kết quả đối soát từ máy chủ (chỉ đọc)</strong>
              {!reconcileResult.validSignature || !reconcileResult.belongsToEvent ? (
                <p>
                  Vé không hợp lệ hoặc không thuộc sự kiện này. Bạn có thể tiếp tục quét mã khác.
                </p>
              ) : (
                <>
                  <p>
                    Vé <code>{reconcileResult.ticketId}</code> · Trạng thái hiện hành:{" "}
                    <strong>
                      {reconcileResult.state
                        ? attendanceStateLabels[reconcileResult.state]
                        : "Không xác định"}
                    </strong>
                  </p>
                  {reconcileResult.checkedInAt && (
                    <p>
                      Check-in:{" "}
                      <time dateTime={reconcileResult.checkedInAt}>
                        {formatVietnamTimestamp(reconcileResult.checkedInAt)} (GMT+7)
                      </time>
                    </p>
                  )}
                  {reconcileResult.checkedOutAt && (
                    <p>
                      Check-out:{" "}
                      <time dateTime={reconcileResult.checkedOutAt}>
                        {formatVietnamTimestamp(reconcileResult.checkedOutAt)} (GMT+7)
                      </time>
                    </p>
                  )}
                </>
              )}
            </div>
          )}

          {latestScan && (
            <div
              className={
                latestScan.result.outcome === "VALID"
                  ? "feedback success stack"
                  : latestScan.result.outcome === "INVALID"
                    ? "feedback error stack"
                    : "feedback stack"
              }
              role="status"
              data-testid="scan-result-banner"
              data-operation={latestScan.result.operation}
              data-outcome={latestScan.result.outcome}
              data-scan-id={latestScan.result.scanId}
              data-server-trace-id={latestScan.result.serverTraceId}
              data-recorded-at={latestScan.result.recordedAt ?? ""}
              data-t0-ms={String(latestScan.t0Ms)}
              data-t1-ms={latestScan.t1Ms !== null ? String(latestScan.t1Ms) : ""}
              data-elapsed-ms-raw={
                latestScan.elapsedMsRaw !== null
                  ? String(latestScan.elapsedMsRaw)
                  : ""
              }
            >
              <strong>
                {outcomeLabels[latestScan.result.outcome]} ·{" "}
                {operationLabels[latestScan.result.operation]}
              </strong>
              <p>{scanReasonMessages[latestScan.result.reason]}</p>
              {latestScan.result.recordedAt && (
                <p>
                  Thời điểm ghi nhận:{" "}
                  <time dateTime={latestScan.result.recordedAt}>
                    {formatVietnamTimestamp(latestScan.result.recordedAt)} (GMT+7)
                  </time>
                </p>
              )}
              <small data-testid="scan-correlation-meta">
                Mã quét: <code>{latestScan.result.scanId}</code> · Trace:{" "}
                <code>{latestScan.result.serverTraceId}</code>
                {latestScan.result.ticketId && (
                  <>
                    {" "}
                    · Vé: <code>{latestScan.result.ticketId}</code>
                  </>
                )}
                {latestScan.elapsedMsRaw !== null && latestScan.t1Ms !== null && (
                  <>
                    {" "}
                    · Độ trễ hiển thị:{" "}
                    <strong>{latestScan.elapsedMsRaw.toFixed(2)} ms</strong> (t0=
                    <code>{latestScan.t0Ms.toFixed(2)}</code>, t1=
                    <code>{latestScan.t1Ms.toFixed(2)}</code>)
                  </>
                )}
              </small>
            </div>
          )}

          <form
            className="stack"
            onSubmit={(event) => {
              event.preventDefault();
              void performScan(manualQr);
            }}
          >
            <label htmlFor="f07-manual-qr">
              Nhập mã QR vé đã ký (dự phòng khi không dùng camera)
            </label>
            <input
              id="f07-manual-qr"
              type="text"
              value={manualQr}
              disabled={busy || Boolean(pendingReconcile)}
              onChange={(e) => setManualQr(e.target.value)}
              placeholder="UE1.<ticketId>.<eventId>.<signature>"
              autoComplete="off"
              required
            />
            <div className="actions">
              <button
                type="submit"
                disabled={busy || Boolean(pendingReconcile) || !manualQr.trim()}
              >
                {busy ? "Đang xác thực…" : "Xác thực mã QR"}
              </button>
            </div>
          </form>

          {recentScans.length > 0 && (
            <div className="stack">
              <div className="list-heading">
                <h2>Lịch sử quét gần đây</h2>
                <button
                  type="button"
                  className="secondary"
                  onClick={() => void handleCopyEvidenceJson()}
                >
                  Sao chép bằng chứng JSON (NFR-01)
                </button>
              </div>
              {copyStatus && <small role="status">{copyStatus}</small>}
              <div className="table-wrap">
                <table className="data-table">
                  <thead>
                    <tr>
                      <th>Mã quét / Trace</th>
                      <th>Thao tác</th>
                      <th>Kết quả</th>
                      <th>Thời điểm (+07:00)</th>
                      <th>t0 / t1 / Độ trễ (ms)</th>
                    </tr>
                  </thead>
                  <tbody>
                    {recentScans.map((entry) => (
                      <tr key={entry.result.scanId}>
                        <td>
                          <code>{entry.result.scanId}</code>
                          <br />
                          <small>
                            <code>{entry.result.serverTraceId}</code>
                          </small>
                        </td>
                        <td>{operationLabels[entry.result.operation]}</td>
                        <td>
                          <span
                            className={
                              entry.result.outcome === "VALID"
                                ? "badge success"
                                : entry.result.outcome === "INVALID"
                                  ? "badge error"
                                  : "badge neutral"
                            }
                          >
                            {outcomeLabels[entry.result.outcome]}
                          </span>
                        </td>
                        <td>
                          {entry.result.recordedAt
                            ? formatVietnamTimestamp(entry.result.recordedAt)
                            : "—"}
                        </td>
                        <td>
                          {entry.elapsedMsRaw !== null && entry.t1Ms !== null ? (
                            <>
                              <strong>{entry.elapsedMsRaw.toFixed(2)} ms</strong>
                              <br />
                              <small>
                                t0={entry.t0Ms.toFixed(2)} · t1=
                                {entry.t1Ms.toFixed(2)}
                              </small>
                            </>
                          ) : (
                            "…"
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </div>
      )}
    </section>
  );
}
