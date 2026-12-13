import { expect, it } from "vitest";
import { createFixtures, hasRole } from "./fixtures";
import { csvFor } from "./reporting";

it("exports the agreed labels for issued tickets in the selected event", () => {
  const data = createFixtures();
  const rows = csvFor(data, "evt_published_paid").trim().split("\r\n").slice(1);
  expect(rows).toHaveLength(3);
  expect(rows.every((row) => row.includes(',"PAID",'))).toBe(true);
  expect(rows.map((row) => row.split(",").at(-1))).toEqual([
    '"Not Checked In"', '"Checked In"', '"Checked Out"',
  ]);
  const free = csvFor(data, "evt_published_free");
  expect(free).toContain(',"FREE",');
  expect(free).not.toContain(',"PAID",');
});

it("does not label an unconfirmed paid ticket as free", () => {
  const data = createFixtures();
  const order = data.sales.reservations.find((item) => item.id === "res_issued_paid")!;
  delete order.confirmedAt;
  expect(() => csvFor(data, order.eventId)).toThrow("Giá vé");
});

it("keeps both reporting events in club A and denies club B", () => {
  const data = createFixtures();
  const owner = data.accounts.find((user) => user.id === "usr_organiser_club_a")!;
  const other = data.accounts.find((user) => user.id === "usr_organiser_club_b")!;
  for (const id of ["evt_published_paid", "evt_published_free"]) {
    const event = data.events.find((item) => item.id === id)!;
    expect(hasRole(owner, "ORGANISER", event.clubId)).toBe(true);
    expect(hasRole(other, "ORGANISER", event.clubId)).toBe(false);
  }
});
