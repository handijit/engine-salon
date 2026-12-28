import { expect, it } from "vitest";

import { DAY, openSalon, tl } from "../support/salon";
import type { Row } from "../support/salon";

type Salon = ReturnType<typeof openSalon>;
type Till = {
  summary: { session: { id: string }; expected: number };
  comparisons: { label: string; expected: number }[];
  lines: { label: string; amount: number }[];
};

const read = (salon: Salon): Till =>
  salon.call<{ tills: Till[] }>("treasury.session.read").tills[0] as Till;
/** Closes the day as the screen does when every figure is as the program says. */
const close = (salon: Salon): { difference: number }[] => {
  const { summary, comparisons } = read(salon);
  return salon.call("treasury.session.close", {
    counts: [
      {
        sessionId: summary.session.id,
        counted: summary.expected,
        comparisons: comparisons.map((row) => ({
          ...row,
          reported: row.expected,
        })),
      },
    ],
  });
};
const pay = (salon: Salon, id: string, method: string, amount: number) =>
  salon.call("billing.receipt.pay", {
    receipt: id,
    payments: amount === 0 ? [] : [{ method, amount: tl(amount) }],
  });
const giveBack = (salon: Salon, id: string, quantity: number, method: string) =>
  salon.call("billing.refund", {
    receipt: id,
    lines: [
      { line: salon.detail(id).lines[0]!.id, quantity: quantity * 10_000 },
    ],
    method,
    reason: "Beğenmedi",
  });
const card = (amount: number) => [{ label: "Kart", expected: tl(amount) }];

it("closes a day whose only work is a refund of the day before", () => {
  for (const method of ["cash", "card"]) {
    const salon = openSalon();
    const cut = salon.service("Saç kesimi", 400);
    const [id, other] = ["Veli", "Can"].map((name) =>
      salon.receipt(name, [cut])
    ) as [string, string];
    pay(salon, id, method, 400);
    pay(salon, other, method, 400);
    close(salon);
    salon.days(1);
    giveBack(salon, id, 1, method);
    expect(read(salon)).toMatchObject(
      method === "cash"
        ? { summary: { expected: tl(400) }, comparisons: [] }
        : { summary: { expected: 0 }, comparisons: card(-400) }
    );
    expect(close(salon)).toMatchObject([{ difference: 0 }]);
  }
});

it("counts a till left open overnight with the evening before, one closed twice from its count", () => {
  const salon = openSalon();
  const veli = salon.client("Veli Can");
  const cut = salon.service("Saç kesimi", 400);
  expect(salon.call("billing.tips.pool", {})).toMatchObject({
    day: DAY,
    amount: 0,
  });
  // The evening's only work is by card and on credit, a tip with it.
  salon.call("billing.receipt.pay", {
    receipt: salon.receipt(veli, [cut]),
    payments: [{ method: "card", amount: tl(300) }],
    tips: [{ staff: null, amount: tl(20), method: "card" }],
  });
  salon.days(1);
  pay(salon, salon.receipt("Can", [cut]), "card", 400);
  expect(read(salon)).toMatchObject({
    comparisons: card(720),
    lines: [
      { label: "Bahşiş (ciroya girmez)", amount: tl(20) },
      { label: "Veresiye bırakılan", amount: tl(100) },
    ],
  });
  // The evening's shared tips are shared out of its own day.
  expect(salon.call("billing.tips.pool", {})).toMatchObject({
    day: DAY,
    amount: tl(20),
  });
  close(salon);
  salon.days(0.01);
  expect(read(salon)).toMatchObject({ comparisons: [], lines: [] });
  pay(salon, salon.receipt("Ece", [cut]), "card", 400);
  expect(read(salon).comparisons).toEqual(card(400));
});

it("gives the rest back once a refund took the whole debt off", () => {
  const salon = openSalon();
  const veli: Row = salon.client("Veli Can");
  const id = salon.receipt(veli, [
    salon.service("Bakım", 100),
    { quantity: 40_000 },
  ]);
  pay(salon, id, "cash", 300);
  giveBack(salon, id, 1, "cash");
  expect(salon.account(veli)).toMatchObject({ balance: 0, debts: [] });
  giveBack(salon, id, 3, "cash");
  expect(salon.account(veli).balance).toBe(0);
  expect(salon.detail(id).lines[0]!.left).toBe(0);
  expect(read(salon).summary.expected).toBe(0);
  expect(close(salon)).toMatchObject([{ difference: 0 }]);
});

it("takes the last day's end back: the day goes on, and its next closing has a paper of its own", () => {
  const salon = openSalon();
  const cut = salon.service("Saç kesimi", 400);
  const sold = (name: string): void =>
    void pay(salon, salon.receipt(name, [cut]), "cash", 400);
  sold("Veli");
  const { summary } = read(salon);
  const session = summary.session.id;
  const paper = (): string =>
    salon.call<{ html: string }>("outputs.render", {
      output: "cash-close",
      record: session,
    }).html;
  salon.call("treasury.session.close", {
    counts: [{ sessionId: session, counted: tl(350), note: "Yanlış saydım" }],
  });
  expect(paper()).toContain("Yanlış saydım");
  sold("Can");
  salon.call("treasury.session.reopen", { session });
  expect(read(salon).summary).toMatchObject({
    session: { id: session },
    expected: tl(800),
  });
  expect(close(salon)).toMatchObject([{ difference: 0 }]);
  expect(paper()).not.toContain("Yanlış saydım");
  expect(paper()).toContain("800,00");
  // Still the day's lock for everybody else, and an older day stays closed.
  salon.days(1);
  sold("Ece");
  close(salon);
  expect(salon.refusal("treasury.session.reopen", { session })).toBe(
    "WRONG_STATUS"
  );
});
