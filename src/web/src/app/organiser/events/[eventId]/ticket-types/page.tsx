import TicketTypesManager from "./ticket-types-manager";
import { ManagementPageShell } from "../../../../_unievent/shell";

export default async function OrganiserEventTicketTypesPage({
  params,
}: {
  params: Promise<{ eventId: string }>;
}) {
  const { eventId } = await params;

  return (
    <ManagementPageShell>
      <TicketTypesManager eventId={eventId} />
    </ManagementPageShell>
  );
}
