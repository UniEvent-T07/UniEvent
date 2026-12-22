"use client";

import Link from "next/link";
import { useId, useState } from "react";
import {
  ArrowRight,
  Calendar,
  FilePlus2,
  FolderOpen,
  SearchX,
} from "lucide-react";
import { PageHeader } from "./page-header";
import { SearchInput } from "./search-input";
import { EmptyState } from "./states";
import { EventStatusBadge, type NormalizedEventStatus } from "./status-badge";

export type ProposalListRow = {
  id: string;
  title: string;
  href: string;
  editHref?: string;
  startLabel: string;
  status: NormalizedEventStatus;
  statusLabel?: string;
  clubName?: string;
  approvalUnitName?: string;
  location?: string;
};

export type ClubOption = {
  id: string;
  name: string;
};

const STATUS_FILTER_OPTIONS: ReadonlyArray<{
  value: "ALL" | NormalizedEventStatus;
  label: string;
}> = [
  { value: "ALL", label: "Tất cả" },
  { value: "DRAFT", label: "Bản nháp" },
  { value: "SUBMITTED", label: "Chờ duyệt" },
  { value: "CHANGES_REQUESTED", label: "Cần chỉnh sửa" },
  { value: "APPROVED", label: "Đã duyệt" },
  { value: "PUBLISHED", label: "Đã công bố" },
  { value: "REJECTED", label: "Từ chối" },
];

export function ProposalListView({
  clubs,
  clubLabel = "CLB",
  selectedClub,
  onSelectClub,
  allowAllClubs = false,
  allClubsLabel = "Tất cả CLB được phân công",
  createHref,
  createLabel = "Tạo đề xuất",
  proposals,
  showClubColumn = false,
  showUnitColumn = false,
  statusLabels,
}: {
  clubs: ClubOption[];
  clubLabel?: string;
  selectedClub: string;
  onSelectClub: (clubId: string) => void;
  allowAllClubs?: boolean;
  allClubsLabel?: string;
  createHref?: string;
  createLabel?: string;
  proposals: ProposalListRow[];
  showClubColumn?: boolean;
  showUnitColumn?: boolean;
  statusLabels?: Partial<Record<NormalizedEventStatus, string>>;
}) {
  const clubSelectId = useId();
  const [search, setSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState<"ALL" | NormalizedEventStatus>("ALL");

  const labelFor = (status: NormalizedEventStatus, fallback: string) =>
    statusLabels?.[status] ?? fallback;

  const counts = {
    total: proposals.length,
    submitted: proposals.filter((p) => p.status === "SUBMITTED").length,
    changes: proposals.filter((p) => p.status === "CHANGES_REQUESTED").length,
    published: proposals.filter((p) => p.status === "PUBLISHED").length,
  };

  const normalizedQuery = search.trim().toLocaleLowerCase("vi");
  const visibleRows = proposals.filter((item) => {
    if (statusFilter !== "ALL" && item.status !== statusFilter) return false;
    if (!normalizedQuery) return true;
    return `${item.title} ${item.clubName ?? ""} ${item.approvalUnitName ?? ""} ${item.location ?? ""}`
      .toLocaleLowerCase("vi")
      .includes(normalizedQuery);
  });

  const hasActiveFilters = Boolean(normalizedQuery) || statusFilter !== "ALL";

  return (
    <section className="ue-workspace-section" data-screen="SC-F02-03">
      <PageHeader
        eyebrow="Người tổ chức"
        title="Đề xuất và sự kiện"
        description="Quản lý bản nháp, theo dõi tiến trình duyệt và công bố sự kiện thuộc phạm vi CLB."
        actions={
          createHref && (
            <Link className="button ue-cta-btn" href={createHref}>
              <FilePlus2 size={17} aria-hidden="true" />
              <span>{createLabel}</span>
            </Link>
          )
        }
      />

      {proposals.length > 0 && (
        <div className="ue-summary-strip" aria-label="Tóm tắt trạng thái đề xuất">
          <button
            type="button"
            className={`ue-summary-tile ${statusFilter === "ALL" ? "is-selected" : ""}`}
            aria-pressed={statusFilter === "ALL"}
            onClick={() => setStatusFilter("ALL")}
          >
            <span className="ue-summary-label">Tổng đề xuất</span>
            <strong className="ue-summary-value">{counts.total}</strong>
          </button>
          <button
            type="button"
            className={`ue-summary-tile is-info ${statusFilter === "SUBMITTED" ? "is-selected" : ""}`}
            aria-pressed={statusFilter === "SUBMITTED"}
            onClick={() => setStatusFilter(statusFilter === "SUBMITTED" ? "ALL" : "SUBMITTED")}
          >
            <span className="ue-summary-label">{labelFor("SUBMITTED", "Chờ duyệt")}</span>
            <strong className="ue-summary-value">{counts.submitted}</strong>
          </button>
          <button
            type="button"
            className={`ue-summary-tile is-warning ${statusFilter === "CHANGES_REQUESTED" ? "is-selected" : ""}`}
            aria-pressed={statusFilter === "CHANGES_REQUESTED"}
            onClick={() => setStatusFilter(statusFilter === "CHANGES_REQUESTED" ? "ALL" : "CHANGES_REQUESTED")}
          >
            <span className="ue-summary-label">{labelFor("CHANGES_REQUESTED", "Cần chỉnh sửa")}</span>
            <strong className="ue-summary-value">{counts.changes}</strong>
          </button>
          <button
            type="button"
            className={`ue-summary-tile is-success ${statusFilter === "PUBLISHED" ? "is-selected" : ""}`}
            aria-pressed={statusFilter === "PUBLISHED"}
            onClick={() => setStatusFilter(statusFilter === "PUBLISHED" ? "ALL" : "PUBLISHED")}
          >
            <span className="ue-summary-label">{labelFor("PUBLISHED", "Đã công bố")}</span>
            <strong className="ue-summary-value">{counts.published}</strong>
          </button>
        </div>
      )}

      <div className="ue-filter-surface">
        <div className="ue-filter-row">
          <div className="ue-select-field">
            <label htmlFor={clubSelectId} className="ue-field-label">
              {clubLabel}
            </label>
            <select
              id={clubSelectId}
              value={selectedClub}
              onChange={(event) => onSelectClub(event.target.value)}
            >
              {allowAllClubs && <option value="">{allClubsLabel}</option>}
              {clubs.map((club) => (
                <option key={club.id} value={club.id}>
                  {club.name}
                </option>
              ))}
            </select>
          </div>

          <SearchInput
            label="Tìm đề xuất"
            value={search}
            onChange={setSearch}
            placeholder="Tìm theo tên sự kiện…"
          />
        </div>

        {proposals.length > 0 && (
          <div className="ue-status-chips" role="group" aria-label="Lọc theo trạng thái">
            {STATUS_FILTER_OPTIONS.map((option) => {
              const count =
                option.value === "ALL"
                  ? proposals.length
                  : proposals.filter((p) => p.status === option.value).length;
              if (option.value !== "ALL" && count === 0) return null;
              const chipLabel =
                option.value === "ALL"
                  ? option.label
                  : labelFor(option.value, option.label);
              return (
                <button
                  key={option.value}
                  type="button"
                  className={`ue-chip ${statusFilter === option.value ? "is-active" : ""}`}
                  aria-pressed={statusFilter === option.value}
                  onFocus={(event) => {
                    event.currentTarget.scrollIntoView?.({
                      inline: "nearest",
                      block: "nearest",
                      behavior: "auto",
                    });
                  }}
                  onClick={() => setStatusFilter(option.value)}
                >
                  {chipLabel} ({count})
                </button>
              );
            })}
          </div>
        )}
      </div>

      {visibleRows.length === 0 ? (
        <EmptyState
          icon={hasActiveFilters ? <SearchX size={24} /> : <FolderOpen size={24} />}
          title={hasActiveFilters ? "Không có đề xuất khớp bộ lọc" : "Chưa có đề xuất nào"}
          description={
            hasActiveFilters
              ? "Thử đổi từ khóa tìm kiếm hoặc chọn lại trạng thái để xem đầy đủ danh sách."
              : "Bấm Tạo đề xuất để khởi tạo bản nháp sự kiện mới cho CLB."
          }
          action={
            hasActiveFilters ? (
              <button
                type="button"
                className="secondary"
                onClick={() => {
                  setSearch("");
                  setStatusFilter("ALL");
                }}
              >
                Xóa bộ lọc
              </button>
            ) : (
              createHref && (
                <Link className="button ue-cta-btn" href={createHref}>
                  <FilePlus2 size={17} aria-hidden="true" />
                  <span>{createLabel}</span>
                </Link>
              )
            )
          }
        />
      ) : (
        <div
          className="ue-table-card"
          tabIndex={0}
          role="region"
          aria-label="Danh sách đề xuất và sự kiện"
        >
          <table className="ue-proposal-table">
            <caption className="sr-only">Đề xuất và sự kiện</caption>
            <thead>
              <tr>
                <th scope="col">Sự kiện</th>
                {(showClubColumn || showUnitColumn) && <th scope="col">Đơn vị</th>}
                <th scope="col">Bắt đầu (GMT+7)</th>
                <th scope="col">Trạng thái</th>
                <th scope="col" className="ue-col-action">Thao tác</th>
              </tr>
            </thead>
            <tbody>
              {visibleRows.map((item) => (
                <tr key={item.id} className="ue-proposal-row">
                  <td className="ue-cell-title">
                    <Link
                      id={`proposal-title-${item.id}`}
                      href={item.href}
                      className="ue-row-title-link"
                    >
                      {item.title}
                    </Link>
                    {item.location && (
                      <span className="ue-row-sub">{item.location}</span>
                    )}
                  </td>
                  {(showClubColumn || showUnitColumn) && (
                    <td className="ue-cell-meta" data-label="Đơn vị">
                      <span className="ue-org-cell">
                        {item.clubName && <strong>{item.clubName}</strong>}
                        {item.approvalUnitName && (
                          <span className="ue-row-sub">Duyệt: {item.approvalUnitName}</span>
                        )}
                      </span>
                    </td>
                  )}
                  <td className="ue-cell-date">
                    <span className="ue-inline-date">
                      <Calendar size={14} aria-hidden="true" />
                      <span>{item.startLabel}</span>
                    </span>
                  </td>
                  <td className="ue-cell-status">
                    <EventStatusBadge status={item.status} label={item.statusLabel} />
                  </td>
                  <td className="ue-cell-actions">
                    <div className="ue-row-actions">
                      {item.editHref && (
                        <Link
                          href={item.editHref}
                          className="ue-row-action-ghost"
                          aria-describedby={`proposal-title-${item.id}`}
                        >
                          Sửa
                        </Link>
                      )}
                      <Link
                        href={item.href}
                        className="ue-row-action-link"
                        aria-describedby={`proposal-title-${item.id}`}
                      >
                        <span>Chi tiết</span>
                        <ArrowRight size={14} aria-hidden="true" />
                      </Link>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
