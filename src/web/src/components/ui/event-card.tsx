import Link from "next/link";
import { ArrowUpRight, Building2, Calendar, MapPin, Ticket } from "lucide-react";

export type CatalogueEventCardData = {
  id: string;
  title: string;
  poster: string;
  dateLabel: string;
  location: string;
  clubName?: string;
  minPrice: number | null;
  priceLabel: string;
  isFree: boolean;
  hasFreeTickets?: boolean;
  hasPaidTickets?: boolean;
  ticketStateLabel?: string;
};

export function getTicketWindowLabel(
  tickets: ReadonlyArray<{ salesStart: string; salesEnd: string }>,
): string | undefined {
  if (!tickets.length) return undefined;
  const now = Date.now();
  const hasOpen = tickets.some(
    (t) => Date.parse(t.salesStart) <= now && now < Date.parse(t.salesEnd),
  );
  if (hasOpen) return "Đang mở bán";
  const hasUpcoming = tickets.some((t) => now < Date.parse(t.salesStart));
  if (hasUpcoming) return "Sắp mở bán";
  return "Đã đóng bán";
}

export function EventCard({
  event,
  priority = false,
}: {
  event: CatalogueEventCardData;
  priority?: boolean;
}) {
  return (
    <article className="ue-event-card">
      <Link href={`/events/${encodeURIComponent(event.id)}`} className="ue-event-card-link">
        <div className="ue-event-media">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src={event.poster}
            alt={`Poster ${event.title}`}
            className="ue-event-img"
            loading={priority ? "eager" : "lazy"}
          />
          <div className="ue-event-media-badges">
            {event.isFree ? (
              <span className="ue-price-pill is-free">
                <span>Miễn phí</span>
              </span>
            ) : (
              <span />
            )}
            {event.ticketStateLabel && (
              <span className="ue-state-chip">{event.ticketStateLabel}</span>
            )}
          </div>
        </div>

        <div className="ue-event-body">
          <div className="ue-event-date-row">
            <Calendar size={14} aria-hidden="true" />
            <span>{event.dateLabel}</span>
          </div>

          <h3 className="ue-event-title">{event.title}</h3>

          <div className="ue-event-meta-list">
            {event.clubName && (
              <p className="ue-event-meta">
                <Building2 size={14} aria-hidden="true" />
                <span>{event.clubName}</span>
              </p>
            )}
            <p className="ue-event-meta">
              <MapPin size={14} aria-hidden="true" />
              <span>{event.location}</span>
            </p>
          </div>

          <div className="ue-event-footer">
            <span className={`ue-event-price-text ${event.isFree ? "is-free" : ""}`}>
              <Ticket size={14} aria-hidden="true" />
              <span>{event.priceLabel}</span>
            </span>
            <span className="ue-event-cta">
              <span>Xem chi tiết</span>
              <ArrowUpRight size={15} aria-hidden="true" />
            </span>
          </div>
        </div>
      </Link>
    </article>
  );
}
