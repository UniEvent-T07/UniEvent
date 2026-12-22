import ReviewHistory from "@/components/reviews/review-history";
import { PageHeader } from "@/components/ui";
import { ManagementPageShell } from "../../_unievent/shell";

export default function ReviewHistoryPage() {
  return (
    <ManagementPageShell>
      <div className="ue-workspace-section">
        <PageHeader
          backHref="/reviews"
          backLabel="Hàng đợi duyệt"
          eyebrow="Người duyệt"
          title="Lịch sử quyết định duyệt"
          description="Tra cứu các vòng duyệt đã ghi nhận trong đơn vị được phân công."
        />
        <ReviewHistory />
      </div>
    </ManagementPageShell>
  );
}
