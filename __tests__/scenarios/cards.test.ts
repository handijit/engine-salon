import { describe, expect, it } from "vitest";

import { openSalon } from "../support/salon";
import type { Row, Salon, Values } from "../support/salon";

const GRAM = 10_000;

/** A colour service with its formula card, and a visit of a client. */
const coloured = () => {
  const salon = openSalon();
  const ayse = salon.client("Ayşe Demir");
  const usta = salon.employee("Ayça");
  const dye = salon.service("Dip boya", 1500);
  const tone = salon.product("Boya 7.3", 300, {
    stock_kind: "cabin",
    content_qty: 60 * GRAM,
  });
  const oxide = salon.product("Oksidan 1 lt", 200, {
    stock_kind: "cabin",
    content_qty: 1000 * GRAM,
  });
  const formula = salon.add("cards.template", {
    name: "Renk formülü",
    kind: "color_formula",
    fields: [
      { label: "Süre", kind: "number", detail: "dk", required: true },
      { label: "Not", kind: "text", required: false },
    ],
    services: [{ service: dye.id, required: true }],
    has_materials: true,
    reason_on_change: true,
  });
  const { fields } = salon.call<{ fields: { code: string }[] }>(
    "cards.card.start",
    { client: ayse.id, template: formula.id }
  );
  const [minutes, note] = fields.map(({ code }) => code) as [string, string];
  const write = (values: Values = {}) =>
    salon.call<{ id: string }>("cards.card.write", {
      client: ayse.id,
      template: formula.id,
      staff: usta.id,
      answers: { [minutes]: 35 * GRAM },
      materials: [
        { product: tone.id, qty: 40 * GRAM },
        { product: oxide.id, qty: 60 * GRAM },
      ],
      ...values,
    });
  return { ...salon, ayse, dye, formula, minutes, note, oxide, tone, write };
};
const visit = (salon: Salon, client: Row, service: Row, day = 22) =>
  salon.call<{ id: string }>("calendar.appointment.book", {
    client: client.id,
    items: [{ service: service.id }],
    startsAt: `2026-12-${String(day)}T13:00`,
  }).id;
const step = (salon: Salon, appointment: string, transition: string) =>
  salon.call("calendar.appointment.transition", { appointment, transition });

describe("cards (S01)", () => {
  it("open with the last formula, are asked for at the end and stand side by side", () => {
    const salon = coloured();
    const { ayse, call, dye, formula, minutes, note, write } = salon;
    const first = visit(salon, ayse, dye);
    step(salon, first, "start");
    expect(
      salon.refusal("calendar.appointment.transition", {
        appointment: first,
        transition: "complete",
      })
    ).toBe("BLOCKED");
    const { id } = write({ appointment: first });
    expect(call("cards.ofAppointment", { appointment: first })).toEqual([
      {
        template: formula.id,
        name: "Renk formülü",
        attribute: null,
        region: null,
        isRequired: true,
        card: id,
      },
    ]);
    step(salon, first, "complete");
    expect(salon.get("cards.card", id)).toMatchObject({
      summary: "Boya 7.3 40 gr · Oksidan 1 lt 60 ml · Süre: 35 dk",
    });

    salon.days(1);
    const second = visit(salon, ayse, dye, 23);
    const day = call<{ appointments: { badges: Row[] }[] }>("calendar.day", {
      from: "2026-12-23",
      to: "2026-12-23",
    });
    expect(JSON.stringify(day)).toContain("Son: Boya 7.3");
    // "Aynısını kullan" writes the last one again.
    const copy = call<{ id: string }>("cards.card.copyLast", {
      client: ayse.id,
      template: formula.id,
      appointment: second,
    });
    // A change says why.
    expect(
      salon.refusal("cards.card.write", {
        card: copy.id,
        client: ayse.id,
        template: formula.id,
        appointment: second,
        answers: { [minutes]: 40 * GRAM },
      })
    ).toBe("INVALID");
    write({
      card: copy.id,
      appointment: second,
      answers: { [minutes]: 40 * GRAM, [note]: "Açıldı" },
      reason: "Daha açık istedi",
    });
    const recent = call<Row[]>("cards.recent", {
      client: ayse.id,
      template: formula.id,
      attribute: null,
    });
    expect(recent).toMatchObject([
      { id: copy.id, reason: "Daha açık istedi", isOld: false },
      { id, materials: [{ name: "Boya 7.3" }, { name: "Oksidan 1 lt" }] },
    ]);
    expect(
      call("cards.card.start", { client: ayse.id, template: formula.id })
    ).toMatchObject({
      answers: { [minutes]: 40 * GRAM, [note]: "Açıldı" },
      last: copy.id,
    });
    expect(call("cards.card.start", { card: copy.id })).toMatchObject({
      answers: { [minutes]: 40 * GRAM },
      template: { id: formula.id },
    });
    expect(call("party.client.summary", { client: ayse.id })).toMatchObject({
      cards: [{ id: copy.id }, { id }],
    });
  });

  it("refuse what does not fit, and keep an old one with its words", () => {
    const salon = coloured();
    const { add, ayse, call, dye, formula, refusal, tone, write } = salon;
    const base = { client: ayse.id, template: formula.id, answers: {} };
    const refused = (values: Values) =>
      refusal("cards.card.write", { ...base, ...values });
    expect(() => write({ answers: {} })).toThrow(/Süre/u);
    expect(refused({ client: "yok" })).toBe("NOT_FOUND");
    expect(refused({ template: "yok" })).toBe("NOT_FOUND");
    expect(refused({ card: "yok" })).toBe("NOT_FOUND");
    expect(refused({ materials: [{ product: tone.id, qty: 0 }] })).toBe(
      "INVALID"
    );
    expect(
      refused({
        materials: [
          { product: tone.id, qty: 1 },
          { product: tone.id, qty: 1 },
        ],
      })
    ).toBe("INVALID");
    expect(() => write({ materials: [{ product: "yok", qty: 1 }] })).toThrow(
      /Ürün bulunamadı/u
    );
    const veli = salon.client("Veli Can");
    const other = visit(salon, veli, dye);
    expect(refused({ appointment: other })).toBe("INVALID");
    expect(
      refusal("cards.card.copyLast", {
        client: ayse.id,
        template: formula.id,
      })
    ).toBe("WRONG_STATUS");

    const old = add("cards.card", {
      client: ayse.id,
      template: formula.id,
      card_on: "2025-05-01",
      summary: "6.1 + 7.3, 35 dk",
    });
    expect(call("cards.recent", { client: ayse.id })).toMatchObject([
      { isOld: true, answers: [] },
    ]);
    expect(refusal("cards.card.start", { card: old.id })).toBe("WRONG_STATUS");
    expect(refused({ card: old.id })).toBe("WRONG_STATUS");
    salon.change("cards.card", old, { summary: "6.1 + 7.3, 40 dk" });
    const { id } = write();
    const filled = salon.get("cards.card", id);
    expect(
      refusal("cards.card:save", {
        id,
        version: filled.version,
        summary: "x",
      })
    ).toBe("WRONG_STATUS");
    const gone = call<Row>("cards.card:remove", {
      id,
      version: filled.version,
    });
    expect(
      salon.list("cards.card", { filters: { client: [ayse.id] } }).total
    ).toBe(1);
    expect(gone).toBeDefined();
    expect(
      refusal("cards.template:remove", {
        id: formula.id,
        version: formula.version,
      })
    ).toBe("WRONG_STATUS");
    const spare = add("cards.template", {
      name: "Boş",
      kind: "other",
      prefill: false,
      fields: [{ label: "Not", kind: "text", required: false }],
    });
    expect(
      call("cards.card.start", { client: ayse.id, template: spare.id })
    ).toMatchObject({ answers: {}, last: null });
    call("cards.template:remove", { id: spare.id, version: spare.version });
    expect(
      refusal("cards.template:save", {
        name: "Alansız",
        kind: "other",
        fields: [],
      })
    ).toBe("INVALID");
  });

  it("are one for each region when asked so", () => {
    const salon = openSalon();
    const zeynep = salon.client("Zeynep Ak");
    salon.employee("Seda");
    const arm = salon.add("core.attribute", { label: "Kol", minutes: 20 });
    const leg = salon.add("core.attribute", { label: "Bacak", minutes: 40 });
    const laser = salon.service("Lazer", 900, {
      is_regional: true,
      prices: [
        { attribute: arm.id, price: 9_000_000 },
        { attribute: leg.id, price: 12_000_000 },
      ],
    });
    const setting = salon.add("cards.template", {
      name: "Lazer ayarı",
      kind: "laser_setting",
      per_attribute: true,
      fields: [
        { label: "Enerji", kind: "number", detail: "J", required: true },
      ],
      services: [{ service: laser.id, required: true }],
    });
    const { id } = salon.call<{ id: string }>("calendar.appointment.book", {
      client: zeynep.id,
      items: [
        { service: laser.id, attribute: arm.id },
        { service: laser.id, attribute: leg.id },
      ],
      startsAt: "2026-12-22T13:00",
    });
    expect(
      salon.call<Row[]>("cards.ofAppointment", { appointment: id })
    ).toMatchObject([
      { region: "Kol", attribute: arm.id },
      { region: "Bacak", attribute: leg.id },
    ]);
    step(salon, id, "start");
    expect(() => step(salon, id, "complete")).toThrow(/Lazer ayarı \(Kol\)/u);
    const [{ code }] = salon.call<{ fields: [{ code: string }] }>(
      "cards.card.start",
      { client: zeynep.id, template: setting.id, attribute: arm.id }
    ).fields;
    salon.call("cards.card.write", {
      client: zeynep.id,
      template: setting.id,
      appointment: id,
      attribute: arm.id,
      answers: { [code]: 120_000 },
    });
    expect(
      salon.call("cards.recent", { client: zeynep.id, attribute: arm.id })
    ).toMatchObject([{ region: "Kol", materials: [] }]);
    expect(
      salon.call("cards.recent", { client: zeynep.id, attribute: leg.id })
    ).toEqual([]);
  });
});
