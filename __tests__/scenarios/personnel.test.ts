import { describe, expect, it } from "vitest";

import { openSalon, price, tl, versionOf } from "../support/salon";
import type { Row, Salon } from "../support/salon";

type Entry = {
  staffId: string;
  payableAmount: number;
  commissionAmount: number;
};
type Month = {
  period: Row & { status: string };
  entries: (Entry & { name: string; deductionAmount: number })[];
};
type Ledger = {
  rows: (Row & { kind: string; signed: number; isRemovable: boolean })[];
  totals: { remaining: number };
};

const at = (salon: Salon, day: string, time = "09:00"): void => {
  salon.clock.now = Date.parse(`${day}T${time}:00Z`);
};
const rule = (salon: Salon, values: Record<string, unknown>): Row =>
  salon.add("commission.rule", {
    name: "Hizmet primi",
    applies_to: "service",
    method: "percent",
    rate: 2_000,
    ...values,
  });
const compute = (salon: Salon, month: string): Month => {
  const { period } = salon.call<Month>("commission.month", { month });
  salon.call(
    "commission.period.compute",
    (period as Row | null) === null
      ? { startsOn: `${month}-01`, endsOn: `${month}-31` }
      : versionOf(period)
  );
  return salon.call<Month>("commission.month", { month });
};
const paidOf = (month: Month, who: Row): number =>
  month.entries.find((entry) => entry.staffId === who.id)?.payableAmount ?? 0;
const ledgerOf = (salon: Salon, who: Row): Ledger =>
  salon.call<Ledger>("personnel.ledger", { staff: who.id });
const left = (salon: Salon, who: Row): number =>
  ledgerOf(salon, who).totals.remaining;

describe("a person's account (S06)", () => {
  it("goes from the rent of the month over the commission and the advance to nothing owed", () => {
    const salon = openSalon();
    const { call, employee, pay, receipt, service, text } = salon;
    at(salon, "2027-01-01");
    const usta = employee("Hakan", {
      earning_model: "mixed",
      rent_amount: tl(8000),
      rent_period: "monthly",
    });
    rule(salon, {});
    expect(call("personnel.rent.accrue")).toEqual({ charged: 1 });
    // Run again, on the same day or another, a period is charged once.
    expect(call("personnel.rent.accrue")).toEqual({ charged: 0 });
    expect(left(salon, usta)).toBe(-tl(8000));

    at(salon, "2027-01-10");
    const perm = service("Perma", 30_000);
    const sold = receipt("Kapıdan", [perm, { performer: usta.id }]);
    pay(sold, 30_000, {
      tips: [{ staff: usta.id, amount: tl(400), method: "cash" }],
    });
    call("personnel.payment.record", {
      staff: usta.id,
      kind: "advance",
      amount: tl(1000),
      date: "2027-01-10",
      method: "cash",
    });
    expect(left(salon, usta)).toBe(tl(400 - 8000 - 1000));

    const month = compute(salon, "2027-01");
    expect(month.entries).toMatchObject([
      { name: "Hakan", baseAmount: tl(30_000), payableAmount: tl(6000) },
    ]);
    call("commission.period.approve", versionOf(month.period));
    expect(left(salon, usta)).toBe(-tl(2600));
    expect(
      salon.refusal("commission.period.compute", versionOf(month.period))
    ).toBeDefined();
    const [prim] = ledgerOf(salon, usta).rows.filter(
      (row) => row.kind === "commission"
    );
    expect(
      salon.refusal("personnel.entry.remove", versionOf(prim as Row))
    ).toBe("BLOCKED");

    const rent = call<{ id: string; movement: string }>(
      "personnel.rent.receive",
      {
        staff: usta.id,
        amount: tl(2600),
        date: "2027-01-10",
        method: "cash",
      }
    );
    expect(left(salon, usta)).toBe(0);
    expect(text(salon.print("payment", rent.movement).html)).toContain(
      "2.600,00"
    );
    // The till: the sale and its tip, the advance out and the rent in.
    const { tills } = call<{ tills: { summary: { expected: number } }[] }>(
      "treasury.session.read"
    );
    expect(tills[0]?.summary.expected).toBe(tl(30_000 + 400 - 1000 + 2600));

    const statement = salon.print("staff-statement", usta.id);
    expect(statement.title).toBe("Hesap dökümü Hakan");
    expect(text(statement.html)).toContain("Koltuk kirası");
    expect(
      text(
        call<{ html: string }>("outputs.render", {
          output: "staff-statement",
          record: usta.id,
          params: { from: "2027-01-01", to: "2027-01-31" },
        }).html
      )
    ).toMatch(/01\.01\.2027.*31\.01\.2027/u);
    expect(
      salon.refusal("outputs.render", {
        output: "staff-statement",
        record: "yok",
      })
    ).toBe("NOT_FOUND");
    const printed = text(
      salon.print("commission-statement", month.period.id).html
    );
    expect(printed).toContain("Perma");
    expect(
      salon.refusal("outputs.render", {
        output: "commission-statement",
        record: month.period.id,
        params: { staff: "yok" },
      })
    ).toBe("NOT_FOUND");
    expect(call("commission.staff", { staff: usta.id })).toMatchObject([
      { payableAmount: tl(6000), sources: [{ recordId: sold }] },
    ]);

    // A payment entered by mistake goes with its money.
    const wrong = call<Row>("personnel.payment.record", {
      staff: usta.id,
      kind: "salary_payment",
      amount: tl(50),
      date: "2027-01-10",
      method: "transfer",
    });
    call("personnel.entry.remove", { id: wrong.id, version: 2 });
    expect(left(salon, usta)).toBe(0);
  });

  it("charges the rest of the period a rent begins in, then each one by its own terms", () => {
    const salon = openSalon();
    const { call, change, employee, get } = salon;
    at(salon, "2026-12-22");
    const monthly = employee("Aylık", {
      earning_model: "chair_rent",
      rent_amount: tl(3100),
      rent_period: "monthly",
    });
    const weekly = employee("Haftalık", {
      earning_model: "chair_rent",
      rent_amount: tl(700),
      rent_period: "weekly",
    });
    call("personnel.rent.accrue");
    // Ten of 31 days, and six of the week's seven.
    expect(left(salon, monthly)).toBe(-tl(1000));
    expect(left(salon, weekly)).toBe(-tl(600));
    at(salon, "2027-01-05");
    change("staff.employee", get("staff.employee", monthly.id), {
      rent_amount: tl(4000),
    });
    call("personnel.rent.accrue");
    // January began on the old terms, and 28 December and 4 January are weeks.
    expect(left(salon, monthly)).toBe(-tl(1000 + 3100));
    expect(left(salon, weekly)).toBe(-tl(600 + 1400));
    call("staff.leave.handover", {
      staff: weekly.id,
      leftOn: "2027-01-05",
      target: null,
    });
    at(salon, "2027-02-01");
    call("personnel.rent.accrue");
    expect(left(salon, monthly)).toBe(-tl(1000 + 3100 + 4000));
    expect(left(salon, weekly)).toBe(-tl(2000));
  });

  it("gives a tip back when its money is", () => {
    const salon = openSalon();
    const { call, detail, employee, pay, product, receipt } = salon;
    const usta = employee("Ece");
    const sold = receipt("Kapıdan", [product("Şampuan", 100)]);
    pay(sold, 100, {
      tips: [{ staff: usta.id, amount: tl(50), method: "cash" }],
    });
    expect(left(salon, usta)).toBe(tl(50));
    const tip = detail(sold).payments.find((row) => row["kind"] === "tip");
    call("billing.collect.reverse", {
      movement: tip?.id,
      reason: "Yanlış yazıldı",
    });
    expect(left(salon, usta)).toBe(0);
  });
});

describe("the commission of a month (S05)", () => {
  it("shares a service by its steps, a package's session by its price and a sale by its seller", () => {
    const salon = openSalon();
    const { call, client, employee, item, pay, product, receipt, service } =
      salon;
    const usta = employee("Usta", {
      primary_role: item("staff-role", "Usta"),
    });
    const asistan = employee("Asistan", {
      primary_role: item("staff-role", "Asistan"),
    });
    const boya = service("Boya", 1000, {
      steps: [
        {
          name: "Uygulama",
          kind: "apply",
          minutes: 40,
          commission_share: 7_000,
        },
        {
          name: "Yıkama",
          kind: "finish",
          minutes: 10,
          role: item("staff-role", "Asistan"),
          commission_share: 3_000,
        },
      ],
    });
    const bakim = service("Bakım", 500);
    const krem = product("Krem", 200);
    rule(salon, {});
    rule(salon, {
      name: "Asistan",
      roles: [item("staff-role", "Asistan")],
      rate: 1_000,
    });
    rule(salon, {
      name: "Ürün",
      applies_to: "product",
      method: "per_session",
      rate: null,
      amount: tl(15),
    });
    rule(salon, { name: "Paket", applies_to: "package_sale", rate: 500 });
    const derya = client("Derya");

    const { id } = call<{ id: string }>("calendar.appointment.book", {
      client: derya.id,
      items: [{ service: boya.id, staff: usta.id }],
      startsAt: "2026-12-22T13:00",
    });
    for (const transition of ["start", "complete"])
      call("calendar.appointment.transition", { appointment: id, transition });
    pay(call<Row>("billing.receipt.open", { appointment: id }).id, 1000);
    pay(receipt(derya, [krem, { seller: usta.id, quantity: 20_000 }]), 400);
    const sold = call<{ id: string; receipt: string }>("packages.sell", {
      client: derya.id,
      name: "Bakım paketi",
      seller: usta.id,
      lines: [{ service: bakim.id, sessions: 4 }],
      amount: tl(1600),
    });
    pay(sold.receipt, 1600);
    const [line] = call<{ lines: Row[] }>("packages.detail", {
      package: sold.id,
    }).lines;
    const used = call<Row>("billing.receipt.useSession", {
      packageLine: line?.id,
      performer: usta.id,
    });
    // Its receipt has nothing to be paid: closed with it.
    expect(salon.get("billing.receipt", used.id)["status"]).toBe("paid");

    // 70 % and 30 % of 1.000; two creams; 5 % of 1.600; 20 % of a session of 400.
    const month = compute(salon, "2026-12");
    expect(paidOf(month, usta)).toBe(tl(140 + 30 + 80 + 80));
    expect(paidOf(month, asistan)).toBe(tl(30));
    // The parts of each line are the line (invariant 4).
    expect(
      salon.read(
        `SELECT l.id FROM salon_receipt_line l JOIN commercialdocument_line n ON n.id = l.document_line_id
         JOIN salon_commission_split p ON p.receipt_line_id = l.id
         WHERE l.coverage = 'paid' GROUP BY l.id HAVING SUM(p.base_amount) <> n.payable_amount
           OR SUM(p.share_pct) <> 10000`
      )
    ).toEqual([]);
  });

  it("takes a refund back in the month it was given, after the first was approved", () => {
    const salon = openSalon();
    const { call, client, days, detail, employee, pay, receipt, service } =
      salon;
    const usta = employee("Usta");
    rule(salon, { employee: usta.id });
    const sold = receipt(client("Derya"), [
      service("Kesim", 500),
      { performer: usta.id, quantity: 20_000 },
    ]);
    pay(sold, 1000);
    const first = compute(salon, "2026-12");
    expect(paidOf(first, usta)).toBe(tl(200));
    call("commission.period.approve", versionOf(first.period));
    days(14);
    call("billing.refund", {
      receipt: sold,
      lines: [{ line: detail(sold).lines[0]?.id, quantity: 10_000 }],
      method: "cash",
      reason: "Memnun kalmadı",
    });
    const next = compute(salon, "2027-01");
    // Below zero is carried to the month after.
    expect(next.entries).toMatchObject([
      { deductionAmount: -tl(100), payableAmount: 0 },
    ]);
  });

  it("pays what was collected, month by month, when the rule says so", () => {
    const salon = openSalon();
    const { call, client, days, detail, employee, pay, receipt, service } =
      salon;
    const usta = employee("Usta");
    rule(salon, { basis: "collected" });
    const derya = client("Derya");
    const sold = receipt(derya, [
      service("Keratin", 3000),
      { performer: usta.id },
    ]);
    pay(sold, 1000);
    const december = compute(salon, "2026-12");
    expect(paidOf(december, usta)).toBe(tl(200));
    call("commission.period.approve", versionOf(december.period));
    days(14);
    call("billing.collect", {
      client: derya.id,
      amount: tl(500),
      method: "cash",
    });
    expect(paidOf(compute(salon, "2027-01"), usta)).toBe(tl(100));
    // The whole sale is given back: what was paid for it is taken.
    call("billing.refund", {
      receipt: sold,
      lines: [{ line: detail(sold).lines[0]?.id, quantity: 10_000 }],
      method: "cash",
      reason: "İptal",
    });
    const january = compute(salon, "2027-01");
    expect(january.entries).toMatchObject([
      { commissionAmount: -tl(200), payableAmount: 0 },
    ]);
    call("commission.period.approve", versionOf(january.period));
    // Nothing new later: only what was carried.
    days(30);
    expect(compute(salon, "2027-03").entries).toMatchObject([
      { commissionAmount: 0, payableAmount: 0 },
    ]);
  });

  it("pays the services as they are collected and the products once, on the day of the sale", () => {
    const salon = openSalon();
    const usta = salon.employee("Usta");
    rule(salon, { basis: "collected" });
    rule(salon, { name: "Ürün primi", applies_to: "product", rate: 1_000 });
    const derya = salon.client("Derya");
    const sold = salon.receipt(
      derya,
      [salon.service("Keratin", 1000), { performer: usta.id }],
      [salon.product("Şampuan", 1000), { performer: usta.id }]
    );
    salon.pay(sold, 1000);
    // Half of the service came in; the product counts as it was sold.
    const december = compute(salon, "2026-12");
    expect(paidOf(december, usta)).toBe(tl(200));
    salon.call("commission.period.approve", versionOf(december.period));
    salon.days(30);
    salon.call("billing.collect", {
      client: derya.id,
      amount: tl(1000),
      method: "cash",
    });
    expect(paidOf(compute(salon, "2027-01"), usta)).toBe(tl(100));
  });

  it("pays a sale paid in full at once, and takes it back when it is refunded", () => {
    const salon = openSalon();
    const usta = salon.employee("Usta");
    rule(salon, { basis: "collected" });
    const sold = salon.receipt(salon.client("Derya"), [
      salon.service("Keratin", 1000),
      { performer: usta.id },
    ]);
    salon.pay(sold, 1000);
    const december = compute(salon, "2026-12");
    expect(paidOf(december, usta)).toBe(tl(200));
    salon.call("commission.period.approve", versionOf(december.period));
    salon.days(30);
    salon.call("billing.refund", {
      receipt: sold,
      lines: [{ line: salon.detail(sold).lines[0]?.id, quantity: 10_000 }],
      method: "cash",
      reason: "İptal",
    });
    expect(compute(salon, "2027-01").entries).toMatchObject([
      { commissionAmount: -tl(200), payableAmount: 0 },
    ]);
  });

  it("keeps a month's collected prim when a payment is taken back in the next", () => {
    const salon = openSalon();
    const usta = salon.employee("Usta");
    rule(salon, { basis: "collected" });
    const sold = salon.receipt(salon.client("Derya"), [
      salon.service("Keratin", 3000),
      { performer: usta.id },
    ]);
    salon.pay(sold, 1000);
    const [paid] = salon.detail(sold).payments;
    salon.days(14);
    salon.call("billing.collect.reverse", {
      movement: paid?.id,
      reason: "Yanlış",
    });
    const december = compute(salon, "2026-12");
    expect(paidOf(december, usta)).toBe(tl(200));
    salon.call("commission.period.approve", versionOf(december.period));
    expect(compute(salon, "2027-01").entries).toMatchObject([
      { commissionAmount: -tl(200), payableAmount: 0 },
    ]);
  });

  it("pays no sale twice when the later month is approved first", () => {
    const salon = openSalon();
    const usta = salon.employee("Usta");
    rule(salon, { basis: "collected" });
    const derya = salon.client("Derya");
    const sold = salon.receipt(derya, [
      salon.service("Keratin", 1000),
      { performer: usta.id },
    ]);
    salon.pay(sold, 400);
    expect(paidOf(compute(salon, "2026-12"), usta)).toBe(tl(80));
    salon.days(30);
    salon.call("billing.collect", {
      client: derya.id,
      amount: tl(600),
      method: "cash",
    });
    // Nobody approved December: January pays all that has come in, and December nothing after it.
    const january = compute(salon, "2027-01");
    expect(paidOf(january, usta)).toBe(tl(200));
    salon.call("commission.period.approve", versionOf(january.period));
    expect(compute(salon, "2026-12").entries).toEqual([]);
  });

  it("pays no sale twice when the rule is changed to wait for the money", () => {
    const salon = openSalon();
    const usta = salon.employee("Usta");
    const saved = rule(salon, {});
    const sold = salon.receipt(salon.client("Derya"), [
      salon.service("Keratin", 1000),
      { performer: usta.id },
    ]);
    salon.pay(sold, 400);
    // Nobody's work, so that the till can pay the prim and give the refund back.
    salon.pay(salon.receipt("Ece", [salon.service("Fön", 500)]), 500);
    const december = compute(salon, "2026-12");
    expect(paidOf(december, usta)).toBe(tl(200));
    salon.call("commission.period.approve", versionOf(december.period));
    salon.call("personnel.payment.record", {
      staff: usta.id,
      kind: "salary_payment",
      amount: tl(200),
      date: "2026-12-22",
      method: "cash",
    });
    salon.days(30);
    // The month as it was approved and paid: its figures, its statement and the person's account.
    const past = () => ({
      month: salon.call("commission.month", { month: "2026-12" }),
      statement: salon.print("commission-statement", december.period.id).html,
      ledger: ledgerOf(salon, usta),
    });
    const before = past();
    salon.change("commission.rule", salon.get("commission.rule", saved.id), {
      basis: "collected",
    });
    expect(compute(salon, "2027-01").entries).toEqual([]);
    // What comes back of it is taken off as it was paid.
    salon.call("billing.refund", {
      receipt: sold,
      lines: [{ line: salon.detail(sold).lines[0]?.id, quantity: 10_000 }],
      method: "cash",
      reason: "İptal",
    });
    expect(compute(salon, "2027-01").entries).toMatchObject([
      { deductionAmount: -tl(200), payableAmount: 0 },
    ]);
    expect(past()).toEqual(before);
  });

  it("leaves the material's cost out, and pays nobody who rents a chair alone", () => {
    const salon = openSalon();
    const { add, call, client, employee, get, item, pay, product, receipt } =
      salon;
    const usta = employee("Usta");
    const kiraci = employee("Kiracı", {
      earning_model: "chair_rent",
      rent_amount: tl(100),
      rent_period: "monthly",
    });
    const saved = rule(salon, {
      basis: "less_cost",
      service_groups: [salon.firstItem("service-group")],
    });
    expect(saved).toMatchObject({ applies_to: "service", basis: "less_cost" });
    const boya = product("Boya", 0, {
      stock_kind: "cabin",
      purchase_price: price(120),
      opening: 100_000,
    });
    const kok = salon.service("Kök boya", 1000, {
      recipe: [{ product: boya.id, qty: 20_000, disposable: false }],
    });
    for (const who of [usta, kiraci])
      pay(receipt(client(who.id), [kok, { performer: who.id }]), 1000);
    const month = compute(salon, "2026-12");
    expect(month.entries.map((entry) => entry.staffId)).toEqual([usta.id]);
    void [add, call, get, item];
  });

  it("asks a rule for its rate or its amount, and for service groups only of services", () => {
    const salon = openSalon();
    const wrong = (values: Record<string, unknown>) =>
      salon.refusal("commission.rule:save", {
        name: "Yanlış",
        applies_to: "service",
        method: "percent",
        ...values,
      });
    expect(wrong({})).toBe("INVALID");
    expect(wrong({ method: "per_session" })).toBe("INVALID");
    expect(
      wrong({
        rate: 1_000,
        applies_to: "product",
        service_groups: [salon.firstItem("service-group")],
      })
    ).toBe("INVALID");
    const row = rule(salon, {});
    expect(
      salon.change("commission.rule", row, {
        method: "per_session",
        amount: tl(20),
      })
    ).toMatchObject({ rate: null, amount: tl(20), applies_to: "service" });
    expect(salon.list("commission.rule").rows).toMatchObject([
      { applies_to: "service" },
    ]);
    expect(salon.answer("commission.rule:get", "yok")).toMatchObject({
      ok: false,
    });
  });
});

it("asks before the prim of a month is paid from a till that holds less, and pays it on a yes", () => {
  const salon = openSalon();
  const usta = salon.employee("Usta");
  rule(salon, { employee: usta.id });
  const sold = salon.receipt("Kapıdan", [
    salon.service("Keratin", 1000),
    { performer: usta.id },
  ]);
  // Paid to the bank: the till stays empty.
  salon.pay(sold, 0, {
    payments: [{ method: "wire_transfer", amount: tl(1000) }],
  });
  const month = compute(salon, "2026-12");
  expect(paidOf(month, usta)).toBe(tl(200));
  salon.call("commission.period.approve", versionOf(month.period));
  const pay = {
    staff: usta.id,
    kind: "salary_payment",
    amount: tl(200),
    date: "2026-12-22",
    method: "cash",
  };
  const till = (): unknown =>
    salon.call<{ tills: { summary: { expected: number } }[] }>(
      "treasury.session.read"
    ).tills[0]?.summary.expected;
  expect(salon.answer("personnel.payment.record", pay)).toMatchObject({
    ok: false,
    details: { accept: "insufficient_balance" },
  });
  // Nothing was written before the answer.
  expect(left(salon, usta)).toBe(tl(200));
  expect(till()).toBe(0);
  salon.call("personnel.payment.record", {
    ...pay,
    accept: ["insufficient_balance"],
  });
  expect(left(salon, usta)).toBe(0);
  expect(till()).toBe(-tl(200));
});

it("a statement of two days has those days only, after what was left before them", () => {
  const salon = openSalon();
  const usta = salon.employee("Usta");
  const paid = (date: string, amount: number): void => {
    salon.call("personnel.payment.record", {
      staff: usta.id,
      kind: "advance",
      amount: tl(amount),
      date,
      method: "transfer",
      accept: ["insufficient_balance"],
    });
  };
  paid("2026-12-20", 100);
  paid("2026-12-21", 250);
  paid("2026-12-22", 400);
  const printed = (params: object) =>
    salon.call<{ html: string; fileName: { detail: string } }>(
      "outputs.render",
      { output: "staff-statement", record: usta.id, params }
    );
  const day = printed({ from: "2026-12-21", to: "2026-12-21" });
  const words = salon.text(day.html);
  expect(words).toMatch(/Devreden[^0-9]*100,00/u);
  expect(words).toContain("250,00");
  expect(words).not.toContain("400,00");
  expect(words).not.toContain("20.12.2026");
  expect(day.fileName.detail).toBe("2026-12-21-2026-12-21");
  const whole = salon.text(printed({ from: null, to: null }).html);
  for (const amount of ["100,00", "250,00", "400,00"])
    expect(whole).toContain(amount);
});
