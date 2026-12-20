import type { ReactNode } from "react";
import { AlertCircle, CheckCircle2, Info, Inbox, RefreshCw } from "lucide-react";

export function AlertBanner({
  kind = "info",
  children,
  className = "",
}: {
  kind?: "info" | "error" | "success" | "warning";
  children: ReactNode;
  className?: string;
}) {
  const Icon =
    kind === "error"
      ? AlertCircle
      : kind === "success"
        ? CheckCircle2
        : kind === "warning"
          ? AlertCircle
          : Info;

  return (
    <div
      className={`ue-alert ue-alert-${kind} ${className}`.trim()}
      role={kind === "error" ? "alert" : "status"}
    >
      <Icon size={18} className="ue-alert-icon" aria-hidden="true" />
      <div className="ue-alert-body">{children}</div>
    </div>
  );
}

export function EmptyState({
  icon,
  title,
  description,
  action,
}: {
  icon?: ReactNode;
  title: string;
  description?: string;
  action?: ReactNode;
}) {
  return (
    <div className="ue-empty-state">
      <div className="ue-empty-icon" aria-hidden="true">
        {icon ?? <Inbox size={24} />}
      </div>
      <h2 className="ue-empty-title">{title}</h2>
      {description && <p className="ue-empty-desc">{description}</p>}
      {action && <div className="ue-empty-action">{action}</div>}
    </div>
  );
}

export function ErrorState({
  title = "Không thể tải dữ liệu",
  message,
  onRetry,
  retryLabel = "Thử lại",
  action,
}: {
  title?: string;
  message: string;
  onRetry?: () => void;
  retryLabel?: string;
  action?: ReactNode;
}) {
  return (
    <div className="ue-error-state">
      <div className="ue-error-icon" aria-hidden="true">
        <AlertCircle size={22} />
      </div>
      <h2 className="ue-empty-title">{title}</h2>
      <p className="error-message" role="alert">
        {message}
      </p>
      <div className="ue-empty-action">
        {onRetry && (
          <button type="button" onClick={onRetry} className="ue-btn ue-btn-primary">
            <RefreshCw size={16} aria-hidden="true" />
            <span>{retryLabel}</span>
          </button>
        )}
        {action}
      </div>
    </div>
  );
}

export function SkeletonCardGrid({ count = 3 }: { count?: number }) {
  return (
    <div className="ue-event-grid" aria-busy="true" aria-label="Đang tải danh sách sự kiện">
      {Array.from({ length: count }).map((_, index) => (
        <div key={index} className="ue-skeleton-card" aria-hidden="true">
          <div className="ue-skeleton-media" />
          <div className="ue-skeleton-body">
            <div className="ue-skeleton-line ue-w-40" />
            <div className="ue-skeleton-line ue-h-lg ue-w-85" />
            <div className="ue-skeleton-line ue-w-65" />
            <div className="ue-skeleton-line ue-w-35" />
          </div>
        </div>
      ))}
    </div>
  );
}

export function SkeletonTable({ rows = 5 }: { rows?: number }) {
  return (
    <div className="ue-skeleton-table" aria-busy="true" aria-label="Đang tải bảng dữ liệu">
      {Array.from({ length: rows }).map((_, index) => (
        <div key={index} className="ue-skeleton-row" aria-hidden="true">
          <div className="ue-skeleton-line ue-w-45" />
          <div className="ue-skeleton-line ue-w-25" />
          <div className="ue-skeleton-line ue-w-20" />
        </div>
      ))}
    </div>
  );
}

export function SkeletonDashboard() {
  return (
    <div className="ue-kpi-grid" aria-busy="true" aria-label="Đang tải số liệu">
      {[0, 1, 2].map((index) => (
        <div key={index} className="ue-kpi-card ue-skeleton-kpi" aria-hidden="true">
          <div className="ue-skeleton-line ue-w-45" />
          <div className="ue-skeleton-line ue-h-xl ue-w-65" />
          <div className="ue-skeleton-line ue-w-75" />
        </div>
      ))}
    </div>
  );
}
