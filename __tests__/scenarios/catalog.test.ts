import { newId } from "@handijitcom/data";
import { defineSalonProgram } from "@handijitcom/engine-salon";
import { describe, expect, it } from "vitest";

import { openSalon, price, tl } from "../support/salon";
import { versionOf } from "../support/salon";
import type { Row, Salon } from "../support/salon";

const REMOVED = { deleted_at: null };

/** Removes a record; the code it is refused with, if it is. */
const remove = (salon: Salon, channel: string, row: Row) =>
  salon.refusal(`${channel}:remove`, {
    id: row.id,
    version: salon.get(channel, row.id).version,
  });

describe("a service", () => {
  it("keeps its steps, places, region prices and materials", () => {
    const salon = openSalon();
    const oxide = salon.product("Oksidan", 90, { stock_kind: "cabin" });
    const region = salon.add("core.attribute", {
      label: "Koltuk altı",
      minutes: 15,
    });
    const assistant = salon.item("staff-role", "Asistan");
    const colour = salon.service("Kök boya", 900, {
      steps: [
        {
          name: "Uygulama",
          kind: "apply",
          minutes: 40,
          commission_share: 6_000,
        },
        { name: "Bekleme", kind: "wait", minutes: 35 },
        {
          name: "Fön",
          kind: "finish",
          minutes: 20,
          role: assistant,
          commission_share: 4_000,
        },
      ],
      needs: [
        { step: 1, kind: "chair", qty: 1 },
        { step: 3, kind: "chair", qty: 1, same_as: 1 },
      ],
      prices: [{ attribute: region.id, price: price(300) }],
      recipe: [{ product: oxide.id, qty: 600_000, disposable: true }],
      is_regional: true,
    });
    const stored = salon.get("catalog.service", colour.id);
    expect(stored).toMatchObject({
      duration: 95,
      is_regional: true,
      steps: [
        { name: "Uygulama", role: null, commission_share: 6_000 },
        { name: "Bekleme", commission_share: null },
        { name: "Fön", role: assistant },
      ],
      needs: [
        { step: 1, kind: "chair", same_as: null },
        { step: 3, kind: "chair", same_as: 1 },
      ],
      prices: [{ attribute: region.id, price: price(300) }],
      recipe: [{ product: oxide.id, qty: 600_000, disposable: true }],
    });
    // A region's own time is the time of the first step at work.
    const plan = (attribute: string | null) =>
      salon.call<{ minutes: number; steps: Record<string, unknown>[] }>(
        "catalog.service.duration",
        { items: [{ service: colour.id, attribute }] }
      );
    expect(plan(null).minutes).toBe(95);
    expect(plan(region.id).minutes).toBe(70);
    expect(plan(null).steps.map((step) => step["needsStaff"])).toEqual([
      true,
      false,
      true,
    ]);
    // A step that stays keeps its id; a name alone changes nothing below.
    const ids = plan(null).steps.map((step) => step["step"]);
    const named = salon.change("catalog.service", stored, { name: "Dip boya" });
    expect(plan(null).steps.map((step) => step["step"])).toEqual(ids);
    const fewer = salon.change("catalog.service", named, {
      steps: [{ name: "Uygulama", kind: "apply", minutes: 50 }],
      needs: null,
      is_regional: false,
      prices: [],
      recipe: [],
    });
    expect(fewer).toMatchObject({
      duration: 50,
      needs: [],
      prices: [],
      recipe: [],
    });
    expect(plan(null).steps[0]!["step"]).toBe(ids[0]);
  });

  it("says what is wrong with its rows", () => {
    const salon = openSalon();
    const region = salon.add("core.attribute", { label: "Sırt" });
    const oxide = salon.product("Oksidan", 90);
    const apply = { name: "Uygulama", kind: "apply", minutes: 30 };
    const refusal = (more: object) =>
      salon
        .answer<{ fields?: { field: string }[] }>("catalog.service:save", {
          name: "Deneme",
          service_group: salon.firstItem("service-group"),
          sale_price: price(1),
          vat_rate: 2_000,
          steps: [apply],
          ...more,
        })
        .fields?.map((issue) => issue.field);
    expect(refusal({ steps: [{ ...apply, kind: "wait" }] })).toEqual(["steps"]);
    expect(refusal({ steps: [{ ...apply, commission_share: 5_000 }] })).toEqual(
      ["steps"]
    );
    const chair = { step: 1, kind: "chair", qty: 1 };
    expect(refusal({ needs: [{ ...chair, step: 2 }] })).toEqual(["needs"]);
    expect(refusal({ needs: [{ ...chair, same_as: 1 }] })).toEqual(["needs"]);
    expect(refusal({ needs: [chair, chair] })).toEqual(["needs"]);
    const line = { attribute: region.id, price: 1 };
    expect(refusal({ prices: [line, line] })).toEqual(["prices"]);
    const material = { product: oxide.id, qty: 1 };
    expect(refusal({ recipe: [material, material] })).toEqual(["recipe"]);
  });

  it("without steps is one step of its own time", () => {
    const salon = openSalon();
    const cut = salon.service("Saç kesimi", 400, {
      steps: undefined,
      duration: 45,
    });
    expect(cut).toMatchObject({
      duration: 45,
      steps: [{ name: "Saç kesimi", kind: "apply", minutes: 45 }],
    });
    expect(salon.service("Yıkama", 100, { steps: undefined })["duration"]).toBe(
      30
    );
    const longer = salon.change("catalog.service", cut, { duration: 50 });
    expect(longer["duration"]).toBe(50);
    const [step] = longer["steps"] as object[];
    const two = salon.change("catalog.service", longer, {
      steps: [step, { name: "Fön", kind: "finish", minutes: 10 }],
    });
    expect(two["duration"]).toBe(60);
    expect(
      salon.refusal("catalog.service:save", {
        id: two.id,
        version: two.version,
        duration: 90,
      })
    ).toBe("INVALID");
  });

  it("refuses a group that is not in the list", () => {
    const salon = openSalon();
    expect(() =>
      salon.list("catalog.service", { filters: { "service-group": [newId()] } })
    ).toThrow("artık listede yok");
  });

  it("is listed by its group and stays while something uses it", () => {
    const salon = openSalon();
    const care = salon.item("service-group", "Bakım");
    const facial = salon.service("Cilt bakımı", 800, { service_group: care });
    salon.service("Saç kesimi", 400, {
      service_group: salon.item("service-group", "Saç"),
    });
    expect(
      salon
        .list("catalog.service", { filters: { "service-group": [care] } })
        .rows.map((row) => row.id)
    ).toEqual([facial.id]);
    const set = salon.add("catalog.service-set", {
      name: "Bakım günü",
      steps: [{ service: facial.id }],
    });
    expect(remove(salon, "catalog.service", facial)).toBe("CONFLICT");
    expect(remove(salon, "catalog.service-set", set)).toBeUndefined();
    const template = salon.add("catalog.package-template", {
      name: "6 bakım",
      lines: [{ service: facial.id, sessions: 6 }],
      price: tl(4_000),
    });
    expect(remove(salon, "catalog.service", facial)).toBe("CONFLICT");
    expect(remove(salon, "catalog.package-template", template)).toBeUndefined();
    expect(remove(salon, "catalog.service", facial)).toBeUndefined();
    expect(salon.list("catalog.service").total).toBe(1);
  });
});

describe("a product", () => {
  it("keeps how the salon uses it and stays while a service does", () => {
    const salon = openSalon();
    const oxide = salon.product("Oksidan", 90, {
      stock_kind: "cabin",
      content_qty: 10_000_000,
      usage_days: 30,
      recommendable: true,
    });
    expect(salon.get("catalog.product", oxide.id)).toMatchObject({
      stock_kind: "cabin",
      content_qty: 10_000_000,
      usage_days: 30,
      recommendable: true,
    });
    salon.product("Şampuan", 250);
    const kinds = (kind: string) =>
      salon.list("catalog.product", { filters: { "stock-kind": [kind] } })
        .total;
    expect([kinds("cabin"), kinds("retail"), kinds("both")]).toEqual([1, 1, 0]);
    expect(
      salon.list("catalog.product", { filters: { active: true } }).total
    ).toBe(2);
    const both = salon.change(
      "catalog.product",
      salon.get("catalog.product", oxide.id),
      { stock_kind: "both" }
    );
    expect(both["stock_kind"]).toBe("both");
    const colour = salon.service("Boya", 900, {
      recipe: [{ product: oxide.id, qty: 1 }],
    });
    expect(remove(salon, "catalog.product", oxide)).toBe("CONFLICT");
    expect(remove(salon, "catalog.service", colour)).toBeUndefined();
    expect(remove(salon, "catalog.product", oxide)).toBeUndefined();
  });

  it("comes in from a spreadsheet and goes back out again", () => {
    const salon = openSalon();
    for (const [channel, mapping, row] of [
      [
        "catalog.product",
        { name: 0, barcode: 1, sale_price: 2, vat_rate: 3 },
        ["Şampuan", "8690000000012", "250,00", "20"],
      ],
      [
        "catalog.service",
        { name: 0, service_group: 1, sale_price: 2, vat_rate: 3, duration: 4 },
        ["Saç kesimi", "Saç", "400,00", "20", "45"],
      ],
      ["party.client", { name: 0, phone: 1 }, ["Ayşe Kaya", "0532 111 22 33"]],
    ] as const) {
      const batch = salon.answer<{ ok: boolean; batchId: number }>(
        `${channel}:import-commit`,
        { fileName: "liste.xlsx", rows: [row], mapping }
      );
      expect(batch.ok, JSON.stringify(batch)).toBe(true);
      expect(salon.list(channel).total).toBe(1);
      salon.answer(`${channel}:import-undo`, batch.batchId);
      expect(salon.list(channel).total).toBe(0);
    }
  });
});

describe("a set of services", () => {
  it("adds up the services' time and price unless it has its own", () => {
    const salon = openSalon();
    const cut = salon.service("Saç kesimi", 400);
    const beard = salon.service("Sakal", 200);
    const set = salon.add("catalog.service-set", {
      name: "Saç sakal",
      steps: [
        { service: cut.id },
        { service: beard.id, minutes: 15, kind: "chair" },
      ],
      transition_min: 5,
    });
    expect(set).toMatchObject({ duration: 50, total: tl(600), active: true });
    const priced = salon.change("catalog.service-set", set, { price: tl(500) });
    expect(priced["total"]).toBe(tl(500));
    expect(
      salon.refusal("catalog.service-set:save", {
        name: "SAÇ SAKAL",
        steps: [{ service: cut.id }],
      })
    ).toBe("CONFLICT");
    expect(
      salon.refusal("catalog.service-set:save", { name: "Boş", steps: [] })
    ).toBe("INVALID");
    expect(
      salon.list("catalog.service-set", { filters: { active: true } }).total
    ).toBe(1);
  });
});

describe("a package template", () => {
  it("counts its sessions, a service and region once", () => {
    const salon = openSalon();
    const laser = salon.service("Lazer", 900);
    const region = salon.add("core.attribute", { label: "Bacak" });
    const line = { service: laser.id, sessions: 6 };
    const template = salon.add("catalog.package-template", {
      name: "Lazer paketi",
      lines: [line, { ...line, attribute: region.id }],
      price: tl(12_000),
    });
    expect(template).toMatchObject({ sessions: 12, max_installments: 1 });
    const refusal = (lines: object[]) =>
      salon.refusal("catalog.package-template:save", {
        name: "Başka",
        lines,
        price: 1,
      });
    expect(refusal([line, line])).toBe("INVALID");
    expect(refusal([])).toBe("INVALID");
    expect(
      salon.list("catalog.package-template", {
        filters: { active: true },
        sort: { field: "price", direction: "desc" },
      }).total
    ).toBe(1);
  });
});

/** Writes a finished session of a client, as the calendar will. */
const session = (salon: Salon, client: Row, service: Row, day: string) => {
  const { data } = salon.engine();
  const now = data.now();
  const id = newId();
  const insert = (table: string, row: Record<string, string | number | null>) =>
    data.db
      .prepare(
        `INSERT INTO ${table} (${Object.keys(row).join(", ")}) VALUES (${Object.keys(
          row
        )
          .map(() => "?")
          .join(", ")})`
      )
      .run(...Object.values(row));
  data.db.exec("PRAGMA foreign_keys = OFF");
  const common = { version: 1, created_at: now, updated_at: now, ...REMOVED };
  const needed = (table: string) =>
    Object.fromEntries(
      (
        data.db.prepare(`PRAGMA table_info(${table})`).all() as {
          name: string;
          type: string;
          notnull: number;
          dflt_value: string | null;
        }[]
      )
        .filter((column) => column.notnull === 1 && column.dflt_value === null)
        .map((column) => [column.name, column.type === "INTEGER" ? 0 : ""])
    );
  insert("salon_appointment", {
    ...needed("salon_appointment"),
    ...common,
    id,
    scheduling_appointment_id: newId(),
    client_id: client.id,
    status: "completed",
  });
  insert("salon_appointment_step", {
    ...needed("salon_appointment_step"),
    ...common,
    id: newId(),
    appointment_id: id,
    seq: 1,
    service_id: service.id,
    attribute_code: "",
    starts_local: `${day}T10:00`,
    ends_local: `${day}T10:30`,
    status: "done",
  });
  data.db.exec("PRAGMA foreign_keys = ON");
};

describe("the interval between sessions", () => {
  it("comes from the step of the rule, the rule, then the service", () => {
    const salon = openSalon();
    const veli = salon.client("Veli Can");
    const laser = salon.service("Lazer", 900, { interval_days: 30 });
    const due = () =>
      salon.call("catalog.interval.nextDue", {
        client: veli.id,
        service: laser.id,
      });
    expect(due()).toEqual({
      session: 1,
      lastOn: null,
      dueOn: null,
      daysLeft: null,
    });
    session(salon, veli, laser, "2026-12-01");
    expect(due()).toMatchObject({
      session: 2,
      dueOn: "2026-12-31",
      daysLeft: 9,
    });
    const rule = salon.add("catalog.interval-rule", {
      name: "Lazer aralığı",
      service: laser.id,
      wait_days: 40,
      steps: [
        { from: 1, to: 1, days: 28 },
        { from: 2, days: 35 },
      ],
    });
    expect(due()).toMatchObject({ dueOn: "2026-12-29" });
    session(salon, veli, laser, "2026-12-10");
    expect(due()).toMatchObject({ session: 3, dueOn: "2027-01-14" });
    const plain = salon.change("catalog.interval-rule", rule, { steps: null });
    expect(due()).toMatchObject({ dueOn: "2027-01-19" });
    expect(remove(salon, "catalog.service", laser)).toBe("CONFLICT");

    // Another service's rule taken on purpose, and a region's own rule before it.
    const other = salon.add("catalog.interval-rule", {
      name: "Ortak",
      wait_days: 10,
    });
    salon.change("catalog.service", salon.get("catalog.service", laser.id), {
      interval_rule: other.id,
    });
    expect(remove(salon, "catalog.interval-rule", other)).toBe("CONFLICT");
    expect(remove(salon, "catalog.interval-rule", plain)).toBeUndefined();
    expect(due()).toMatchObject({ dueOn: "2026-12-20", daysLeft: -2 });
    const region = salon.add("core.attribute", { label: "Bacak" });
    expect(
      salon.call("catalog.interval.nextDue", {
        client: veli.id,
        service: laser.id,
        attribute: region.id,
      })
    ).toMatchObject({ session: 1, dueOn: null });
  });

  it("refuses session ranges that meet", () => {
    const salon = openSalon();
    const refusal = (steps: object[]) =>
      salon.refusal("catalog.interval-rule:save", {
        name: "Deneme",
        wait_days: 10,
        steps,
      });
    expect(refusal([{ from: 3, to: 2, days: 1 }])).toBe("INVALID");
    expect(
      refusal([
        { from: 1, days: 1 },
        { from: 2, days: 1 },
      ])
    ).toBe("INVALID");
    expect(
      refusal([
        { from: 2, to: 4, days: 1 },
        { from: 1, to: 2, days: 1 },
      ])
    ).toBe("INVALID");
    expect(
      refusal([
        { from: 1, to: 2, days: 1 },
        { from: 3, days: 1 },
      ])
    ).toBeUndefined();
    expect(
      salon.list("catalog.interval-rule", {
        sort: { field: "wait_days", direction: "asc" },
      }).total
    ).toBe(1);
  });
});

describe("a value list", () => {
  it("adds, renames and keeps what is in use", () => {
    const salon = openSalon();
    const add = (label: string) =>
      salon.refusal("core.attribute:save", { label });
    const leg = salon.add("core.attribute", { label: "Bacak", minutes: 40 });
    expect(add("bacak")).toBe("CONFLICT");
    const longer = salon.change("core.attribute", leg, { label: "Tüm bacak" });
    expect(longer).toMatchObject({
      label: "Tüm bacak",
      minutes: 40,
      active: true,
    });
    // The old name is free again, with a code of its own.
    const again = salon.add("core.attribute", { label: "Bacak" });
    expect(again["minutes"]).toBeNull();
    const laser = salon.service("Lazer", 900, {
      is_regional: true,
      prices: [{ attribute: leg.id, price: 1 }],
    });
    expect(laser["prices"]).toEqual([{ attribute: leg.id, price: 1 }]);
    expect(remove(salon, "core.attribute", leg)).toBe("CONFLICT");
    salon.call(
      "core.attribute:restore",
      versionOf(salon.call("core.attribute:remove", versionOf(again)))
    );
    expect(
      salon.list("core.attribute", { filters: { active: true } }).total
    ).toBe(2);
  });

  it("starts with the sector's own, once", () => {
    const salon = openSalon({
      program: defineSalonProgram({
        id: "guzellik",
        name: "Güzellik",
        glyph: "program-frame",
        lists: { attribute: [{ code: "leg", label: "Bacak", minutes: 40 }] },
      }),
    });
    expect(salon.list("core.attribute").rows).toEqual([
      expect.objectContaining({ label: "Bacak", minutes: 40 }),
    ]);
    expect(() => salon.get("catalog.service", newId())).toThrow();
    const groups = salon.list("core.service-group");
    salon.restart();
    expect(salon.list("core.service-group").rows).toEqual(groups.rows);
  });
});
