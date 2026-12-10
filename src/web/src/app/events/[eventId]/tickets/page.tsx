import PublicTicketTypes from "./public-ticket-types";

export default async function PublicEventTicketsPage({
  params,
}: {
  params: Promise<{ eventId: string }>;
}) {
  const { eventId } = await params;

  return (
    <>
      <h1>Vé sự kiện</h1>
      <PublicTicketTypes eventId={eventId} />
    </>
  );
}
