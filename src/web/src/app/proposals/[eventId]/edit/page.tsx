import ProposalForm from "@/components/proposals/proposal-form";
import { PageHeader } from "@/components/ui";
import { ManagementPageShell } from "../../../_unievent/shell";

export default async function EditProposalPage({
  params,
}: {
  params: Promise<{ eventId: string }>;
}) {
  const { eventId } = await params;
  return (
    <ManagementPageShell>
      <div className="ue-workspace-section">
        <PageHeader
          backHref={`/proposals/${eventId}`}
          backLabel="Chi tiết đề xuất"
          eyebrow="Người tổ chức"
          title="Chỉnh sửa đề xuất"
          description="Cập nhật nội dung đề xuất trước khi gửi hoặc gửi lại đơn vị duyệt."
        />
        <ProposalForm eventId={eventId} />
      </div>
    </ManagementPageShell>
  );
}
