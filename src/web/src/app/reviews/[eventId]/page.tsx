import ReviewDetail from "@/components/reviews/review-detail";
import { ManagementPageShell } from "../../_unievent/shell";

export default async function ReviewDetailPage({
  params,
}: {
  params: Promise<{ eventId: string }>;
}) {
  const { eventId } = await params;
  return (
    <ManagementPageShell>
      <ReviewDetail eventId={eventId} />
    </ManagementPageShell>
  );
}
