"use client";

import jsQR from "jsqr";
import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import {
  AlertTriangle,
  Camera,
  CameraOff,
  CheckCircle2,
  Copy,
  Download,
  QrCode,
  RefreshCw,
  ScanLine,
  XCircle,
} from "lucide-react";
import { PageHeader } from "../../components/ui";
import { authHref } from "../_unievent/auth-links";
import { useOptionalUniEvent } from "../_unievent/shell";
import {
  AttendanceApiError,
  attendanceStateLabels,
  fetchScannerEvent,
  formatAttendanceForbiddenMessage,
  formatVietnamIsoOffset,
  formatVietnamTimestamp,
  listAssignedScannerEvents,
  operationLabels,
  outcomeLabels,
  reconcileTicketScan,
  scanReasonMessages,
  submitTicketScan,
  type AttendanceOperation,
  type ReconcileResultDto,
  type ScanEvidenceRecord,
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
  recordedTimeDisplayed: string | null;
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

const MAX_VISIBLE_RECENT_SCANS = 15;
const MAX_EVIDENCE_LOG_ENTRIES = 500;
const MAX_DECODE_EDGE_PX = 1024;

function createScanId(): string {
  const rand =
    typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
      ? crypto.randomUUID().slice(0, 8)
      : Math.random().toString(36).slice(2, 10);
  return `scan_${Date.now()}_${rand}`;
}

async function waitForNextPaint(): Promise<void> {
  if (
    typeof window === "undefined" ||
    typeof window.requestAnimationFrame !== "function"
  ) {
    return;
  }
  await new Promise<void>((resolve) => {
    window.requestAnimationFrame(() => {
      window.requestAnimationFrame(() => resolve());
    });
  });
}

async function decodeQrFromVideo(
  video: HTMLVideoElement,
  canvasRef: { current: HTMLCanvasElement | null },
): Promise<string | null> {
  if (video.readyState < 2 || video.videoWidth <= 0 || video.videoHeight <= 0) {
    return null;
  }

  const DetectorCtor = (
    window as Window & { BarcodeDetector?: BarcodeDetectorCtor }
  ).BarcodeDetector;

  if (DetectorCtor) {
    try {
      const detector = new DetectorCtor({ formats: ["qr_code"] });
      const detected = await detector.detect(video);
      return detected[0]?.rawValue?.trim() || null;
    } catch {
      // Fall through to <canvas> + jsQR if BarcodeDetector lacks qr_code support or throws.
    }
  }

  // Fallback for browsers without BarcodeDetector (notably iPhone Safari) via reused <canvas> + jsQR.
  const longestEdge = Math.max(video.videoWidth, video.videoHeight);
  const scale = longestEdge > MAX_DECODE_EDGE_PX ? MAX_DECODE_EDGE_PX / longestEdge : 1;
  const width = Math.max(1, Math.round(video.videoWidth * scale));
  const height = Math.max(1, Math.round(video.videoHeight * scale));

  const canvas = canvasRef.current ?? document.createElement("canvas");
  canvasRef.current = canvas;
  if (canvas.width !== width) {
    canvas.width = width;
  }
  if (canvas.height !== height) {
    canvas.height = height;
  }
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  if (!ctx) {
    throw new Error("CANVAS_CONTEXT_UNAVAILABLE");
  }
  ctx.drawImage(video, 0, 0, width, height);
  const imageData = ctx.getImageData(0, 0, width, height);
  const decoded = jsQR(imageData.data, imageData.width, imageData.height, {
    inversionAttempts: "attemptBoth",
  });
  return decoded?.data?.trim() || null;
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
            ? formatAttendanceForbiddenMessage(eventErr, "event")
            : "Bạn không có quyền soát vé hiện hành cho sự kiện được yêu cầu. Vui lòng chọn lại sự kiện được giao.";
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
            message:
              "Vui lòng đăng nhập bằng tài khoản Người soát vé (Checker) để tiếp tục.",
          },
          directEventForbidden: null,
          selectedEventId: "",
        };
      }
      if (error.status === 403) {
        return {
          loader: {
            status: "forbidden",
            message: formatAttendanceForbiddenMessage(error, "events"),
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
  const uniEvent = useOptionalUniEvent();
  const canMutate = !uniEvent || uniEvent.sessionAuthority === "verified";
  const reportUnauthorizedRef = useRef(uniEvent?.reportUnauthorized);
  useEffect(() => {
    reportUnauthorizedRef.current = uniEvent?.reportUnauthorized;
  }, [uniEvent]);

  const [loader, setLoader] = useState<LoaderState>({ status: "loading" });
  const [reloadNonce, setReloadNonce] = useState<number>(0);
  const [directEventForbidden, setDirectEventForbidden] = useState<string | null>(
    null,
  );
  const [selectedEventId, setSelectedEventId] = useState<string>("");
  const [operation, setOperation] = useState<AttendanceOperation>("CHECK_IN");
  const [manualQr, setManualQr] = useState<string>("");
  const [detecting, setDetecting] = useState<boolean>(false);
  const [submitting, setSubmitting] = useState<boolean>(false);
  const [cameraActive, setCameraActive] = useState<boolean>(false);
  const [cameraError, setCameraError] = useState<string | null>(null);
  const [latestScan, setLatestScan] = useState<MeasuredScanEntry | null>(null);
  const [evidenceLog, setEvidenceLog] = useState<ScanEvidenceRecord[]>([]);
  const [pendingReconcile, setPendingReconcile] =
    useState<PendingReconcileState | null>(null);
  const [reconcileResult, setReconcileResult] =
    useState<ReconcileResultDto | null>(null);
  const [reconciling, setReconciling] = useState<boolean>(false);
  const [authorityError, setAuthorityError] = useState<string | null>(null);
  const [authorityRequiresSignIn, setAuthorityRequiresSignIn] =
    useState<boolean>(false);
  const [exportStatus, setExportStatus] = useState<string | null>(null);

  const videoRef = useRef<HTMLVideoElement | null>(null);
  const decodeCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const submittingRef = useRef<boolean>(false);
  const cameraActiveRef = useRef<boolean>(false);
  const cameraEpochRef = useRef<number>(0);

  const isBusy = detecting || submitting;

  useEffect(() => {
    cameraActiveRef.current = cameraActive;
    cameraEpochRef.current += 1;
  }, [cameraActive]);

  useEffect(() => {
    const controller = new AbortController();
    async function run() {
      const outcome = await loadInitialScannerData(
        initialEventId,
        controller.signal,
      );
      if (controller.signal.aborted) return;
      if (outcome.loader.status === "unauthenticated") {
        reportUnauthorizedRef.current?.();
      }
      setLoader(outcome.loader);
      setDirectEventForbidden(outcome.directEventForbidden);
      setSelectedEventId(outcome.selectedEventId);
    }
    void run();
    return () => controller.abort();
  }, [initialEventId, reloadNonce]);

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
          if (typeof videoNode.play === "function") {
            await videoNode.play().catch(() => {});
          }
        }
      } catch (err) {
        if (!cancelled) {
          stream?.getTracks().forEach((track) => track.stop());
          const errName = err instanceof Error ? err.name : "";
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
      if (
        !canMutate ||
        !selectedEventId ||
        !qrPayload ||
        submittingRef.current ||
        pendingReconcile
      ) {
        return;
      }

      const scanId = createScanId();
      const t0Ms = performance.now();
      const t0Iso = new Date().toISOString();
      submittingRef.current = true;
      setSubmitting(true);
      setDirectEventForbidden(null);
      setLatestScan(null);
      setAuthorityError(null);
      setAuthorityRequiresSignIn(false);
      setReconcileResult(null);
      setExportStatus(null);

      try {
        const result = await submitTicketScan(selectedEventId, {
          operation,
          qrPayload,
          scanId,
        });

        const recordedTimeDisplayed = result.recordedAt
          ? formatVietnamIsoOffset(result.recordedAt)
          : null;

        const initialEntry: MeasuredScanEntry = {
          result,
          t0Ms,
          t1Ms: null,
          t0Iso,
          t1Iso: null,
          elapsedMsRaw: null,
          recordedTimeDisplayed,
        };
        const initialEvidence: ScanEvidenceRecord = {
          scanId: result.scanId,
          serverTraceId: result.serverTraceId,
          eventId: result.eventId,
          ticketId: result.ticketId,
          operation: result.operation,
          displayedOperation: operationLabels[result.operation],
          outcome: result.outcome,
          displayedOutcome: outcomeLabels[result.outcome],
          reason: result.reason,
          state: result.state,
          recordedAt: result.recordedAt,
          recordedTimeDisplayed,
          checkedInAt: result.checkedInAt,
          checkedOutAt: result.checkedOutAt,
          t0Ms,
          t1Ms: null,
          elapsedMsRaw: null,
          t0Iso,
          t1Iso: null,
          networkOutcome: "OK",
          errorMessage: null,
        };

        setLatestScan(initialEntry);
        setEvidenceLog((prev) =>
          [initialEvidence, ...prev].slice(0, MAX_EVIDENCE_LOG_ENTRIES),
        );

        await waitForNextPaint();
        const t1Ms = performance.now();
        const t1Iso = new Date().toISOString();
        const elapsedMsRaw = Math.max(0, t1Ms - t0Ms);

        const measuredEntry: MeasuredScanEntry = {
          ...initialEntry,
          t1Ms,
          t1Iso,
          elapsedMsRaw,
        };
        const measuredEvidence: ScanEvidenceRecord = {
          ...initialEvidence,
          t1Ms,
          t1Iso,
          elapsedMsRaw,
        };

        setLatestScan((prev) =>
          prev?.result.scanId === result.scanId ? measuredEntry : prev,
        );
        setEvidenceLog((prev) =>
          prev.map((item) =>
            item.scanId === result.scanId ? measuredEvidence : item,
          ),
        );

        if (result.outcome === "VALID") {
          void refreshSelectedEventSummary(selectedEventId);
        }
      } catch (error) {
        if (error instanceof AttendanceApiError) {
          if (error.status === 401 || error.status === 403) {
            setLatestScan(null);
            if (error.status === 401) {
              setCameraActive(false);
              setReconcileResult(null);
              reportUnauthorizedRef.current?.();
            }
            setAuthorityRequiresSignIn(error.status === 401);
            setAuthorityError(
              error.status === 403
                ? formatAttendanceForbiddenMessage(error, "scan")
                : "Phiên đăng nhập đã hết hạn. Vui lòng đăng nhập lại bằng tài khoản Người soát vé.",
            );
            return;
          }
          if (error.status >= 400 && error.status < 500) {
            setLatestScan(null);
            setAuthorityRequiresSignIn(false);
            setAuthorityError(error.message);
            return;
          }
        }

        // Network error or 5xx (TC-F07-12 / TC-F07-13 / TC-F07-14):
        // Never claim success; record the failed run in evidenceLog and require reconciliation.
        const isServerError =
          error instanceof AttendanceApiError && error.status >= 500;
        const technicalMessage = isServerError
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

        await waitForNextPaint();
        const t1Ms = performance.now();
        const t1Iso = new Date().toISOString();
        const elapsedMsRaw = Math.max(0, t1Ms - t0Ms);

        const failedEvidence: ScanEvidenceRecord = {
          scanId,
          serverTraceId: null,
          eventId: selectedEventId,
          ticketId: null,
          operation,
          displayedOperation: null,
          outcome: null,
          displayedOutcome: null,
          reason: null,
          state: null,
          recordedAt: null,
          recordedTimeDisplayed: null,
          checkedInAt: null,
          checkedOutAt: null,
          t0Ms,
          t1Ms,
          elapsedMsRaw,
          t0Iso,
          t1Iso,
          networkOutcome: isServerError ? "SERVER_ERROR" : "NETWORK_ERROR",
          errorMessage: technicalMessage,
        };
        setEvidenceLog((prev) =>
          [failedEvidence, ...prev].slice(0, MAX_EVIDENCE_LOG_ENTRIES),
        );
      } finally {
        submittingRef.current = false;
        setSubmitting(false);
      }
    },
    [
      canMutate,
      operation,
      pendingReconcile,
      refreshSelectedEventSummary,
      selectedEventId,
    ],
  );

  async function handleReadCameraFrame() {
    if (
      !canMutate ||
      !cameraActiveRef.current ||
      detecting ||
      submittingRef.current ||
      pendingReconcile
    ) {
      return;
    }
    if (!videoRef.current) {
      setCameraError(
        "Chưa sẵn sàng đọc khung hình từ camera. Vui lòng thử lại hoặc nhập mã QR bên dưới.",
      );
      return;
    }

    const decodeEpoch = cameraEpochRef.current;
    setDetecting(true);
    setCameraError(null);
    let detectedValue: string | null = null;
    try {
      detectedValue = await decodeQrFromVideo(videoRef.current, decodeCanvasRef);
      if (!cameraActiveRef.current || cameraEpochRef.current !== decodeEpoch) {
        return;
      }
      if (!detectedValue) {
        setCameraError(
          "Chưa nhận diện được mã QR trong khung hình. Đưa mã vào giữa khung và thử lại.",
        );
      }
    } catch {
      if (cameraActiveRef.current && cameraEpochRef.current === decodeEpoch) {
        setCameraError(
          "Không đọc được khung hình từ camera. Thử lại hoặc nhập mã QR bên dưới.",
        );
      }
    } finally {
      setDetecting(false);
    }

    if (
      detectedValue &&
      cameraActiveRef.current &&
      cameraEpochRef.current === decodeEpoch
    ) {
      await performScan(detectedValue);
    }
  }

  async function handleReconcilePending() {
    if (!pendingReconcile || reconciling) return;
    setReconciling(true);
    setAuthorityError(null);
    setAuthorityRequiresSignIn(false);
    try {
      const status = await reconcileTicketScan(
        pendingReconcile.eventId,
        pendingReconcile.qrPayload,
      );
      setReconcileResult(status);
      setPendingReconcile(null);
      void refreshSelectedEventSummary(pendingReconcile.eventId);
    } catch (error) {
      if (error instanceof AttendanceApiError) {
        if (error.status === 401) {
          setCameraActive(false);
          reportUnauthorizedRef.current?.();
          setAuthorityRequiresSignIn(true);
          setAuthorityError(
            "Phiên đăng nhập đã hết hạn. Vui lòng đăng nhập lại bằng tài khoản Người soát vé rồi đối soát lại.",
          );
          return;
        }
        if (error.status === 403) {
          setPendingReconcile(null);
          setAuthorityRequiresSignIn(false);
          setAuthorityError(formatAttendanceForbiddenMessage(error, "reconcile"));
          return;
        }
        setAuthorityError(formatAttendanceForbiddenMessage(error, "reconcile"));
        return;
      }
      setAuthorityError(
        "Chưa thể đối soát trạng thái từ máy chủ. Vui lòng kiểm tra kết nối mạng và thử lại.",
      );
    } finally {
      setReconciling(false);
    }
  }

  async function handleCopyEvidenceJson() {
    if (evidenceLog.length === 0) return;
    if (!navigator.clipboard?.writeText) {
      setExportStatus(
        "Trình duyệt không hỗ trợ sao chép clipboard. Hãy dùng nút 'Tải file JSON (NFR-01)'.",
      );
      return;
    }
    const chronological = [...evidenceLog].reverse();
    try {
      await navigator.clipboard.writeText(JSON.stringify(chronological, null, 2));
      setExportStatus(
        `Đã sao chép bằng chứng JSON cho đủ ${chronological.length} lượt quét.`,
      );
    } catch {
      setExportStatus(
        "Trình duyệt chặn ghi clipboard. Hãy dùng nút 'Tải file JSON (NFR-01)'.",
      );
    }
  }

  function handleDownloadEvidenceJson() {
    if (evidenceLog.length === 0) return;
    const chronological = [...evidenceLog].reverse();
    const blob = new Blob([JSON.stringify(chronological, null, 2)], {
      type: "application/json",
    });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = `f07-nfr01-evidence-${new Date().toISOString().replace(/[:.]/g, "-")}.json`;
    document.body.appendChild(anchor);
    anchor.click();
    anchor.remove();
    // Defer revocation so iOS Safari finishes reading the Blob URL asynchronously.
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    setExportStatus(
      `Đã tải file bằng chứng JSON gồm ${chronological.length} lượt quét.`,
    );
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

  if (
    loader.status === "unauthenticated" ||
    loader.status === "forbidden" ||
    loader.status === "error"
  ) {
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
          {loader.status === "error" && (
            <div className="actions">
              <button
                type="button"
                onClick={() => {
                  setLoader({ status: "loading" });
                  setReloadNonce((prev) => prev + 1);
                }}
              >
                Thử lại
              </button>
            </div>
          )}
        </div>
      </section>
    );
  }

  const assignedEvents = loader.events;
  const activeEvent =
    assignedEvents.find((item) => item.id === selectedEventId) ?? null;
  const visibleRecentScans = evidenceLog.slice(0, MAX_VISIBLE_RECENT_SCANS);

  return (
    <section className="ue-scanner-shell" data-screen="SC-F07-01">
      <PageHeader
        eyebrow="Người soát vé"
        title="Soát vé QR"
        description="Quét check-in hoặc check-out trực tiếp bằng camera trình duyệt hoặc nhập mã vé đã ký."
      />

      {directEventForbidden && (
        <div
          className="ue-alert ue-alert-error"
          role="alert"
          data-testid="unassigned-event-alert"
        >
          <div className="ue-alert-body stack compact">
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
        </div>
      )}

      {assignedEvents.length === 0 ? (
        <div className="panel empty-state">
          <h2>Chưa có sự kiện được giao</h2>
          <p>
            Bạn chưa được gán vai trò Người soát vé cho sự kiện nào đang hoạt
            động.
          </p>
        </div>
      ) : (
        <div className="ue-scanner-panel">
          <div className="form-grid">
            <div className="field-group">
              <label htmlFor="f07-scanner-event">Sự kiện được giao</label>
              <select
                id="f07-scanner-event"
                value={selectedEventId}
                disabled={isBusy || Boolean(pendingReconcile)}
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

            <div className="field-group">
              <label htmlFor="f07-scanner-operation">Thao tác quét</label>
              <select
                id="f07-scanner-operation"
                value={operation}
                disabled={isBusy || Boolean(pendingReconcile)}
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
            <div
              className="ue-scanner-stats"
              aria-label="Thống kê điểm danh sự kiện"
            >
              <div className="metric ue-scanner-stat">
                <span>Vé đã phát hành</span>
                <strong>{activeEvent.counts.issuedTickets}</strong>
              </div>
              <div className="metric ue-scanner-stat is-emerald">
                <span>Đã check-in</span>
                <strong>{activeEvent.counts.checkedInTickets}</strong>
              </div>
              <div className="metric ue-scanner-stat is-teal">
                <span>Đã check-out</span>
                <strong>{activeEvent.counts.checkedOutTickets}</strong>
              </div>
            </div>
          )}

          <div className="ue-scanner-actions">
            <button
              type="button"
              className={cameraActive ? "secondary" : undefined}
              disabled={
                cameraActive
                  ? false
                  : !canMutate || isBusy || Boolean(pendingReconcile)
              }
              onClick={() => {
                setCameraError(null);
                setCameraActive((prev) => !prev);
              }}
            >
              {cameraActive ? (
                <>
                  <CameraOff size={16} aria-hidden="true" />
                  Tắt camera
                </>
              ) : (
                <>
                  <Camera size={16} aria-hidden="true" />
                  Mở camera
                </>
              )}
            </button>
            {cameraActive && (
              <button
                type="button"
                disabled={!canMutate || isBusy || Boolean(pendingReconcile)}
                onClick={() => void handleReadCameraFrame()}
              >
                <ScanLine size={16} aria-hidden="true" />
                {detecting
                  ? "Đang đọc QR…"
                  : submitting
                    ? "Đang xác thực…"
                    : "Đọc QR từ camera"}
              </button>
            )}
          </div>

          <div
            className={`ue-scanner-viewport ${cameraActive ? "" : "is-idle"}`}
          >
            <video
              ref={videoRef}
              hidden={!cameraActive}
              autoPlay
              muted
              playsInline
              aria-label="Khung hình camera quét mã QR"
            />
            <div className="ue-scanner-reticle" aria-hidden="true" />
            {!cameraActive && (
              <span className="ue-scanner-idle-pill">
                <CameraOff size={14} aria-hidden="true" />
                Camera đang tắt
              </span>
            )}
          </div>

          {cameraError && (
            <div
              className="ue-alert ue-alert-error"
              role="alert"
              data-testid="camera-error"
            >
              <div className="ue-alert-body">
                <p>{cameraError}</p>
              </div>
            </div>
          )}

          {authorityError && (
            <div
              className="ue-alert ue-alert-error"
              role="alert"
              data-testid="authority-error"
            >
              <div className="ue-alert-body stack compact">
                <p>{authorityError}</p>
                {authorityRequiresSignIn && (
                  <p>
                    <Link
                      href={authHref(
                        "/login",
                        selectedEventId
                          ? `/scanner?eventId=${encodeURIComponent(selectedEventId)}`
                          : "/scanner",
                      )}
                    >
                      Đi tới trang đăng nhập
                    </Link>
                  </p>
                )}
              </div>
            </div>
          )}

          {pendingReconcile && (
            <div
              className="ue-alert ue-alert-error"
              role="alert"
              data-testid="reconcile-banner"
            >
              <div className="ue-alert-body stack">
                <p>
                  <strong>{pendingReconcile.errorMessage}</strong>
                </p>
                <p>
                  Để tránh quét trùng khi mạng gián đoạn, vui lòng kiểm tra
                  trạng thái lưu trên máy chủ trước khi quét tiếp (Mã lượt quét:{" "}
                  <code>{pendingReconcile.scanId}</code>).
                </p>
                <div className="actions">
                  <button
                    type="button"
                    disabled={reconciling}
                    onClick={() => void handleReconcilePending()}
                  >
                    <RefreshCw size={15} aria-hidden="true" />
                    {reconciling
                      ? "Đang kiểm tra trạng thái…"
                      : "Kiểm tra trạng thái từ máy chủ"}
                  </button>
                </div>
              </div>
            </div>
          )}

          {reconcileResult && (
            <div
              className="ue-alert ue-alert-info"
              role="status"
              data-testid="reconcile-result"
            >
              <div className="ue-alert-body stack compact">
                <strong>Kết quả đối soát từ máy chủ (chỉ đọc)</strong>
                {!reconcileResult.validSignature ||
                !reconcileResult.belongsToEvent ? (
                  <p>
                    Vé không hợp lệ hoặc không thuộc sự kiện này. Bạn có thể
                    tiếp tục quét mã khác.
                  </p>
                ) : (
                  <>
                    <p>
                      Vé <code>{reconcileResult.ticketId}</code> · Trạng thái
                      hiện hành:{" "}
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
                          {formatVietnamTimestamp(reconcileResult.checkedInAt)}{" "}
                          (GMT+7)
                        </time>
                      </p>
                    )}
                    {reconcileResult.checkedOutAt && (
                      <p>
                        Check-out:{" "}
                        <time dateTime={reconcileResult.checkedOutAt}>
                          {formatVietnamTimestamp(reconcileResult.checkedOutAt)}{" "}
                          (GMT+7)
                        </time>
                      </p>
                    )}
                  </>
                )}
              </div>
            </div>
          )}

          {latestScan && (
            <div
              className={`ue-scan-result ${
                latestScan.result.outcome === "VALID"
                  ? "is-valid"
                  : latestScan.result.outcome === "INVALID"
                    ? "is-invalid"
                    : "is-used"
              }`}
              role="status"
              data-testid="scan-result-banner"
              data-operation={latestScan.result.operation}
              data-outcome={latestScan.result.outcome}
              data-scan-id={latestScan.result.scanId}
              data-server-trace-id={latestScan.result.serverTraceId}
              data-recorded-at={latestScan.result.recordedAt ?? ""}
              data-recorded-time-displayed={
                latestScan.recordedTimeDisplayed ?? ""
              }
              data-t0-ms={String(latestScan.t0Ms)}
              data-t1-ms={
                latestScan.t1Ms !== null ? String(latestScan.t1Ms) : ""
              }
              data-elapsed-ms-raw={
                latestScan.elapsedMsRaw !== null
                  ? String(latestScan.elapsedMsRaw)
                  : ""
              }
            >
              <span className="ue-scan-result-icon" aria-hidden="true">
                {latestScan.result.outcome === "VALID" ? (
                  <CheckCircle2 size={24} />
                ) : latestScan.result.outcome === "INVALID" ? (
                  <XCircle size={24} />
                ) : (
                  <AlertTriangle size={24} />
                )}
              </span>
              <div className="ue-scan-result-body">
                <strong>
                  {outcomeLabels[latestScan.result.outcome]} ·{" "}
                  {operationLabels[latestScan.result.operation]}
                </strong>
                <p>{scanReasonMessages[latestScan.result.reason]}</p>
                {latestScan.result.recordedAt && (
                  <p>
                    Thời điểm ghi nhận:{" "}
                    <time dateTime={latestScan.result.recordedAt}>
                      {formatVietnamTimestamp(latestScan.result.recordedAt)}{" "}
                      (GMT+7)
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
                  {latestScan.elapsedMsRaw !== null &&
                    latestScan.t1Ms !== null && (
                      <>
                        {" "}
                        · Độ trễ hiển thị:{" "}
                        <strong>{latestScan.elapsedMsRaw.toFixed(2)} ms</strong>{" "}
                        (t0=<code>{latestScan.t0Ms.toFixed(2)}</code>, t1=
                        <code>{latestScan.t1Ms.toFixed(2)}</code>)
                      </>
                    )}
                </small>
              </div>
            </div>
          )}

          <form
            className="ue-scanner-manual-row"
            onSubmit={(event) => {
              event.preventDefault();
              void performScan(manualQr);
            }}
          >
            <div className="field-group">
              <label htmlFor="f07-manual-qr">
                Nhập mã QR vé đã ký (dự phòng khi không dùng camera)
              </label>
              <input
                id="f07-manual-qr"
                type="text"
                value={manualQr}
                disabled={!canMutate || isBusy || Boolean(pendingReconcile)}
                onChange={(e) => setManualQr(e.target.value)}
                placeholder="UE1.<ticketId>.<eventId>.<signature>"
                autoComplete="off"
                required
              />
            </div>
            <button
              type="submit"
              disabled={
                !canMutate ||
                isBusy ||
                Boolean(pendingReconcile) ||
                !manualQr.trim()
              }
            >
              <QrCode size={16} aria-hidden="true" />
              {submitting ? "Đang xác thực…" : "Xác thực mã QR"}
            </button>
          </form>

          {evidenceLog.length > 0 && (
            <div className="stack">
              <div className="ue-subhead-row">
                <h2 className="ue-subhead-title">
                  Lịch sử quét gần đây ({visibleRecentScans.length}/
                  {evidenceLog.length} lượt đã ghi)
                </h2>
                <div className="actions">
                  <button
                    type="button"
                    className="secondary"
                    onClick={() => void handleCopyEvidenceJson()}
                  >
                    <Copy size={14} aria-hidden="true" />
                    Sao chép bằng chứng JSON (NFR-01)
                  </button>
                  <button
                    type="button"
                    className="secondary"
                    onClick={handleDownloadEvidenceJson}
                  >
                    <Download size={14} aria-hidden="true" />
                    Tải file JSON (NFR-01)
                  </button>
                </div>
              </div>
              {exportStatus && (
                <small role="status" data-testid="export-status">
                  {exportStatus}
                </small>
              )}
              <div
                className="table-wrap"
                tabIndex={0}
                role="group"
                aria-label="Bảng lịch sử quét gần đây"
              >
                <table className="data-table">
                  <thead>
                    <tr>
                      <th>Mã quét / Trace</th>
                      <th>Thao tác</th>
                      <th>Kết quả</th>
                      <th>Thời điểm (GMT+7)</th>
                      <th>t0 / t1 / Độ trễ (ms)</th>
                    </tr>
                  </thead>
                  <tbody>
                    {visibleRecentScans.map((entry) => (
                      <tr key={entry.scanId}>
                        <td>
                          <code>{entry.scanId}</code>
                          <br />
                          <small>
                            <code>
                              {entry.serverTraceId ?? entry.networkOutcome}
                            </code>
                          </small>
                        </td>
                        <td>{operationLabels[entry.operation]}</td>
                        <td>
                          {entry.outcome ? (
                            <span
                              className={
                                entry.outcome === "VALID"
                                  ? "badge success"
                                  : entry.outcome === "INVALID"
                                    ? "badge error"
                                    : "badge waiting"
                              }
                            >
                              {outcomeLabels[entry.outcome]}
                            </span>
                          ) : (
                            <span className="badge error">
                              {entry.networkOutcome === "SERVER_ERROR"
                                ? "Lỗi 5xx"
                                : "Lỗi mạng"}
                            </span>
                          )}
                        </td>
                        <td>
                          {entry.recordedAt
                            ? formatVietnamTimestamp(entry.recordedAt)
                            : "—"}
                        </td>
                        <td>
                          {entry.elapsedMsRaw !== null &&
                          entry.t1Ms !== null ? (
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
