// The report of a day gone by never changes: what differs later is written on the day it differs.
import { salonReports } from "@handijitcom/engine-salon";
import { describe, expect, it } from "vitest";

import { DAY, openSalon, price, tl } from "../support/salon";
import type { Row, Salon, Values } from "../support/salon";

const ONE = 10_000;
const NEXT = "2026-12-23";
const LATER = "2026-12-24";
type Line = Record<string, unknown>;

const reportOf = (salon: Salon, id: string, date: string): Line[] =>
  salon
    .call<{ rows: { values: Line }[] }>("dashboard.report.page", {
      id,
      request: {
        filters: {
          [id === "sales" ? "date" : "period"]: { from: date, to: date },
        },
      },
    })
    .rows.map(({ values }) => values);
const sum = (rows: readonly Line[], key: string): number =>
  rows.reduce((all, row) => all + (row[key] as number), 0);

/** A colour with a recipe and a card, a cut, a cream on the shelf and two people. */
const shop = () => {
  const salon = openSalon();
  const [ali, can] = ["Ali", "Can"].map((name) => salon.employee(name)) as [
    Row,
    Row,
  ];
  const veli = salon.client("Veli Can");
  const tone = salon.product("Boya", 300, {
    stock_kind: "both",
    content_qty: 60 * ONE,
    purchase_price: price(120),
    opening: 100 * ONE,
  });
  const dye = salon.service("Dip boya", 1500, {
    recipe: [{ product: tone.id, qty: 30 * ONE, disposable: false }],
  });
  const cut = salon.service("Saç kesimi", 400);
  const formula = salon.add("cards.template", {
    name: "Renk formülü",
    kind: "color_formula",
    has_materials: true,
    fields: [{ label: "Not", kind: "text", required: false }],
    services: [{ service: dye.id, required: false }],
  });
  /** A finished dye of the day, its receipt paid. */
  const dyed = (hour: number, more: Values = {}) => {
    const day = new Date(salon.clock.now).toISOString().slice(0, 10);
    const { id } = salon.call<Row>("calendar.appointment.book", {
      client: veli.id,
      items: [{ service: dye.id, staff: ali.id }],
      startsAt: `${day}T${String(hour)}:00`,
    });
    for (const transition of ["start", "complete"])
      salon.call("calendar.appointment.transition", {
        appointment: id,
        transition,
      });
    const { id: receipt } = salon.call<Row>("billing.receipt.open", {
      appointment: id,
    });
    salon.pay(receipt, 1500, more);
    return { appointment: id, receipt };
  };
  const write = (appointment: string, grams: number, more: Values = {}) =>
    salon.call<Row>("cards.card.write", {
      client: veli.id,
      template: formula.id,
      appointment,
      answers: {},
      materials: [{ product: tone.id, qty: grams * ONE }],
      ...more,
    }).id;
  const removeCard = (card: string): void => {
    salon.call("cards.card:remove", {
      id: card,
      version: salon.get("cards.card", card).version,
    });
  };
  const giveBack = (receipt: string, pieces = 1, line = 0): string =>
    salon.call<Row>("billing.refund", {
      receipt,
      lines: [
        {
          line: salon.detail(receipt).lines[line]!.id,
          quantity: pieces * ONE,
        },
      ],
      method: "cash",
      reason: "Beğenmedi",
    }).id;
  return {
    ...salon,
    ali,
    can,
    cut,
    dye,
    dyed,
    giveBack,
    removeCard,
    tone,
    veli,
    write,
  };
};

describe("a receipt opened one day and closed another (B41)", () => {
  it.each([
    ["paid", 1700],
    ["left as a debt", 0],
  ])("is a sale of the day it closes: %s", (_how, cash) => {
    const salon = shop();
    const { ali, cut, tone, veli } = salon;
    const id = salon.receipt(
      veli,
      [cut, { performer: ali.id, quantity: ONE }],
      [tone, { seller: ali.id }]
    );
    salon.call("billing.receipt.updateLine", {
      receipt: id,
      line: salon.detail(id).lines[0]!.id,
      unitPrice: price(1400),
    });
    salon.days(1);
    salon.pay(id, cash);

    for (const [report, key] of [
      ["sales", "total"],
      ["performance", "service_amount"],
      ["profit", "net"],
    ] as const) {
      expect(reportOf(salon, report, DAY), report).toEqual([]);
      expect(sum(reportOf(salon, report, NEXT), key), report).toBeGreaterThan(
        0
      );
    }
    expect(sum(reportOf(salon, "sales", NEXT), "total")).toBe(tl(1700));
    // The list, the debt, the printout and the commission say the same day.
    expect(salon.list("billing.receipt", { limit: 10 }).rows[0]).toMatchObject({
      id,
      date: NEXT,
    });
    expect(salon.text(salon.print("receipt", id).html)).toContain("23.12.2026");
    expect(salon.account(veli).debts).toMatchObject(
      cash === 0 ? [{ date: NEXT, open: tl(1700) }] : []
    );
    expect(
      salon.call<Row[]>("calendar.visits", { client: veli.id })
    ).toMatchObject([{ id: NEXT }]);
  });
});

describe("a card written after the day of the sale (B42)", () => {
  /** What the materials cost by both reports. */
  const costs = (salon: Salon, date: string) => ({
    profit: sum(reportOf(salon, "profit", date), "cost"),
    materials: sum(reportOf(salon, "materials", date), "amount"),
  });

  it("costs on the day it is written, put right or removed, as the materials do", () => {
    const salon = shop();
    const { appointment, receipt } = salon.dyed(13);
    // 30 g of a tube of 60 g bought for 100 TL without its VAT.
    const first = { profit: tl(50), materials: tl(50) };
    expect(costs(salon, DAY)).toEqual(first);
    // The same day it is the sale's own cost.
    const card = salon.write(appointment, 60);
    const day = { profit: tl(100), materials: tl(100) };
    expect(costs(salon, DAY)).toEqual(day);

    salon.days(1);
    salon.write(appointment, 90, { card });
    expect(costs(salon, DAY)).toEqual(day);
    expect(costs(salon, NEXT)).toEqual({ profit: tl(50), materials: tl(50) });
    expect(reportOf(salon, "profit", NEXT)).toMatchObject([
      {
        kind: "Hizmet",
        name: "Dip boya",
        quantity: 0,
        net: 0,
        profit: -tl(50),
      },
    ]);
    // Put back the same day: nothing changed on it.
    salon.write(appointment, 60, { card });
    expect(reportOf(salon, "profit", NEXT)).toEqual([]);

    salon.days(1);
    salon.removeCard(card);
    expect(costs(salon, DAY)).toEqual(day);
    // The recipe's 30 g again.
    expect(costs(salon, LATER)).toEqual({
      profit: -tl(50),
      materials: -tl(50),
    });
    expect(
      salon
        .engine()
        .data.db.prepare(
          "SELECT material_cost AS cost FROM salon_receipt_line WHERE receipt_id = ?"
        )
        .get(receipt)
    ).toEqual({ cost: tl(50) });
  });
});

describe("a service given back (S6)", () => {
  it("is off its person's work on the day of the refund, as it is off the sales", () => {
    const salon = shop();
    const { ali, cut, tone, veli } = salon;
    const id = salon.receipt(
      veli,
      [cut, { performer: ali.id, quantity: 3 * ONE }],
      [tone, { seller: ali.id }]
    );
    salon.pay(id, 1500);
    const was = reportOf(salon, "performance", DAY);
    salon.days(1);
    salon.giveBack(id, 1);
    expect(reportOf(salon, "performance", NEXT)).toMatchObject([
      { staff: "Ali", jobs: 0, service_amount: -tl(400), product_amount: 0 },
    ]);
    salon.days(1);
    salon.giveBack(id, 2);
    salon.giveBack(id, 1, 1);
    const later = reportOf(salon, "performance", LATER);
    // The job goes with the last of it.
    expect(sum(later, "jobs")).toBe(-1);
    expect(sum(later, "service_amount")).toBe(-tl(800));
    expect(sum(later, "product_amount")).toBe(-tl(300));
    expect(sum(later, "service_amount") + sum(later, "product_amount")).toBe(
      sum(reportOf(salon, "sales", LATER), "total")
    );
    expect(reportOf(salon, "performance", DAY)).toEqual(was);
  });

  it("of a package takes the session's worth off", () => {
    const salon = shop();
    const { ali, cut, veli } = salon;
    const sold = salon.call<Row & { receipt: string }>("packages.sell", {
      client: veli.id,
      name: "Kesim paketi",
      lines: [{ service: cut.id, sessions: 4 }],
      amount: tl(1200),
      expiresOn: null,
    });
    salon.pay(sold.receipt, 1200);
    const [line] = salon.call<{ lines: Row[] }>("packages.detail", {
      package: sold.id,
    }).lines;
    const { id } = salon.call<Row>("billing.receipt.useSession", {
      packageLine: line!.id,
      performer: ali.id,
    });
    salon.days(1);
    salon.giveBack(id);
    expect(reportOf(salon, "performance", NEXT)).toMatchObject([
      { staff: "Ali", jobs: -1, service_amount: -tl(300) },
    ]);
  });
});

describe("the working hours (S8)", () => {
  it("changed today leave the occupancy of the days before as it was", () => {
    const salon = shop();
    salon.dyed(13);
    salon.days(2);
    const was = reportOf(salon, "occupancy", DAY);
    expect(was[0]).toMatchObject({ name: "Ali", busy_minutes: 30 });
    salon.call("calendar.hours.save", {
      hours: ["1", "2", "3", "4", "5", "6", "7"].map((day) => ({
        day,
        start: "12:00",
        end: "14:00",
      })),
    });
    expect(reportOf(salon, "occupancy", DAY)).toEqual(was);
    expect(reportOf(salon, "occupancy", LATER)[0]).toMatchObject({
      open_minutes: 120,
    });
  });
});

it("a cancelled invoice stays on its day in the statement, and is cancelled on its own", () => {
  const salon = shop();
  const { call, cut, veli } = salon;
  const invoiced = () => {
    const receipt = salon.receipt(veli, [cut]);
    salon.pay(receipt, 400);
    const { id, version } = call<Row>("billing.invoice.draft", { receipt });
    const { number } = call<{ number: string }>("billing.invoice.issue", {
      invoice: id,
      version,
    });
    return { id, number };
  };
  const invoices = (from: string, to: string) =>
    call<{ rows: Row[] }>("party.account.statement", {
      client: veli.id,
      from,
      to,
    })
      .rows.filter((row) => String(row["label"]).startsWith("Fatura"))
      .map((row) => [row["date"], row["label"]]);

  const kept = invoiced();
  const gone = invoiced();
  call("billing.invoice.cancel", { invoice: gone.id });
  // While it stands it is named on its receipt's line, and has none of its own.
  expect(invoices(DAY, DAY)).toEqual([]);
  expect(
    salon
      .statement(veli)
      .rows.filter(({ label }) =>
        String(label).endsWith(` · Fatura ${kept.number}`)
      )
  ).toHaveLength(1);
  salon.days(2);
  call("billing.invoice.cancel", { invoice: kept.id });
  expect(invoices(DAY, DAY)).toEqual([[DAY, `Fatura ${kept.number}`]]);
  // The invoice is older than the days asked for; its cancelling is in them.
  expect(invoices(NEXT, LATER)).toEqual([
    [LATER, `Fatura ${kept.number} iptal edildi`],
  ]);
});

/**
 * The reports whose rows are followed after their day, by what they are: what came of a call or an
 * application, whether an alert is still open, what is left of a package today. Of these the rows
 * stay on their day and only what came of them moves. Two changes a past day takes by the owner's
 * word are not made below: a pool's tip shared among people, and an appointment's outcome written
 * late (it did not come, it was cancelled or put off).
 */
const FOLLOWED: Readonly<Record<string, string>> = {
  alerts: "count",
  followups: "listed",
  leads: "arrived",
  packages: "count",
};

it("no report of a day changes by what is done two days later", () => {
  const salon = shop();
  const { add, ali, call, can, cut, item, tone, veli } = salon;
  const dated = salonReports(
    (key) => key,
    () => DAY
  ).filter(({ filters = [] }) =>
    filters.some(({ type }) => type === "dateRange")
  );
  expect(dated.length).toBeGreaterThan(10);

  // --- The day: something in every report -------------------------------------------------------
  const chair = add("resources.resource", { name: "Koltuk 1", kind: "chair" });
  const mistaken = add("resources.resource", {
    name: "Koltuk 2",
    kind: "chair",
  });
  const { appointment, receipt: dyed } = salon.dyed(13, {
    tips: [{ staff: ali.id, amount: tl(50), method: "cash" }],
  });
  const card = salon.write(appointment, 60);
  const recipeOnly = salon.dyed(15);
  const shopped = salon.receipt(
    veli,
    [cut, { performer: can.id, quantity: 2 * ONE }],
    [tone, { seller: can.id }]
  );
  salon.pay(shopped, 500);
  const waiting = salon.receipt(veli, [cut, { performer: ali.id }]);
  const missed = call<Row>("calendar.appointment.book", {
    client: veli.id,
    items: [{ service: cut.id, staff: can.id }],
    startsAt: `${DAY}T17:00`,
  });
  call("calendar.appointment.transition", {
    appointment: missed.id,
    transition: "cancel",
    reason: item("cancel-reason", "Müşteri istedi"),
  });
  const sold = call<Row & { receipt: string }>("packages.sell", {
    client: veli.id,
    name: "Kesim paketi",
    lines: [{ service: cut.id, sessions: 4 }],
    amount: tl(1200),
    expiresOn: null,
  });
  salon.pay(sold.receipt, 1200);
  const { deposit } = call<{ deposit: string }>("billing.deposit.take", {
    client: veli.id,
    amount: tl(100),
    method: "cash",
  });
  const alert = add("party.alert", {
    client: veli.id,
    alert_kind: item("alert-kind", "Alerji"),
    body: "Amonyak",
  });
  const lead = add("leads.lead", {
    name: "Selin",
    phone: "0532 555 01 01",
    source_channel: item("source-channel", "Instagram"),
  });
  const followed = call<Row>("followups.add", {
    client: veli.id,
    dueOn: DAY,
    detail: "Hatır",
  });

  const read = () =>
    Object.fromEntries(
      dated.map(({ id }) => {
        const rows = reportOf(salon, id, DAY);
        const entered = FOLLOWED[id];
        return [
          id,
          entered === undefined
            ? rows
            : rows.map((row) => [row["date"], row[entered]]),
        ];
      })
    );
  const was = read();
  expect(
    Object.entries(was)
      .filter(([, rows]) => rows.length === 0)
      .map(([id]) => id)
  ).toEqual([]);

  // --- Two days later: everything that touches it -------------------------------------------------
  salon.days(2);
  salon.pay(waiting, 100);
  salon.write(appointment, 90, { card });
  salon.write(recipeOnly.appointment, 45);
  salon.removeCard(card);
  for (const kind of ["tip", "collection"])
    call("billing.collect.reverse", {
      movement: salon.detail(dyed).payments.find((row) => row["kind"] === kind)!
        .id,
      reason: "Yanlış",
    });
  salon.giveBack(shopped, 1);
  salon.giveBack(shopped, 1, 1);
  salon.giveBack(recipeOnly.receipt);
  call("packages.refund", { package: sold.id, reason: "Taşındı" });
  call("billing.collect", { client: veli.id, amount: tl(200), method: "card" });
  call("billing.deposit.forfeit", { deposit, reason: "Gelmedi" });
  call("stock.receive", {
    lines: [{ product: tone.id, quantity: 5, unitPrice: price(500) }],
  });
  salon.change("catalog.service", salon.get("catalog.service", salon.dye.id), {
    sale_price: price(9000),
    recipe: [{ product: tone.id, qty: 60 * ONE, disposable: false }],
  });
  call("calendar.hours.save", {
    hours: [{ day: "2", start: "12:00", end: "14:00" }],
  });
  add("resources.resource", { name: "Koltuk 3", kind: "chair" });
  for (const gone of [chair, mistaken])
    call("resources.resource:remove", {
      id: gone.id,
      version: salon.get("resources.resource", gone.id).version,
    });
  call("party.alert.close", { alert: alert.id, reason: "Geçti" });
  call("leads.lead.client", { lead: lead.id });
  call("followups.close", {
    id: followed.id,
    version: followed.version,
    note: "Aranmasın",
  });
  call("staff.leave.handover", {
    staff: can.id,
    leftOn: LATER,
    target: ali.id,
  });

  const now = read();
  for (const { id } of dated) expect(now[id], id).toEqual(was[id]);
});

it("a file of 1.1.2 opens with its costs as they are, and takes the next change on its day", () => {
  const salon = shop();
  const { appointment } = salon.dyed(13);
  const card = salon.write(appointment, 60);
  const was = reportOf(salon, "profit", DAY);
  salon.days(1);
  // The file as the version before made it: no such tables, a step less.
  salon.engine().data.db.exec(`
    DROP TABLE salon_cost_change;
    DROP TABLE scheduling_calendar_hours;
    ALTER TABLE salon_commission_split DROP COLUMN reversed_by;
    ALTER TABLE salon_appointment DROP COLUMN walk_in_phone;
    UPDATE salon_schema SET version = 3;
    UPDATE scheduling_schema SET version = 3;
  `);
  salon.restart();
  expect(reportOf(salon, "profit", DAY)).toEqual(was);
  expect(reportOf(salon, "profit", NEXT)).toEqual([]);
  salon.write(appointment, 90, { card });
  expect(reportOf(salon, "profit", DAY)).toEqual(was);
  expect(sum(reportOf(salon, "profit", NEXT), "cost")).toBe(tl(50));
});
