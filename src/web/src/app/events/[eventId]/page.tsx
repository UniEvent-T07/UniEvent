import PublicEventDetail from "@/components/public-event-detail";

export default async function PublicEventPage({
  params,
}: {
  params: Promise<{ eventId: string }>;
}) {
  const { eventId } = await params;
  return <PublicEventDetail eventId={eventId} />;
}
