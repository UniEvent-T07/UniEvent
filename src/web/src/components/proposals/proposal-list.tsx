"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { authHref, authReturnTarget } from "../../app/_unievent/auth-links";
import { useOptionalUniEvent } from "../../app/_unievent/shell";
import {
  ErrorState,
  PageHeader,
  ProposalListView,
  SkeletonTable,
  type ProposalListRow,
} from "../ui";
import {
  ApiError,
  EVENT_STATUS_LABELS,
  fetchApiJson,
  formatDateTimeGmt7,
  type OrganiserClub,
  type ProposalItem,
} from "../../lib/events-api";

type State =
  | { status: "loading" }
  | { status: "unauthenticated" }
  | { status: "forbidden" }
  | { status: "error"; message: string }
  | { status: "ready"; clubs: OrganiserClub[]; proposals: ProposalItem[] };

export default function ProposalList() {
  const uniEvent = useOptionalUniEvent();
  const reportUnauthorizedRef = useRef(uniEvent?.reportUnauthorized);
  useEffect(() => {
    reportUnauthorizedRef.current = uniEvent?.reportUnauthorized;
  }, [uniEvent]);
  const [state, setState] = useState<State>({ status: "loading" });
  const [selectedClub, setSelectedClub] = useState<string>("");
  const [reloadCount, setReloadCount] = useState(0);

  useEffect(() => {
    const controller = new AbortController();

    async function run() {
      try {
        const [clubs, proposals] = await Promise.all([
          fetchApiJson<OrganiserClub[]>("/api/proposals/clubs", {
            signal: controller.signal,
          }),
          fetchApiJson<ProposalItem[]>("/api/proposals", {
            signal: controller.signal,
          }),
        ]);
        setState({ status: "ready", clubs, proposals });
      } catch (error) {
        if (controller.signal.aborted) return;
        if (error instanceof ApiError) {
          if (error.status === 401) {
            setState({ status: "unauthenticated" });
            reportUnauthorizedRef.current?.();
            return;
          }
          if (error.status === 403) {
            setState({ status: "forbidden" });
            return;
          }
        }
        setState({
          status: "error",
          message: "Không thể tải danh sách đề xuất. Vui lòng thử lại.",
        });
      }
    }

    void run();
    return () => controller.abort();
  }, [reloadCount]);

  function handleRetry() {
    setState({ status: "loading" });
    setReloadCount((n) => n + 1);
  }

  if (state.status === "loading") {
    return (
      <section className="ue-workspace-section" data-screen="SC-F02-03">
        <PageHeader
          eyebrow="Người tổ chức"
          title="Đề xuất và sự kiện"
          description="Quản lý bản nháp, theo dõi tiến trình duyệt và công bố sự kiện thuộc phạm vi CLB."
        />
        <p className="sr-only" role="status">
          Đang tải danh sách đề xuất…
        </p>
        <SkeletonTable rows={5} />
      </section>
    );
  }

  if (state.status === "unauthenticated") {
    return (
      <section className="ue-workspace-section" data-screen="SC-F02-03">
        <PageHeader eyebrow="Người tổ chức" title="Đề xuất và sự kiện" />
        <ErrorState
          title="Cần đăng nhập"
          message="Bạn cần đăng nhập để quản lý đề xuất sự kiện."
          action={
            <Link
              className="button"
              href={authHref("/login", authReturnTarget("/proposals"))}
            >
              Đăng nhập
            </Link>
          }
        />
      </section>
    );
  }

  if (state.status === "forbidden") {
    return (
      <section className="ue-workspace-section" data-screen="SC-F02-03">
        <PageHeader eyebrow="Người tổ chức" title="Đề xuất và sự kiện" />
        <ErrorState
          title="Không có quyền truy cập"
          message="Bạn không có quyền Người tổ chức để xem đề xuất."
          action={
            <Link className="button secondary" href="/me">
              Xem quyền hiện tại
            </Link>
          }
        />
      </section>
    );
  }

  if (state.status === "error") {
    return (
      <section className="ue-workspace-section" data-screen="SC-F02-03">
        <PageHeader eyebrow="Người tổ chức" title="Đề xuất và sự kiện" />
        <ErrorState
          title="Không thể tải danh sách đề xuất"
          message={state.message}
          onRetry={handleRetry}
        />
      </section>
    );
  }

  const filtered = selectedClub
    ? state.proposals.filter((item) => item.clubId === selectedClub)
    : state.proposals;

  const rows: ProposalListRow[] = filtered.map((proposal) => ({
    id: proposal.id,
    title: proposal.title,
    href: `/proposals/${proposal.id}`,
    editHref:
      proposal.status === "DRAFT" || proposal.status === "CHANGES_REQUESTED"
        ? `/proposals/${proposal.id}/edit`
        : undefined,
    startLabel: formatDateTimeGmt7(proposal.eventStart),
    status: proposal.status,
    statusLabel: EVENT_STATUS_LABELS[proposal.status],
    clubName: proposal.club.name,
    approvalUnitName: proposal.approvalUnit.name,
    location: proposal.location,
  }));

  return (
    <ProposalListView
      clubs={state.clubs.map((club) => ({ id: club.id, name: club.name }))}
      clubLabel="Lọc theo CLB"
      selectedClub={selectedClub}
      onSelectClub={setSelectedClub}
      allowAllClubs
      allClubsLabel="Tất cả CLB được phân công"
      createHref="/proposals/new"
      createLabel="Tạo đề xuất"
      proposals={rows}
      showClubColumn
      showUnitColumn
      statusLabels={EVENT_STATUS_LABELS}
    />
  );
}
