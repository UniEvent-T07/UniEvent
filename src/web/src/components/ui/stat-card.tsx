import type { ReactNode } from "react";

export function StatCard({
  label,
  value,
  hint,
  icon,
  tone = "teal",
  visual,
  className = "",
}: {
  label: string;
  value: ReactNode;
  hint?: string;
  icon?: ReactNode;
  tone?: "teal" | "emerald" | "blue" | "slate";
  visual?: ReactNode;
  className?: string;
}) {
  return (
    <section className={`ue-kpi-card ue-kpi-${tone} ${className}`.trim()}>
      <div className="ue-kpi-top">
        <div className="ue-kpi-label-group">
          {icon && (
            <span className={`ue-kpi-icon ue-kpi-icon-${tone}`} aria-hidden="true">
              {icon}
            </span>
          )}
          <h3 className="ue-kpi-label">{label}</h3>
        </div>
      </div>
      <div className="ue-kpi-value-row">
        <strong className="ue-kpi-value">{value}</strong>
        {visual}
      </div>
      {hint && <p className="ue-kpi-hint">{hint}</p>}
    </section>
  );
}

export function AttendanceRing({ rate }: { rate: number }) {
  const clamped = Math.max(0, Math.min(100, Number.isFinite(rate) ? rate : 0));
  const radius = 19;
  const circumference = 2 * Math.PI * radius;
  const offset = circumference - (clamped / 100) * circumference;

  return (
    <svg
      width="44"
      height="44"
      viewBox="0 0 48 48"
      className="ue-ring"
      aria-hidden="true"
    >
      <circle
        cx="24"
        cy="24"
        r={radius}
        fill="none"
        stroke="var(--ue-border)"
        strokeWidth="5"
      />
      <circle
        cx="24"
        cy="24"
        r={radius}
        fill="none"
        stroke="var(--ue-primary)"
        strokeWidth="5"
        strokeLinecap="round"
        strokeDasharray={circumference}
        strokeDashoffset={offset}
        transform="rotate(-90 24 24)"
        className="ue-ring-progress"
      />
    </svg>
  );
}

export function AttendanceProgressBar({
  rate,
  issued,
  unavailable,
  dataMode = "live",
}: {
  rate: number;
  issued: number;
  unavailable?: boolean;
  dataMode?: "live" | "sample";
}) {
  const clamped = Math.max(0, Math.min(100, Number.isFinite(rate) ? rate : 0));
  const isSample = dataMode === "sample";

  const summary =
    issued === 0
      ? "Chưa phát sinh dữ liệu tham dự để tính tiến độ check-in."
      : clamped === 0
        ? "Đã phát hành vé, chưa ghi nhận lượt check-in nào."
        : clamped >= 100
          ? "Toàn bộ vé đã phát hành đều đã ghi nhận check-in."
          : isSample
            ? "Đang hiển thị tỷ lệ check-in từ bộ dữ liệu mẫu mô phỏng."
            : "Đang cập nhật tỷ lệ check-in từ dữ liệu đã xác nhận trên máy chủ.";

  const pillLabel = unavailable
    ? isSample
      ? "Mô phỏng mất kết nối"
      : "Mất kết nối tạm thời"
    : isSample
      ? "Dữ liệu mẫu"
      : "Dữ liệu máy chủ";

  const pillTone = unavailable ? "is-stale" : isSample ? "is-sample" : "is-live";

  return (
    <section className="ue-attendance-panel" aria-label="Tiến độ check-in sự kiện">
      <div className="ue-attendance-head">
        <div>
          <h3 className="ue-attendance-title">Tiến độ check-in</h3>
          <p className="ue-attendance-sub">{summary}</p>
        </div>
        <span className={`ue-live-pill ${pillTone}`}>
          <span className="ue-live-dot" aria-hidden="true" />
          <span>{pillLabel}</span>
        </span>
      </div>
      <div
        className="ue-progress-track"
        role="progressbar"
        aria-label="Tỷ lệ check-in"
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={Math.round(clamped * 10) / 10}
      >
        <div
          className="ue-progress-fill"
          style={{ width: `${clamped}%` }}
        />
      </div>
      <div className="ue-progress-scale" aria-hidden="true">
        <span>0%</span>
        <span>25%</span>
        <span>50%</span>
        <span>75%</span>
        <span>100%</span>
      </div>
      <p className="ue-attendance-footnote">
        Tỷ lệ check-in = Số vé đã từng check-in / Tổng vé đã phát hành (làm tròn 1 chữ số thập phân). Doanh thu gộp tính từ các biên nhận thanh toán hợp lệ, không trừ khoản hoàn tiền ghi nhận ngoài hệ thống.
      </p>
    </section>
  );
}
