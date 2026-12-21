"use client";

import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import { Feedback } from "./shell";
import { Forbidden } from "./ui";
import { Metrics } from "./reporting";

type EventItem = { id: string; title: string };
type Snapshot = EventItem & {
  club: { name: string };
  issued: number;
  revenue: number;
  rate: number;
  at: string;
};

async function withTimeout<T>(
  signal: AbortSignal,
  timeoutMs: number,
  run: (attemptSignal: AbortSignal) => Promise<T>,
) {
  const attempt = new AbortController();
  const abortAttempt = () => attempt.abort();
  if (signal.aborted) {
    attempt.abort();
  } else {
    signal.addEventListener("abort", abortAttempt, { once: true });
  }
  const timer = window.setTimeout(abortAttempt, timeoutMs);
  try {
    return await run(attempt.signal);
  } finally {
    window.clearTimeout(timer);
    signal.removeEventListener("abort", abortAttempt);
  }
}

function useReport<T>(url: string) {
  const [data, setData] = useState<T>();
  const [failed, setFailed] = useState(false);
  const [denied, setDenied] = useState(0);
  const [revision, setRevision] = useState(0);
  const active = useRef<AbortController | null>(null);

  const deny = useCallback((status: number) => {
    active.current?.abort();
    setData(undefined);
    setDenied(status);
  }, []);

  useEffect(() => {
    if (denied) return;
    const controller = new AbortController();
    active.current = controller;
    const { signal } = controller;
    let timer: number | undefined;
    const intervalMs = 2000;
    async function refresh() {
      const started = performance.now();
      try {
        const result = await withTimeout(signal, 4000, async (attemptSignal) => {
          const response = await fetch(url, {
            cache: "no-store",
            signal: attemptSignal,
          });
          if (signal.aborted) return null;
          if ([401, 403, 404].includes(response.status)) {
            return { deniedStatus: response.status };
          }
          if (!response.ok) throw new Error();
          const next: T = await response.json();
          return { next };
        });
        if (signal.aborted || !result) return;
        if (result.deniedStatus !== undefined) return deny(result.deniedStatus);
        setData(result.next);
        setFailed(false);
      } catch {
        if (signal.aborted) return;
        setFailed(true);
      }
      // Count unsuccessful attempts toward the same interval. A timed-out
      // request has already consumed it, so the next read starts immediately.
      const remaining = Math.max(0, intervalMs - (performance.now() - started));
      if (!signal.aborted) timer = window.setTimeout(refresh, remaining);
    }
    void refresh();
    return () => {
      controller.abort();
      window.clearTimeout(timer);
    };
  }, [url, denied, deny, revision]);

  return { data, failed, denied, deny, retry: () => setRevision(value => value + 1) };
}

function AccessError({ status }: { status: number }) {
  return status === 401 ? <Feedback kind="error">Phiên đã hết hạn. <Link href="/login">Đăng nhập lại</Link></Feedback> : <Forbidden />;
}

export function LiveReportIndex() {
  const { data, failed, denied, retry } = useReport<EventItem[]>("/api/reports");
  if (denied) return <AccessError status={denied} />;
  return <section className="stack" data-screen="SC-F08-01">
    <div><p className="scope-label">Người tổ chức</p><h1>Báo cáo sự kiện</h1></div>
    {failed && <Feedback kind="error">
      {data ? "Mất kết nối hoặc không thể cập nhật danh sách." : "Không thể tải danh sách."}{" "}
      <button onClick={retry}>Thử lại</button>
    </Feedback>}
    {!data && !failed && <Feedback>Đang tải sự kiện…</Feedback>}
    {data && (data.length ? <><h2>Chọn sự kiện</h2><ul className="role-list">{data.map(event =>
      <li key={event.id}><Link href={"/workspace/reports/" + encodeURIComponent(event.id)}>{event.title}</Link></li>)}</ul></>
      : <Feedback>Chưa có sự kiện trong phạm vi được cấp.</Feedback>)}
  </section>;
}

export function LiveReport({ eventId }: { eventId: string }) {
  return <Dashboard key={eventId} eventId={eventId} />;
}

function Dashboard({ eventId }: { eventId: string }) {
  const url = "/api/reports/" + encodeURIComponent(eventId);
  const { data, failed, denied, deny, retry } = useReport<Snapshot>(url);
  const [download, setDownload] = useState<"idle" | "busy" | "failed" | "done">("idle");
  const pending = useRef<AbortController | null>(null);
  useEffect(() => () => pending.current?.abort(), [denied]);

  async function exportCsv() {
    const controller = new AbortController();
    pending.current = controller;
    setDownload("busy");
    try {
      const result = await withTimeout(controller.signal, 30000, async (attemptSignal) => {
        const response = await fetch(url + "/csv", {
          method: "POST",
          cache: "no-store",
          signal: attemptSignal,
        });
        if (controller.signal.aborted) return null;
        if ([401, 403, 404].includes(response.status)) {
          return { deniedStatus: response.status };
        }
        const contentType = response.headers.get("content-type")?.split(";", 1)[0].trim().toLowerCase();
        if (response.status !== 200 || contentType !== "text/csv") throw new Error();
        const blob = await response.blob();
        if (blob.size === 0) throw new Error();
        return { blob };
      });
      if (controller.signal.aborted || !result) return;
      if (result.deniedStatus !== undefined) return deny(result.deniedStatus);
      const objectUrl = URL.createObjectURL(result.blob);
      const anchor = document.createElement("a");
      anchor.href = objectUrl;
      anchor.download = "unievent-" + eventId + ".csv";
      document.body.append(anchor);
      anchor.click();
      anchor.remove();
      window.setTimeout(() => {
        if (typeof URL.revokeObjectURL === "function") URL.revokeObjectURL(objectUrl);
      }, 1000);
      setDownload("done");
    } catch {
      if (!controller.signal.aborted) setDownload("failed");
    }
  }

  if (denied) return <AccessError status={denied} />;
  return <section className="stack" data-screen="SC-F08-01">
    <Link className="back-link" href="/workspace/reports">← Báo cáo sự kiện</Link>
    {data ? <div><p className="scope-label">Người tổ chức · {data.club.name}</p><h1>{data.title}</h1></div>
      : <div><p className="scope-label">Người tổ chức</p><h1>Báo cáo chi tiết sự kiện</h1></div>}
    <h2>Tổng quan tham dự</h2>
    {failed ? <Feedback kind="error">{data ? "Mất kết nối hoặc không thể cập nhật số liệu." : "Không thể lấy số liệu."}</Feedback>
      : !data ? <Feedback>Đang tải số liệu…</Feedback>
      : !data.issued && !data.revenue && <Feedback>Chưa có vé hoặc thanh toán xác nhận.</Feedback>}
    {data && <Metrics current={data} unavailable={failed} />}
    <section className="panel stack">
      <div className="actions">
        <button className="secondary" onClick={retry}>{failed ? "Thử lại số liệu" : "Làm mới số liệu"}</button>
        <button disabled={!data || download === "busy"} onClick={exportCsv}>
          {download === "failed" ? "Thử lại xuất CSV" : download === "busy" ? "Đang xuất…" : "Xuất CSV"}
        </button>
      </div>
      {download === "failed" && <Feedback kind="error">Không thể xuất CSV. Hãy thử lại.</Feedback>}
      {download === "done" && <Feedback kind="success">Đã tạo tệp CSV và ghi nhật ký.</Feedback>}
    </section>
  </section>;
}
