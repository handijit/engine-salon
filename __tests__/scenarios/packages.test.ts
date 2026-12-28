import { describe, expect, it } from "vitest";

import { openSalon, tl, versionOf } from "../support/salon";
import type { Row, Salon } from "../support/salon";

type Detail = {
  package: Row & { status: string; sessions: number; expires_on: string };
  lines: (Row & { left: number; back: number; sessions: number })[];
  uses: Row[];
  installments: {
    seq: number;
    open: number;
    amount: number;
    dueOn: string;
    status: string;
  }[];
  freezes: Row[];
  receipt: string | null;
};

const packagesOf = (salon: Salon) => {
  const { call } = salon;
  return {
    sell: (values: Record<string, unknown>) =>
      call<{ id: string; receipt: string }>("packages.sell", values),
    packageOf: (id: string) => call<Detail>("packages.detail", { package: id }),
    usable: (client: Row, more = {}) =>
      call<(Row & { left: number; package: string })[]>("packages.usable", {
        client: client.id,
        ...more,
      }),
  };
};

/** Six sessions for 12.000 TL: 3.000 down and three instalments of 3.000 (S03). */
const soldSix = () => {
  const salon = openSalon();
  const { client, employee, service } = salon;
  const packages = packagesOf(salon);
  const derya = client("Derya Kaya");
  const uzman = employee("Seda");
  const laser = service("Lazer koltuk altı", 2500);
  const sold = packages.sell({
    client: derya.id,
    name: "6 seans lazer",
    lines: [{ service: laser.id, sessions: 6 }],
    amount: tl(12_000),
    expiresOn: "2027-12-22",
    plan: { downPayment: tl(3000), count: 3, firstDue: "2027-01-22" },
  });
  return { ...salon, ...packages, derya, laser, sold, uzman };
};
/** A visit of a service that is finished now. */
const visit = (salon: Salon, client: Row, service: Row, day = 22) => {
  const { id } = salon.call<{ id: string }>("calendar.appointment.book", {
    client: client.id,
    items: [{ service: service.id }],
    startsAt: `2026-12-${String(day)}T13:00`,
  });
  salon.call("calendar.appointment.transition", {
    appointment: id,
    transition: "start",
  });
  salon.call("calendar.appointment.transition", {
    appointment: id,
    transition: "complete",
  });
  return id;
};

/** Taksitler reads every package at once: what the schedule says of each plan. */
const expectInstallments = (salon: Salon): void => {
  const { billingSchedule } = salon.engine().services;
  const { rows, total } = salon.call<{ rows: Row[]; total: number }>(
    "packages.installments.due",
    {}
  );
  expect(total).toBe(rows.length);
  expect(rows).toMatchObject(
    billingSchedule
      .listDueInstallments({ asOf: salon.engine().clock.today() })
      .filter(
        ({ sourceId }) =>
          !["refunded", "cancelled"].includes(
            salon.get("packages.package", sourceId as string)[
              "status"
            ] as string
          )
      )
      .map(({ id, seq, amount, open, daysOverdue, effectiveDueDate }) => ({
        id,
        seq,
        amount,
        open,
        daysOverdue,
        dueOn: effectiveDueDate,
      }))
  );
};
/**
 * What a client owes and how much of it is late: the client's page, Borçlular (Bugün reads the same
 * list) and the debtors report, spread there over its columns of days, say one amount.
 */
const lateOf = (salon: Salon, client: Row): readonly [number, number] => {
  expectInstallments(salon);
  const { balance, overdueAmount } = salon.account(client);
  const { rows } = salon.call<{ rows: Row[] }>("party.account.debtors", {
    overdue: true,
  });
  expect(
    rows.find((row) => row["client"] === client.id)?.["overdueAmount"] ?? 0
  ).toBe(overdueAmount);
  const report = salon.call<{ rows: { values: Record<string, unknown> }[] }>(
    "dashboard.report.page",
    { id: "debtors", request: {} }
  );
  const line = report.rows.find(
    ({ values }) => values["name"] === client["name"]
  );
  const aged = Object.entries(line?.values ?? {})
    .filter(([key]) => key.startsWith("late_"))
    .reduce((sum, [, amount]) => sum + (amount as number), 0);
  expect(aged).toBe(overdueAmount);
  return [balance, overdueAmount];
};
/** The day the user writes on a client's one open debt. */
const dueOn = (salon: Salon, client: Row, day: string): void => {
  const [debt] = salon.account(client).debts;
  salon.call("party.account.due", {
    client: client.id,
    movement: debt!["movement"],
    dueOn: day,
  });
};

describe("packages (S03)", () => {
  it("count a session used after midnight on the new day", () => {
    const salon = openSalon();
    const usta = salon.employee("Hakan");
    const cut = salon.service("Kesim", 500);
    const { id } = salon.call<{ id: string }>("packages.sell", {
      client: salon.client("Derya").id,
      name: "Kesim paketi",
      lines: [{ service: cut.id, sessions: 4 }],
      amount: tl(2000),
    });
    // Half past midnight in Turkey, still the day before in UTC.
    salon.clock.now = Date.parse("2026-12-22T21:30:00Z");
    const detail = () =>
      salon.call<{ lines: Row[]; uses: Row[] }>("packages.detail", {
        package: id,
      });
    salon.call("billing.receipt.useSession", {
      packageLine: detail().lines[0]?.id,
      performer: usta.id,
    });
    expect(detail().uses).toMatchObject([{ usedOn: "2026-12-23" }]);
    expect(
      salon.read("SELECT last_session_on AS day FROM salon_package_state")
    ).toEqual([{ day: "2026-12-23" }]);
    const left = (): unknown =>
      salon.call<{ rows: { values: Row }[] }>("dashboard.report.page", {
        id: "packages",
        request: {},
      }).rows[0]?.values["remaining"];
    expect(left()).toBe(3);
  });

  it("are one debt with the instalments as its days, their sessions used by visits", () => {
    const salon = soldSix();
    const { account, call, days, derya, laser, pay, sold } = salon;
    pay(sold.receipt, 3000);
    expect(account(derya)).toMatchObject({
      balance: tl(9000),
      dueDate: "2027-01-22",
    });
    expect(salon.packageOf(sold.id).installments).toMatchObject([
      { seq: 1, open: tl(3000), status: "planned", dueOn: "2027-01-22" },
      { seq: 2, open: tl(3000) },
      { seq: 3, open: tl(3000) },
    ]);
    call("billing.collect", {
      client: derya.id,
      amount: tl(3000),
      method: "cash",
    });
    expect(account(derya)).toMatchObject({
      balance: tl(6000),
      dueDate: "2027-02-22",
    });

    const first = visit(salon, derya, laser);
    days(1);
    visit(salon, derya, laser, 23);
    expect(salon.packageOf(sold.id)).toMatchObject({
      package: { sessions: 4, status: "active" },
      uses: [{ service: "Lazer koltuk altı" }, { appointment: first }],
    });
    // Its receipt says it came from the package and is closed with nothing to pay.
    const receipt = call<Row>("billing.receipt.open", { appointment: first });
    expect(call<Row>("billing.receipt.open", { appointment: first }).id).toBe(
      receipt.id
    );
    const seen = call<{ lines: Row[]; totals: Record<string, number> }>(
      "billing.receipt.detail",
      { receipt: receipt.id }
    );
    expect(seen).toMatchObject({
      lines: [{ coverage: "package", total: 0 }],
      totals: { payable: 0 },
    });
    expect(pay(receipt.id, 0)).toMatchObject({ status: "paid" });

    const frozen = call<Row>("packages.freeze", {
      package: sold.id,
      from: "2026-12-23",
      until: "2027-01-21",
      reason: "Yurt dışında",
    });
    expect(frozen).toMatchObject({
      status: "frozen",
      expires_on: "2028-01-21",
    });
    expect(salon.usable(derya)).toEqual([]);
    call("packages.unfreeze", { package: sold.id });
    expect(salon.packageOf(sold.id).package).toMatchObject({
      status: "active",
      expires_on: "2027-12-22",
    });
    call("packages.freeze", {
      package: sold.id,
      from: "2026-12-23",
      until: "2027-01-21",
      reason: "Yurt dışında",
    });

    // Four sessions of 2.000 go back: first off the 6.000 still owed, the rest in cash.
    expect(
      call<{ amount: number }>("packages.refund.preview", { package: sold.id })
    ).toMatchObject({ amount: tl(8000) });
    call("packages.refund", {
      package: sold.id,
      method: "cash",
      reason: "Taşınıyor",
    });
    expect(account(derya).balance).toBe(0);
    expect(salon.packageOf(sold.id).package.status).toBe("refunded");
    expect(call("packages.installments.due", {})).toEqual({
      rows: [],
      total: 0,
    });
  });

  it("list the instalments near and late, for Taksitler and Bugün", () => {
    const salon = soldSix();
    const { call, days, pay, sold } = salon;
    pay(sold.receipt, 3000);
    days(28);
    const due = (search: string) =>
      call("packages.installments.due", { search, limit: 2 });
    const { phone } = salon.derya;
    expect(due("derya")).toMatchObject({
      rows: [
        { clientName: "Derya Kaya", phone, status: "near", open: tl(3000) },
        { status: "planned", daysOverdue: 0 },
      ],
      total: 3,
    });
    expect(due("ayşe")).toEqual({ rows: [], total: 0 });
    expect(call("dashboard.today")).toMatchObject({
      installments: { near: 1, late: 0, lateAmount: 0 },
    });
    days(10);
    expect(due("")).toMatchObject({
      rows: [{ status: "late", daysOverdue: 7 }, { status: "planned" }],
      total: 3,
    });
    expect(call("dashboard.today")).toMatchObject({
      installments: { near: 0, late: 1, lateAmount: tl(3000) },
    });
  });

  it("are late one by one, the same on every screen", () => {
    const salon = soldSix();
    const { call, days, derya, pay, sold } = salon;
    pay(sold.receipt, 3000);
    const status = () => salon.get("billing.receipt", sold.receipt)["status"];
    expect(lateOf(salon, derya)).toEqual([tl(9000), 0]);
    expect(status()).toBe("credit");
    days(38);
    expect(lateOf(salon, derya)).toEqual([tl(9000), tl(3000)]);
    expect(status()).toBe("overdue");
    // An instalment paid in part, then whole: the next one's day has not come.
    const collect = (lira: number) =>
      call<{ movement: string }>("billing.collect", {
        client: derya.id,
        amount: tl(lira),
        method: "cash",
      });
    collect(1000);
    expect(lateOf(salon, derya)).toEqual([tl(8000), tl(2000)]);
    collect(2000);
    expect(lateOf(salon, derya)).toEqual([tl(6000), 0]);
    expect(salon.account(derya).dueDate).toBe("2027-02-22");
    expect(status()).toBe("credit");
    // Another debt, late as a whole beside it.
    const cut = salon.receipt(derya, [salon.service("Kesim", 500)]);
    pay(cut, 0, { dueOn: "2027-01-31" });
    days(3);
    expect(lateOf(salon, derya)).toEqual([tl(6500), tl(500)]);
    days(90);
    expect(lateOf(salon, derya)).toEqual([tl(6500), tl(6500)]);
  });

  it("have a down payment taken back with the first of them", () => {
    const salon = soldSix();
    const { call, days, derya, pay, sold } = salon;
    pay(sold.receipt, 3000);
    const [payment] = salon.detail(sold.receipt).payments;
    call("billing.collect.reverse", {
      movement: payment!["id"],
      reason: "Yanlış",
    });
    expect(lateOf(salon, derya)).toEqual([tl(12_000), 0]);
    days(38);
    expect(lateOf(salon, derya)).toEqual([tl(12_000), tl(6000)]);
    const { installments } = salon.packageOf(sold.id);
    expect(installments.map(({ open }) => open)).toEqual([
      tl(3000),
      tl(3000),
      tl(3000),
    ]);
  });

  it("lose what a refund takes off the debt from the last of them", () => {
    const salon = soldSix();
    const { call, days, derya, pay, sold } = salon;
    pay(sold.receipt, 3000);
    // Five of the six are used: one of 2.000 goes back.
    for (let index = 0; index < 5; index += 1)
      visit(salon, derya, salon.laser, 22 + index);
    call("packages.refund", {
      package: sold.id,
      method: "cash",
      reason: "Taşınıyor",
    });
    days(38);
    expect(lateOf(salon, derya)).toEqual([tl(7000), tl(3000)]);
    days(62);
    expect(lateOf(salon, derya)).toEqual([tl(7000), tl(7000)]);
  });

  it("give way to a day the user gave the whole debt", () => {
    const salon = soldSix();
    const { days, derya, pay, sold } = salon;
    pay(sold.receipt, 3000);
    dueOn(salon, derya, "2026-12-30");
    days(10);
    expect(lateOf(salon, derya)).toEqual([tl(9000), tl(9000)]);
    // It stays when a payment is taken back.
    const [payment] = salon.detail(sold.receipt).payments;
    salon.call("billing.collect.reverse", {
      movement: payment!["id"],
      reason: "Yanlış",
    });
    expect(lateOf(salon, derya)).toEqual([tl(12_000), tl(12_000)]);
  });

  it("are the days of a debt that comes back after the package was refunded", () => {
    const salon = soldSix();
    const { days, pay } = salon;
    const ayse = salon.client("Ayşe Kaya");
    // The till has money of others too.
    pay(salon.receipt("Kapıdan", [salon.service("Kesim", 5000)]), 5000);
    const hers = salon.sell({
      client: ayse.id,
      name: "3 seans",
      lines: [{ service: salon.laser.id, sessions: 3 }],
      amount: tl(6000),
      expiresOn: null,
      plan: { downPayment: tl(4000), count: 2, firstDue: "2027-01-22" },
    });
    pay(hers.receipt, 4000);
    days(1);
    salon.call("packages.refund", { package: hers.id, reason: "Taşındı" });
    expect(salon.account(ayse).balance).toBe(0);
    // The down payment had never come in: what was paid back for it is owed.
    const [payment] = salon.detail(hers.receipt).payments;
    salon.call("billing.collect.reverse", {
      movement: payment!["id"],
      reason: "Yanlış",
    });
    expect(salon.account(ayse)).toMatchObject({ balance: tl(4000) });
    days(38);
    // Its first instalment is late, with what is over the plan; the second is not.
    expect(lateOf(salon, ayse)).toEqual([tl(4000), tl(3000)]);
  });

  it("are written once on the debts of a file made before 1.1.2", () => {
    const salon = soldSix();
    const { days, derya, pay, sold } = salon;
    pay(sold.receipt, 3000);
    // As 1.1.1 left them: the next instalment's day on the whole debt; the user's own on another.
    const ayse = salon.client("Ayşe Kaya");
    const hers = salon.sell({
      client: ayse.id,
      name: "3 seans",
      lines: [{ service: salon.laser.id, sessions: 3 }],
      amount: tl(6000),
      expiresOn: null,
      plan: { downPayment: 0, count: 3, firstDue: "2027-01-22" },
    });
    pay(hers.receipt, 0);
    dueOn(salon, derya, "2027-01-22");
    dueOn(salon, ayse, "2027-01-25");
    salon
      .engine()
      .data.db.prepare("DELETE FROM salon_setting WHERE key = ?")
      .run("packages.instalmentsWritten");
    salon.restart();
    days(38);
    expect(lateOf(salon, derya)).toEqual([tl(9000), tl(3000)]);
    expect(lateOf(salon, ayse)).toEqual([tl(6000), tl(6000)]);
    // Never again: a day given since then is the user's, the first instalment's too.
    dueOn(salon, derya, "2027-02-22");
    salon.restart();
    days(30);
    expect(lateOf(salon, derya)).toEqual([tl(9000), tl(9000)]);
  });

  it("come from a ready package, and one sold before the program from the user", () => {
    const salon = openSalon();
    const { add, call, client, item, service } = salon;
    const { sell, packageOf, usable } = packagesOf(salon);
    const leg = add("core.attribute", { label: "Bacak", minutes: 40 });
    const laser = service("Lazer", 1000, {
      is_regional: true,
      prices: [{ attribute: leg.id, price: 20_000_000 }],
    });
    const skin = service("Cilt bakımı", 500);
    const template = add("catalog.package-template", {
      name: "Yaza hazırlık",
      lines: [
        { service: laser.id, attribute: leg.id, sessions: 4 },
        { service: skin.id, sessions: 2 },
      ],
      price: tl(6000),
      validity_days: 180,
      max_installments: 2,
    });
    const elif = client("Elif Su");
    expect(
      salon.refusal("packages.sell", {
        client: elif.id,
        template: template.id,
        plan: { downPayment: 0, count: 3, firstDue: "2027-01-10" },
      })
    ).toBe("INVALID");
    const sold = sell({ client: elif.id, template: template.id });
    expect(packageOf(sold.id)).toMatchObject({
      package: {
        name: "Yaza hazırlık",
        number: "P000001",
        expires_on: "2027-06-20",
        total: 6,
      },
      lines: [
        { name: "Lazer (Bacak)", amount: 533_334 },
        { name: "Cilt bakımı", amount: 66_666 },
      ],
      installments: [],
    });
    expect(usable(elif, { service: laser.id, attribute: leg.id })).toHaveLength(
      1
    );
    expect(usable(elif, { service: laser.id })).toHaveLength(0);
    expect(item("attribute", "Bacak")).toBe(leg.id);

    const old = add("packages.package", {
      client: elif.id,
      name: "Eski paket",
      service: skin.id,
      sessions: 3,
    });
    expect(old).toMatchObject({ sessions: 3, amount: 0, status: "active" });
    expect(
      salon.change("packages.package", old, { note: "Defterden" })
    ).toMatchObject({ note: "Defterden", sessions: 3 });
    expect(
      call<{ packages: Row[] }>("party.client.summary", { client: elif.id })
        .packages
    ).toMatchObject([
      { name: "Yaza hazırlık", left: 6 },
      { name: "Eski paket", left: 3 },
    ]);
    expect(
      salon.refusal("packages.refund", { package: old.id, reason: "İstemedi" })
    ).toBe("WRONG_STATUS");
    call("packages.cancel", { package: old.id });
    expect(packageOf(old.id).package.status).toBe("cancelled");
    expect(
      salon.list("packages.package", {
        filters: { status: ["active"], client: [elif.id] },
        search: "elif",
      }).total
    ).toBe(1);
    expect(
      salon.refusal(
        "packages.package:remove",
        versionOf(packageOf(sold.id).package)
      )
    ).toBe("WRONG_STATUS");
  });

  it("are used at the till too, and a line goes back to money", () => {
    const salon = soldSix();
    const { call, derya, detail, laser, pay, sold, uzman } = salon;
    pay(sold.receipt, 3000);
    const [line] = salon.usable(derya) as unknown as [Row];
    // One of the client's is open: the session goes to it.
    const id = salon.receipt(derya);
    expect(
      call<{ id: string }>("billing.receipt.useSession", {
        packageLine: line.id,
        performer: uzman.id,
      }).id
    ).toBe(id);
    expect(salon.usable(derya)[0]?.left).toBe(5);
    const seen = () =>
      call<{ lines: Row[] }>("billing.receipt.detail", { receipt: id }).lines;
    expect(seen()).toMatchObject([{ coverage: "package", unitPrice: 0 }]);
    const lineId = (seen()[0] as Row).id;
    expect(
      salon.refusal("billing.receipt.updateLine", {
        receipt: id,
        line: lineId,
        unitPrice: 5,
      })
    ).toBe("WRONG_STATUS");
    call("billing.receipt.cover", {
      receipt: id,
      line: lineId,
      packageLine: null,
    });
    expect(seen()).toMatchObject([{ coverage: "paid", total: tl(2500) }]);
    expect(salon.usable(derya)[0]?.left).toBe(6);
    // A second session goes to the same open receipt.
    expect(
      call<Row>("billing.receipt.useSession", { packageLine: line.id }).id
    ).toBe(id);
    call("billing.receipt.removeLine", {
      receipt: id,
      line: (seen()[1] as Row).id,
    });
    expect(salon.usable(derya)[0]?.left).toBe(6);
    call("billing.receipt.cover", {
      receipt: id,
      line: lineId,
      packageLine: line.id,
    });
    // The receipt given back gives the session back.
    pay(id, 0);
    call("billing.refund", {
      receipt: id,
      lines: [{ line: lineId, quantity: 10_000 }],
      reason: "Yanlış işlem",
    });
    expect(salon.usable(derya)[0]?.left).toBe(6);
    // Deleting an open receipt does too.
    salon.receipt(derya);
    call("billing.receipt.useSession", { packageLine: line.id });
    const open = salon.list("billing.receipt", {
      filters: { status: ["open"] },
    }).rows[0] as Row;
    call("billing.receipt:remove", versionOf(open));
    expect(salon.usable(derya)[0]?.left).toBe(6);
    // Two of a service at once are not one session.
    const many = salon.receipt(derya, [laser, { quantity: 20_000 }]);
    const [double] = detail(many).lines as unknown as [Row];
    expect(
      salon.refusal("billing.receipt.cover", {
        receipt: many,
        line: double.id,
        packageLine: line.id,
      })
    ).toBe("WRONG_STATUS");
  });

  it("refuse what would break the sale", () => {
    const salon = soldSix();
    const { call, derya, detail, laser, pay, product, sold, usable } = salon;
    const wax = product("Krem", 100);
    const refused = (channel: string, input: Record<string, unknown>) =>
      salon.refusal(channel, input);
    const [line] = detail(sold.receipt).lines as unknown as [Row];
    const receipt = salon.list("billing.receipt").rows[0] as Row;
    // Its receipt is the package's own.
    for (const [channel, input] of [
      ["billing.receipt.addLine", { kind: "product", item: wax.id }],
      ["billing.receipt.discount", { discount: { amount: 5 } }],
      ["billing.receipt.updateLine", { line: line.id, unitPrice: 5 }],
      ["billing.receipt.removeLine", { line: line.id }],
      ["billing.receipt.cover", { line: line.id, packageLine: null }],
    ] as const)
      expect(refused(channel, { receipt: sold.receipt, ...input })).toBe(
        "WRONG_STATUS"
      );
    expect(refused("billing.receipt:remove", versionOf(receipt))).toBe(
      "WRONG_STATUS"
    );
    expect(refused("packages.refund", { package: sold.id, reason: "x" })).toBe(
      "WRONG_STATUS"
    );
    pay(sold.receipt, 3000);
    expect(refused("packages.cancel", { package: sold.id })).toBe(
      "WRONG_STATUS"
    );
    expect(
      refused("billing.refund", {
        receipt: sold.receipt,
        lines: [{ line: line.id, quantity: 10_000 }],
        reason: "x",
      })
    ).toBe("WRONG_STATUS");

    const sale = {
      client: derya.id,
      name: "Paket",
      lines: [{ service: laser.id, sessions: 2 }],
      amount: tl(100),
    };
    const plan = { downPayment: 0, count: 1, firstDue: "2027-01-10" };
    for (const wrong of [
      { client: "yok" },
      { template: "yok" },
      { name: "" },
      { amount: undefined },
      { lines: [] },
      { lines: [...sale.lines, ...sale.lines] },
      { cashPrice: tl(101) },
      { expiresOn: "2026-12-01" },
      { plan: { ...plan, downPayment: tl(100) } },
      { plan: { ...plan, firstDue: "2026-12-22" } },
    ])
      expect(["INVALID", "NOT_FOUND"]).toContain(
        refused("packages.sell", { ...sale, ...wrong })
      );
    const open = salon.sell({ ...sale, expiresOn: null });
    call("packages.cancel", { package: open.id });
    expect(refused("packages.cancel", { package: open.id })).toBe(
      "WRONG_STATUS"
    );
    expect(refused("packages.detail", { package: "yok" })).toBe("NOT_FOUND");

    const frost = { package: sold.id, reason: "Tatil" };
    expect(
      refused("packages.freeze", {
        ...frost,
        from: "2026-12-01",
        until: "2026-12-30",
      })
    ).toBe("INVALID");
    expect(
      refused("packages.freeze", {
        ...frost,
        from: "2026-12-25",
        until: "2026-12-24",
      })
    ).toBe("INVALID");
    expect(refused("packages.unfreeze", { package: sold.id })).toBe(
      "WRONG_STATUS"
    );
    const month = { ...frost, from: "2026-12-22", until: "2027-01-20" };
    call("packages.freeze", month);
    expect(refused("packages.freeze", month)).toBe("WRONG_STATUS");
    // Ended on the day it began, it never was.
    call("packages.unfreeze", { package: sold.id });
    expect(refused("packages.extend", { ...frost, until: "2027-12-01" })).toBe(
      "INVALID"
    );
    expect(
      call<Row>("packages.extend", { ...frost, until: "2028-01-31" })
    ).toMatchObject({ expires_on: "2028-01-31" });
    const endless = salon.sell({ ...sale, expiresOn: null });
    expect(
      refused("packages.extend", {
        package: endless.id,
        until: "2028-01-31",
        reason: "x",
      })
    ).toBe("WRONG_STATUS");

    // With every session used there is nothing to freeze or give back, nor to cancel.
    pay(endless.receipt, 100);
    const own = usable(derya).filter((each) => each.package === endless.id);
    for (let used = 0; used < 2; used += 1)
      call("billing.receipt.useSession", { packageLine: (own[0] as Row).id });
    expect(
      refused("billing.receipt.useSession", { packageLine: (own[0] as Row).id })
    ).toBe("WRONG_STATUS");
    expect(refused("billing.receipt.useSession", { packageLine: "yok" })).toBe(
      "NOT_FOUND"
    );
    expect(refused("packages.freeze", { ...month, package: endless.id })).toBe(
      "WRONG_STATUS"
    );
    expect(
      refused("packages.refund", { package: endless.id, reason: "x" })
    ).toBe("WRONG_STATUS");
    expect(refused("packages.cancel", { package: endless.id })).toBe(
      "WRONG_STATUS"
    );
  });

  it("are told on the calendar, and a visit that was not done gives its session back", () => {
    const salon = soldSix();
    const { call, derya, laser, usable } = salon;
    const { id } = call<{ id: string }>("calendar.appointment.book", {
      client: derya.id,
      items: [{ service: laser.id }],
      startsAt: "2026-12-22T13:00",
    });
    const badges = () =>
      call<{ blocks: { badges: Row[] }[] }>("calendar.day", {
        from: "2026-12-22",
        to: "2026-12-22",
        axis: "staff",
      }).blocks[0]?.badges;
    expect(badges()).toMatchObject([
      { kind: "sessions", text: "Kalan 6 seans" },
    ]);
    const go = (transition: string) =>
      call("calendar.appointment.transition", { appointment: id, transition });
    expect(salon.refusal("billing.receipt.open", { appointment: id })).toBe(
      "WRONG_STATUS"
    );
    go("start");
    go("complete");
    expect(usable(derya)[0]?.left).toBe(5);
    go("undo");
    expect(usable(derya)[0]?.left).toBe(6);
  });

  it("spread a set's one price over its services on the receipt", () => {
    const salon = openSalon();
    const { add, call, client, employee, service } = salon;
    employee("Seda");
    const hamam = service("Hamam", 300);
    const masaj = service("Masaj", 700);
    const set = add("catalog.service-set", {
      name: "Ritüel",
      steps: [{ service: hamam.id }, { service: masaj.id }],
      price: tl(800),
    });
    const ali = client("Ali Er");
    const { id } = call<{ id: string }>("calendar.appointment.book", {
      client: ali.id,
      set: set.id,
      startsAt: "2026-12-22T14:00",
    });
    for (const transition of ["start", "complete"])
      call("calendar.appointment.transition", { appointment: id, transition });
    const receipt = call<Row>("billing.receipt.open", { appointment: id });
    expect(salon.detail(receipt.id)).toMatchObject({
      lines: [{ total: tl(240) }, { total: tl(560) }],
      totals: { payable: tl(800) },
    });
  });

  it("write what the contract says of the buyer with the sale, or neither", () => {
    const salon = openSalon();
    const derya = salon.client("Derya Kaya");
    const laser = salon.service("Lazer kol", 2500);
    const { sell } = packagesOf(salon);
    const sale = (buyer: object, count = 3) => ({
      client: derya.id,
      name: "6 seans",
      lines: [{ service: laser.id, sessions: 6 }],
      amount: tl(12_000),
      buyer,
      plan: { downPayment: tl(3000), count, firstDue: "2027-01-22" },
    });
    const card = () => salon.get("party.client", derya.id);
    const none = { address: null, tax_number: null };
    // A number too long stops the sale, a plan refused leaves the card as it was.
    expect(
      salon.refusal("packages.sell", sale({ tax_number: "1".repeat(80) }))
    ).toBe("INVALID");
    expect(
      salon.refusal("packages.sell", {
        ...sale({ address: "Moda" }),
        plan: { downPayment: tl(12_000), count: 3, firstDue: "2027-01-22" },
      })
    ).toBe("INVALID");
    expect(card()).toMatchObject(none);
    expect(salon.list("packages.package").total).toBe(0);
    sell(sale({ address: "Moda Cad. 1", tax_number: "10000000146" }));
    expect(card()).toMatchObject({
      address: "Moda Cad. 1",
      tax_number: "10000000146",
    });
  });
});
