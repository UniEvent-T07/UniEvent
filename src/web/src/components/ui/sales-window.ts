"use client";

import { useEffect, useState } from "react";

export type ComputedSalesState = "UPCOMING" | "ON_SALE" | "SOLD_OUT" | "ENDED";

export type SalesWindowLike = {
  salesStart: string;
  salesEnd: string;
};

export type BookableTierLike = SalesWindowLike & {
  availableCount: number;
};

export function computeTicketSalesState(
  tier: BookableTierLike,
  nowMs = Date.now(),
): ComputedSalesState {
  const start = Date.parse(tier.salesStart);
  const end = Date.parse(tier.salesEnd);
  if (Number.isFinite(start) && nowMs < start) {
    return "UPCOMING";
  }
  if (Number.isFinite(end) && nowMs >= end) {
    return "ENDED";
  }
  if (tier.availableCount <= 0) {
    return "SOLD_OUT";
  }
  return "ON_SALE";
}

export function isTicketTierBookable(
  tier: BookableTierLike,
  nowMs = Date.now(),
): boolean {
  return computeTicketSalesState(tier, nowMs) === "ON_SALE";
}

export function readCurrentTimestampMs(serverOffsetMs = 0): number {
  return Date.now() + serverOffsetMs;
}

export function findNextSalesWindowBoundary(
  windows: ReadonlyArray<SalesWindowLike>,
  nowMs: number,
): number | null {
  let nextBoundary: number | null = null;
  for (const win of windows) {
    for (const raw of [win.salesStart, win.salesEnd]) {
      const ts = Date.parse(raw);
      if (Number.isFinite(ts) && ts > nowMs) {
        if (nextBoundary === null || ts < nextBoundary) {
          nextBoundary = ts;
        }
      }
    }
  }
  return nextBoundary;
}

export function useSalesWindowNow(
  windows: ReadonlyArray<SalesWindowLike>,
  serverOffsetMs = 0,
): number {
  const [clockMs, setClockMs] = useState<number>(() => Date.now());
  const effectiveNow = clockMs + serverOffsetMs;
  const nextBoundary = findNextSalesWindowBoundary(windows, effectiveNow);

  useEffect(() => {
    const syncNow = () => setClockMs(Date.now());
    const handleVisibility = () => {
      if (document.visibilityState === "visible") {
        syncNow();
      }
    };
    document.addEventListener("visibilitychange", handleVisibility);
    window.addEventListener("focus", syncNow);

    let timer: number | null = null;
    if (nextBoundary !== null) {
      const currentEffective = Date.now() + serverOffsetMs;
      const delayMs = Math.min(
        2_147_483_647,
        Math.max(25, nextBoundary - currentEffective + 25),
      );
      timer = window.setTimeout(syncNow, delayMs);
    }

    return () => {
      if (timer !== null) window.clearTimeout(timer);
      document.removeEventListener("visibilitychange", handleVisibility);
      window.removeEventListener("focus", syncNow);
    };
  }, [clockMs, nextBoundary, serverOffsetMs]);

  return effectiveNow;
}
