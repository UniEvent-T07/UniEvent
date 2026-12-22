import EventCheckersManager from "@/components/roles/event-checkers-manager";
import { ManagementPageShell } from "../../../../_unievent/shell";

export default async function OrganiserEventCheckersPage({
  params,
}: {
  params: Promise<{ eventId: string }>;
}) {
  const { eventId } = await params;

  return (
    <ManagementPageShell>
      <EventCheckersManager eventId={eventId} />
    </ManagementPageShell>
  );
}
