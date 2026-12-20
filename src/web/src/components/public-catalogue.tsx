"use client";

import { useEffect, useState } from "react";
import {
  EventCatalogueView,
  EventStatusBadge,
  getTicketWindowLabel,
  useSalesWindowNow,
  type CatalogueEventCardData,
} from "./ui";
import {
  EVENT_STATUS_LABELS,
  fetchApiJson,
  formatDateTimeGmt7,
  formatEventPriceRange,
  type EventStatus,
  type PublicEventItem,
} from "../lib/events-api";

type State =
  | { status: "loading" }
  | { status: "error"; message: string }
  | { status: "ready"; events: PublicEventItem[] };

export function StatusBadge({ status }: { status: EventStatus }) {
  return (
    <EventStatusBadge status={status} label={EVENT_STATUS_LABELS[status]} />
  );
}

export default function PublicCatalogue() {
  const [state, setState] = useState<State>({ status: "loading" });
  const [reloadCount, setReloadCount] = useState(0);
  const allTicketWindows =
    state.status === "ready"
      ? state.events.flatMap((event) => event.ticketTypes)
      : [];
  const now = useSalesWindowNow(allTicketWindows);

  useEffect(() => {
    const controller = new AbortController();

    async function run() {
      try {
        const events = await fetchApiJson<PublicEventItem[]>("/api/events", {
          signal: controller.signal,
        });
        setState({ status: "ready", events });
      } catch {
        if (!controller.signal.aborted) {
          setState({
            status: "error",
            message: "Không thể tải danh sách sự kiện công khai.",
          });
        }
      }
    }

    void run();
    return () => controller.abort();
  }, [reloadCount]);

  function handleRetry() {
    setState({ status: "loading" });
    setReloadCount((n) => n + 1);
  }

  const cards: CatalogueEventCardData[] =
    state.status === "ready"
      ? state.events.map((event) => {
          const prices = event.ticketTypes.map((tt) => tt.priceVnd);
          const minPrice = prices.length > 0 ? Math.min(...prices) : null;
          const hasFreeTickets = prices.some((price) => price === 0);
          const hasPaidTickets = prices.some((price) => price > 0);
          return {
            id: event.id,
            title: event.title,
            poster: event.poster,
            dateLabel: `${formatDateTimeGmt7(event.eventStart)} (GMT+7)`,
            location: event.location,
            clubName: event.club.name,
            minPrice,
            priceLabel: formatEventPriceRange(prices),
            isFree: hasFreeTickets && !hasPaidTickets,
            hasFreeTickets,
            hasPaidTickets,
            ticketStateLabel: getTicketWindowLabel(event.ticketTypes, now),
          };
        })
      : [];

  return (
    <EventCatalogueView
      events={cards}
      loading={state.status === "loading"}
      error={state.status === "error" ? state.message : undefined}
      onRetry={handleRetry}
    />
  );
}
