"use client";

import Link from "next/link";
import { useState } from "react";
import {
  ArrowRight,
  Calendar,
  MapPin,
  SearchX,
  Sparkles,
  Ticket,
} from "lucide-react";
import { EventCard, type CatalogueEventCardData } from "./event-card";
import { SearchInput } from "./search-input";
import { EmptyState, ErrorState, SkeletonCardGrid } from "./states";

type PriceFilter = "all" | "free" | "paid";

export function EventCatalogueView({
  events,
  loading,
  error,
  onRetry,
  sampleBadge = false,
}: {
  events: CatalogueEventCardData[];
  loading: boolean;
  error?: string;
  onRetry?: () => void;
  sampleBadge?: boolean;
}) {
  const [search, setSearch] = useState("");
  const [priceFilter, setPriceFilter] = useState<PriceFilter>("all");

  const matchesFree = (event: CatalogueEventCardData) =>
    event.hasFreeTickets ?? event.isFree;
  const matchesPaid = (event: CatalogueEventCardData) =>
    event.hasPaidTickets ?? (!event.isFree && event.minPrice !== null);

  const normalizedQuery = search.trim().toLocaleLowerCase("vi");
  const filteredEvents = events.filter((event) => {
    const matchesSearch =
      !normalizedQuery ||
      `${event.title} ${event.location} ${event.clubName ?? ""}`
        .toLocaleLowerCase("vi")
        .includes(normalizedQuery);
    if (!matchesSearch) return false;
    if (priceFilter === "free") return matchesFree(event);
    if (priceFilter === "paid") return matchesPaid(event);
    return true;
  });

  const featured = events[0] ?? null;
  const freeCount = events.filter(matchesFree).length;
  const paidCount = events.filter(matchesPaid).length;

  return (
    <div className="ue-catalogue" data-screen="SC-F01-03">
      <section className="ue-hero" aria-label="Giới thiệu UniEvent">
        <div className="ue-hero-pattern" aria-hidden="true" />
        <div className="ue-hero-grid">
          <div className="ue-hero-copy">
            <span className="ue-hero-eyebrow">
              <Sparkles size={14} aria-hidden="true" />
              <span>VNU-HCMUS · Cổng sự kiện sinh viên</span>
            </span>
            <h1 className="ue-hero-title">
              Khám phá. Kết nối.{" "}
              <br />
              Trải nghiệm.
            </h1>
            <p className="ue-hero-subtitle">
              Tìm hội thảo và sự kiện CLB trong trường — đặt vé VietQR, check-in nhanh bằng mã QR.
            </p>

            <div className="ue-hero-controls">
              <SearchInput
                label="Tìm sự kiện"
                hideLabel
                variant="hero"
                value={search}
                onChange={setSearch}
                placeholder="Tìm sự kiện, CLB, địa điểm…"
              />
              <a className="ue-hero-cta" href="#event-list">
                <span>Xem sự kiện</span>
                <ArrowRight size={16} aria-hidden="true" />
              </a>
            </div>
          </div>

          {featured ? (
            <Link
              href={`/events/${encodeURIComponent(featured.id)}`}
              className="ue-spotlight-card"
            >
              <div className="ue-spotlight-media">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img
                  src={featured.poster}
                  alt={`Poster ${featured.title}`}
                  className="ue-spotlight-img"
                />
                <span className="ue-spotlight-tag">Sự kiện nổi bật</span>
              </div>
              <div className="ue-spotlight-body">
                <span className="ue-spotlight-date">
                  <Calendar size={14} aria-hidden="true" />
                  <span>{featured.dateLabel}</span>
                </span>
                <strong className="ue-spotlight-title">{featured.title}</strong>
                <div className="ue-spotlight-footer">
                  <span className="ue-spotlight-loc">
                    <MapPin size={14} aria-hidden="true" />
                    <span>{featured.location}</span>
                  </span>
                  <span className="ue-spotlight-price">
                    <Ticket size={13} aria-hidden="true" />
                    <span>{featured.priceLabel}</span>
                  </span>
                </div>
              </div>
            </Link>
          ) : (
            <div className="ue-spotlight-placeholder" aria-hidden="true">
              <div className="ue-spotlight-placeholder-inner">
                <Sparkles size={24} />
                <strong>UniEvent Campus</strong>
                <span>Vé điện tử QR · Thanh toán VietQR tự động</span>
              </div>
            </div>
          )}
        </div>
      </section>

      <section id="event-list" className="ue-catalogue-section" aria-labelledby="catalogue-list-heading">
        <div className="ue-section-toolbar">
          <div className="ue-section-heading-group">
            <div className="ue-section-title-row">
              <h2 id="catalogue-list-heading" className="ue-section-title">
                Sự kiện đã công bố
              </h2>
              {!loading && !error && (
                <span className="ue-count-pill">{filteredEvents.length} sự kiện</span>
              )}
              {sampleBadge && (
                <span className="ue-mode-pill">Dữ liệu mẫu</span>
              )}
            </div>
            <p className="ue-section-subtitle">
              Chọn sự kiện để xem lịch trình, loại vé khả dụng và giữ chỗ trực tuyến.
            </p>
          </div>

          {!loading && !error && events.length > 0 && (
            <div className="ue-filter-chips" role="group" aria-label="Lọc theo mức giá vé">
              <button
                type="button"
                className={`ue-chip ${priceFilter === "all" ? "is-active" : ""}`}
                aria-pressed={priceFilter === "all"}
                onFocus={(event) => {
                  event.currentTarget.scrollIntoView?.({
                    inline: "nearest",
                    block: "nearest",
                    behavior: "auto",
                  });
                }}
                onClick={() => setPriceFilter("all")}
              >
                Tất cả ({events.length})
              </button>
              <button
                type="button"
                className={`ue-chip ${priceFilter === "free" ? "is-active" : ""}`}
                aria-pressed={priceFilter === "free"}
                onFocus={(event) => {
                  event.currentTarget.scrollIntoView?.({
                    inline: "nearest",
                    block: "nearest",
                    behavior: "auto",
                  });
                }}
                onClick={() => setPriceFilter("free")}
              >
                Miễn phí ({freeCount})
              </button>
              <button
                type="button"
                className={`ue-chip ${priceFilter === "paid" ? "is-active" : ""}`}
                aria-pressed={priceFilter === "paid"}
                onFocus={(event) => {
                  event.currentTarget.scrollIntoView?.({
                    inline: "nearest",
                    block: "nearest",
                    behavior: "auto",
                  });
                }}
                onClick={() => setPriceFilter("paid")}
              >
                Có thu phí ({paidCount})
              </button>
            </div>
          )}
        </div>

        {loading ? (
          <div className="stack">
            <p className="sr-only" role="status">
              Đang tải danh sách sự kiện…
            </p>
            <SkeletonCardGrid count={3} />
          </div>
        ) : error ? (
          <ErrorState
            title="Không thể tải danh sách sự kiện"
            message={error}
            onRetry={onRetry}
          />
        ) : filteredEvents.length === 0 ? (
          <EmptyState
            icon={<SearchX size={24} />}
            title={
              search || priceFilter !== "all"
                ? "Không tìm thấy sự kiện phù hợp"
                : "Chưa có sự kiện công khai"
            }
            description={
              search || priceFilter !== "all"
                ? "Thử thay đổi từ khóa tìm kiếm hoặc xóa bộ lọc mức giá để xem toàn bộ sự kiện đang mở."
                : "Các sự kiện sau khi được duyệt và công bố sẽ xuất hiện tại đây."
            }
            action={
              (search || priceFilter !== "all") && (
                <button
                  type="button"
                  className="secondary"
                  onClick={() => {
                    setSearch("");
                    setPriceFilter("all");
                  }}
                >
                  Xóa bộ lọc
                </button>
              )
            }
          />
        ) : (
          <div className="ue-event-grid">
            {filteredEvents.map((event, index) => (
              <EventCard key={event.id} event={event} priority={index < 3} />
            ))}
          </div>
        )}
      </section>
    </div>
  );
}
