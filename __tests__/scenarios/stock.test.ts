import { describe, expect, it } from "vitest";

import { openSalon, price, tl } from "../support/salon";
import type { Row, Salon, Values } from "../support/salon";

const ONE = 10_000;
const onHand = (salon: Salon, product: Row): number =>
  salon.get("catalog.product", product.id)["on_hand"] as number;

/** A colour service with a recipe and a formula card, its products in the stock. */
const dyeing = () => {
  const salon = openSalon();
  const ayse = salon.client("Ayşe Demir");
  salon.employee("Ayça");
  const stocked = (name: string, content: number | null, more: Values = {}) =>
    salon.product(name, 300, {
      stock_kind: "cabin",
      content_qty: content === null ? null : content * ONE,
      purchase_price: price(120),
      opening: 10 * ONE,
      ...more,
    });
  const tone = stocked("Boya 7.3", 60);
  const oxide = stocked("Oksidan", 1000);
  const glove = stocked("Eldiven", null);
  const dye = salon.service("Dip boya", 1500, {
    recipe: [
      { product: tone.id, qty: 30 * ONE, disposable: false },
      { product: glove.id, qty: ONE, disposable: true },
    ],
  });
  const formula = salon.add("cards.template", {
    name: "Renk formülü",
    kind: "color_formula",
    has_materials: true,
    fields: [{ label: "Not", kind: "text", required: false }],
    services: [{ service: dye.id, required: false }],
  });
  const visit = (hour: number): string => {
    const { id } = salon.call<{ id: string }>("calendar.appointment.book", {
      client: ayse.id,
      items: [{ service: dye.id }],
      startsAt: `2026-12-22T${String(hour)}:00`,
    });
    step(salon, id, "start");
    return id;
  };
  const write = (appointment: string | null, grams: number, more = {}) =>
    salon.call<{ id: string }>("cards.card.write", {
      client: ayse.id,
      template: formula.id,
      appointment,
      answers: {},
      materials: [
        { product: tone.id, qty: grams * ONE },
        { product: oxide.id, qty: 60 * ONE },
      ],
      ...more,
    }).id;
  return { ...salon, ayse, dye, glove, oxide, tone, visit, write };
};
const step = (salon: Salon, appointment: string, transition: string) =>
  salon.call("calendar.appointment.transition", { appointment, transition });

describe("materials (S01)", () => {
  it("leave the stock by the card's grams, by the recipe where no card says", () => {
    const salon = dyeing();
    const { call, glove, oxide, tone, visit, write } = salon;
    const id = visit(13);
    const card = write(id, 60);
    // One tube of 60 g, 60 ml of a litre.
    expect(onHand(salon, tone)).toBe(9 * ONE);
    expect(onHand(salon, oxide)).toBe(9.94 * ONE);
    step(salon, id, "complete");
    expect(onHand(salon, tone)).toBe(9 * ONE);
    expect(onHand(salon, glove)).toBe(9 * ONE);
    const { id: receipt } = call<Row>("billing.receipt.open", {
      appointment: id,
    });
    salon.pay(receipt, 1500);
    const cost = () =>
      salon
        .engine()
        .data.db.prepare(
          "SELECT material_cost AS cost FROM salon_receipt_line WHERE receipt_id = ?"
        )
        .get(receipt);
    // 100 TL a tube, 6 TL of oxide and 100 TL of gloves, without their VAT.
    expect(cost()).toEqual({ cost: tl(206) });
    // A card put right after the receipt puts the cost right too.
    write(id, 30, { card });
    expect(onHand(salon, tone)).toBe(9.5 * ONE);
    expect(cost()).toEqual({ cost: tl(156) });
    const stored = salon.get("cards.card", card);
    call("cards.card:remove", { id: card, version: stored.version });
    // The recipe takes the place of the card that went: 30 g again.
    expect(onHand(salon, tone)).toBe(9.5 * ONE);
    expect(onHand(salon, oxide)).toBe(10 * ONE);
    call("cards.card:restore", {
      id: card,
      version: stored.version + 1,
    });
    expect(onHand(salon, oxide)).toBe(9.94 * ONE);
    expect(
      call<{ rows: Row[]; total: number }>("stock.used", { search: "oksidan" })
    ).toMatchObject({
      total: 1,
      rows: [{ service: "Dip boya", client: "Ayşe Demir", source: "card" }],
    });
    expect(call<{ total: number }>("stock.used", {}).total).toBe(3);
  });

  it("come back with an appointment that is not finished after all", () => {
    const salon = dyeing();
    const id = salon.visit(15);
    step(salon, id, "complete");
    expect(onHand(salon, salon.tone)).toBe(9.5 * ONE);
    step(salon, id, "undo");
    expect(onHand(salon, salon.tone)).toBe(10 * ONE);
    // A card without an appointment uses its grams alone.
    const card = salon.write(null, 6);
    expect(onHand(salon, salon.tone)).toBe(9.9 * ONE);
    salon.call("cards.card:remove", {
      id: card,
      version: salon.get("cards.card", card).version,
    });
    expect(onHand(salon, salon.tone)).toBe(10 * ONE);
  });

  it("of a service sold at the till follow its recipe", () => {
    const salon = dyeing();
    salon.pay(salon.receipt(salon.ayse, [salon.dye, { quantity: 2 * ONE }]), 0);
    expect(onHand(salon, salon.glove)).toBe(8 * ONE);
    expect(onHand(salon, salon.tone)).toBe(9 * ONE);
  });
});

describe("the products", () => {
  it("leave with the sale, come back with the refund and are asked about later", () => {
    const salon = openSalon();
    const veli = salon.client("Veli Can");
    const cream = salon.product("Krem", 250, {
      usage_days: 45,
      critical: 3 * ONE,
      opening: 4 * ONE,
    });
    const comb = salon.product("Tarak", 50);
    const advised = salon.call<Row>("stock.recommend", {
      client: veli.id,
      product: cream.id,
    });
    expect(
      salon.call<Row>("stock.recommend", { client: veli.id, product: cream.id })
        .id
    ).toBe(advised.id);
    expect(
      salon.refusal("stock.recommend", { client: "yok", product: cream.id })
    ).toBe("NOT_FOUND");
    expect(
      salon.refusal("stock.recommend", { client: veli.id, product: "yok" })
    ).toBe("NOT_FOUND");
    const id = salon.receipt(veli, [cream, { quantity: 2 * ONE }], [comb]);
    salon.pay(id, 550);
    expect(onHand(salon, cream)).toBe(2 * ONE);
    // A sale does not wait for a product nobody entered.
    expect(onHand(salon, comb)).toBe(-ONE);
    expect(
      salon.call("stock.recommend.list", { client: veli.id })
    ).toMatchObject([
      { id: advised.id, status: "sold", renewOn: "2027-03-22" },
    ]);
    expect(salon.call("stock.toOrder")).toMatchObject([
      { name: "Krem", onHand: 2 * ONE, critical: 3 * ONE, missing: ONE },
    ]);
    expect(
      salon.list("catalog.product", { filters: { critical: true } }).rows
    ).toMatchObject([{ name: "Krem", critical: 3 * ONE }]);
    expect(
      salon.list("catalog.product", {
        filters: { critical: true, "stock-kind": ["cabin"] },
      }).total
    ).toBe(0);
    expect(salon.call("dashboard.today")).toMatchObject({ critical: 1 });
    const line = salon.detail(id).lines[0]!;
    salon.call("billing.refund", {
      receipt: id,
      lines: [{ line: line.id, quantity: ONE }],
      reason: "Açılmadı",
      method: "cash",
    });
    expect(onHand(salon, cream)).toBe(3 * ONE);
    expect(salon.call("stock.recommend.list", { client: veli.id })).toEqual([]);

    // A second sale without advice is remembered too; to a name alone it is not.
    salon.pay(salon.receipt(veli, [cream]), 250);
    salon.pay(salon.receipt("Kapıdan", [cream]), 250);
    const [row] = salon.call<Row[]>("stock.recommend.list", {
      client: veli.id,
    });
    expect(row).toMatchObject({ status: "sold", renewOn: "2027-02-05" });
    salon.call("stock.recommend.dismiss", { recommendation: row!.id });
    expect(salon.call("stock.recommend.list", { client: veli.id })).toEqual([]);
    const again = salon.call<Row>("stock.recommend", {
      client: veli.id,
      product: comb.id,
    });
    salon.pay(salon.receipt(veli, [comb]), 50);
    expect(
      salon.call("stock.recommend.list", { client: veli.id })
    ).toMatchObject([{ id: again.id, renewOn: null }]);
    expect(
      salon.call("party.client.summary", { client: veli.id })
    ).toMatchObject({ advised: [{ id: again.id }] });
  });

  it("come in with a delivery and are counted", () => {
    const salon = openSalon();
    const cream = salon.product("Krem", 250, { purchase_price: price(120) });
    const free = salon.product("Numune", 10);
    const { id } = salon.call<Row>("stock.receive", {
      note: "Toptancı",
      lines: [
        { product: cream.id, quantity: 5 * ONE, unitPrice: price(240) },
        { product: free.id, quantity: ONE },
      ],
    });
    salon.call("stock.receive", {
      date: "2026-12-01",
      lines: [{ product: cream.id, quantity: 5 * ONE }],
    });
    expect(
      salon.refusal("stock.receive", {
        date: "2026-12-23",
        lines: [{ product: cream.id, quantity: ONE }],
      })
    ).toBe("INVALID");
    expect(onHand(salon, cream)).toBe(10 * ONE);
    expect(salon.call("stock.receive.list", {})).toMatchObject({
      total: 2,
      rows: [
        { id, note: "Toptancı", lines: 2, value: tl(1_200), isBack: false },
        // Without a price it came in at the one on the card: the last delivery's.
        { value: tl(1_200) },
      ],
    });
    expect(salon.call("stock.receive.detail", { goods: id })).toMatchObject({
      note: "Toptancı",
      lines: [
        { name: "Krem", unitPrice: price(240) },
        { name: "Numune", unitPrice: 0 },
      ],
    });
    salon.call("stock.receive.reverse", { goods: id });
    expect(salon.refusal("stock.receive.reverse", { goods: id })).toBe(
      "WRONG_STATUS"
    );
    expect(salon.refusal("stock.receive.detail", { goods: "yok" })).toBe(
      "NOT_FOUND"
    );
    expect(onHand(salon, cream)).toBe(5 * ONE);
    expect(
      salon.call("stock.count", {
        lines: [
          { product: cream.id, counted: 4 * ONE },
          { product: free.id, counted: 2 * ONE },
        ],
      })
    ).toMatchObject({
      counted: 2,
      differences: [{ difference: -ONE }, { difference: 2 * ONE }],
    });
    expect(
      salon.call("stock.count", {
        lines: [{ product: cream.id, counted: 4 * ONE }],
      })
    ).toEqual({ counted: 1, differences: [] });
  });

  it("carry the last delivery's price on their card", () => {
    const salon = openSalon();
    const cream = salon.product("Krem", 250, { purchase_price: price(120) });
    salon.call("stock.receive", {
      lines: [{ product: cream.id, quantity: ONE, unitPrice: price(240) }],
    });
    const priceOf = () =>
      salon.get("catalog.product", cream.id)["purchase_price"];
    expect(priceOf()).toBe(price(240));
    salon.call("stock.receive", {
      lines: [{ product: cream.id, quantity: ONE, unitPrice: price(250.55) }],
    });
    expect(priceOf()).toBe(price(250.55));
    const newest = salon.call<{ rows: Row[] }>("stock.receive.list", {}).rows;
    salon.call("stock.receive.reverse", {
      goods: newest.find(({ value }) => value === tl(250.55))?.id,
    });
    expect(priceOf()).toBe(price(240));
    // One written later for an earlier day changes nothing.
    salon.call("stock.receive", {
      date: "2026-11-02",
      lines: [{ product: cream.id, quantity: ONE, unitPrice: price(99) }],
    });
    expect(priceOf()).toBe(price(240));
  });

  it("keep the VAT of the supplier's paper, whatever the card says later", () => {
    const salon = openSalon();
    const cream = salon.product("Krem", 250);
    const book = salon.product("Kitap", 90);
    const line = (card: Row, lira: number, more: object = {}) => ({
      product: card.id,
      quantity: 2 * ONE,
      unitPrice: price(lira),
      ...more,
    });
    const { id } = salon.call<Row>("stock.receive", {
      lines: [line(cream, 120), line(book, 55, { vatRate: 1_000 })],
      // The supplier's paper has 40,02 where 40,00 is worked out.
      vatCorrections: [{ rate: 2_000, difference: 2, base: tl(200) }],
    });
    const cream2 = salon.get("catalog.product", cream.id);
    salon.change("catalog.product", cream2, { vat_rate: 1_000 });
    const detail = (goods: string) =>
      salon.call("stock.receive.detail", { goods });
    const kept = {
      value: tl(350),
      vatRates: [
        { rate: 2_000, amount: 4_002 },
        { rate: 1_000, amount: tl(10) },
      ],
      lines: [{ unitPrice: price(120) }, { unitPrice: price(55) }],
    };
    expect(detail(id)).toMatchObject(kept);
    expect(salon.get("catalog.product", cream.id)).toMatchObject({
      purchase_price: price(120),
    });
    // The kuruş the supplier put in the VAT are not in what the goods cost.
    const costs = () =>
      salon
        .engine()
        .data.db.prepare(
          "SELECT unit_cost AS cost FROM stock_movement ORDER BY id"
        )
        .all() as { cost: number }[];
    expect(costs().map(({ cost }) => cost)).toEqual([999_900, 500_000]);
    // A correction of lines that come to another amount is left out.
    // A card without a rate takes the company's; what is written keeps the one it was written with.
    const { id: other } = salon.call<Row>("stock.receive", {
      lines: [line(cream, 110)],
      vatCorrections: [{ rate: 1_000, difference: 5, base: tl(1) }],
    });
    expect(detail(other)).toMatchObject({
      vatRates: [{ rate: 1_000, amount: tl(20) }],
    });
    // One written before its VAT was kept is told by its cost and the card's rate.
    salon.engine().data.db.exec("DELETE FROM salon_goods_line");
    expect(detail(other)).toMatchObject({
      value: tl(220),
      vatRates: [{ rate: 1_000, amount: tl(20) }],
      lines: [{ unitPrice: price(110) }],
    });
    // What came without a price, of a card that has none, is told without one.
    const { id: free } = salon.call<Row>("stock.receive", {
      lines: [{ product: salon.product("Tonik", 90).id, quantity: ONE }],
    });
    expect(detail(free)).toMatchObject({
      value: 0,
      vatRates: [],
      lines: [{ name: "Tonik", unitPrice: 0 }],
    });
    salon.call("stock.receive.reverse", { goods: id });
    expect(salon.get("catalog.product", cream.id)).toMatchObject({
      purchase_price: price(110),
    });
  });

  it("have a page of their stock, a shelf, a critical level and labels", () => {
    const salon = openSalon();
    const cream = salon.product("Krem", 250, { barcode: "8690000000012" });
    const product = cream.id;
    salon.call("stock.item.enter", { product, quantity: 3 * ONE });
    salon.call("stock.item.enter", {
      product,
      quantity: ONE,
      shelf: "A1",
      note: "Bulundu",
    });
    salon.call("stock.item.settings", { product, critical: 5 * ONE });
    salon.call("stock.item.settings", { product, shelf: "B2" });
    expect(salon.call("stock.item.view", { product })).toMatchObject({
      critical: 5 * ONE,
      shelf: { code: "B2" },
      stock: { onHand: 4 * ONE },
      belowCritical: true,
    });
    expect(salon.call("stock.item.movements", { product })).toMatchObject({
      total: 2,
      rows: [{ note: "Bulundu" }, {}],
    });
    salon.pay(salon.receipt("Kapıdan", [cream]), 250);
    expect(
      salon.call<{ rows: Row[] }>("stock.item.movements", { product }).rows[0]
    ).toMatchObject({ document: { label: "Satış" } });
    for (const size of [undefined, "40x30"])
      expect(
        salon.call<{ html: string }>("stock.item.itemLabel", { product, size })
          .html
      ).toMatch(/krem/iu);
    for (const size of [undefined, "100x50"])
      expect(
        salon.call<{ html: string }>("stock.item.shelfLabel", { product, size })
          .html
      ).toContain("B2");
    expect(
      salon.refusal("catalog.product:save", {
        id: product,
        version: salon.get("catalog.product", product).version,
        opening: ONE,
      })
    ).toBe("WRONG_STATUS");
  });
});
