import { expect, it } from "vitest";

import { SAMPLE } from "../../host/sample";
import { openSalon } from "../support/salon";

it("loads the host's sample through the engine's own operations and removes it whole", () => {
  const salon = openSalon({ sector: { sample: SAMPLE } });
  salon.call("sample.load");
  expect(salon.list("party.client").total).toBe(6);
  expect(salon.list("billing.receipt").total).toBe(9);
  expect(salon.call("dashboard.today")).toMatchObject({
    receipts: { count: 2 },
  });
  expect(salon.call("treasury.session.list", {})).toMatchObject({ total: 4 });
  // The day is as the coming night would find it: the rent began, everyone due is to be called.
  const calls = () =>
    salon.call<{ total: number }>("followups.list", { view: "due" }).total;
  const called = calls();
  expect(called).toBe(2);
  expect(salon.call("personnel.rent.accrue")).toEqual({ charged: 0 });
  salon.call("shell.day.start");
  salon.call("shell.day.start");
  expect(calls()).toBe(called);
  // What the card counts is what its Ziyaretler lists.
  for (const client of salon.list("party.client").rows)
    expect(salon.call("calendar.visits", { client: client.id })).toHaveLength(
      Number(client["visit_count"])
    );
  salon.call("sample.clear");
  expect(salon.list("party.client").total).toBe(0);
  expect(salon.list("billing.receipt").total).toBe(0);
});

it("goes whole after the nights since, but not while a record of your own leans on it", () => {
  const salon = openSalon({ sector: { sample: SAMPLE } });
  salon.call("sample.load");
  salon.days(14);
  // January's rent, the nights' calls: written after the load, for the sample's people.
  expect(salon.call("personnel.rent.accrue")).toEqual({ charged: 1 });
  salon.call("shell.day.start");
  salon.call("sample.clear");
  expect(salon.list("staff.employee").total).toBe(0);
  expect(
    salon.call<{ total: number }>("followups.list", { view: "due" }).total
  ).toBe(0);

  salon.call("sample.load");
  const mine = salon.client("Kendi Müşterim");
  const [manicure] = salon.list("catalog.service", { search: "Manikür" }).rows;
  salon.call("calendar.appointment.book", {
    client: mine.id,
    items: [{ service: manicure?.id }],
    startsAt: "2027-01-08T15:00",
    override: "Deneme",
  });
  expect(salon.refusal("sample.clear", {})).toBe("CONFLICT");
  expect(salon.list("party.client").total).toBe(7);
});

it("says a fault as a fault, not as a record of your own", () => {
  const salon = openSalon({ sector: { sample: SAMPLE } });
  salon.call("sample.load");
  salon.engine().data.db.exec("DROP TABLE salon_visit_rhythm");
  expect(() => salon.call("sample.clear")).toThrow();
  expect(salon.list("party.client").total).toBe(6);
});
