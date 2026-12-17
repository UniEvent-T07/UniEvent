import EventCheckersManager from "@/components/roles/event-checkers-manager";

export default async function OrganiserEventCheckersPage({
  params,
}: {
  params: Promise<{ eventId: string }>;
}) {
  const { eventId } = await params;

  return <EventCheckersManager eventId={eventId} />;
}
