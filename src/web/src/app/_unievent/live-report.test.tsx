// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { LiveReport } from "./live-report";

const report = { id: "a", title: "Event A", club: { name: "Club A" }, issued: 3, rate: 66.7, revenue: 250000, at: "2026-12-06T11:05:00Z" };
const failed = () => new Response(null, { status: 503 });
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

it("distinguishes loading, unavailable, empty, last known and retry", async () => {
  const fetch = vi.fn().mockResolvedValueOnce(failed())
    .mockResolvedValueOnce(Response.json({ ...report, issued: 0, rate: 0, revenue: 0 }))
    .mockRejectedValueOnce(new Error()).mockResolvedValueOnce(Response.json(report));
  vi.stubGlobal("fetch", fetch);
  render(<LiveReport eventId="a" />);
  screen.getByText(/Đang tải số liệu/);
  await screen.findByText(/Không thể lấy số liệu/);
  expect(screen.queryByText("0,0%")).toBeNull();
  fireEvent.click(screen.getByText("Thử lại số liệu"));
  await screen.findByText(/Chưa có vé/);
  screen.getByText("0,0%");
  fireEvent.click(screen.getByText("Làm mới số liệu"));
  await screen.findByText(/Bản xem gần nhất/);
  fireEvent.click(screen.getByText("Thử lại số liệu"));
  await screen.findByText("66,7%");
  screen.getByText("250.000 VND");
  expect(screen.queryByText(/Bản xem gần nhất/)).toBeNull();
});

it("clears the previous event immediately and ignores late results", async () => {
  const fetch = vi.fn().mockResolvedValueOnce(Response.json(report))
    .mockImplementationOnce(() => new Promise(() => {})).mockResolvedValueOnce(failed());
  vi.stubGlobal("fetch", fetch);
  const view = render(<LiveReport eventId="a" />);
  await screen.findByText(report.title);
  fireEvent.click(screen.getByText("Làm mới số liệu"));
  view.rerender(<LiveReport eventId="b" />);
  expect(screen.queryByText(report.title)).toBeNull();
  expect(fetch.mock.calls[1][1].signal.aborted).toBe(true);
  await screen.findByText(/Không thể lấy số liệu/);
  expect(screen.queryByText("66,7%")).toBeNull();
});

it.each(["refresh", "csv"])("clears data on %s denial and never downloads an error", async action => {
  const click = vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});
  vi.stubGlobal("fetch", vi.fn().mockResolvedValueOnce(Response.json(report))
    .mockResolvedValueOnce(failed()).mockResolvedValueOnce(new Response(null, { status: 403 })));
  render(<LiveReport eventId="a" />);
  await screen.findByText(report.title);
  fireEvent.click(screen.getByText(action === "csv" ? "Xuất CSV" : "Làm mới số liệu"));
  fireEvent.click(await screen.findByText(action === "csv" ? "Thử lại xuất CSV" : "Thử lại số liệu"));
  await waitFor(() => screen.getByText(/không có quyền/));
  expect(screen.queryByText(report.title)).toBeNull();
  expect(screen.queryByText("66,7%")).toBeNull();
  expect(click).not.toHaveBeenCalled();
});

it("keeps initial unavailable state across failing retries without inventing zeros", async () => {
  const fetch = vi.fn()
    .mockResolvedValueOnce(failed())
    .mockResolvedValueOnce(failed())
    .mockResolvedValueOnce(Response.json(report));
  vi.stubGlobal("fetch", fetch);
  render(<LiveReport eventId="a" />);
  await screen.findByText(/Không thể lấy số liệu/);
  fireEvent.click(screen.getByText("Thử lại số liệu"));
  await waitFor(() => expect(fetch).toHaveBeenCalledTimes(2));
  screen.getByText(/Không thể lấy số liệu/);
  expect(screen.queryByText("0,0%")).toBeNull();
  expect(screen.queryByText(/Chưa có vé/)).toBeNull();
  fireEvent.click(screen.getByText("Thử lại số liệu"));
  await screen.findByText("66,7%");
  screen.getByText("250.000 VND");
});

it("clears last-known data and links to login on 401 expiry", async () => {
  vi.stubGlobal("fetch", vi.fn()
    .mockResolvedValueOnce(Response.json(report))
    .mockResolvedValueOnce(failed())
    .mockResolvedValueOnce(new Response(null, { status: 401 })));
  render(<LiveReport eventId="a" />);
  await screen.findByText(report.title);
  fireEvent.click(screen.getByText("Làm mới số liệu"));
  await screen.findByText(/Bản xem gần nhất/);
  fireEvent.click(screen.getByText("Thử lại số liệu"));
  await screen.findByText(/Phiên đã hết hạn/);
  expect(screen.queryByText(report.title)).toBeNull();
  expect(screen.queryByText("66,7%")).toBeNull();
  expect(screen.getByRole("link", { name: "Đăng nhập lại" }).getAttribute("href")).toBe("/login");
});

it.each([
  ["empty CSV", "", "text/csv; charset=utf-8"],
  ["non-CSV MIME type", "invalid", "text/csvx"],
])("rejects %s and downloads when CSV retry succeeds", async (_, body, contentType) => {
  const click = vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});
  const createObjectURL = vi.fn(() => "blob:f08-csv");
  const revokeObjectURL = vi.fn();
  const originalCreate = URL.createObjectURL;
  const originalRevoke = URL.revokeObjectURL;
  URL.createObjectURL = createObjectURL;
  URL.revokeObjectURL = revokeObjectURL;
  try {
    vi.stubGlobal("fetch", vi.fn()
      .mockResolvedValueOnce(Response.json(report))
      .mockResolvedValueOnce(new Response(body, { status: 200, headers: { "content-type": contentType } }))
      .mockResolvedValueOnce(new Response("\uFEFFticket_id,event_title\r\n", { status: 200, headers: { "content-type": "text/csv; charset=utf-8" } })));
    render(<LiveReport eventId="a" />);
    await screen.findByText(report.title);
    fireEvent.click(screen.getByText("Xuất CSV"));
    await screen.findByText(/Không thể xuất CSV/);
    expect(click).not.toHaveBeenCalled();
    expect(createObjectURL).not.toHaveBeenCalled();
    fireEvent.click(screen.getByText("Thử lại xuất CSV"));
    await screen.findByText(/Đã tạo tệp CSV và ghi nhật ký/);
    expect(createObjectURL).toHaveBeenCalledTimes(1);
    expect(click).toHaveBeenCalledTimes(1);
  } finally {
    URL.createObjectURL = originalCreate;
    URL.revokeObjectURL = originalRevoke;
  }
});

it("TC-F08-06 (fake clock): renders each of 20 connected updates within 5 seconds", async () => {
  vi.useFakeTimers();
  let committed = { ...report, issued: 0, revenue: 0, rate: 0 };
  vi.stubGlobal("fetch", vi.fn(() => Promise.resolve(Response.json({ ...committed }))));
  render(<LiveReport eventId="a" />);
  await act(async () => {
    await vi.advanceTimersByTimeAsync(0);
  });
  screen.getByText("0 VND");

  const samples: number[] = [];
  for (let step = 1; step <= 20; step++) {
    const committedAt = Date.now();
    committed = {
      ...report,
      issued: step,
      revenue: step * 50000,
      rate: Math.round((step * 1000) / 20) / 10,
      at: new Date(committedAt).toISOString(),
    };
    await act(async () => {
      await vi.advanceTimersByTimeAsync(2000);
    });
    screen.getByText((step * 50000).toLocaleString("vi-VN") + " VND");
    samples.push(Date.now() - committedAt);
  }
  expect(samples).toHaveLength(20);
  expect(samples.filter(ms => ms > 5000)).toEqual([]);
});

it("refreshes on a start-to-start interval without overlapping slow reads", async () => {
  vi.useFakeTimers();
  let snapshot = report;
  const fetch = vi.fn(() => {
    const captured = snapshot;
    return new Promise<Response>(resolve => {
      window.setTimeout(() => resolve(Response.json(captured)), 1600);
    });
  });
  vi.stubGlobal("fetch", fetch);
  render(<LiveReport eventId="a" />);
  snapshot = { ...report, revenue: 300000 };
  await act(() => vi.advanceTimersByTimeAsync(1999));
  expect(fetch).toHaveBeenCalledTimes(1);
  screen.getByText("250.000 VND");
  await act(() => vi.advanceTimersByTimeAsync(3001));
  screen.getByText("300.000 VND");
});

it("starts the next poll immediately after a timeout and replaces the last-known snapshot", async () => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date", "performance"] });
  const fetch = vi.fn()
    .mockResolvedValueOnce(Response.json(report))
    .mockImplementationOnce((_url: string, { signal }: RequestInit) => new Promise((_, reject) => {
      signal!.addEventListener("abort", () => reject(signal!.reason), { once: true });
    }))
    .mockResolvedValueOnce(Response.json({ ...report, revenue: 300000 }));
  vi.stubGlobal("fetch", fetch);
  render(<LiveReport eventId="a" />);
  await act(() => vi.advanceTimersByTimeAsync(2000));
  expect(fetch).toHaveBeenCalledTimes(2);
  await act(() => vi.advanceTimersByTimeAsync(3999));
  expect(fetch).toHaveBeenCalledTimes(2);
  await act(() => vi.advanceTimersByTimeAsync(1));
  screen.getByText(/Bản xem gần nhất/);
  await act(() => vi.advanceTimersByTimeAsync(1));
  expect(fetch).toHaveBeenCalledTimes(3);
  screen.getByText("300.000 VND");
  expect(screen.queryByText(/Bản xem gần nhất/)).toBeNull();
});
