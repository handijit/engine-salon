import { expect, it } from "vitest";

import { openSalon, tl } from "../support/salon";

type Row = { label: string; debit: number; credit: number; balance: number };
type Asked = { code: string; details?: { accept?: unknown } };

const open = () => {
  const salon = openSalon();
  const veli = salon.client("Veli Can");
  const rows = () =>
    salon.call<{ rows: Row[] }>("party.account.statement", { client: veli.id })
      .rows;
  const charge = (amount: number, more: object = {}) =>
    salon.call<{ id: string }>("party.charge", {
      client: veli.id,
      amount: tl(amount),
      ...more,
    }).id;
  const asked = (channel: string, input: object) =>
    salon.answer<Asked>(channel, input);
  return { asked, charge, rows, salon, veli };
};

it("writes what a client owes by hand, on its own line and to be collected", () => {
  const { charge, rows, salon, veli } = open();
  charge(250, { description: "Eski defterden" });
  charge(100, { date: "2026-12-01" });
  expect(salon.account(veli)).toMatchObject({
    balance: tl(350),
    overdueAmount: 0,
  });
  expect(rows().map(({ label, balance }) => [label, balance])).toEqual([
    ["Borç", tl(100)],
    ["Borç · Eski defterden", tl(350)],
  ]);
  expect(salon.account(veli).debts.map((debt) => debt["label"])).toEqual([
    "Borç",
    "Borç · Eski defterden",
  ]);
  salon.call("billing.collect", {
    client: veli.id,
    amount: tl(350),
    method: "cash",
  });
  expect(salon.account(veli).balance).toBe(0);
});

it("refuses a day that has not come", () => {
  const { salon, veli } = open();
  expect(
    salon.refusal("party.charge", {
      client: veli.id,
      amount: tl(10),
      date: "2027-06-01",
    })
  ).toBe("INVALID");
});

it("knows no debt that was never written", () => {
  const { salon } = open();
  const debt = "01a2c15d-e7be-75d0-815c-da18bff0b85b";
  expect(salon.refusal("party.charge.change", { debt, amount: tl(10) })).toBe(
    "NOT_FOUND"
  );
  expect(salon.refusal("party.charge.reverse", { debt })).toBe("NOT_FOUND");
});

it("corrects one, takes it back and writes it again", () => {
  const { charge, rows, salon, veli } = open();
  const debt = charge(250, { description: "Yanlış" });
  salon.call("party.charge.change", {
    debt,
    amount: tl(200),
    description: "Doğru",
  });
  expect(salon.account(veli).balance).toBe(tl(200));
  expect(rows().map(({ label }) => label)).toEqual(["Borç · Doğru"]);
  const was = salon.call<object>("party.charge.reverse", { debt });
  expect(was).toMatchObject({ amount: tl(200), description: "Doğru" });
  expect(salon.account(veli).balance).toBe(0);
  expect(salon.call("party.charge.get", { debt })).toBeNull();
  salon.call("party.charge.change", {
    debt,
    amount: tl(200),
    description: "Doğru",
  });
  expect(salon.account(veli).balance).toBe(tl(200));
});

it("asks in one word before what was collected goes elsewhere, and keeps it", () => {
  const { asked, charge, salon, veli } = open();
  const debt = charge(250);
  salon.call("billing.collect", {
    client: veli.id,
    amount: tl(150),
    method: "cash",
  });
  const input = { debt, amount: tl(100) };
  expect(asked("party.charge.change", input)).toMatchObject({
    details: { accept: "collected" },
  });
  expect(asked("party.charge.reverse", { debt })).toMatchObject({
    details: { accept: "collected" },
  });
  // Above what was collected there is nothing to ask.
  salon.call("party.charge.change", { debt, amount: tl(150) });
  salon.call("party.charge.reverse", { debt, accept: ["collected"] });
  expect(salon.account(veli).balance).toBe(-tl(150));
});

it("says of each open debt what it was for, what it came to and what is left", () => {
  const { charge, salon, veli } = open();
  const cut = salon.receipt(veli, [salon.service("Saç kesimi", 300)]);
  salon.pay(cut, 100);
  charge(50);
  expect(salon.account(veli).debts).toMatchObject([
    { work: "Saç kesimi", total: tl(300), open: tl(200) },
    { work: "", total: tl(50), open: tl(50) },
  ]);
});

it("tells each row of the statement apart: what it is, its number and what it was for", () => {
  const { charge, salon, veli } = open();
  const cut = salon.receipt(veli, [salon.service("Saç kesimi", 300)]);
  salon.pay(cut, 100);
  charge(50, { description: "Emanet" });
  const { rows } = salon.call<{ rows: object[] }>("party.account.statement", {
    client: veli.id,
  });
  expect(rows).toMatchObject([
    { type: "Fiş", description: "Saç kesimi", debit: tl(300) },
    { type: "Tahsilat", description: "Nakit", credit: tl(100) },
    { type: "Borç", no: "", description: "Emanet", balance: tl(250) },
  ]);
  expect(rows[0]).toMatchObject({ no: expect.stringMatching(/^F\d+$/u) });
});

it("opens a corrected debt from its lines, and a deleted one from none", () => {
  const { charge, salon, veli } = open();
  const debt = charge(250, { date: "2026-12-01", description: "Eski defter" });
  const opens = () =>
    salon
      .call<{ rows: { document: string; documentId: string }[] }>(
        "party.account.statement",
        { client: veli.id }
      )
      .rows.map(({ document, documentId }) => [document, documentId === debt]);
  salon.call("party.charge.change", { debt, amount: tl(200) });
  expect(opens()).toEqual([
    ["charge", true],
    ["charge", true],
  ]);
  salon.call("party.charge.reverse", { debt });
  const after = opens();
  expect(after.length).toBeGreaterThan(0);
  expect(new Set(after.map(String))).toEqual(new Set(["deleted-charge,true"]));
});
