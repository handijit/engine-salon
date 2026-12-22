import { expect, it } from "vitest";

import {
  createSectorWriter,
  daysFrom,
  kurus,
  workdaysBefore,
} from "@handijitcom/engine-salon/sqlite";

import { openSalon } from "../support/salon";

it("counts the days a salon worked, the oldest first", () => {
  // 20 December 2026 is a Sunday.
  expect(workdaysBefore("2026-12-22", 3)).toEqual([
    "2026-12-18",
    "2026-12-19",
    "2026-12-21",
  ]);
});

it("finds a value by its label and writes the one a list has not", () => {
  const write = createSectorWriter(openSalon().call);
  const group = write.value("service_group", "Saç");
  expect(write.value("service_group", "Saç")).toBe(group);
  const region = write.value("attribute", "Kol", { minutes: 30 });
  expect(write.value("attribute", "Kol")).toBe(region);
  expect(() => write.named("catalog.service", "Kesim")).toThrow(
    'catalog.service: no "Kesim"'
  );
});

it("takes a visit from the arrival to the paid receipt, its card written on the way", () => {
  const salon = openSalon();
  const write = createSectorWriter(salon.call);
  const elif = write.employee("Elif", "Usta");
  const colour = write.service("Boya", "Saç", 1_000, [
    ["Uygulama", "apply", 30, "Usta", 100],
    ["Bekleme", "wait", 30],
  ]);
  expect(write.named("catalog.service", "Boya").id).toBe(colour.id);
  const template = write.add("cards.template", {
    name: "Renk kartı",
    fields: [
      { label: "Oksidan", kind: "choice", detail: "%3; %6", required: true },
      { label: "Bekleme", kind: "number", detail: "dk", required: false },
      { label: "Not", kind: "text", required: false },
    ],
  });
  const derya = write.client("Derya", "0532 111 22 33");
  const item = [{ service: colour, staff: elif }];
  const paid = write.visit(derya, "2026-12-22", "13:00", item, {
    during: (appointment) =>
      write.card(
        derya,
        template,
        { Oksidan: "%6", Bekleme: 35, Not: "Diplerde sıcak" },
        { appointment }
      ),
  });
  expect(salon.get("billing.receipt", paid)).toMatchObject({
    status: "paid",
  });
  expect(salon.list("cards.card").rows[0]?.["summary"]).toMatch(
    /%6.*35.*Diplerde sıcak/u
  );
  // Nothing is asked for what costs nothing.
  const free = write.service("Danışma", "Saç", 0, 15);
  write.visit(derya, "2026-12-22", "15:00", [{ service: free, staff: elif }], {
    method: "cash",
  });
  // Whoever is free takes it.
  const attribute = write.value("attribute", "Kol");
  expect(
    write.book(derya, "2026-12-23", "10:00", [{ service: free, attribute }])
  ).toEqual(expect.any(String));
  write.closeDay();
  expect(salon.call("treasury.session.list", {})).toMatchObject({ total: 1 });
  expect(kurus(12.5)).toBe(1_250);
  expect(daysFrom("2026-12-31", 1)).toBe("2027-01-01");
});
