export function formatVndAmount(priceVnd: number): string {
  if (priceVnd === 0) return "Miễn phí";
  return `${new Intl.NumberFormat("vi-VN").format(priceVnd)} VND`;
}

export function formatEventPriceRange(prices: readonly number[]): string {
  if (prices.length === 0) return "Chưa mở vé";
  const minPrice = Math.min(...prices);
  const maxPrice = Math.max(...prices);
  if (maxPrice === 0) return "Miễn phí";
  if (minPrice === maxPrice) return formatVndAmount(minPrice);
  if (minPrice === 0) return `Miễn phí – ${formatVndAmount(maxPrice)}`;
  return `Từ ${formatVndAmount(minPrice)}`;
}

export function formatTicketTypePriceLabel(
  ticketTypeName: string,
  priceVnd: number,
): string {
  const trimmedName = ticketTypeName.trim();
  const priceText = formatVndAmount(priceVnd);
  if (
    trimmedName.toLocaleLowerCase("vi") === priceText.toLocaleLowerCase("vi")
  ) {
    return trimmedName;
  }
  return `${trimmedName} · ${priceText}`;
}

export type TicketAvailabilityLike = {
  salesStart: string;
  salesEnd: string;
  availableCount: number;
};

export type PublicTicketAvailabilitySummary = {
  openTierCount: number;
  openAvailableSeats: number;
  upcomingTierCount: number;
  closedTierCount: number;
  hasBookableSeats: boolean;
  summaryText: string;
};

export function summarizePublicTicketAvailability(
  ticketTypes: readonly TicketAvailabilityLike[],
  now = Date.now(),
): PublicTicketAvailabilitySummary {
  if (ticketTypes.length === 0) {
    return {
      openTierCount: 0,
      openAvailableSeats: 0,
      upcomingTierCount: 0,
      closedTierCount: 0,
      hasBookableSeats: false,
      summaryText: "Sự kiện chưa có loại vé khả dụng.",
    };
  }

  let openTierCount = 0;
  let openAvailableSeats = 0;
  let upcomingTierCount = 0;
  let closedTierCount = 0;

  for (const tt of ticketTypes) {
    const start = Date.parse(tt.salesStart);
    const end = Date.parse(tt.salesEnd);
    if (Number.isFinite(start) && now < start) {
      upcomingTierCount += 1;
      continue;
    }
    if (Number.isFinite(end) && now >= end) {
      closedTierCount += 1;
      continue;
    }
    openTierCount += 1;
    openAvailableSeats += Math.max(0, tt.availableCount);
  }

  if (openTierCount > 0 && openAvailableSeats > 0) {
    const tierSuffix =
      openTierCount === ticketTypes.length
        ? `trên ${openTierCount} loại vé.`
        : `(${openTierCount}/${ticketTypes.length} loại vé đang mở).`;
    return {
      openTierCount,
      openAvailableSeats,
      upcomingTierCount,
      closedTierCount,
      hasBookableSeats: true,
      summaryText: `Còn ${openAvailableSeats} suất đang mở bán ${tierSuffix}`,
    };
  }

  if (openTierCount > 0) {
    return {
      openTierCount,
      openAvailableSeats: 0,
      upcomingTierCount,
      closedTierCount,
      hasBookableSeats: false,
      summaryText:
        upcomingTierCount > 0
          ? "Các loại vé đang mở bán đã hết suất; vẫn còn đợt vé sắp mở bán."
          : "Các loại vé đang mở bán đã hết suất.",
    };
  }

  if (upcomingTierCount > 0) {
    return {
      openTierCount: 0,
      openAvailableSeats: 0,
      upcomingTierCount,
      closedTierCount,
      hasBookableSeats: false,
      summaryText: "Chưa đến thời gian mở bán cho các loại vé hiện có.",
    };
  }

  return {
    openTierCount: 0,
    openAvailableSeats: 0,
    upcomingTierCount: 0,
    closedTierCount,
    hasBookableSeats: false,
    summaryText: "Tất cả loại vé đã đóng thời gian bán.",
  };
}
