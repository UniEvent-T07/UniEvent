import ReviewQueue from "@/components/reviews/review-queue";
import { PageHeader } from "@/components/ui";
import { ManagementPageShell } from "../_unievent/shell";

export default function ReviewsPage() {
  return (
    <ManagementPageShell>
      <div className="ue-workspace-section">
        <PageHeader
          eyebrow="Người duyệt"
          title="Hàng đợi duyệt đề xuất"
          description="Xem xét các đề xuất đang chờ quyết định thuộc phạm vi đơn vị được phân công."
        />
        <ReviewQueue />
      </div>
    </ManagementPageShell>
  );
}
