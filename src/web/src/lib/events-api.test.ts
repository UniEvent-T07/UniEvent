import { describe, expect, it } from "vitest";
import {
  ApiError,
  formatEventPriceRange,
  fromDateTimeLocalInput,
  localizeEventApiError,
  localizeEventApiFieldError,
  toDateTimeLocalInput,
} from "./events-api";

describe("GMT+7 datetime conversion (Asia/Ho_Chi_Minh)", () => {
  it("converts 09:00 GMT+7 to 02:00:00.000Z regardless of host timezone", () => {
    expect(fromDateTimeLocalInput("2026-12-20T09:00")).toBe(
      "2026-12-20T02:00:00.000Z",
    );
    expect(toDateTimeLocalInput("2026-12-20T02:00:45.123Z")).toBe(
      "2026-12-20T09:00",
    );
  });

  it("handles cross-day conversions between UTC and GMT+7 accurately", () => {
    // 03:30 GMT+7 on Dec 20 is 20:30Z on Dec 19
    expect(fromDateTimeLocalInput("2026-12-20T03:30")).toBe(
      "2026-12-19T20:30:00.000Z",
    );
    expect(toDateTimeLocalInput("2026-12-19T20:30:00.000Z")).toBe(
      "2026-12-20T03:30",
    );

    // 23:45 GMT+7 on Dec 20 is 16:45Z on Dec 20
    expect(toDateTimeLocalInput("2026-12-20T16:45:00.000Z")).toBe(
      "2026-12-20T23:45",
    );
  });

  it("rejects impossible calendar dates like Feb 30", () => {
    expect(fromDateTimeLocalInput("2026-02-30T09:00")).toBe("");
    expect(fromDateTimeLocalInput("2026-04-31T09:00")).toBe("");
  });
});

describe("Public price range & Vietnamese API error localization", () => {
  it("formats free, single-tier, mixed, and multi-tier ticket prices without 'Từ Miễn phí'", () => {
    expect(formatEventPriceRange([])).toBe("Chưa mở vé");
    expect(formatEventPriceRange([0])).toBe("Miễn phí");
    expect(formatEventPriceRange([0, 0])).toBe("Miễn phí");
    expect(formatEventPriceRange([50_000])).toBe("50.000 VND");
    expect(formatEventPriceRange([0, 50_000])).toBe("Miễn phí – 50.000 VND");
    expect(formatEventPriceRange([50_000, 120_000])).toBe("Từ 50.000 VND");
  });

  it("localizes known F02/F03 validation and domain errors into Vietnamese (DEF-21)", () => {
    expect(
      localizeEventApiFieldError("Poster must be a readable PNG or JPEG image."),
    ).toContain("Poster phải là ảnh PNG hoặc JPEG hợp lệ");
    expect(
      localizeEventApiFieldError(
        "Capacity (49) cannot be less than configured ticket quantity (50).",
      ),
    ).toContain("Sức chứa (49) không thể nhỏ hơn tổng số lượng vé đã cấu hình (50).");
    expect(
      localizeEventApiError(
        new ApiError(400, "Validation failed", "VALIDATION_ERROR"),
        "Fallback",
      ),
    ).toBe("Vui lòng kiểm tra lại các trường bị lỗi.");
    expect(
      localizeEventApiError(
        new ApiError(403, "Self-approval forbidden", "SELF_APPROVAL_FORBIDDEN"),
        "Fallback",
      ),
    ).toContain("không thể tự duyệt");
  });
});
