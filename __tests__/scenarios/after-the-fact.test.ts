// What is put right or asked for after a sale, a package or a visit is already closed.
import { describe, expect, it } from "vitest";

import { DAY, openSalon, tl, versionOf } from "../support/salon";
import type { Row, Salon } from "../support/salon";

const ONE = 10_000;
const giveBack = (salon: Salon, receipt: string, at = 0): string =>
  salon.call<{ id: string }>("billing.refund", {
    receipt,
    lines: [{ line: salon.detail(receipt).lines[at]?.id, quantity: ONE }],
    reason: "Memnun kalmadı",
  }).id;
const performerOf = (salon: Salon, receipt: string, at = 0): unknown =>
  salon.detail(receipt).lines[at]?.["performer"];

describe("who did the work of a closed receipt", () => {
  const sold = () => {
    const salon = openSalon();
    const [usta, ece] = [salon.employee("Usta Can"), salon.employee("Ece Su")];
    const id = salon.receipt(
      salon.client("Veli Can"),
      [salon.service("Kesim", 700), { performer: usta.id }],
      [salon.service("Boya", 900), { performer: usta.id }]
    );
    salon.pay(id, 1600);
    const name = (receipt: string, performer: Row) => ({
      receipt,
      line: salon.detail(receipt).lines[0]?.id,
      performer: performer.id,
    });
    return { ece, id, name, salon, usta };
  };

  it("is put right on what was given back of that line too, and only there", () => {
    const { ece, id, name, salon, usta } = sold();
    const [cut, dye] = [giveBack(salon, id, 0), giveBack(salon, id, 1)];
    salon.call("billing.receipt.updateLine", name(id, ece));
    expect(performerOf(salon, id)).toBe(ece.id);
    expect(performerOf(salon, cut)).toBe(ece.id);
    expect(performerOf(salon, id, 1)).toBe(usta.id);
    expect(performerOf(salon, dye)).toBe(usta.id);
    // Of the return's own slip it is not asked.
    expect(salon.refusal("billing.receipt.updateLine", name(cut, usta))).toBe(
      "WRONG_STATUS"
    );
  });

  it("stays once the prim of that day is approved", () => {
    const { ece, id, name, salon, usta } = sold();
    salon.add("commission.rule", {
      name: "Hizmet primi",
      applies_to: "service",
      method: "percent",
      rate: 2_000,
    });
    salon.call("commission.period.compute", {
      startsOn: "2026-12-01",
      endsOn: "2026-12-31",
    });
    const { period } = salon.call<{ period: Row }>("commission.month", {
      month: "2026-12",
    });
    salon.call("commission.period.approve", versionOf(period));
    expect(salon.refusal("billing.receipt.updateLine", name(id, ece))).toBe(
      "PERIOD_LOCKED"
    );
    expect(performerOf(salon, id)).toBe(usta.id);
  });
});

it("a sale paid from a deposit goes back the way the deposit came in", () => {
  const salon = openSalon();
  const veli = salon.client("Veli Can");
  const { deposit } = salon.call<{ deposit: string }>("billing.deposit.take", {
    client: veli.id,
    amount: tl(400),
    method: "card",
  });
  const id = salon.receipt(veli, [salon.service("Kesim", 400)]);
  salon.pay(id, 0, { deposits: [deposit] });
  const refund = giveBack(salon, id);
  expect(salon.detail(refund).payments).toMatchObject([{ method: "card" }]);
  expect(salon.print("receipt", refund).fileName).toMatchObject({
    of: "Veli Can",
    document: "İade fişi",
  });
});

it("a payment is taken back with the reason written, or with none", () => {
  const salon = openSalon();
  const veli = salon.client("Veli Can");
  for (const why of [{ reason: "Yanlış kişi" }, {}]) {
    const id = salon.receipt(veli, [salon.service("Kesim", 400)]);
    salon.pay(id, 400);
    salon.call("billing.collect.reverse", {
      movement: salon.detail(id).payments[0]?.id,
      ...why,
    });
    expect(salon.detail(id).payments).toMatchObject([
      { isTakenBack: true, undo: null },
    ]);
  }
  expect(salon.account(veli).balance).toBe(tl(800));
});

describe("a package", () => {
  it("cancelled before its receipt was closed asks for none of its instalments", () => {
    const salon = openSalon();
    const { id } = salon.call<{ id: string }>("packages.sell", {
      client: salon.client("Derya Ak").id,
      name: "Lazer",
      lines: [{ service: salon.service("Lazer", 1500).id, sessions: 4 }],
      amount: tl(6000),
      plan: { downPayment: tl(3000), count: 3, firstDue: "2027-01-22" },
    });
    salon.call("packages.cancel", { package: id });
    const { installments } = salon.call<{ installments: Row[] }>(
      "packages.detail",
      { package: id }
    );
    expect(installments).toHaveLength(3);
    for (const each of installments)
      expect(each).toMatchObject({
        amount: tl(1000),
        open: 0,
        status: "cancelled",
      });
  });

  it("from before the program has no receipt to give back, and its sessions are printed", () => {
    const salon = openSalon();
    const old = salon.add("packages.package", {
      client: salon.client("Elif Kara").id,
      name: "Eski paket",
      service: salon.service("Bakım", 300).id,
      sessions: 3,
    });
    expect(salon.refusal("packages.refund.preview", { package: old.id })).toBe(
      "WRONG_STATUS"
    );
    const paper = salon.text(salon.print("sessions-left", old.id).html);
    expect(paper).toContain("Eski paket");
    expect(paper).not.toMatch(/borç/iu);
  });
});

it("a visit is put off with a reason", () => {
  const salon = openSalon();
  salon.employee("Seda");
  const { id } = salon.call<{ id: string }>("calendar.appointment.book", {
    client: salon.client("Derya").id,
    items: [{ service: salon.service("Kesim", 500).id }],
    startsAt: `${DAY}T14:00`,
  });
  expect(
    salon.refusal("calendar.appointment.transition", {
      appointment: id,
      transition: "postpone",
    })
  ).toBe("INVALID");
});

it("a till a wrong payment left below nothing is counted empty and closed", () => {
  const salon = openSalon();
  const usta = salon.employee("Usta Can");
  const id = salon.receipt(salon.client("Veli Can"), [
    salon.service("Kesim", 400),
  ]);
  salon.pay(id, 400);
  salon.call("personnel.payment.record", {
    staff: usta.id,
    kind: "advance",
    amount: tl(400),
    date: DAY,
    method: "cash",
  });
  salon.call("billing.collect.reverse", {
    movement: salon.detail(id).payments[0]?.id,
  });
  const till = () => {
    const [first] = salon.call<{
      tills: { summary: { session: { id: string }; expected: number } }[];
    }>("treasury.session.read").tills;
    return first?.summary;
  };
  expect(till()?.expected).toBe(-tl(400));
  expect(
    salon.call("treasury.session.close", {
      counts: [
        { sessionId: till()?.session.id, counted: 0, note: "Yanlış tahsilat" },
      ],
      accept: ["cash_difference"],
    })
  ).toMatchObject([{ difference: tl(400) }]);
  expect(till()?.expected).toBe(0);
});
