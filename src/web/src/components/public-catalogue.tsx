"use client";

import { useEffect, useState } from "react";
import {
  EventCatalogueView,
  EventStatusBadge,
  getTicketWindowLabel,
  type CatalogueEventCardData,
} from "./ui";
import {
  EVENT_STATUS_LABELS,
  fetchApiJson,
  formatDateTimeGmt7,
  formatVnd,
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

function formatCataloguePrice(prices: number[]): string {
  if (prices.length === 0) return "Chưa mở vé";
  const minPrice = Math.min(...prices);
  if (minPrice === 0) return "Miễn phí";
  const distinct = new Set(prices).size;
  return distinct > 1 ? `Từ ${formatVnd(minPrice)}` : formatVnd(minPrice);
}

export default function PublicCatalogue() {
  const [state, setState] = useState<State>({ status: "loading" });
  const [reloadCount, setReloadCount] = useState(0);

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
          return {
            id: event.id,
            title: event.title,
            poster: event.poster,
            dateLabel: `${formatDateTimeGmt7(event.eventStart)} (GMT+7)`,
            location: event.location,
            clubName: event.club.name,
            minPrice,
            priceLabel: formatCataloguePrice(prices),
            isFree: minPrice === 0,
            ticketStateLabel: getTicketWindowLabel(event.ticketTypes),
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
