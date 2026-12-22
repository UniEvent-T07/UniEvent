import { ApiRouteGuard } from "@/app/_unievent/shell";
import MyTicketsList from "@/components/payments/my-tickets-list";
import { PageHeader } from "@/components/ui";

export default function MyTicketsPage() {
  return (
    <ApiRouteGuard requireSession>
      <div className="stack">
        <PageHeader
          eyebrow="Người tham dự"
          title="Vé của tôi"
          description="Quản lý vé QR đã phát hành và theo dõi các đơn giữ chỗ đang xử lý."
        />
        <MyTicketsList />
      </div>
    </ApiRouteGuard>
  );
}
