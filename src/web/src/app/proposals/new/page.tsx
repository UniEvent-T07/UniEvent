import ProposalForm from "@/components/proposals/proposal-form";
import { PageHeader } from "@/components/ui";
import { ManagementPageShell } from "../../_unievent/shell";

export default function NewProposalPage() {
  return (
    <ManagementPageShell>
      <div className="ue-workspace-section">
        <PageHeader
          backHref="/proposals"
          backLabel="Danh sách đề xuất"
          eyebrow="Người tổ chức"
          title="Tạo đề xuất sự kiện"
          description="Điền đầy đủ thông tin sự kiện, thời gian, địa điểm và poster để lưu bản nháp."
        />
        <ProposalForm />
      </div>
    </ManagementPageShell>
  );
}
