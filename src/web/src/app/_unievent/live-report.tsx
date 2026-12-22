"use client";

import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import { ArrowRight, BarChart3 } from "lucide-react";
import {
  AlertBanner,
  EmptyState,
  OrganizerDashboardView,
  PageHeader,
  SkeletonTable,
} from "../../components/ui";
import { formatTimestamp } from "./fixtures";
import { Feedback, useOptionalUniEvent } from "./shell";
import { Forbidden } from "./ui";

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
  const uniEvent = useOptionalUniEvent();
  const reportUnauthorizedRef = useRef(uniEvent?.reportUnauthorized);
  useEffect(() => {
    reportUnauthorizedRef.current = uniEvent?.reportUnauthorized;
  }, [uniEvent]);

  const [data, setData] = useState<T>();
  const [failed, setFailed] = useState(false);
  const [denied, setDenied] = useState(0);
  const [revision, setRevision] = useState(0);
  const active = useRef<AbortController | null>(null);

  const deny = useCallback((status: number) => {
    active.current?.abort();
    setData(undefined);
    setDenied(status);
    if (status === 401) {
      reportUnauthorizedRef.current?.();
    }
  }, []);

  useEffect(() => {
    if (denied) return;
    const controller = new AbortController();
    active.current = controller;
    const { signal } = controller;
    let timer: number | undefined;
    let inFlight = false;
    const intervalMs = 2000;
    const clearTimer = () => {
      if (timer !== undefined) {
        window.clearTimeout(timer);
        timer = undefined;
      }
    };
    async function refresh() {
      if (signal.aborted || inFlight) return;
      clearTimer();
      inFlight = true;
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
      } finally {
        inFlight = false;
      }
      // Count unsuccessful attempts toward the same interval. A timed-out
      // request has already consumed it, so the next read starts immediately.
      const remaining = Math.max(0, intervalMs - (performance.now() - started));
      if (
        !signal.aborted &&
        (typeof document === "undefined" ||
          document.visibilityState !== "hidden")
      ) {
        timer = window.setTimeout(refresh, remaining);
      }
    }
    const handleVisibilityOrFocus = () => {
      if (
        typeof document !== "undefined" &&
        document.visibilityState === "hidden"
      ) {
        clearTimer();
        return;
      }
      if (!inFlight) {
        void refresh();
      }
    };
    document.addEventListener("visibilitychange", handleVisibilityOrFocus);
    window.addEventListener("focus", handleVisibilityOrFocus);
    void refresh();
    return () => {
      controller.abort();
      clearTimer();
      document.removeEventListener("visibilitychange", handleVisibilityOrFocus);
      window.removeEventListener("focus", handleVisibilityOrFocus);
    };
  }, [url, denied, deny, revision]);

  return {
    data,
    failed,
    denied,
    deny,
    retry: () => setRevision((value) => value + 1),
  };
}

function AccessError({ status }: { status: number }) {
  return status === 401 ? (
    <Feedback kind="error">
      Phiên đã hết hạn. <Link href="/login">Đăng nhập lại</Link>
    </Feedback>
  ) : (
    <Forbidden />
  );
}

export function LiveReportIndex() {
  const { data, failed, denied, retry } = useReport<EventItem[]>("/api/reports");
  if (denied) return <AccessError status={denied} />;
  return (
    <section className="ue-workspace-section" data-screen="SC-F08-01">
      <PageHeader
        eyebrow="Người tổ chức"
        title="Báo cáo sự kiện"
        description="Chọn sự kiện thuộc CLB để theo dõi số vé đã phát, doanh thu gộp và tỷ lệ check-in."
      />
      {failed && (
        <AlertBanner kind="error">
          {data
            ? "Mất kết nối hoặc không thể cập nhật danh sách."
            : "Không thể tải danh sách."}{" "}
          <button type="button" className="secondary" onClick={retry}>
            Thử lại
          </button>
        </AlertBanner>
      )}
      {!data && !failed && (
        <div className="stack">
          <AlertBanner kind="info">Đang tải sự kiện…</AlertBanner>
          <SkeletonTable rows={3} />
        </div>
      )}
      {data &&
        (data.length ? (
          <div className="stack">
            <h2 className="ue-subhead-title">Chọn sự kiện</h2>
            <div className="ue-report-index-grid">
              {data.map((event) => (
                <Link
                  key={event.id}
                  href={"/workspace/reports/" + encodeURIComponent(event.id)}
                  className="ue-report-event-card"
                >
                  <div className="ue-kpi-label-group">
                    <span className="ue-kpi-icon ue-kpi-icon-teal" aria-hidden="true">
                      <BarChart3 size={17} />
                    </span>
                    <strong>{event.title}</strong>
                  </div>
                  <ArrowRight size={17} aria-hidden="true" />
                </Link>
              ))}
            </div>
          </div>
        ) : (
          <EmptyState
            icon={<BarChart3 size={24} />}
            title="Chưa có sự kiện trong phạm vi được cấp"
            description="Các sự kiện thuộc CLB của bạn sẽ xuất hiện tại đây để theo dõi thống kê và xuất CSV."
          />
        ))}
    </section>
  );
}

export function LiveReport({ eventId }: { eventId: string }) {
  return <Dashboard key={eventId} eventId={eventId} />;
}

function Dashboard({ eventId }: { eventId: string }) {
  const uniEvent = useOptionalUniEvent();
  const canMutate = !uniEvent || uniEvent.sessionAuthority === "verified";
  const url = "/api/reports/" + encodeURIComponent(eventId);
  const { data, failed, denied, deny, retry } = useReport<Snapshot>(url);
  const [download, setDownload] = useState<"idle" | "busy" | "failed" | "done">(
    "idle",
  );
  const pending = useRef<AbortController | null>(null);
  useEffect(() => () => pending.current?.abort(), [denied]);

  async function exportCsv() {
    if (!canMutate || download === "busy") return;
    const controller = new AbortController();
    pending.current = controller;
    setDownload("busy");
    try {
      const result = await withTimeout(
        controller.signal,
        30000,
        async (attemptSignal) => {
          const response = await fetch(url + "/csv", {
            method: "POST",
            cache: "no-store",
            signal: attemptSignal,
          });
          if (controller.signal.aborted) return null;
          if ([401, 403, 404].includes(response.status)) {
            return { deniedStatus: response.status };
          }
          const contentType = response.headers
            .get("content-type")
            ?.split(";", 1)[0]
            .trim()
            .toLowerCase();
          if (response.status !== 200 || contentType !== "text/csv")
            throw new Error();
          const blob = await response.blob();
          if (blob.size === 0) throw new Error();
          return { blob };
        },
      );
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
        if (typeof URL.revokeObjectURL === "function")
          URL.revokeObjectURL(objectUrl);
      }, 1000);
      setDownload("done");
    } catch {
      if (!controller.signal.aborted) setDownload("failed");
    }
  }

  if (denied) return <AccessError status={denied} />;

  return (
    <OrganizerDashboardView
      dataMode="live"
      clubName={data?.club.name}
      eventTitle={data ? data.title : "Báo cáo chi tiết sự kiện"}
      loading={!data && !failed}
      unavailable={failed}
      unavailableMessage={
        data
          ? "Mất kết nối hoặc không thể cập nhật số liệu."
          : "Không thể lấy số liệu."
      }
      emptyNotice={
        data && !data.issued && !data.revenue
          ? "Chưa có vé hoặc thanh toán xác nhận."
          : undefined
      }
      snapshot={data ?? null}
      formattedTimestamp={data ? formatTimestamp(data.at) : undefined}
      onRefresh={retry}
      onExportCsv={() => void exportCsv()}
      exportDisabled={!data || download === "busy" || !canMutate}
      exportLabel={
        download === "failed"
          ? "Thử lại xuất CSV"
          : download === "busy"
            ? "Đang xuất…"
            : "Xuất CSV"
      }
      exportError={
        download === "failed" ? "Không thể xuất CSV. Hãy thử lại." : undefined
      }
      exportSuccess={
        download === "done" ? "Đã tạo tệp CSV và ghi nhật ký." : undefined
      }
    />
  );
}
