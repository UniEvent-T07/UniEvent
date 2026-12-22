import {
  AlertCircle,
  CheckCircle2,
  Clock,
  FileEdit,
  Globe,
  XCircle,
} from "lucide-react";

export type NormalizedEventStatus =
  | "DRAFT"
  | "SUBMITTED"
  | "CHANGES_REQUESTED"
  | "APPROVED"
  | "PUBLISHED"
  | "REJECTED";

type RawEventStatus =
  | NormalizedEventStatus
  | "Draft"
  | "Submitted"
  | "Changes Requested"
  | "Approved"
  | "Published"
  | "Rejected";

const STATUS_MAP: Record<RawEventStatus, NormalizedEventStatus> = {
  DRAFT: "DRAFT",
  Draft: "DRAFT",
  SUBMITTED: "SUBMITTED",
  Submitted: "SUBMITTED",
  CHANGES_REQUESTED: "CHANGES_REQUESTED",
  "Changes Requested": "CHANGES_REQUESTED",
  APPROVED: "APPROVED",
  Approved: "APPROVED",
  PUBLISHED: "PUBLISHED",
  Published: "PUBLISHED",
  REJECTED: "REJECTED",
  Rejected: "REJECTED",
};

const DEFAULT_LABELS: Record<NormalizedEventStatus, string> = {
  DRAFT: "Bản nháp",
  SUBMITTED: "Chờ duyệt",
  CHANGES_REQUESTED: "Cần chỉnh sửa",
  APPROVED: "Đã duyệt",
  PUBLISHED: "Đã công bố",
  REJECTED: "Từ chối",
};

function StatusIcon({ status }: { status: NormalizedEventStatus }) {
  const props = { size: 13, strokeWidth: 2.2, "aria-hidden": true as const };
  switch (status) {
    case "DRAFT":
      return <FileEdit {...props} />;
    case "SUBMITTED":
      return <Clock {...props} />;
    case "CHANGES_REQUESTED":
      return <AlertCircle {...props} />;
    case "APPROVED":
      return <CheckCircle2 {...props} />;
    case "PUBLISHED":
      return <Globe {...props} />;
    case "REJECTED":
      return <XCircle {...props} />;
  }
}

export function EventStatusBadge({
  status,
  label,
}: {
  status: RawEventStatus;
  label?: string;
}) {
  const normalized = STATUS_MAP[status];
  const displayLabel = label ?? DEFAULT_LABELS[normalized];
  const toneClass = normalized.toLowerCase();

  return (
    <span className={`ue-status-badge ue-status-${toneClass}`}>
      <StatusIcon status={normalized} />
      <span>{displayLabel}</span>
    </span>
  );
}
