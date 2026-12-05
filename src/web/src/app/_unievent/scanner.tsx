"use client";

import { useEffect, useRef, useState } from "react";
import { formatTimestamp, hasRole } from "./fixtures";
import type { Fixtures, Session } from "./fixtures";
import { Feedback, useUniEvent } from "./shell";

type Mode = "checkIn" | "checkOut";
type Result = { kind: "valid" | "used" | "invalid"; message: string; at?: string };
type Detector = new (options: { formats: string[] }) => {
  detect: (source: HTMLVideoElement) => Promise<{ rawValue: string }[]>;
};
const modeLabel = { checkIn: "Check-in", checkOut: "Check-out" };

function validate(data: Fixtures, eventId: string, code: string) {
  return data.sales.tickets.find((ticket) => ticket.qr === code &&
    data.sales.reservations.some((order) => order.id === ticket.reservationId && order.eventId === eventId));
}

export function Scanner({ fixtures, session }: { fixtures: Fixtures; session: Session }) {
  const events = fixtures.events.filter((event) => hasRole(session, "CHECKER", event.id) && event.checkerIds.includes(session.id));
  const [chosen, setChosen] = useState("");
  const eventId = events.some((event) => event.id === chosen) ? chosen : events[0]?.id;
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

  useEffect(() => {
    if (!camera) return;
    let cancelled = false;
    let stream: MediaStream | undefined;
    const node = video.current;
    async function open() {
      try {
        if (!navigator.mediaDevices?.getUserMedia) throw new Error("Camera unavailable");
        stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: "environment" } }, audio: false });
        if (cancelled) {
          stream.getTracks().forEach((track) => track.stop());
          return;
        }
        if (node) node.srcObject = stream;
      } catch {
        if (!cancelled) {
          stream?.getTracks().forEach((track) => track.stop());
          setCameraError("Không mở được camera. Kiểm tra quyền camera hoặc dùng mã quét mẫu.");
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
    if (!eventId || !value || unknown) return;
    let outcome: Result = { kind: "invalid", message: "QR không hợp lệ hoặc vé thuộc sự kiện khác." };
    const stored = validate(fixtures, eventId, value);
    if (stored) {
      const at = stored[mode];
      if (at) outcome = { kind: "used", at, message: modeLabel[mode] + " đã được ghi nhận." };
      else if (mode === "checkOut" && !stored.checkIn) {
        outcome = { kind: "invalid", message: "Vé chưa check-in." };
      } else {
        const writtenAt = new Date().toISOString();
        const error = update(null, eventId, (data) => {
          const assigned = data.events.find((event) => event.id === eventId)?.checkerIds.includes(session.id);
          if (!assigned || !hasRole(session, "CHECKER", eventId)) throw new Error("Bạn không còn quyền soát vé cho sự kiện này.");
          const ticket = validate(data, eventId, value);
          if (!ticket || ticket[mode] || (mode === "checkOut" && !ticket.checkIn)) throw new Error("Trạng thái vé vừa thay đổi. Hãy kiểm tra lại.");
          ticket[mode] = writtenAt;
        });
        outcome = error ? { kind: "invalid", message: error } :
          { kind: "valid", at: writtenAt, message: "Đã ghi nhận " + modeLabel[mode].toLowerCase() + "." };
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
    const BarcodeDetector = (window as Window & { BarcodeDetector?: Detector }).BarcodeDetector;
    if (!BarcodeDetector || !video.current) {
      setCameraError("Trình duyệt chưa có bộ đọc QR qua camera. Dùng mã quét mẫu để rà luồng.");
      return;
    }
    setBusy(true);
    try {
      const detector = new BarcodeDetector({ formats: ["qr_code"] });
      const [detected] = await detector.detect(video.current);
      if (detected) {
        setCameraError("");
        scan(detected.rawValue);
      } else setCameraError("Chưa đọc được QR. Đưa mã vào giữa khung và thử lại.");
    } catch {
      setCameraError("Không đọc được ảnh từ camera. Thử lại hoặc dùng mã quét mẫu.");
    } finally {
      setBusy(false);
    }
  }

  return <section className="stack" data-screen="SC-F07-01">
    <div><p className="scope-label">Người soát vé</p><h1>Soát vé</h1></div>
    {!eventId ? <Feedback>Chưa có sự kiện được giao.</Feedback> : <div className="panel stack scanner-panel">
      <div className="form-grid">
        <div className="stack compact"><label htmlFor="scanner-event">Sự kiện được giao</label>
          <select id="scanner-event" value={eventId} disabled={busy || Boolean(unknown)}
            onChange={(event) => { setChosen(event.target.value); setResult(null); }}>
            {events.map((event) => <option value={event.id} key={event.id}>{event.title}</option>)}
          </select>
        </div>
        <div className="stack compact"><label htmlFor="scanner-mode">Thao tác</label>
          <select id="scanner-mode" value={mode} disabled={busy || Boolean(unknown)}
            onChange={(event) => { setMode(event.target.value as Mode); setResult(null); }}>
            <option value="checkIn">Check-in</option><option value="checkOut">Check-out</option>
          </select>
        </div>
      </div>
      <div className="scanner-preview">
        <video ref={video} hidden={!camera} autoPlay muted playsInline aria-label="Hình ảnh camera quét QR" />
        <div className="scanner-frame" aria-hidden="true" />
        {!camera && <p>Khung camera</p>}
      </div>
      <div className="actions">
        <button type="button" className="secondary" disabled={busy || Boolean(unknown)}
          onClick={() => { setCameraError(""); setCamera(!camera); }}>{camera ? "Tắt camera" : "Mở camera"}</button>
        {camera && <button disabled={busy || Boolean(unknown)} onClick={() => void scanCamera()}>
          {busy ? "Đang đọc QR…" : "Đọc QR từ camera"}
        </button>}
      </div>
      {cameraError && <Feedback kind="error">{cameraError}</Feedback>}
      {unknown && <Feedback kind="error">
        <p>Chưa nhận được phản hồi cho lượt quét. Kiểm tra lại trước khi quét tiếp.</p>
        <button className="secondary" onClick={() => {
          const ticket = validate(fixtures, eventId, unknown);
          const at = ticket?.[mode];
          setResult(at ? { kind: "used", at, message: "Đã kiểm tra lại. Thao tác đã được ghi nhận." } :
            { kind: "invalid", message: "Đã kiểm tra lại. Chưa có bản ghi cho thao tác này." });
          setUnknown(null);
        }}>Kiểm tra trạng thái lượt quét</button>
      </Feedback>}
      {result && <Feedback kind={result.kind === "valid" ? "success" : result.kind === "invalid" ? "error" : "info"}>
        <strong>{result.kind === "valid" ? "Hợp lệ" : result.kind === "used" ? "Đã dùng" : "Không hợp lệ"} · {modeLabel[mode]}</strong>
        <p>{result.message}{result.at && <> <time dateTime={result.at}>{formatTimestamp(result.at)} (GMT+7)</time></>}</p>
      </Feedback>}
      <form className="stack" onSubmit={(event) => { event.preventDefault(); if (!busy) scan(code.trim()); }}>
        <label>Mã quét mẫu<input value={code} onChange={(event) => setCode(event.target.value)} placeholder="UE-DEMO-101" required /></label>
        <div><button disabled={busy || Boolean(unknown) || !code.trim()}>Quét vé mẫu</button></div>
      </form>
      <details className="demo-tools"><summary>Vé và tình huống mẫu</summary>
        <p>UE-DEMO-101 chưa check-in, UE-DEMO-102 thuộc sự kiện khác, UE-DEMO-103 đã check-in và UE-DEMO-104 đã check-out tại lúc tạo dữ liệu.</p>
        <label className="check-option"><input type="checkbox" checked={loseResponse} disabled={Boolean(unknown) || busy}
          onChange={(event) => setLoseResponse(event.target.checked)} /> Mô phỏng mất phản hồi ở lượt quét tiếp theo</label>
      </details>
    </div>}
  </section>;
}
