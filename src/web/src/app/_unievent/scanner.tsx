"use client";

import { useEffect, useRef, useState } from "react";
import {
  AlertTriangle,
  Camera,
  CameraOff,
  CheckCircle2,
  FlaskConical,
  QrCode,
  RefreshCw,
  ScanLine,
  XCircle,
} from "lucide-react";
import { AlertBanner, EmptyState, PageHeader } from "../../components/ui";
import { formatTimestamp, hasRole } from "./fixtures";
import type { Fixtures, Session } from "./fixtures";
import { useUniEvent } from "./shell";

type Mode = "checkIn" | "checkOut";
type Result = {
  kind: "valid" | "used" | "invalid";
  message: string;
  at?: string;
};
type Detector = new (options: { formats: string[] }) => {
  detect: (source: HTMLVideoElement) => Promise<{ rawValue: string }[]>;
};
const modeLabel = { checkIn: "Check-in", checkOut: "Check-out" };

function validate(data: Fixtures, eventId: string, code: string) {
  return data.sales.tickets.find(
    (ticket) =>
      ticket.qr === code &&
      data.sales.reservations.some(
        (order) => order.id === ticket.reservationId && order.eventId === eventId,
      ),
  );
}

export function Scanner({
  fixtures,
  session,
  initialEventId,
}: {
  fixtures: Fixtures;
  session: Session;
  initialEventId?: string;
}) {
  const events = fixtures.events.filter(
    (event) =>
      hasRole(session, "CHECKER", event.id) &&
      event.checkerIds.includes(session.id),
  );
  const initialMatchesAssigned = Boolean(
    initialEventId && events.some((event) => event.id === initialEventId),
  );
  const [chosen, setChosen] = useState(
    initialMatchesAssigned && initialEventId ? initialEventId : "",
  );
  const [dismissedUnassignedFor, setDismissedUnassignedFor] = useState<
    string | null
  >(null);
  const unassignedInitialEvent = Boolean(
    initialEventId &&
      !initialMatchesAssigned &&
      dismissedUnassignedFor !== initialEventId,
  );
  const eventId = events.some((event) => event.id === chosen)
    ? chosen
    : initialMatchesAssigned && initialEventId
      ? initialEventId
      : events[0]?.id;
  const [mode, setMode] = useState<Mode>("checkIn");
  const [code, setCode] = useState("");
  const [result, setResult] = useState<Result | null>(null);
  const [unknown, setUnknown] = useState<string | null>(null);
  const [loseResponse, setLoseResponse] = useState(false);
  const [busy, setBusy] = useState(false);
  const [camera, setCamera] = useState(false);
  const [cameraError, setCameraError] = useState("");
  const video = useRef<HTMLVideoElement>(null);
  const { update } = useUniEvent();

  const eventTickets = eventId
    ? fixtures.sales.tickets.filter((t) =>
        fixtures.sales.reservations.some(
          (r) => r.id === t.reservationId && r.eventId === eventId,
        ),
      )
    : [];
  const checkedInCount = eventTickets.filter((t) => Boolean(t.checkIn)).length;
  const checkedOutCount = eventTickets.filter((t) => Boolean(t.checkOut)).length;

  useEffect(() => {
    if (!camera) return;
    let cancelled = false;
    let stream: MediaStream | undefined;
    const node = video.current;
    async function open() {
      try {
        if (!navigator.mediaDevices?.getUserMedia)
          throw new Error("Camera unavailable");
        stream = await navigator.mediaDevices.getUserMedia({
          video: { facingMode: { ideal: "environment" } },
          audio: false,
        });
        if (cancelled) {
          stream.getTracks().forEach((track) => track.stop());
          return;
        }
        if (node) node.srcObject = stream;
      } catch {
        if (!cancelled) {
          stream?.getTracks().forEach((track) => track.stop());
          setCameraError(
            "Không mở được camera. Kiểm tra quyền camera hoặc dùng mã quét mẫu.",
          );
          setCamera(false);
        }
      }
    }
    void open();
    return () => {
      cancelled = true;
      stream?.getTracks().forEach((track) => track.stop());
      if (node) node.srcObject = null;
    };
  }, [camera]);

  function scan(value: string) {
    if (!eventId || !value || unknown || unassignedInitialEvent) return;
    let outcome: Result = {
      kind: "invalid",
      message: "QR không hợp lệ hoặc vé thuộc sự kiện khác.",
    };
    const stored = validate(fixtures, eventId, value);
    if (stored) {
      const at = stored[mode];
      if (at)
        outcome = {
          kind: "used",
          at,
          message: modeLabel[mode] + " đã được ghi nhận.",
        };
      else if (mode === "checkOut" && !stored.checkIn) {
        outcome = { kind: "invalid", message: "Vé chưa check-in." };
      } else {
        const writtenAt = new Date().toISOString();
        const error = update(null, eventId, (data) => {
          const assigned = data.events
            .find((event) => event.id === eventId)
            ?.checkerIds.includes(session.id);
          if (!assigned || !hasRole(session, "CHECKER", eventId))
            throw new Error("Bạn không còn quyền soát vé cho sự kiện này.");
          const ticket = validate(data, eventId, value);
          if (
            !ticket ||
            ticket[mode] ||
            (mode === "checkOut" && !ticket.checkIn)
          )
            throw new Error("Trạng thái vé vừa thay đổi. Hãy kiểm tra lại.");
          ticket[mode] = writtenAt;
        });
        outcome = error
          ? { kind: "invalid", message: error }
          : {
              kind: "valid",
              at: writtenAt,
              message: "Đã ghi nhận " + modeLabel[mode].toLowerCase() + ".",
            };
      }
    }
    if (loseResponse) {
      setLoseResponse(false);
      setResult(null);
      setUnknown(value);
    } else setResult(outcome);
  }

  async function scanCamera() {
    if (busy || unknown) return;
    const BarcodeDetector = (window as Window & { BarcodeDetector?: Detector })
      .BarcodeDetector;
    if (!BarcodeDetector || !video.current) {
      setCameraError(
        "Trình duyệt chưa có bộ đọc QR qua camera. Dùng mã quét mẫu để rà luồng.",
      );
      return;
    }
    setBusy(true);
    try {
      const detector = new BarcodeDetector({ formats: ["qr_code"] });
      const [detected] = await detector.detect(video.current);
      if (detected) {
        setCameraError("");
        scan(detected.rawValue);
      } else
        setCameraError("Chưa đọc được QR. Đưa mã vào giữa khung và thử lại.");
    } catch {
      setCameraError(
        "Không đọc được ảnh từ camera. Thử lại hoặc dùng mã quét mẫu.",
      );
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="ue-scanner-shell" data-screen="SC-F07-01">
      <PageHeader
        eyebrow="Người soát vé · Dữ liệu mẫu"
        title="Soát vé QR"
        description="Quét check-in hoặc check-out nhanh trên trình duyệt di động bằng camera hoặc mã mẫu."
        actions={
          <span className="ue-mode-pill">
            <FlaskConical size={13} aria-hidden="true" />
            Mô phỏng soát vé
          </span>
        }
      />

      {unassignedInitialEvent && (
        <div
          className="ue-alert ue-alert-error"
          role="alert"
          data-testid="fixture-unassigned-event-alert"
        >
          <div className="ue-alert-body stack compact">
            <p>
              Bạn không có quyền soát vé cho sự kiện được chỉ định (
              <code>{initialEventId}</code>). Vui lòng xác nhận chuyển sang sự
              kiện được giao trước khi quét.
            </p>
            {events.length > 0 && (
              <div>
                <button
                  type="button"
                  className="secondary"
                  onClick={() =>
                    setDismissedUnassignedFor(initialEventId ?? null)
                  }
                >
                  Chuyển sang sự kiện được giao
                </button>
              </div>
            )}
          </div>
        </div>
      )}

      {!eventId ? (
        <EmptyState
          title="Chưa có sự kiện được giao"
          description="Bạn chưa được gán quyền Người soát vé cho sự kiện nào."
        />
      ) : (
        <div className="ue-scanner-panel">
          <div className="form-grid">
            <div className="field-group">
              <label htmlFor="scanner-event">Sự kiện được giao</label>
              <select
                id="scanner-event"
                value={eventId}
                disabled={busy || Boolean(unknown)}
                onChange={(event) => {
                  setChosen(event.target.value);
                  setDismissedUnassignedFor(initialEventId ?? null);
                  setResult(null);
                }}
              >
                {events.map((event) => (
                  <option value={event.id} key={event.id}>
                    {event.title}
                  </option>
                ))}
              </select>
            </div>
            <div className="field-group">
              <label htmlFor="scanner-mode">Thao tác</label>
              <select
                id="scanner-mode"
                value={mode}
                disabled={busy || Boolean(unknown)}
                onChange={(event) => {
                  setMode(event.target.value as Mode);
                  setResult(null);
                }}
              >
                <option value="checkIn">Check-in</option>
                <option value="checkOut">Check-out</option>
              </select>
            </div>
          </div>

          <div
            className="ue-scanner-stats"
            aria-label="Thống kê điểm danh mẫu"
          >
            <div className="ue-scanner-stat">
              <span>Vé phát hành</span>
              <strong>{eventTickets.length}</strong>
            </div>
            <div className="ue-scanner-stat is-emerald">
              <span>Đã check-in</span>
              <strong>{checkedInCount}</strong>
            </div>
            <div className="ue-scanner-stat is-teal">
              <span>Đã check-out</span>
              <strong>{checkedOutCount}</strong>
            </div>
          </div>

          <div className="ue-scanner-actions">
            <button
              type="button"
              className={camera ? "secondary" : undefined}
              disabled={
                camera
                  ? false
                  : busy || Boolean(unknown) || unassignedInitialEvent
              }
              onClick={() => {
                setCameraError("");
                setCamera(!camera);
              }}
            >
              {camera ? (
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
            {camera && (
              <button
                type="button"
                disabled={busy || Boolean(unknown) || unassignedInitialEvent}
                onClick={() => void scanCamera()}
              >
                <ScanLine size={16} aria-hidden="true" />
                {busy ? "Đang đọc QR…" : "Đọc QR từ camera"}
              </button>
            )}
          </div>

          <div className={`ue-scanner-viewport ${camera ? "" : "is-idle"}`}>
            <video
              ref={video}
              hidden={!camera}
              autoPlay
              muted
              playsInline
              aria-label="Hình ảnh camera quét QR"
            />
            <div className="ue-scanner-reticle" aria-hidden="true" />
            {!camera && (
              <span className="ue-scanner-idle-pill">
                <CameraOff size={14} aria-hidden="true" />
                Khung camera đang tắt
              </span>
            )}
          </div>

          {cameraError && <AlertBanner kind="error">{cameraError}</AlertBanner>}

          {unknown && (
            <AlertBanner kind="error">
              <div className="stack compact">
                <p>
                  Chưa nhận được phản hồi cho lượt quét. Kiểm tra lại trước khi
                  quét tiếp.
                </p>
                <button
                  type="button"
                  className="secondary"
                  onClick={() => {
                    const ticket = validate(fixtures, eventId, unknown);
                    const at = ticket?.[mode];
                    setResult(
                      at
                        ? {
                            kind: "used",
                            at,
                            message:
                              "Đã kiểm tra lại. Thao tác đã được ghi nhận.",
                          }
                        : {
                            kind: "invalid",
                            message:
                              "Đã kiểm tra lại. Chưa có bản ghi cho thao tác này.",
                          },
                    );
                    setUnknown(null);
                  }}
                >
                  <RefreshCw size={15} aria-hidden="true" />
                  Kiểm tra trạng thái lượt quét
                </button>
              </div>
            </AlertBanner>
          )}

          {result && (
            <div
              className={`ue-scan-result ${
                result.kind === "valid"
                  ? "is-valid"
                  : result.kind === "used"
                    ? "is-used"
                    : "is-invalid"
              }`}
              role="status"
            >
              <span className="ue-scan-result-icon" aria-hidden="true">
                {result.kind === "valid" ? (
                  <CheckCircle2 size={24} />
                ) : result.kind === "used" ? (
                  <AlertTriangle size={24} />
                ) : (
                  <XCircle size={24} />
                )}
              </span>
              <div className="ue-scan-result-body">
                <strong>
                  {result.kind === "valid"
                    ? "Hợp lệ"
                    : result.kind === "used"
                      ? "Đã dùng"
                      : "Không hợp lệ"}{" "}
                  · {modeLabel[mode]}
                </strong>
                <p>
                  {result.message}
                  {result.at && (
                    <>
                      {" "}
                      <time dateTime={result.at}>
                        {formatTimestamp(result.at)} (GMT+7)
                      </time>
                    </>
                  )}
                </p>
              </div>
            </div>
          )}

          <form
            className="ue-scanner-manual-row"
            onSubmit={(event) => {
              event.preventDefault();
              if (!busy) scan(code.trim());
            }}
          >
            <div className="field-group">
              <label htmlFor="fixture-manual-qr">Mã quét mẫu</label>
              <input
                id="fixture-manual-qr"
                value={code}
                onChange={(event) => setCode(event.target.value)}
                placeholder="UE-DEMO-101"
                required
              />
            </div>
            <button
              type="submit"
              disabled={
                busy ||
                Boolean(unknown) ||
                unassignedInitialEvent ||
                !code.trim()
              }
            >
              <QrCode size={16} aria-hidden="true" />
              Quét vé mẫu
            </button>
          </form>

          <details className="panel demo-tools">
            <summary>Vé và tình huống mẫu</summary>
            <p className="muted-meta">
              <code>UE-DEMO-101</code> chưa check-in, <code>UE-DEMO-102</code>{" "}
              thuộc sự kiện khác, <code>UE-DEMO-103</code> đã check-in và{" "}
              <code>UE-DEMO-104</code> đã check-out.
            </p>
            <label className="check-option">
              <input
                type="checkbox"
                checked={loseResponse}
                disabled={Boolean(unknown) || busy}
                onChange={(event) => setLoseResponse(event.target.checked)}
              />
              <span>Mô phỏng mất phản hồi ở lượt quét tiếp theo</span>
            </label>
          </details>
        </div>
      )}
    </section>
  );
}
