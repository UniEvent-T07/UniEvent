import { describe, expect, it } from "vitest";
import { fromDateTimeLocalInput, toDateTimeLocalInput } from "./events-api";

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
