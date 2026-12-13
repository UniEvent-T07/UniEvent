import ReviewDetail from "@/components/reviews/review-detail";

export default async function ReviewDetailPage({
  params,
}: {
  params: Promise<{ eventId: string }>;
}) {
  const { eventId } = await params;
  return <ReviewDetail eventId={eventId} />;
}
