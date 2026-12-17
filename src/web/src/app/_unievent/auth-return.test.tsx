// @vitest-environment jsdom

import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { HeaderLogin } from "./shell";
import { LoginPage, RegisterPage } from "./public";

const { replace } = vi.hoisted(() => ({ replace: vi.fn() }));

vi.mock("next/navigation", () => ({
  usePathname: () => window.location.pathname,
  useRouter: () => ({ replace }),
  useSearchParams: () => new URLSearchParams(window.location.search),
}));

vi.mock("./fixtures", async (importOriginal) => ({
  ...await importOriginal<typeof import("./fixtures")>(),
  fixtureMode: true,
}));

vi.mock("./shell", async (importOriginal) => ({
  ...await importOriginal<typeof import("./shell")>(),
  useUniEvent: () => ({
    auth: { state: "guest" },
    fixtures: {
      accounts: [{ id: "usr_attendee_new", displayName: "Người tham dự mới", locked: false, verified: true }],
    },
    signInSample: () => ({ roles: [{ role: "ATTENDEE" }] }),
  }),
}));

function open(path: string, Page: typeof LoginPage) {
  cleanup();
  window.history.replaceState(null, "", path);
  render(<Page />);
}

function followLink(name: string) {
  const link = screen.getByRole<HTMLAnchorElement>("link", { name });
  return link.pathname + link.search;
}

afterEach(() => {
  cleanup();
  replace.mockClear();
  vi.unstubAllGlobals();
});

it("restores the selected ticket after visiting account information from login", () => {
  const next = "/events/evt_published_paid?ticket=tt_locked";
  open("/login?" + new URLSearchParams({ next }), LoginPage);
  open(followLink("Thông tin tài khoản"), RegisterPage);
  const login = followLink("Về đăng nhập");
  expect(new URL(login, window.location.origin).searchParams.get("next")).toBe(next);

  open(login, LoginPage);
  fireEvent.change(screen.getByRole("combobox", { name: "Tài khoản mẫu" }), {
    target: { value: "usr_attendee_new" },
  });
  fireEvent.click(screen.getByRole("button", { name: "Mở phiên mẫu" }));
  expect(replace).toHaveBeenCalledWith(next);
});

it.each(["", "//example.com", "https://example.com"])(
  "uses ordinary auth links for an absent or external destination (%s)",
  (next) => {
    const query = next ? "?" + new URLSearchParams({ next }) : "";
    open("/login" + query, LoginPage);
    expect(followLink("Thông tin tài khoản")).toBe("/register");
    open("/register" + query, RegisterPage);
    expect(followLink("Về đăng nhập")).toBe("/login");
  },
);

it.each(["/register", "/login", "/events/evt_published_free"])(
  "keeps the event and ticket in the global login link on %s",
  (path) => {
    const next = "/events/evt_published_free?ticket=tt_free_open";
    window.history.replaceState(null, "", path.startsWith("/events") ? next : path + "?" + new URLSearchParams({ next }));
    render(<HeaderLogin />);
    expect(followLink("Đăng nhập")).toBe("/login?" + new URLSearchParams({ next }));
  },
);

it("offers Microsoft and pre-provisioned demo login only", async () => {
  const post = vi.fn().mockResolvedValue({ ok: false });
  vi.stubGlobal("fetch", post);
  open("/login", LoginPage);
  expect(screen.getByRole("button", { name: "Đăng nhập tài khoản demo" })).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "Đăng nhập bằng Microsoft" }));
  await screen.findByText(/Không thể mở trang Microsoft/);
  expect(post).toHaveBeenCalledWith("/api/auth/microsoft", expect.objectContaining({ method: "POST" }));
  open("/register", RegisterPage);
  expect(screen.queryByRole("textbox")).toBeNull();
});
