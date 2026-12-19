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
    let timer: number;
    async function refresh() {
      try {
        const response = await fetch(url, {
          cache: "no-store", signal: AbortSignal.any([signal, AbortSignal.timeout(4000)]),
        });
        if (signal.aborted) return;
        if ([401, 403, 404].includes(response.status)) return deny(response.status);
        if (!response.ok) throw new Error();
        const next: T = await response.json();
        if (signal.aborted) return;
        setData(next);
        setFailed(false);
      } catch {
        if (signal.aborted) return;
        setFailed(true);
      }
      timer = window.setTimeout(refresh, 2000);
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
    {failed ? <Feedback kind="error">Không thể tải danh sách. <button onClick={retry}>Thử lại</button></Feedback>
      : !data ? <Feedback>Đang tải sự kiện…</Feedback>
      : data.length ? <><h2>Chọn sự kiện</h2><ul className="role-list">{data.map(event =>
        <li key={event.id}><Link href={"/workspace/reports/" + encodeURIComponent(event.id)}>{event.title}</Link></li>)}</ul></>
      : <Feedback>Chưa có sự kiện trong phạm vi được cấp.</Feedback>}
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
      const response = await fetch(url + "/csv", {
        method: "POST", cache: "no-store", signal: AbortSignal.any([controller.signal, AbortSignal.timeout(30000)]),
      });
      if (controller.signal.aborted) return;
      if ([401, 403, 404].includes(response.status)) return deny(response.status);
      if (response.status !== 200 || !response.headers.get("content-type")?.startsWith("text/csv")) throw new Error();
      const blob = await response.blob();
      if (controller.signal.aborted) return;
      const anchor = document.createElement("a");
      anchor.href = URL.createObjectURL(blob);
      anchor.download = "unievent-" + eventId + ".csv";
      anchor.click();
      window.setTimeout(() => URL.revokeObjectURL(anchor.href), 1000);
      setDownload("done");
    } catch {
      if (!controller.signal.aborted) setDownload("failed");
    }
  }

  if (denied) return <AccessError status={denied} />;
  return <section className="stack" data-screen="SC-F08-01">
    <Link className="back-link" href="/workspace/reports">← Báo cáo sự kiện</Link>
    {data && <div><p className="scope-label">Người tổ chức · {data.club.name}</p><h1>{data.title}</h1></div>}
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
