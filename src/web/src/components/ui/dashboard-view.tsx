"use client";

import type { ReactNode } from "react";
import {
  Clock,
  Download,
  RefreshCw,
  Ticket,
  UserCheck,
  Wallet,
} from "lucide-react";
import { PageHeader } from "./page-header";
import { AttendanceProgressBar, StatCard } from "./stat-card";
import { AlertBanner, SkeletonDashboard } from "./states";

export type DashboardSnapshot = {
  issued: number;
  revenue: number;
  rate: number;
  at: string;
};

export function DashboardMetricsPanel({
  current,
  unavailable,
  formattedTimestamp,
  hideTimestamp = false,
  dataMode = "live",
}: {
  current: DashboardSnapshot;
  unavailable: boolean;
  formattedTimestamp: string;
  hideTimestamp?: boolean;
  dataMode?: "live" | "sample";
}) {
  const rateText = `${current.rate.toLocaleString("vi-VN", {
    minimumFractionDigits: 1,
    maximumFractionDigits: 1,
  })}%`;

  return (
    <div className="ue-dashboard-metrics">
      {!hideTimestamp && (
        <p className="ue-timestamp-row">
          <Clock size={15} aria-hidden="true" />
          <span>
            {unavailable ? "Bản xem gần nhất" : "Cập nhật lúc"} {formattedTimestamp} (GMT+7)
          </span>
        </p>
      )}

      <div className="ue-kpi-grid">
        <StatCard
          className="ue-kpi-issued"
          label="Vé đã phát"
          value={current.issued.toLocaleString("vi-VN")}
          hint="Tổng vé đã phát hành hợp lệ"
          icon={<Ticket size={18} />}
          tone="teal"
        />
        <StatCard
          className="ue-kpi-revenue"
          label="Doanh thu gộp"
          value={`${current.revenue.toLocaleString("vi-VN")} VND`}
          hint="Tổng từ các biên nhận thanh toán hợp lệ"
          icon={<Wallet size={18} />}
          tone="emerald"
        />
        <StatCard
          className="ue-kpi-rate"
          label="Tỷ lệ check-in"
          value={rateText}
          hint="Vé đã từng check-in / Vé đã phát"
          icon={<UserCheck size={18} />}
          tone="blue"
        />
      </div>

      <AttendanceProgressBar
        rate={current.rate}
        issued={current.issued}
        unavailable={unavailable}
        dataMode={dataMode}
      />
    </div>
  );
}

export function OrganizerDashboardView({
  backHref = "/workspace/reports",
  backLabel = "Báo cáo sự kiện",
  clubName,
  eventTitle,
  loading,
  unavailable,
  unavailableMessage,
  emptyNotice,
  snapshot,
  formattedTimestamp,
  onRefresh,
  onExportCsv,
  exportDisabled = false,
  exportLabel = "Xuất CSV",
  exportError,
  exportSuccess,
  extraFooter,
  dataMode = "live",
}: {
  backHref?: string;
  backLabel?: string;
  clubName?: string;
  eventTitle: string;
  loading: boolean;
  unavailable: boolean;
  unavailableMessage?: string;
  emptyNotice?: string;
  snapshot: DashboardSnapshot | null;
  formattedTimestamp?: string;
  onRefresh: () => void;
  onExportCsv: () => void;
  exportDisabled?: boolean;
  exportLabel?: string;
  exportError?: string;
  exportSuccess?: string;
  extraFooter?: ReactNode;
  dataMode?: "live" | "sample";
}) {
  const description =
    dataMode === "sample"
      ? "Tổng quan tham dự và doanh thu từ dữ liệu mẫu mô phỏng."
      : "Tổng quan tham dự và doanh thu được cập nhật định kỳ từ máy chủ.";

  return (
    <section className="ue-workspace-section" data-screen="SC-F08-01">
      <PageHeader
        backHref={backHref}
        backLabel={backLabel}
        eyebrow={clubName ? `Người tổ chức · ${clubName}` : "Người tổ chức"}
        title={eventTitle}
        description={description}
        actions={
          <div className="ue-header-btn-group">
            <button
              type="button"
              className="secondary ue-action-btn"
              onClick={onRefresh}
            >
              <RefreshCw size={16} aria-hidden="true" />
              <span>{unavailable ? "Thử lại số liệu" : "Làm mới số liệu"}</span>
            </button>
            <button
              type="button"
              className="ue-action-btn"
              disabled={exportDisabled}
              onClick={onExportCsv}
            >
              <Download size={16} aria-hidden="true" />
              <span>{exportLabel}</span>
            </button>
          </div>
        }
      />

      <div className="ue-dashboard-body">
        <div className="ue-subhead-row">
          <h2 className="ue-subhead-title">Tổng quan tham dự</h2>
          {snapshot && formattedTimestamp && (
            <p className="ue-timestamp-row">
              <Clock size={14} aria-hidden="true" />
              <span>
                {unavailable ? "Bản xem gần nhất" : "Cập nhật lúc"} {formattedTimestamp} (GMT+7)
              </span>
            </p>
          )}
        </div>

        {exportError && <AlertBanner kind="error">{exportError}</AlertBanner>}
        {exportSuccess && <AlertBanner kind="success">{exportSuccess}</AlertBanner>}

        {unavailable && unavailableMessage && (
          <AlertBanner kind="error">{unavailableMessage}</AlertBanner>
        )}

        {!unavailable && loading && (
          <div className="stack">
            <AlertBanner kind="info">Đang tải số liệu…</AlertBanner>
            <SkeletonDashboard />
          </div>
        )}

        {!unavailable && !loading && emptyNotice && (
          <AlertBanner kind="info">{emptyNotice}</AlertBanner>
        )}

        {snapshot && formattedTimestamp && (
          <DashboardMetricsPanel
            current={snapshot}
            unavailable={unavailable}
            formattedTimestamp={formattedTimestamp}
            hideTimestamp
            dataMode={dataMode}
          />
        )}

        {extraFooter}
      </div>
    </section>
  );
}
