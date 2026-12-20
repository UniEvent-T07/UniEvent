"use client";

import { useEffect, useState } from "react";
import type { Session } from "./fixtures";
import { Confirm } from "./ui";

export function DemoControls({ session }: { session: Session }) {
  const [runId, setRunId] = useState(session.demoRun ?? "");
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const isAdmin = session.roles.some((r) => r.role === "ADMINISTRATOR");

  useEffect(() => {
    if (!session.demo) return;
    const controller = new AbortController();
    const check = async () => {
      try {
        const result = await fetch("/api/demo/status", { cache: "no-store", signal: controller.signal });
        if (!result.ok) throw new Error();
        const data: { runId: string } = await result.json();
        if (controller.signal.aborted) return;
        if (runId && data.runId !== runId) {
          // Also remount pages with old event/order/QR IDs. They must never keep
          // showing a previous run as if its contents were current.
          window.location.replace("/me");
          return;
        }
        setRunId(data.runId);
        setMessage("");
      } catch { if (!controller.signal.aborted) setMessage("Chưa kiểm tra được lượt demo. Hãy tải lại trước khi thao tác."); }
    };
    void check();
    const timer = window.setInterval(() => { void check(); }, 5000);
    return () => { controller.abort(); window.clearInterval(timer); };
  }, [session.demo, runId]);

  if (!session.demo) return null;
  return <section aria-label="Phiên demo" className="feedback">
    <strong>Demo · Dữ liệu diễn tập dùng chung</strong>
    {runId && <p>Lượt hiện tại: <code>{runId.slice(0, 8)}</code></p>}
    <p>Khôi phục đưa cả nhóm sang lượt mới. Tài khoản và lịch sử các lượt trước được giữ lại.</p>
    {message && <p role="status">{message}</p>}
    {isAdmin && <button disabled={busy || !runId} onClick={() => setConfirming(true)}>
      {busy ? "Đang khôi phục…" : "Khôi phục dữ liệu demo"}
    </button>}
    {confirming && <Confirm title="Khôi phục dữ liệu demo?" label="Xác nhận khôi phục"
      onClose={() => setConfirming(false)} onConfirm={() => {
        setConfirming(false);
        setBusy(true);
        setMessage("");
        void (async () => {
          try {
            const response = await fetch("/api/demo/reset", { method: "POST", headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ expectedRunId: runId, confirm: "RESET_DEMO" }) });
            if (!response.ok) throw new Error();
            window.location.replace("/me");
          } catch {
            setMessage("Chưa xác định được kết quả khôi phục. Tải lại để kiểm tra lượt hiện tại trước khi thử lại.");
            setBusy(false);
          }
        })();
      }}>
      <p>Các thiết bị đang dùng chung dữ liệu sẽ chuyển sang lượt mới. Đơn và QR cũ không dùng cho lượt mới.</p>
    </Confirm>}
  </section>;
}
