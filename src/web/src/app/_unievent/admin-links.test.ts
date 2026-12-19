import { expect, it } from "vitest";
import { authReturnTarget } from "./auth-links";
import { roleLinks } from "./shell";

it("uses real administrator pages and keeps sample links separate", () => {
  const account = {
    id: "user",
    displayName: "User",
    roles: [{ role: "ADMINISTRATOR" as const, scopeType: null, scopeId: null }],
  };
  for (const path of ["roles", "organisations", "accounts", "audit"]) {
    const url = `/admin/${path}`;
    expect(authReturnTarget(url)).toBe(url);
    expect(roleLinks(account, false)).toContainEqual(
      expect.objectContaining({ href: url }),
    );
    expect(roleLinks(account, true)).toContainEqual(
      expect.objectContaining({ href: `/workspace/${path}` }),
    );
  }
  expect(authReturnTarget("/admin/unknown")).toBeNull();
  expect(authReturnTarget("//other.example/admin/audit")).toBeNull();
});
