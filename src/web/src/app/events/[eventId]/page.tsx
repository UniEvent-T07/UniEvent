import { PublicEvent } from "../../_unievent/public";

export default async function EventPage({ params, searchParams }: {
  params: Promise<{ eventId: string }>;
  searchParams: Promise<{ ticket?: string | string[] }>;
}) {
  const [{ eventId }, { ticket }] = await Promise.all([params, searchParams]);
  return <PublicEvent eventId={eventId} initialTicket={typeof ticket === "string" ? ticket : undefined} />;
}
