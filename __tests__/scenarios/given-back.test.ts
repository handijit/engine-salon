import { describe, expect, it } from "vitest";

import { openSalon, tl } from "../support/salon";
import type { Row, Salon, Values } from "../support/salon";

type Detail = {
  package: Row;
  lines: Row[];
  uses: Row[];
  installments: { status: string; open: number; amount: number }[];
  debt: number;
  paid: number;
};
type Totals = {
  amount: number;
  forgiven: number;
  money: number;
  payments: { method: string; amount: number }[];
};

const packageOf = (salon: Salon, id: string): Detail =>
  salon.call<Detail>("packages.detail", { package: id });

/** Eight sessions for 11.500 by six instalments, 2.000 down and the first 1.875 paid since. */
const soldEight = () => {
  const salon = openSalon();
  const laser = salon.service("Lazer", 1500);
  const derya = salon.client("Derya Ak");
  const sold = salon.call<Row & { receipt: string }>("packages.sell", {
    client: derya.id,
    name: "Lazer 8 seans",
    lines: [{ service: laser.id, sessions: 8 }],
    amount: tl(11_500),
    plan: { downPayment: tl(250), count: 6, firstDue: "2027-01-22" },
  });
  salon.pay(sold.receipt, 250);
  salon.call("billing.collect", {
    client: derya.id,
    amount: tl(3625),
    method: "cash",
  });
  const [line] = packageOf(salon, sold.id).lines as [Row];
  const use = (): string =>
    salon.call<Row>("billing.receipt.useSession", { packageLine: line.id }).id;
  return { ...salon, derya, laser, line, sold, use };
};
const refund = (salon: Salon, id: string, more: Values = {}): Row =>
  salon.call<Row>("packages.refund", { package: id, ...more });
const cashOf = (salon: Salon): number =>
  salon
    .call<{ tills: { summary: { expected: number } }[] }>(
      "treasury.session.read"
    )
    .tills.reduce((sum, till) => sum + till.summary.expected, 0);

describe("a package given back", () => {
  it("says the money to hand over, and that is what leaves the till", () => {
    const salon = soldEight();
    const { sold, use } = salon;
    use();
    const totals = salon.call<Totals>("packages.refund.preview", {
      package: sold.id,
    });
    expect(totals).toEqual({
      amount: tl(10_062.5),
      forgiven: tl(7625),
      money: tl(2437.5),
      payments: [{ method: "cash", amount: tl(2437.5) }],
    });
    const before = cashOf(salon);
    refund(salon, sold.id);
    expect(before - cashOf(salon)).toBe(tl(2437.5));
  });

  it("asks nobody for its instalments and has no session left", () => {
    const salon = soldEight();
    const { derya, sold, use } = salon;
    use();
    refund(salon, sold.id);
    const after = packageOf(salon, sold.id);
    expect(after.package).toMatchObject({ status: "refunded", sessions: 0 });
    expect(after.debt).toBe(0);
    expect(after.installments.map(({ open }) => open)).toEqual(
      Array.from({ length: 6 }, () => 0)
    );
    expect(after.installments.map(({ status }) => status)).toEqual([
      "paid",
      "cancelled",
      "cancelled",
      "cancelled",
      "cancelled",
      "cancelled",
    ]);
    expect(salon.account(derya)).toMatchObject({ balance: 0, debts: [] });
  });

  it("is told in full on the client's statement", () => {
    const salon = soldEight();
    const { derya, sold, use } = salon;
    use();
    refund(salon, sold.id);
    expect(
      salon
        .statement(derya)
        .rows.map(({ balance, credit, debit, label }) => [
          String(label).replace(/ \S+$/u, ""),
          debit,
          credit,
          balance,
        ])
    ).toEqual([
      ["Fiş", tl(11_500), 0, tl(11_500)],
      ["Tahsilat · Nakit", 0, tl(250), tl(11_250)],
      ["Tahsilat · Nakit", 0, tl(3625), tl(7625)],
      ["İade", 0, tl(10_062.5), -tl(2437.5)],
      ["Geri verilen para", tl(2437.5), 0, 0],
    ]);
  });

  it("leaves the money on the account when the client wants it so", () => {
    const salon = soldEight();
    const { derya, sold, use } = salon;
    use();
    const before = cashOf(salon);
    refund(salon, sold.id, { keep: true });
    expect(cashOf(salon)).toBe(before);
    expect(salon.account(derya).balance).toBe(-tl(2437.5));
    expect(salon.statement(derya).rows.at(-1)).toMatchObject({
      balance: -tl(2437.5),
    });
  });

  it("still asks for the sessions used and not paid", () => {
    const salon = openSalon();
    const cut = salon.service("Kesim", 1000);
    const ali = salon.client("Ali Er");
    const sold = salon.call<Row & { receipt: string }>("packages.sell", {
      client: ali.id,
      name: "Kesim 4",
      lines: [{ service: cut.id, sessions: 4 }],
      amount: tl(4000),
    });
    salon.pay(sold.receipt, 0);
    const [line] = packageOf(salon, sold.id).lines as [Row];
    salon.call("billing.receipt.useSession", { packageLine: line.id });
    refund(salon, sold.id);
    expect(packageOf(salon, sold.id)).toMatchObject({
      debt: tl(1000),
      paid: 0,
    });
  });

  it("is not counted among the sessions left in the report", () => {
    const salon = soldEight();
    refund(salon, salon.sold.id);
    const { rows } = salon.call<{ rows: Row[] }>("dashboard.report.page", {
      id: "packages",
      request: {},
    });
    expect(rows).toEqual([
      expect.objectContaining({
        values: expect.objectContaining({ remaining: 0, left_amount: 0 }),
      }),
    ]);
  });
});

describe("a session used without an appointment", () => {
  it("closes its own receipt, and is taken back from the package", () => {
    const salon = soldEight();
    const { sold, use } = salon;
    const receipt = use();
    expect(salon.get("billing.receipt", receipt)["status"]).toBe("paid");
    const [used] = packageOf(salon, sold.id).uses as [Row];
    salon.call("packages.session.undo", { use: used.id });
    expect(packageOf(salon, sold.id)).toMatchObject({
      package: { sessions: 8 },
      uses: [],
    });
  });

  it("does not keep a receipt from being removed after the package is given back", () => {
    const salon = soldEight();
    const { derya, laser, sold, use } = salon;
    const open = salon.receipt(derya, [laser]);
    expect(use()).toBe(open);
    refund(salon, sold.id);
    salon.call("billing.receipt:remove", {
      id: open,
      version: salon.get("billing.receipt", open).version,
    });
    expect(
      salon.list("billing.receipt", { filters: { status: ["open"] } }).total
    ).toBe(0);
  });
});

describe("a receipt paid in two ways and given back", () => {
  const paidTwice = () => {
    const salon = openSalon();
    const dye = salon.service("Boya", 1500);
    const ayse = salon.client("Ayşe Su");
    const id = salon.receipt(ayse, [dye]);
    salon.call("billing.receipt.pay", {
      receipt: id,
      payments: [
        { method: "cash", amount: tl(1000) },
        { method: "card", amount: tl(500) },
      ],
    });
    const lines = salon
      .detail(id)
      .lines.map((line) => ({ line: line.id, quantity: 10_000 }));
    return { ...salon, ayse, id, lines };
  };

  it("goes back the ways it came in", () => {
    const { call, detail, id, lines } = paidTwice();
    const payments = [
      { method: "cash", amount: tl(1000) },
      { method: "card", amount: tl(500) },
    ];
    expect(
      call<Totals>("billing.refund.preview", { receipt: id, lines })
    ).toEqual({ amount: tl(1500), forgiven: 0, money: tl(1500), payments });
    const back = call<Row>("billing.refund", { receipt: id, lines });
    expect(
      detail(back.id).payments.map(({ amount, method }) => ({
        method,
        amount: Math.abs(amount as number),
      }))
    ).toEqual(expect.arrayContaining(payments));
  });

  it("writes nothing while it is only looked at", () => {
    const { call, detail, id, lines } = paidTwice();
    call("billing.refund.preview", { receipt: id, lines });
    expect(detail(id)).toMatchObject({ refunds: [] });
    expect(detail(id).lines[0]).toMatchObject({ left: 10_000 });
  });

  it("refuses another sum than what is to be given", () => {
    const { id, lines, refusal } = paidTwice();
    expect(
      refusal("billing.refund", {
        receipt: id,
        lines,
        payments: [{ method: "cash", amount: tl(100) }],
      })
    ).toBe("INVALID");
  });
});
