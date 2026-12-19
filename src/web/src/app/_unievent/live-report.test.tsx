// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { LiveReport } from "./live-report";

const report = { id: "a", title: "Event A", club: { name: "Club A" }, issued: 3, rate: 66.7, revenue: 250000, at: "2026-12-06T11:05:00Z" };
const failed = () => new Response(null, { status: 503 });
afterEach(() => {
  cleanup();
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
