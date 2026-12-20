import { ApiRouteGuard } from "@/app/_unievent/shell";
import MyTicketDetailView from "@/components/payments/my-ticket-detail";

export default async function MyTicketDetailPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  return (
    <ApiRouteGuard requireSession>
      <MyTicketDetailView ticketId={id} />
    </ApiRouteGuard>
  );
}
