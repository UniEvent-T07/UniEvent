import PublicEventDetail from "@/components/public-event-detail";
import { PublicEvent } from "../../_unievent/public";
import { PublicEventSource } from "../../_unievent/shell";

export default async function EventPage({ params, searchParams }: {
  params: Promise<{ eventId: string }>;
  searchParams: Promise<{ ticket?: string | string[] }>;
}) {
  const [{ eventId }, { ticket }] = await Promise.all([params, searchParams]);
  const initialTicket = typeof ticket === "string" ? ticket : undefined;
  return (
    <PublicEventSource sample={<PublicEvent eventId={eventId} initialTicket={initialTicket} />}>
      <PublicEventDetail key={eventId} eventId={eventId} />
    </PublicEventSource>
  );
}
