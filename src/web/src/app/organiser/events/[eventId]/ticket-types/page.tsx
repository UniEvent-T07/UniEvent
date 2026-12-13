import TicketTypesManager from "./ticket-types-manager";

export default async function OrganiserEventTicketTypesPage({
  params,
}: {
  params: Promise<{ eventId: string }>;
}) {
  const { eventId } = await params;

  return (
    <>
      <h1>Cấu hình loại vé</h1>
      <TicketTypesManager eventId={eventId} />
    </>
  );
}
