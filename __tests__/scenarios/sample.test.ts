import { ALL_RECORDS } from "@handijitcom/engine-salon";
import { createSectorWriter } from "@handijitcom/engine-salon/sqlite";
import { expect, it } from "vitest";

import { SAMPLE } from "../../host/sample";
import { openSalon } from "../support/salon";
import type { Salon } from "../support/salon";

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

it("goes whole after the nights since; what a record of your own leans on stays", () => {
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
  salon.call("sample.clear");
  expect(salon.list("party.client").total).toBe(1);
  expect(salon.list("catalog.service").rows).toMatchObject([
    { id: manicure?.id },
  ]);
});

it("says a fault as a fault, not as a record of your own", () => {
  const salon = openSalon({ sector: { sample: SAMPLE } });
  salon.call("sample.load");
  salon.engine().data.db.exec("DROP TABLE salon_visit_rhythm");
  expect(() => salon.call("sample.clear")).toThrow();
  expect(salon.list("party.client").total).toBe(6);
});

/** A sale of the salon's own, paid in cash; the first one opens the till. */
const sell = (salon: Salon, lira: number): void => {
  const write = createSectorWriter(salon.call);
  const service = write.service("Kendi hizmetim", "Saç", lira, 30);
  write.pay(write.receipt("Kapıdan gelen", [[service]]), [["cash", lira]]);
};
const tills = (salon: Salon) =>
  salon.call<{
    tills: { summary: { expected: number; session: { id: string } } }[];
  }>("treasury.session.read").tills;

it("loads beside a till the salon opened, and leaves its money when it goes", () => {
  const salon = openSalon({ sector: { sample: SAMPLE } });
  sell(salon, 600);
  const [own] = tills(salon);
  salon.call("sample.load");
  expect(salon.list("party.client").total).toBe(6);
  salon.call("sample.clear");
  expect(salon.list("party.client").total).toBe(0);
  expect(tills(salon)).toMatchObject([
    { summary: { expected: 60_000, session: { id: own?.summary.session.id } } },
  ]);
  expect(salon.call("treasury.session.list", {})).toMatchObject({ total: 1 });
});

it("goes from under the money the salon took while it was loaded", () => {
  const salon = openSalon({ sector: { sample: SAMPLE } });
  salon.call("sample.load");
  sell(salon, 600);
  salon.call("sample.clear");
  expect(salon.list("party.client").total).toBe(0);
  expect(salon.list("billing.receipt").total).toBe(1);
  expect(tills(salon)).toMatchObject([{ summary: { expected: 60_000 } }]);
  // And again, beside what is left.
  salon.call("sample.load");
  salon.call("sample.clear");
  expect(tills(salon)).toMatchObject([{ summary: { expected: 60_000 } }]);
});

it("is not loaded behind a day the salon counted", () => {
  const salon = openSalon({ sector: { sample: SAMPLE } });
  sell(salon, 600);
  createSectorWriter(salon.call).closeDay();
  // Its two weeks would stand before a counted day.
  expect(() => salon.call("sample.load")).toThrow("tarihinde kapatıldı");
  expect(salon.list("party.client").total).toBe(0);
  expect(salon.list("billing.receipt").total).toBe(1);
});

it("answers a copy of any of its records, or refuses it in words", () => {
  const salon = openSalon({ sector: { sample: SAMPLE } });
  salon.call("sample.load");
  const raw: string[] = [];
  for (const { channel = "", ...record } of ALL_RECORDS) {
    const [first] = salon.list(channel).rows;
    if (first === undefined) continue;
    const row = salon.get(channel, first.id);
    const copy = Object.fromEntries(
      Object.entries(record.fields)
        .filter(([name, field]) => field.readOnly !== true && name in row)
        .map(([name]) => [name, row[name]])
    );
    try {
      salon.call(`${channel}:save`, copy);
    } catch (error) {
      if (!("code" in (error as object)) || /constraint/iu.test(String(error)))
        raw.push(`${record.id}: ${String(error)}`);
    }
  }
  expect(raw).toEqual([]);
});
