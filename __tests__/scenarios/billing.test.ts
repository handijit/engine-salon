import { describe, expect, it } from "vitest";

import { DAY, openSalon, price, tl, versionOf } from "../support/salon";
import type { Row } from "../support/salon";

describe("a receipt", () => {
  it("is closed with split payments and a tip that is no revenue", () => {
    const salon = openSalon();
    const ali = salon.employee("Ali Usta");
    const veli = salon.client("Veli Can");
    const cut = salon.service("Saç kesimi", 400);
    const wax = salon.product("Şekillendirici", 250);
    const id = salon.receipt(veli, [cut, { performer: ali.id }], [wax]);
    expect(salon.detail(id).totals["payable"]).toBe(tl(650));
    const closed = salon.call("billing.receipt.pay", {
      receipt: id,
      payments: [
        { method: "card", amount: tl(400) },
        { method: "cash", amount: tl(250) },
      ],
      tips: [
        { staff: ali.id, amount: tl(50), method: "cash" },
        { staff: null, amount: tl(20), method: "cash" },
      ],
    });
    expect(closed).toMatchObject({
      number: "F000001",
      status: "paid",
      total: tl(650),
      open_debt: 0,
    });
    const { payments, tips } = salon.detail(id);
    expect(payments.map((row) => [row["kind"], row["amount"]])).toEqual(
      expect.arrayContaining([
        ["collection", tl(400)],
        ["collection", tl(250)],
        ["tip", tl(50)],
        ["tip", tl(20)],
      ])
    );
    expect(tips.map((tip) => tip["staffName"])).toEqual(["Ali Usta", null]);
    expect(salon.account(veli)).toMatchObject({ balance: 0, debts: [] });
    expect(salon.get("party.client", veli.id)).toMatchObject({
      last_visit: DAY,
      visit_count: 1,
    });
    expect(salon.call("dashboard.today")).toMatchObject({
      collected: tl(650),
      receipts: { count: 1, total: tl(650) },
    });
    expect(
      salon.refusal("billing.receipt.pay", { receipt: id, payments: [] })
    ).toBe("WRONG_STATUS");
    // A second receipt of the day is the same visit; an open one is none.
    salon.pay(salon.receipt(veli, [wax]), 250);
    salon.receipt(veli, [cut]);
    expect(salon.get("party.client", veli.id)["visit_count"]).toBe(1);
    expect(salon.call("calendar.visits", { client: veli.id })).toMatchObject([
      {
        id: DAY,
        services: "Saç kesimi",
        staff: "Ali Usta",
        appointment: null,
        receipts: [{ number: "F000001" }, { number: "F000002" }],
      },
    ]);
  });

  it("changes while it is open, and is brought back when removed", () => {
    const salon = openSalon();
    const cut = salon.service("Saç kesimi", 400);
    const id = salon.receipt("Kapıdan gelen", [cut]);
    const [line] = salon.detail(id).lines;
    salon.call("billing.receipt.updateLine", {
      receipt: id,
      line: line!.id,
      quantity: 20_000,
      discountRate: 1_000,
    });
    expect(salon.detail(id).totals["payable"]).toBe(tl(720));
    salon.call("billing.receipt.updateLine", {
      receipt: id,
      line: line!.id,
      quantity: undefined,
      unitPrice: 5_000_000,
      discountRate: 0,
      performer: null,
      seller: null,
    });
    expect(salon.detail(id).totals["payable"]).toBe(tl(1_000));
    // A quantity alone keeps the price, the discount and who did it.
    salon.call("billing.receipt.updateLine", {
      receipt: id,
      line: line!.id,
      quantity: 20_000,
    });
    salon.call("billing.receipt.discount", {
      receipt: id,
      discount: { amount: tl(100) },
    });
    expect(salon.detail(id).totals["payable"]).toBe(tl(900));
    expect(
      salon.refusal("billing.receipt.discount", {
        receipt: id,
        discount: { amount: tl(1_001) },
      })
    ).toBe("INVALID");
    salon.call("billing.receipt.discount", { receipt: id, discount: null });
    // The name and then a client of the salon.
    const row = salon.get("billing.receipt", id);
    const named = salon.change("billing.receipt", row, {
      walk_in_name: "Ayşe",
    });
    expect(named["client_name"]).toBe("Ayşe");
    const ayse = salon.client("Ayşe Kaya");
    const known = salon.change("billing.receipt", named, { client: ayse.id });
    expect(known).toMatchObject({ client_name: "Ayşe Kaya", client: ayse.id });
    expect(
      salon.refusal("billing.receipt:save", {
        id,
        version: known.version,
        client: null,
        walk_in_name: null,
      })
    ).toBe("INVALID");
    salon.call("billing.receipt.removeLine", { receipt: id, line: line!.id });
    expect(
      salon.refusal("billing.receipt.removeLine", {
        receipt: id,
        line: line!.id,
      })
    ).toBe("NOT_FOUND");
    expect(
      salon.refusal("billing.receipt.pay", { receipt: id, payments: [] })
    ).toBe("INVALID");
    const last = salon.get("billing.receipt", id);
    salon.call("billing.receipt:remove", { id, version: last.version });
    expect(salon.list("billing.receipt").total).toBe(0);
    salon.call("billing.receipt:restore", { id, version: last.version + 1 });
    expect(salon.list("billing.receipt").total).toBe(1);
  });

  it("takes a card's VAT rate, else the company's, and keeps it once written", () => {
    const salon = openSalon();
    const cut = salon.service("Saç kesimi", 120);
    const book = salon.product("Kitap", 110, { vat_rate: 1_000 });
    const free = salon.product("Numune", 100, { vat_rate: 0 });
    const id = salon.receipt("Ayşe", [cut], [book], [free]);
    const ratesOf = (receipt: string) =>
      salon.detail(receipt).totals["vatRates"];
    // The product without VAT adds no line of its own.
    const kept = [
      { rate: 2_000, amount: tl(20) },
      { rate: 1_000, amount: tl(10) },
    ];
    expect(ratesOf(id)).toEqual(expect.arrayContaining(kept));
    salon.call("core.settings.save", { key: "company.vat_rate", value: 1_000 });
    expect(ratesOf(id)).toEqual(expect.arrayContaining(kept));
    expect(ratesOf(salon.receipt("Fatma", [cut]))).toEqual([
      { rate: 1_000, amount: 1_091 },
    ]);
  });

  it("takes a discount without asking why, and keeps the reason when it is said", () => {
    const salon = openSalon();
    const cut = salon.service("Saç kesimi", 400);
    const discounted = () => {
      const id = salon.receipt("Kapıdan gelen", [cut]);
      expect(salon.detail(id)).toMatchObject({ isDiscounted: false });
      salon.call("billing.receipt.discount", {
        receipt: id,
        discount: { amount: tl(200) },
      });
      expect(salon.detail(id)).toMatchObject({ isDiscounted: true });
      return id;
    };
    const silent = discounted();
    salon.pay(silent, 200);
    expect(salon.detail(silent).reason).toBeNull();
    const id = discounted();
    salon.pay(id, 200, { discountReason: "Tanıdık" });
    expect(salon.detail(id).reason).toBe("İskonto nedeni: Tanıdık");
  });

  it("shows one payment with what it paid", () => {
    const salon = openSalon();
    const veli = salon.client("Veli Can");
    const id = salon.receipt(veli, [salon.service("Saç kesimi", 400)]);
    salon.pay(id, 400);
    const [paid] = salon.detail(id).payments;
    expect(
      salon.call("billing.payment.detail", { movement: paid!.id })
    ).toMatchObject({ id: paid!.id, amount: tl(400), kind: "collection" });
    expect(salon.refusal("billing.payment.detail", { movement: "yok" })).toBe(
      "NOT_FOUND"
    );
  });

  it("refuses what it cannot be", () => {
    const salon = openSalon();
    const cut = salon.service("Saç kesimi", 400);
    const wax = salon.product("Fiyatsız", 0, { sale_price: null });
    const id = salon.receipt("Kapıdan gelen", [cut]);
    const add = (kind: string, item: string) =>
      salon.refusal("billing.receipt.addLine", { receipt: id, kind, item });
    expect(add("service", wax.id)).toBe("NOT_FOUND");
    expect(add("product", cut.id)).toBe("NOT_FOUND");
    expect(add("product", wax.id)).toBe("INVALID");
    // Nobody to owe the rest; more than it costs.
    expect(
      salon.refusal("billing.receipt.pay", { receipt: id, payments: [] })
    ).toBe("INVALID");
    expect(
      salon.refusal("billing.receipt.pay", {
        receipt: id,
        payments: [{ method: "cash", amount: tl(401) }],
      })
    ).toBe("INVALID");
    expect(
      salon.refusal("billing.refund", {
        receipt: id,
        lines: [{ line: "x", quantity: 1 }],
        reason: "x",
      })
    ).toBe("WRONG_STATUS");
    expect(salon.refusal("billing.receipt.detail", { receipt: "yok" })).toBe(
      "NOT_FOUND"
    );
    expect(
      salon.refusal("billing.receipt:save", {
        client: "yok",
      })
    ).toBe("INVALID");
  });

  it("finds what is sold by its name, with the regions' own prices", () => {
    const salon = openSalon();
    const region = salon.add("core.attribute", {
      label: "Koltuk altı",
      minutes: 15,
    });
    const back = salon.add("core.attribute", { label: "Sırt", minutes: 40 });
    const laser = salon.service("Lazer epilasyon", 900, {
      is_regional: true,
      prices: [
        { attribute: region.id, price: 3_000_000 },
        { attribute: back.id, price: 9_000_000 },
      ],
    });
    salon.product("Lazer sonrası krem", 250);
    salon.product("Lazer jeli", 100, { stock_kind: "cabin" });
    const found = salon.call<Record<string, unknown>[]>("billing.items.find", {
      search: "lazer",
    });
    expect(found.map((row) => row["name"])).toEqual([
      "Lazer epilasyon",
      "Lazer sonrası krem",
    ]);
    expect(found[0]).toMatchObject({
      regions: [
        { id: region.id, label: "Koltuk altı", price: 3_000_000 },
        { id: back.id, label: "Sırt", price: 9_000_000 },
      ],
    });
    // The desk types the region alone, or both words.
    const labels = (search: string) =>
      salon
        .call<{ regions: { label: string }[] }[]>("billing.items.find", {
          search,
        })
        .flatMap(({ regions }) => regions.map(({ label }) => label));
    expect(labels("KOLTUK")).toEqual(["Koltuk altı"]);
    expect(labels("lazer sırt")).toEqual(["Sırt"]);
    expect(labels("lazer")).toEqual(["Koltuk altı", "Sırt"]);
    expect(labels("kaş")).toEqual([]);
    const id = salon.receipt("Kapıdan gelen", [
      laser,
      { attribute: region.id },
    ]);
    expect(salon.detail(id).lines[0]).toMatchObject({
      name: "Lazer epilasyon (Koltuk altı)",
      total: tl(300),
    });
  });
});

describe("S19: what is left unpaid", () => {
  it("is one debt of the client, closed oldest first and late after its day", () => {
    const salon = openSalon();
    const veli = salon.client("Veli Can", { opening_balance: tl(500) });
    const colour = salon.service("Saç boyama", 1_200);
    const id = salon.receipt(veli, [colour]);
    const closed = salon.pay(id, 700, { dueOn: "2027-01-01" });
    expect(closed).toMatchObject({ status: "credit", open_debt: tl(500) });
    expect(salon.account(veli)).toMatchObject({ balance: tl(1_000) });
    const paper = salon.text(salon.print("receipt", id).html);
    expect(paper).toContain("700,00");
    expect(paper).toMatch(/Veresiye.{0,40}500,00/u);
    // A paper tells its own money only; the older debt is on the statement.
    expect(paper).not.toMatch(/borcunuz/iu);

    // The invoice changes nothing on the account.
    const draft = salon.call<{ id: string; version: number }>(
      "billing.invoice.draft",
      { receipt: id }
    );
    salon.call("billing.invoice.issue", {
      invoice: draft.id,
      version: draft.version,
    });
    expect(salon.account(veli).balance).toBe(tl(1_000));
    const invoice = salon.text(salon.print("invoice", draft.id).html);
    expect(invoice).toMatch(/Ödenen 700,00.*Kalan 500,00/u);
    expect(invoice).not.toMatch(/borcunuz/iu);

    const made = salon.call<{ id: string; number: string }>("billing.collect", {
      client: veli.id,
      amount: tl(600),
      method: "wire_transfer",
    });
    expect(salon.account(veli)).toMatchObject({
      balance: tl(400),
      debts: [expect.objectContaining({ receipt: id, open: tl(400) })],
    });
    expect(salon.statement(veli).rows.map((row) => row["label"])).toEqual([
      "Devir",
      // The invoice is the receipt's own paper, not a line of its own.
      expect.stringMatching(/^Fiş F000001 · Fatura SFT/),
      // What was paid with the receipt is a row of its own.
      expect.stringMatching(/^Tahsilat /),
      expect.stringContaining(made.number),
    ]);

    salon.days(11);
    expect(salon.get("billing.receipt", id)["status"]).toBe("overdue");
    expect(salon.account(veli)).toMatchObject({ overdueAmount: tl(400) });
    const debtors = salon.call<{ rows: Record<string, unknown>[] }>(
      "party.account.debtors",
      { overdue: true }
    );
    expect(debtors.rows).toEqual([
      expect.objectContaining({
        client: veli.id,
        balance: tl(400),
        overdueAmount: tl(400),
      }),
    ]);
    expect(
      salon.list("billing.receipt", {
        filters: { status: ["overdue"], date: { from: DAY, to: DAY } },
      }).total
    ).toBe(1);
    expect(
      salon.list("billing.receipt", { filters: { status: ["paid"], date: {} } })
        .total
    ).toBe(0);
  });

  it("takes a payment day that is not past, on a debt still open", () => {
    const salon = openSalon();
    const veli = salon.client("Veli Can");
    const id = salon.receipt(veli, [salon.service("Saç kesimi", 400)]);
    expect(
      salon.refusal("billing.receipt.pay", {
        receipt: id,
        payments: [],
        dueOn: "2026-12-01",
      })
    ).toBe("INVALID");
    salon.pay(id, 0);
    const [debt] = salon.account(veli).debts;
    const due = (dueOn: string | null, movement = debt!["movement"]) =>
      salon.refusal("party.account.due", { client: veli.id, movement, dueOn });
    expect(due("2026-12-01")).toBe("INVALID");
    expect(due("2026-12-30", "yok")).toBe("WRONG_STATUS");
    expect(due("2026-12-30")).toBeUndefined();
    expect(salon.account(veli).dueDate).toBe("2026-12-30");
    expect(due(null)).toBeUndefined();
  });
});

it("says how much of a debt is late when the rest is not", () => {
  const salon = openSalon();
  const veli = salon.client("Veli Can");
  const cut = salon.service("Saç kesimi", 400);
  salon.pay(salon.receipt(veli, [cut]), 100, { dueOn: "2026-12-30" });
  salon.pay(salon.receipt(veli, [cut]), 0, { dueOn: "2027-06-30" });
  salon.days(11);
  const late = { balance: tl(700), overdueAmount: tl(300) };
  const state = salon.account(veli);
  expect(state).toMatchObject(late);
  expect(salon.call("party.account.debtors", { overdue: true })).toMatchObject({
    total: 1,
    rows: [{ client: veli.id, ...late }],
  });
});

it("owes for a receipt closed the next day from the day it closes, due as it says", () => {
  const salon = openSalon();
  const veli = salon.client("Veli Can");
  const id = salon.receipt(veli, [salon.service("Saç kesimi", 400)]);
  salon.days(1);
  salon.call("billing.receipt.pay", {
    receipt: id,
    payments: [{ method: "cash", amount: tl(100) }],
    dueOn: "2027-01-10",
  });
  expect(salon.account(veli).debts).toMatchObject([
    { date: "2026-12-23", open: tl(300), dueOn: "2027-01-10" },
  ]);
});

describe("money taken back", () => {
  it("is owed again: a receipt's payment, a collection, and a tip is its staff's no more", () => {
    const salon = openSalon();
    const ali = salon.employee("Ali Usta");
    const veli = salon.client("Veli Can");
    const id = salon.receipt(veli, [salon.service("Saç kesimi", 400)]);
    salon.pay(id, 400, {
      tips: [{ staff: ali.id, amount: tl(30), method: "cash" }],
    });
    const [payment, tip] = ["collection", "tip"].map((kind) =>
      salon.detail(id).payments.find((row) => row["kind"] === kind)!
    );
    const back = (movement: string) =>
      salon.call("billing.collect.reverse", { movement, reason: "Yanlış" });
    expect(salon.get("party.client", veli.id)["visit_count"]).toBe(1);
    back(payment!.id);
    expect(salon.get("billing.receipt", id)).toMatchObject({
      status: "credit",
      open_debt: tl(400),
    });
    back(tip!.id);
    expect(salon.detail(id).tips).toEqual([]);
    const made = salon.call<{ id: string }>("billing.collect", {
      client: veli.id,
      amount: tl(400),
      method: "cash",
    });
    expect(salon.account(veli).balance).toBe(0);
    back(made.id);
    expect(salon.account(veli).balance).toBe(tl(400));
    expect(
      salon.text(salon.print("payment", made.id).html).toLocaleLowerCase("tr")
    ).toContain("iptal edildi");
    expect(
      salon.refusal("billing.collect.reverse", {
        movement: made.id,
        reason: "Yine",
      })
    ).toBeDefined();
  });

  it("is a refund of its own once the day is closed", () => {
    const salon = openSalon();
    const veli = salon.client("Veli Can");
    const id = salon.receipt(veli, [salon.service("Saç kesimi", 400)]);
    salon.pay(id, 400);
    const [payment] = salon.detail(id).payments;
    closeDay(salon, tl(400));
    salon.days(1);
    const { movements } = salon.call<{ movements: string[] }>(
      "billing.collect.reverse",
      { movement: payment!.id, reason: "Yanlış" }
    );
    expect(salon.get("billing.receipt", id)["open_debt"]).toBe(tl(400));
    expect(salon.text(salon.print("payment", movements[0]!).html)).toContain(
      "İADE TEDİYE MAKBUZU"
    );
    // Its counter-line is no payment to take back again.
    expect(
      salon.refusal("billing.collect.reverse", {
        movement: movements[0]!,
        reason: "Yine",
      })
    ).toBe("WRONG_STATUS");
  });

  it("of a client whose day is closed is owed again by its own name", () => {
    const salon = openSalon();
    const veli = salon.client("Veli Can", { opening_balance: tl(300) });
    const made = salon.call<{ id: string }>("billing.collect", {
      client: veli.id,
      amount: tl(300),
      method: "cash",
    });
    closeDay(salon, tl(300));
    salon.days(1);
    salon.call("billing.collect.reverse", {
      movement: made.id,
      reason: "Yanlış müşteri",
    });
    expect(salon.account(veli)).toMatchObject({ balance: tl(300) });
    expect(salon.account(veli).debts).toEqual([
      expect.objectContaining({ open: tl(300), receipt: null, label: "Devir" }),
    ]);
  });

  it("is not taken back alone from a receipt of nobody", () => {
    const salon = openSalon();
    const id = salon.receipt("Kapıdan gelen", [
      salon.service("Saç kesimi", 400),
    ]);
    salon.pay(id, 400);
    expect(
      salon.refusal("billing.collect.reverse", {
        movement: salon.detail(id).payments[0]!.id,
        reason: "Yanlış",
      })
    ).toBe("WRONG_STATUS");
  });
});

describe("a refund", () => {
  it("takes off what is owed first, then money goes back", () => {
    const salon = openSalon();
    const veli = salon.client("Veli Can");
    const cut = salon.service("Saç kesimi", 400);
    const wax = salon.product("Şekillendirici", 250);
    const id = salon.receipt(veli, [cut], [wax, { quantity: 20_000 }]);
    salon.pay(id, 800);
    expect(salon.account(veli).balance).toBe(tl(100));
    const line = salon.detail(id).lines[1]!;
    const { id: refundId } = salon.call<{ id: string }>("billing.refund", {
      receipt: id,
      lines: [{ line: line.id, quantity: 10_000 }],
      reason: "Bozuk",
    });
    expect(salon.account(veli).balance).toBe(0);
    expect(salon.get("billing.receipt", id)["status"]).toBe("partly_returned");
    const refund = salon.detail(refundId);
    expect(refund).toMatchObject({
      receipt: { status: "refund", number: "IA000001", total: tl(250) },
      refundOf: { id, number: "F000001" },
      payments: [expect.objectContaining({ kind: "refund", amount: -tl(150) })],
    });
    expect(salon.detail(id).lines[1]!.left).toBe(10_000);
    expect(salon.detail(id).refunds).toHaveLength(1);
    const paper = salon.text(salon.print("receipt", refundId, "A5").html);
    expect(paper).toContain("İade fişi");
    expect(paper).toContain("Borcundan düşülen");
    const again = (receipt: string, quantity = 20_000) =>
      salon.refusal("billing.refund", {
        receipt,
        lines: [{ line: line.id, quantity }],
        reason: "Yine",
      });
    expect(again(id)).toBeDefined();
    expect(again(refundId)).toBe("WRONG_STATUS");
    expect(
      salon.refusal("billing.collect.reverse", {
        movement: refund.payments[0]!.id,
        reason: "Yanlış",
      })
    ).toBe("WRONG_STATUS");
  });

  it("shares the receipt's discount", () => {
    const salon = openSalon();
    const cut = salon.service("Saç kesimi", 300);
    const wash = salon.service("Yıkama", 100);
    const id = salon.receipt("Kapıdan gelen", [cut], [wash]);
    // A change of one line leaves the other as it was.
    const ali = salon.employee("Ali Usta");
    salon.call("billing.receipt.updateLine", {
      receipt: id,
      line: salon.detail(id).lines[1]!.id,
      performer: ali.id,
    });
    expect(
      salon.detail(id).lines.map((line) => [line["performerName"], line.total])
    ).toEqual([
      [null, tl(300)],
      ["Ali Usta", tl(100)],
    ]);
    salon.call("billing.receipt.discount", {
      receipt: id,
      discount: { amount: tl(40) },
    });
    salon.pay(id, 360);
    const { id: refundId } = salon.call<{ id: string }>("billing.refund", {
      receipt: id,
      lines: [{ line: salon.detail(id).lines[0]!.id, quantity: 10_000 }],
      method: "cash",
      reason: "Beğenmedi",
    });
    expect(salon.detail(refundId).receipt["total"]).toBe(tl(270));
  });
});

describe("a deposit", () => {
  it("says on its receipt what it was taken for, and never what is owed", () => {
    const salon = openSalon();
    const usta = salon.employee("Ali");
    const veli = salon.client("Veli Can", { opening_balance: tl(500) });
    const cut = salon.service("Saç kesimi", 400);
    const appointment = salon.call<{ id: string }>(
      "calendar.appointment.book",
      {
        client: veli.id,
        startsAt: `${DAY}T14:00`,
        items: [{ service: cut.id, staff: usta.id }],
      }
    ).id;
    const paperOf = (target: { type: string; id: string } | null): string => {
      const { id } = salon.call<{ id: string }>("billing.deposit.take", {
        client: veli.id,
        target,
        amount: tl(100),
        method: "cash",
      });
      return salon.text(salon.print("payment", id).html);
    };
    const paper = paperOf({ type: "salon.appointment", id: appointment });
    expect(paper).toContain("14:00 randevusu için alınmıştır.");
    const plain = paperOf(null);
    expect(plain).not.toContain("için alınmıştır");
    for (const text of [paper, plain]) expect(text).not.toMatch(/borcunuz/iu);
  });

  it("pays a receipt whatever else is owed, and what is over stays the client's", () => {
    const salon = openSalon();
    const veli = salon.client("Veli Can", { opening_balance: tl(500) });
    const take = (amount: number) =>
      salon.call<{ deposit: string; id: string }>("billing.deposit.take", {
        client: veli.id,
        amount: tl(amount),
        method: "cash",
      });
    const first = take(300);
    const second = take(200);
    const spare = take(50);
    expect(salon.account(veli).balance).toBe(tl(-50));
    const id = salon.receipt(veli, [salon.service("Saç kesimi", 400)]);
    expect(salon.detail(id).heldDeposits).toHaveLength(3);
    const closed = salon.pay(id, 0, {
      deposits: [first.deposit, second.deposit, spare.deposit],
    });
    expect(closed).toMatchObject({ status: "paid", open_debt: 0 });
    expect(salon.detail(id).deposits.map((row) => row["status"])).toEqual([
      "applied",
      "applied",
    ]);
    expect(salon.account(veli).balance).toBe(tl(350));
    expect(
      salon.refusal("billing.collect.reverse", {
        movement: first.id,
        reason: "Yanlış",
      })
    ).toBe("WRONG_STATUS");
    expect(salon.text(salon.print("receipt", id).html)).toContain(
      "Kapora 400,00 TL"
    );
    expect(
      salon.call<unknown[]>("billing.deposit.list", { client: veli.id })
    ).toHaveLength(3);
    const other = salon.receipt(salon.client("Ayşe Kaya"), [
      salon.service("Yıkama", 100),
    ]);
    expect(
      salon.refusal("billing.receipt.pay", {
        receipt: other,
        payments: [],
        deposits: [spare.deposit],
      })
    ).toBe("WRONG_STATUS");
  });

  it("is given back or forfeited", () => {
    const salon = openSalon();
    const veli = salon.client("Veli Can");
    const take = (target: unknown = null) =>
      salon.call<{ deposit: string; id: string }>("billing.deposit.take", {
        client: veli.id,
        target,
        amount: tl(300),
        method: "cash",
      });
    const given = take();
    salon.call("billing.collect.reverse", {
      movement: given.id,
      reason: "Vazgeçti",
    });
    expect(salon.account(veli).balance).toBe(0);
    const burnt = take({ type: "salon.appointment", id: veli.id });
    salon.call("billing.deposit.forfeit", {
      deposit: burnt.deposit,
      reason: "Gelmedi",
    });
    expect(salon.account(veli)).toMatchObject({ balance: 0, debts: [] });
    expect(salon.statement(veli).rows.map((row) => row["label"])).toContain(
      "Yanan kapora"
    );
    expect(
      salon
        .call<{ status: string }[]>("billing.deposit.list", {
          client: veli.id,
        })
        .map((row) => row.status)
    ).toEqual(["forfeited", "refunded"]);
    expect(
      salon.refusal("billing.deposit.take", {
        client: "yok",
        amount: 1,
        method: "cash",
      })
    ).toBe("NOT_FOUND");
  });
});

/** Closes the till's day at a count. */
const closeDay = (
  salon: ReturnType<typeof openSalon>,
  counted: number,
  note: string | null = null
) => {
  const { tills } = salon.call<{
    tills: { summary: { session: { id: string } } }[];
  }>("treasury.session.read");
  return salon.call<{ id: string; difference: number }[]>(
    "treasury.session.close",
    { counts: [{ sessionId: tills[0]!.summary.session.id, counted, note }] }
  );
};

describe("a deposit of a closed day", () => {
  it("goes back in cash, and what it had closed is owed again", () => {
    const salon = openSalon();
    const veli = salon.client("Veli Can");
    const given = salon.call<{ id: string }>("billing.deposit.take", {
      client: veli.id,
      amount: tl(300),
      method: "cash",
    });
    closeDay(salon, tl(300));
    salon.days(1);
    salon.pay(salon.receipt(veli, [salon.service("Saç kesimi", 400)]), 0);
    expect(salon.account(veli).balance).toBe(tl(100));
    salon.call("billing.collect.reverse", {
      movement: given.id,
      reason: "Vazgeçti",
    });
    const { balance, debts } = salon.account(veli);
    expect(balance).toBe(tl(400));
    expect(debts).toEqual([
      expect.objectContaining({ label: "Fiş F000001", open: tl(400) }),
    ]);
  });
});

describe("S10: the day end", () => {
  it("waits for the open receipts, then keeps the difference", () => {
    const salon = openSalon();
    const veli = salon.client("Veli Can");
    const cut = salon.service("Saç kesimi", 400);
    const id = salon.receipt(veli, [cut]);
    const read = () =>
      salon.call<{
        tills: {
          summary: { session: { id: string }; expected: number } | null;
          accountId: string;
          comparisons: unknown[];
          lines: unknown[];
        }[];
        blockers: { action: string; text: string }[];
      }>("treasury.session.read");
    expect(read().blockers).toEqual([
      { action: "receipts", text: expect.stringContaining("1 açık fiş") },
    ]);
    const { session } = read().tills[0]!.summary!;
    expect(
      salon.refusal("treasury.session.close", {
        counts: [{ sessionId: session.id, counted: 0 }],
      })
    ).toBe("BLOCKED");
    salon.call("billing.receipt.pay", {
      receipt: id,
      payments: [
        { method: "cash", amount: tl(200) },
        { method: "card", amount: tl(100) },
      ],
      tips: [{ staff: null, amount: tl(10), method: "cash" }],
    });
    expect(read().tills[0]).toMatchObject({
      summary: { expected: tl(210) },
      comparisons: [{ label: "Kart", expected: tl(100) }],
      lines: [
        { label: "Bahşiş (ciroya girmez)", amount: tl(10) },
        { label: "Veresiye bırakılan", amount: tl(100) },
      ],
    });
    // A difference asks for its reason.
    expect(
      salon.refusal("treasury.session.close", {
        counts: [{ sessionId: session.id, counted: tl(160) }],
      })
    ).toBeDefined();
    const [closed] = closeDay(salon, tl(160), "Bozuk para");
    expect(closed!.difference).toBe(-tl(50));
    expect(salon.text(salon.print("cash-close", closed!.id).html)).toContain(
      "Bahşiş"
    );
    expect(
      salon.call<{ total: number }>("treasury.session.list", {}).total
    ).toBe(1);
    // The next read opens the day again.
    const after = read();
    expect(after.tills[0]!.summary).not.toBeNull();
    salon.restart();
    expect(salon.list("billing.receipt").total).toBe(1);
  });
});

describe("what later modules wait with", () => {
  it("is listed at the till and holds the day end", () => {
    const salon = openSalon();
    const { hooks } = salon.engine();
    const waiting = {
      source: { type: "salon.appointment", id: "a" },
      client: null,
      name: "Veli",
      text: "Saç kesimi",
      since: "10:00",
    };
    hooks.pendingReceipts.push(() => [waiting]);
    hooks.sessionBlockers.push((day) => [
      { action: "appointments", text: `${day} randevuları açık.` },
    ]);
    expect(salon.call("billing.pending")).toEqual([waiting]);
    expect(salon.call("dashboard.today")).toMatchObject({ pending: [waiting] });
    expect(salon.call("treasury.session.read")).toMatchObject({
      blockers: [{ action: "appointments", text: `${DAY} randevuları açık.` }],
    });
  });
});

describe("the tip pool", () => {
  it("is shared equally or by the hours worked", () => {
    const salon = openSalon();
    // 22 December 2026 is a Tuesday.
    const ali = salon.employee("Ali Usta", {
      hours: [{ day: "2", start: "09:00", end: "18:00" }],
    });
    const ece = salon.employee("Ece Usta", {
      hours: [
        { day: "2", start: "09:00", end: "12:00" },
        { day: "3", start: "09:00", end: "18:00" },
      ],
    });
    const can = salon.employee("Can Usta");
    const cut = salon.service("Saç kesimi", 400);
    const tip = (amount: number) =>
      salon.pay(salon.receipt("Kapıdan gelen", [cut]), 400, {
        tips: [{ staff: null, amount: tl(amount), method: "cash" }],
      });
    const share = (rule: string, staff: { id: string }[]) =>
      salon.call<{ amount: number }[]>("billing.tips.distribute", {
        day: DAY,
        rule,
        staff: staff.map((row) => row.id),
      });
    expect(
      salon.refusal("billing.tips.distribute", {
        day: DAY,
        rule: "equal",
        staff: [ali.id],
      })
    ).toBe("WRONG_STATUS");
    tip(70);
    tip(50);
    expect(salon.call("billing.tips.pool", { day: DAY })).toMatchObject({
      amount: tl(120),
      staff: expect.arrayContaining([
        expect.objectContaining({ id: ali.id, minutes: 540 }),
        expect.objectContaining({ id: can.id, minutes: 0 }),
      ]),
    });
    expect(
      salon.refusal("billing.tips.distribute", {
        day: DAY,
        rule: "hours",
        staff: [can.id],
      })
    ).toBe("INVALID");
    expect(
      salon.refusal("billing.tips.distribute", {
        day: DAY,
        rule: "hours",
        staff: ["yok"],
      })
    ).toBe("INVALID");
    expect(share("hours", [ali, ece]).map((row) => row.amount)).toEqual([
      tl(90),
      tl(30),
    ]);
    expect(salon.call("billing.tips.pool", { day: DAY })).toMatchObject({
      amount: 0,
    });
    tip(1);
    expect(share("equal", [ali, ece, can]).map((row) => row.amount)).toEqual([
      34, 33, 33,
    ]);
  });
});

describe("invoices", () => {
  it("print a line whose amount is its quantity times its price", () => {
    const salon = openSalon();
    const id = salon.receipt(salon.client("Veli Can"), [
      salon.service("Gelin saçı", 3_200),
      { quantity: 20_000 },
    ]);
    salon.pay(id, 6_400);
    const draft = salon.call<{ id: string }>("billing.invoice.draft", {
      receipt: id,
    });
    const paper = salon.text(salon.print("invoice", draft.id).html);
    const line = /2 adet ([\d.,]+) TL .*?([\d.,]+) TL/u.exec(paper) ?? [];
    const [price, amount] = line
      .slice(1)
      .map((text) => Number(text.replaceAll(".", "").replace(",", ".")));
    expect(Math.abs(2 * price! - amount!), line[0]).toBeLessThan(0.02);
  });

  it("write the e-document out when both sides' details are whole", () => {
    const salon = openSalon();
    const { version } = salon.call<{ version: number }>("core.company.get");
    salon.call("core.company.save", {
      version,
      name: "Mavi Salon",
      legal_name: "Mavi Kuaförlük Ltd. Şti.",
      tax_number: "1234567890",
      tax_office: "Kadıköy",
      address: "Moda Cad. 1",
      district: "Kadıköy",
      city: "İstanbul",
    });
    const firm = salon.client("Demir Kuaför Ltd", {
      e_invoice: true,
      tax_number: "1234567890",
      tax_office: "Kadıköy",
      address: "Moda Cad. 2",
      district: "Kadıköy",
      city: "İstanbul",
    });
    const id = salon.receipt(
      firm,
      [salon.service("Saç kesimi", 400)],
      [salon.product("Şekillendirici", 250)]
    );
    salon.pay(id, 650);
    const draft = salon.call<{ id: string; version: number }>(
      "billing.invoice.draft",
      { receipt: id }
    );
    const invoice = draft.id;
    salon.call("billing.invoice.issue", { invoice, version: draft.version });
    expect(
      salon.call("billing.invoice.eInvoice.check", { invoice })
    ).toMatchObject({ issues: [] });
    expect(
      JSON.stringify(salon.call("billing.invoice.eInvoice", { invoice }))
    ).toContain("Demir Kuaför");
  });

  it("S20: are numbered by their customer, and say what is missing for the e-document", () => {
    const salon = openSalon();
    const cut = salon.service("Saç kesimi", 400);
    const firm = salon.client("Demir Kuaför Ltd", {
      e_invoice: true,
      tax_number: "1234567890",
    });
    const person = salon.client("Veli Can");
    const issue = (who: typeof firm) => {
      const id = salon.receipt(who, [cut]);
      salon.pay(id, 400);
      const draft = salon.call<{ id: string; version: number }>(
        "billing.invoice.draft",
        { receipt: id }
      );
      expect(salon.refusal("billing.invoice.draft", { receipt: id })).toBe(
        "CONFLICT"
      );
      return {
        receipt: id,
        ...salon.call<{ id: string; number: string }>("billing.invoice.issue", {
          invoice: draft.id,
          version: draft.version,
        }),
      };
    };
    const eInvoice = issue(firm);
    const eArchive = issue(person);
    expect(eInvoice.number).toMatch(/^EFT/);
    expect(eArchive.number).toMatch(/^SFT/);
    const check = salon.call<{ issues: unknown[] }>(
      "billing.invoice.eInvoice.check",
      { invoice: eInvoice.id }
    );
    expect(check.issues.length).toBeGreaterThan(0);
    expect(
      salon.refusal("billing.invoice.eInvoice", { invoice: eInvoice.id })
    ).toBeDefined();
    // A taxpayer's invoice is not one for the e-Arşiv portal.
    expect(
      salon.call("billing.invoice.eArchive.portal", { invoice: eInvoice.id })
    ).toMatchObject({
      issues: [expect.objectContaining({ code: "PORTAL_EINVOICE_BUYER" })],
    });
    expect(
      salon.list("billing.invoice", { filters: { "no-e-document": true } })
        .total
    ).toBe(2);
    salon.call("billing.invoice.eDocument", {
      invoice: eArchive.id,
      number: "GIB2026000000001",
      uuid: "6f1f2c1e-7a5e-4d0c-9b53-0a4f3f2b1c11",
    });
    expect(salon.get("billing.invoice", eArchive.id)).toMatchObject({
      e_document_number: "GIB2026000000001",
      client: person.id,
      receipt: eArchive.receipt,
      open_amount: 0,
    });
    salon.call("billing.invoice.eDocument", {
      invoice: eArchive.id,
      number: "",
      uuid: "",
    });
    expect(
      salon.call("billing.invoice.detail", { invoice: eArchive.id })
    ).toMatchObject({ lacks_e_document: true, related: [] });
    expect(
      salon.refusal("billing.invoice.detail", { invoice: eArchive.receipt })
    ).toBe("NOT_FOUND");
  });

  it("S1: made out to the wrong one is cancelled and made out again, nothing else moving", () => {
    const salon = openSalon();
    const ali = salon.client("Ali Demir");
    const veli = salon.client("Veli Can");
    const elif = salon.employee("Elif Usta");
    salon.add("commission.rule", {
      name: "Prim",
      applies_to: "service",
      method: "percent",
      rate: 1_000,
    });
    const wax = salon.product("Şekillendirici", 250);
    salon.call("stock.receive", {
      lines: [{ product: wax.id, quantity: 50_000, unitCost: price(100) }],
    });
    const id = salon.receipt(
      ali,
      [salon.service("Saç kesimi", 400), { performer: elif.id }],
      [wax]
    );
    salon.pay(id, 500, { dueDate: "2027-01-05" });
    const draftOf = (more: object = {}) =>
      salon.call<{ id: string; version: number }>("billing.invoice.draft", {
        receipt: id,
        ...more,
      });
    const issue = (draft: { id: string; version: number }): string =>
      salon.call<{ number: string }>("billing.invoice.issue", {
        invoice: draft.id,
        version: draft.version,
      }).number;
    const cancel = (invoice: string) =>
      salon.call<{ number: string }>("billing.invoice.cancel", { invoice });
    let period: Row | null = null;
    const commission = (): number[] => {
      salon.call(
        "commission.period.compute",
        period === null
          ? { startsOn: "2026-12-01", endsOn: "2026-12-31" }
          : versionOf(period)
      );
      const month = salon.call<{
        period: Row;
        entries: { payableAmount: number }[];
      }>("commission.month", { month: "2026-12" });
      period = month.period;
      return month.entries.map(({ payableAmount }) => payableAmount);
    };
    const around = () => {
      const { invoice, hasCancelledInvoice, receipt, ...rest } = salon.detail(
        id
      ) as ReturnType<typeof salon.detail> & { hasCancelledInvoice: boolean };
      void [invoice, hasCancelledInvoice];
      return {
        rest,
        total: receipt["total"],
        debt: receipt["open_debt"],
        account: salon.account(ali),
        other: salon.account(veli),
        statement: salon.statement(ali).closing,
        stock: salon.get("catalog.product", wax.id)["stock"],
        commission: commission(),
      };
    };
    const first = draftOf();
    expect(salon.refusal("billing.invoice.cancel", { invoice: first.id })).toBe(
      "WRONG_STATUS"
    );
    const before = around();
    expect(before.commission.some((amount) => amount > 0)).toBe(true);
    const number = issue(first);
    expect(cancel(first.id).number).toBe(number);
    expect(around()).toEqual(before);
    expect(salon.get("billing.invoice", first.id)).toMatchObject({
      number,
      status: "cancelled",
      receipt: id,
      open_amount: null,
      lacks_e_document: false,
    });
    expect(salon.text(salon.print("invoice", first.id).html)).toContain(
      "İPTAL EDİLDİ"
    );
    expect(salon.refusal("billing.invoice.cancel", { invoice: first.id })).toBe(
      "CONFLICT"
    );
    expect(salon.detail(id)).toMatchObject({
      invoice: null,
      hasCancelledInvoice: true,
    });

    const second = draftOf({ client: veli.id });
    const next = issue(second);
    expect(next).not.toBe(number);
    expect(around()).toEqual(before);
    expect(
      salon.call("billing.invoice.detail", { invoice: second.id })
    ).toMatchObject({
      client_name: "Ali Demir",
      receipt: id,
      document: { party: { name: "Veli Can" } },
    });
    const paper = salon.text(salon.print("invoice", second.id).html);
    expect(paper).toContain("Veli Can");
    expect(paper).not.toContain("Ali Demir");

    // Its return stands on it: the return goes first.
    const refund = salon.call<{ id: string }>("billing.refund", {
      receipt: id,
      lines: [{ line: salon.detail(id).lines[0]!.id, quantity: 10_000 }],
      reason: "İade",
    }).id;
    const back = salon.call<{ id: string; version: number }>(
      "billing.invoice.return",
      { receipt: refund }
    );
    issue(back);
    expect(
      salon.refusal("billing.invoice.cancel", { invoice: second.id })
    ).toBeDefined();
    cancel(back.id);
    cancel(second.id);
    expect(salon.list("billing.invoice").total).toBe(3);
  });

  it("follow the refund, never the account", () => {
    const salon = openSalon();
    const veli = salon.client("Veli Can");
    const cut = salon.service("Saç kesimi", 400);
    const wax = salon.product("Şekillendirici", 250);
    const id = salon.receipt(veli, [cut], [wax]);
    salon.pay(id, 650);
    const [first, second] = salon.detail(id).lines;
    const refund = (line: string) =>
      salon.call<{ id: string }>("billing.refund", {
        receipt: id,
        lines: [{ line, quantity: 10_000 }],
        reason: "İade",
      }).id;
    const early = refund(second!.id);
    expect(salon.refusal("billing.invoice.return", { receipt: early })).toBe(
      "WRONG_STATUS"
    );
    expect(salon.refusal("billing.invoice.return", { receipt: id })).toBe(
      "WRONG_STATUS"
    );
    expect(salon.refusal("billing.invoice.draft", { receipt: early })).toBe(
      "WRONG_STATUS"
    );
    const draft = salon.call<{ id: string; version: number }>(
      "billing.invoice.draft",
      { receipt: id }
    );
    // Only what was not given back is invoiced; a removed draft leaves the receipt free.
    expect(salon.get("billing.invoice", draft.id)["payable"]).toBe(tl(400));
    salon.call("billing.invoice:remove", draft);
    const again = salon.call<{ id: string; version: number }>(
      "billing.invoice.draft",
      { receipt: id }
    );
    salon.call("billing.invoice.issue", {
      invoice: again.id,
      version: again.version,
    });
    const late = refund(first!.id);
    const back = salon.call<{ id: string; version: number }>(
      "billing.invoice.return",
      { receipt: late }
    );
    salon.call("billing.invoice.issue", {
      invoice: back.id,
      version: back.version,
    });
    expect(salon.get("billing.invoice", back.id)).toMatchObject({
      payable: tl(400),
      open_amount: null,
      receipt: late,
    });
    // What went back before the invoice is not on it, so nothing of it returns.
    expect(salon.refusal("billing.invoice.return", { receipt: early })).toBe(
      "WRONG_STATUS"
    );
    expect(salon.print("invoice", back.id)).toMatchObject({
      title: expect.stringMatching(/^İade faturası /),
      fileName: { document: "İade faturası" },
    });
    expect(salon.account(veli).balance).toBe(0);
    expect(salon.detail(late).invoice).toMatchObject({ isDraft: false });

    const whole = salon.receipt(veli, [cut]);
    salon.pay(whole, 400);
    salon.call("billing.refund", {
      receipt: whole,
      lines: [{ line: salon.detail(whole).lines[0]!.id, quantity: 10_000 }],
      reason: "İade",
    });
    expect(salon.refusal("billing.invoice.draft", { receipt: whole })).toBe(
      "WRONG_STATUS"
    );
    const nobody = salon.receipt("Kapıdan gelen", [cut]);
    salon.pay(nobody, 400);
    expect(salon.refusal("billing.invoice.draft", { receipt: nobody })).toBe(
      "WRONG_STATUS"
    );
  });
});

it("takes a share off the whole receipt, which follows its lines, and lists it", () => {
  const salon = openSalon();
  const cut = salon.service("Saç kesimi", 400);
  const id = salon.receipt("Kapıdan gelen", [cut]);
  const discount = (given: object | null) =>
    salon.call("billing.receipt.discount", { receipt: id, discount: given });
  const payable = () => salon.detail(id).totals["payable"];
  discount({ rate: 1_000 });
  expect(payable()).toBe(tl(360));
  salon.call("billing.receipt.addLine", {
    receipt: id,
    kind: "service",
    item: cut.id,
  });
  expect(payable()).toBe(tl(720));
  expect(salon.list("billing.receipt").rows).toMatchObject([
    { discount: tl(80), discount_rate: 1_000, discount_amount: null },
  ]);
  // An amount stays as it was said.
  discount({ amount: tl(50) });
  expect(payable()).toBe(tl(750));
  discount(null);
  expect(payable()).toBe(tl(800));
  // One that is paid keeps what it was paid by.
  salon.pay(id, 800);
  expect(
    salon.refusal("billing.receipt.discount", {
      receipt: id,
      discount: { rate: 1_000 },
    })
  ).toBe("WRONG_STATUS");
});
