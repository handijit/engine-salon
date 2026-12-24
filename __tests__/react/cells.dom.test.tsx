// The program's tables over the sample salon: every column a person fills by hand is edited in its
// cell or says why not, and a cell writes what was typed.
import type { ProgramBridge } from "@handijitcom/app-kit";
import { useNavigation } from "@handijitcom/app-kit/react";
import { defineSalonProgram } from "@handijitcom/engine-salon";
import { SalonProgram } from "@handijitcom/engine-salon/react";
import type { Route } from "@handijitcom/engine-salon/react";
import { undeclaredCells } from "@handijitcom/qa";
import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";

import { SAMPLE } from "../../host/sample";
import { DAY, openSalon, price, tl } from "../support/salon";
import type { Row } from "../support/salon";

const door = vi.hoisted(() => ({
  open: (() => undefined) as (route: unknown) => void,
}));
// Bugün only hands the test its navigation.
vi.mock("../../lib/react/pages/TodayPage", () => ({
  TodayPage: () => {
    door.open = useNavigation<Route>().navigate as typeof door.open;
    return null;
  },
}));

const PROGRAM = defineSalonProgram({
  id: "cells",
  name: "Salon",
  glyph: "program-frame",
});
const ANSWERS: Readonly<Record<string, unknown>> = {
  "program:seen": ["first-run", "tour-offer", "whats-new.1.0.0"],
  "program:info": { name: "Salon", product: "cells", version: "1.0.0" },
  "encryption:state": { status: "off" },
  "backup:list": [],
};

const LICENSE = {
  status: "active",
  holder: null,
  keyLast4: null,
  expiresAt: null,
  daysLeft: null,
  lastCheckedAt: null,
  isLocal: true,
  activation: { pending: false, error: null },
};
/** The window's own channels: the license is active, the others (theme, updates) stay silent. */
const everyChannel = (answerOf: (channel: string) => unknown): object =>
  new Proxy(
    {},
    {
      get: (_target, channel: string) => answerOf(channel),
      getOwnPropertyDescriptor: (_target, channel: string) => ({
        configurable: true,
        enumerable: true,
        value: answerOf(channel),
      }),
    }
  );
Object.assign(window, {
  desktop: {
    invoke: everyChannel(
      (channel) => () =>
        channel === "license:get-state"
          ? Promise.resolve(LICENSE)
          : new Promise(() => undefined)
    ),
    on: everyChannel(() => () => () => undefined),
  },
});

const settle = (ms = 60): Promise<void> =>
  act(async () => {
    await new Promise((resolve) => {
      setTimeout(resolve, ms);
    });
  });
// The screens' day is the file's.
beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"], now: Date.parse(`${DAY}T09:00:00Z`) });
});
afterEach(() => {
  vi.useRealTimers();
});
const openProgram = async () => {
  const salon = openSalon({ sector: { sample: SAMPLE } });
  salon.call("sample.load");
  const bridge: ProgramBridge = {
    invoke: async (channel, input) => {
      if (channel !== "program:invoke") return ANSWERS[channel] ?? null;
      const asked = input as { channel: string; input?: unknown };
      return salon.answer(asked.channel, asked.input);
    },
  };
  render(<SalonProgram program={PROGRAM} bridge={bridge} />);
  await settle(300);
  const go = async (route: Route): Promise<void> => {
    act(() => door.open(route));
    await settle(300);
  };
  return { salon, go };
};
const cellOf = (row: string, column: string): HTMLElement => {
  for (const table of screen.getAllByRole<HTMLTableElement>("table")) {
    const index = within(table)
      .getAllByRole("columnheader")
      .findIndex((heading) => heading.textContent === column);
    const line = [...(table.tBodies[0]?.rows ?? [])].find(({ textContent }) =>
      textContent?.includes(row)
    );
    if (index >= 0 && line !== undefined)
      return line.cells[index] as HTMLElement;
  }
  throw new Error(`no cell: ${row} › ${column}`);
};
/** Presses the cell, writes in it and presses Enter. */
const write = async (cell: HTMLElement, text: string): Promise<void> => {
  fireEvent.click(cell.querySelector("[data-ui-cell-stop]") as HTMLElement);
  const field = cell.querySelector("input") as HTMLInputElement;
  fireEvent.change(field, { target: { value: text } });
  fireEvent.keyDown(field, { key: "Enter" });
  await settle(200);
};

test("every table says of each value whether it is edited in place", async () => {
  const { salon, go } = await openProgram();
  const ids = (record: string, query: object = {}): string[] =>
    salon.list(record, { limit: 100, ...query }).rows.map(({ id }) => id);
  const first = (record: string, query: object = {}): string =>
    ids(record, query)[0] as string;
  // The lists the sample leaves empty: a receipt of today, a call put off, a product to order.
  salon.pay(salon.receipt("Bugünkü", [salon.service("Yıkama", 50)]), 50);
  salon.product("Biten şampuan", 90, { critical: 50_000 });
  const [due] = salon.call<{ rows: Row[] }>("followups.list", {
    view: "due",
    limit: 1,
  }).rows;
  salon.call("followups.postpone", {
    id: due?.id,
    version: due?.version,
    until: "2027-01-05",
  });
  const goods = salon.call<{ rows: { id: string }[] }>(
    "stock.receive.list",
    {}
  );
  const routes: readonly Route[] = [
    ...(["places", "reasons", "rules"] as const).map(
      (tab) => ({ view: "calendar", tab }) as const
    ),
    ...(["pending", "today", "invoices"] as const).map(
      (tab) => ({ view: "till", tab }) as const
    ),
    ...(
      [
        "clients",
        "debtors",
        "cards",
        "forms",
        "alert-kinds",
        "source-channels",
        "photo-angles",
      ] as const
    ).map((tab) => ({ view: "clients", tab }) as const),
    ...(["due", "later", "leads", "objections", "rules"] as const).map(
      (tab) => ({ view: "followups", tab }) as const
    ),
    ...(
      ["packages", "events", "installments", "templates", "rules"] as const
    ).map((tab) => ({ view: "packages", tab }) as const),
    ...(["products", "used", "to-order", "goods", "count"] as const).map(
      (tab) => ({ view: "products", tab }) as const
    ),
    ...(["services", "sets", "regions", "groups", "rules"] as const).map(
      (tab) => ({ view: "services", tab }) as const
    ),
    ...(["people", "roles", "skills", "rules"] as const).map(
      (tab) => ({ view: "staff", tab }) as const
    ),
    ...["summary", "packages", "visits", "forms", "account"].map(
      (tab) => ({ view: "client", id: first("party.client"), tab }) as const
    ),
    { view: "appointment", id: first("calendar.appointment") },
    { view: "receipt", id: first("billing.receipt") },
    {
      view: "receipt",
      id: first("billing.receipt", { filters: { status: ["open"] } }),
    },
    { view: "lead", id: first("leads.lead") },
    { view: "package", id: first("packages.package") },
    { view: "event-file", id: first("leads.event") },
    { view: "goods", id: goods.rows[0]?.id as string },
    { view: "goods" },
    { view: "day-ends" },
  ];
  const missing: string[] = [];
  const silent: string[] = [];
  for (const route of routes) {
    await go(route);
    const name = JSON.stringify(route);
    if (document.querySelectorAll("th[data-ui-edit]").length === 0)
      silent.push(name);
    if (document.querySelector("td button button") !== null)
      missing.push(`${name}: a link inside a cell that is written in`);
    missing.push(...undeclaredCells().map((each) => `${name} ${each}`));
  }
  expect(missing).toEqual([]);
  // The calendar's rules are fields, not a table.
  expect(silent).toEqual([JSON.stringify({ view: "calendar", tab: "rules" })]);
}, 120_000);

test("a phone, a price, a duration and a follow-up's measure are written in their cells", async () => {
  const { salon, go } = await openProgram();
  const client = salon.client("Hücre Müşterisi");
  await go({ view: "clients" });
  await write(cellOf("Hücre Müşterisi", "Telefon"), "0532 111 22 33");
  expect(salon.get("party.client", client.id)).toMatchObject({
    phone: "+905321112233",
  });
  const service = salon.service("Hücre hizmeti", 100);
  await go({ view: "services" });
  await write(cellOf("Hücre hizmeti", "Fiyat"), "125,50");
  expect(salon.get("catalog.service", service.id)).toMatchObject({
    sale_price: 1_255_000,
  });
  await go({ view: "followups", tab: "rules" });
  const label = salon.call<{ label: string }[]>("followups.rules")[0]
    ?.label as string;
  await write(cellOf(label, "En çok arama"), "7");
  expect(salon.call("followups.rules")).toMatchObject([
    { label, maxAttempts: 7 },
    ...salon
      .call<unknown[]>("followups.rules")
      .slice(1)
      .map(() => ({})),
  ]);
}, 60_000);

test("someone who left is not offered in a form, their name stays where it is written", async () => {
  const { salon, go } = await openProgram();
  const left = salon.employee("Ayrılan Usta");
  salon.employee("Çalışan Usta");
  const lead = (name: string, staff?: string): string =>
    salon.add("leads.lead", {
      name,
      phone: staff === undefined ? "0532 999 88 66" : "0532 999 88 77",
      source_channel: salon.firstItem("source-channel"),
      ...(staff === undefined ? {} : { staff }),
    }).id;
  const written = lead("Eski Aday", left.id);
  const fresh = lead("Yeni Aday");
  salon.call("staff.leave.handover", {
    staff: left.id,
    leftOn: "2026-12-20",
    target: null,
  });
  const field = async (id: string): Promise<HTMLElement> => {
    await go({ view: "lead", id });
    fireEvent.click(screen.getByRole("button", { name: /Diğer işlemler/u }));
    await settle();
    fireEvent.click(screen.getByRole("menuitem", { name: "Düzenle" }));
    await settle(500);
    return screen.getByRole("combobox", { name: /Sorumlu/u });
  };
  const empty = await field(fresh);
  fireEvent.click(empty);
  await settle(500);
  const offered = screen
    .getAllByRole("option")
    .map(({ textContent }) => textContent);
  expect(offered).toContain("Çalışan Usta");
  expect(offered).not.toContain("Ayrılan Usta");
  expect((await field(written)).textContent).toContain("Ayrılan Usta");
}, 60_000);

test("a receipt's line is written in its cells and its VAT is told at the end by rate", async () => {
  const { salon, go } = await openProgram();
  const cut = salon.service("Hücre kesimi", 100);
  const oil = salon.product("Hücre yağı", 110, { vat_rate: 1_000 });
  const id = salon.receipt("Ayşe", [cut], [oil]);
  await go({ view: "receipt", id });
  await write(cellOf("Hücre kesimi", "Fiyat"), "120");
  await write(cellOf("Hücre kesimi", "Adet"), "2");
  await write(cellOf("Hücre yağı", "İndirim"), "50");
  const { totals } = salon.call<{ totals: object }>("billing.receipt.detail", {
    receipt: id,
  });
  expect(totals).toMatchObject({
    payable: tl(295),
    vatRates: expect.arrayContaining([
      { rate: 2_000, amount: tl(40) },
      { rate: 1_000, amount: tl(5) },
    ]) as unknown,
  });
  expect(document.body.textContent).toContain("İçindeki KDV %20");
  expect(document.body.textContent).toContain("İçindeki KDV %10");
}, 60_000);

test("a person of an event file is typed in the table and kept when the row is left", async () => {
  const { salon, go } = await openProgram();
  const file = salon.add("leads.event", {
    client: salon.client("Hücre Gelini").id,
    event_kind: salon.firstItem("event-kind"),
    event_on: "2027-05-01",
    amount: tl(1000),
  });
  await go({ view: "event-file", id: file.id });
  const [add] = screen.getAllByRole("button", { name: "Kişi ekle" });
  fireEvent.click(add as HTMLElement);
  await settle();
  const field = document.activeElement as HTMLInputElement;
  fireEvent.change(field, { target: { value: "Gelinin annesi" } });
  fireEvent.keyDown(field, { key: "Enter" });
  await settle(150);
  act(() => (document.activeElement as HTMLElement | null)?.blur());
  await settle(300);
  await write(cellOf("Gelinin annesi", "Saat"), "10:30");
  expect(salon.get("leads.event", file.id)).toMatchObject({
    people: [{ name: "Gelinin annesi", time: "10:30", service: null }],
  });
}, 60_000);

test("a step before an event is typed in the rules' table", async () => {
  const { salon, go } = await openProgram();
  await go({ view: "packages", tab: "rules" });
  fireEvent.click(screen.getByRole("button", { name: "Adım ekle" }));
  await settle();
  const title = document.activeElement as HTMLInputElement;
  fireEvent.change(title, { target: { value: "Hücre adımı" } });
  fireEvent.keyDown(title, { key: "Tab" });
  await settle();
  const days = document.activeElement as HTMLInputElement;
  fireEvent.change(days, { target: { value: "21" } });
  fireEvent.keyDown(days, { key: "Enter" });
  act(() => (document.activeElement as HTMLElement | null)?.blur());
  await settle(300);
  const found = salon.call<Record<string, { value: unknown[] }>>(
    "core.settings.get",
    { keys: ["leads.eventSteps"] }
  );
  expect(found["leads.eventSteps"]?.value).toContainEqual({
    title: "Hücre adımı",
    days: 21,
  });
}, 60_000);

test("goods are taken in with their VAT asked once, at the end", async () => {
  const { salon, go } = await openProgram();
  const cream = salon.product("Hücre kremi", 250, {
    purchase_price: price(120),
  });
  await go({ view: "goods" });
  expect(document.body.textContent).not.toContain("Oran");
  fireEvent.click(screen.getByRole("combobox", { name: /ekle/u }));
  await settle(500);
  fireEvent.click(screen.getByRole("option", { name: /Hücre kremi/u }));
  await settle(300);
  await write(cellOf("Hücre kremi", "Adet"), "2");
  // One rate, its VAT worked out from the prices: the supplier's kuruş are typed over it.
  const vat = within(screen.getByRole<HTMLElement>("region", { name: "KDV" }));
  expect(vat.getAllByText(/40,00/u).length).toBeGreaterThan(0);
  const row = vat.getAllByRole("row")[1] as HTMLElement;
  await write(row.lastElementChild as HTMLElement, "40,02");
  expect(vat.getAllByText(/40,02/u).length).toBeGreaterThan(0);
  fireEvent.click(screen.getByRole("button", { name: "Stoğa al" }));
  await settle(500);
  const [goods] = salon.call<{ rows: Row[] }>("stock.receive.list", {}).rows;
  expect(goods).toMatchObject({ value: tl(240), lines: 1 });
  expect(
    salon.call("stock.receive.detail", { goods: goods?.id })
  ).toMatchObject({
    lines: [{ product: cream.id }],
    vatRates: [{ rate: 2_000, amount: 4_002 }],
  });
  expect(document.body.textContent).toContain("İçindeki KDV");
}, 60_000);

test("a card's form keeps its VAT rate closed and says the one it takes without it", async () => {
  const { go } = await openProgram();
  await go({ view: "products" });
  fireEvent.click(screen.getByRole("button", { name: "Yeni ürün" }));
  await settle(400);
  const form = within(screen.getByRole("dialog"));
  const more = form.getByText("Diğer bilgiler");
  fireEvent.click(more);
  await settle();
  expect(form.getByLabelText(/KDV oranı/u)).toHaveProperty("value", "");
  expect(form.getByText("Boş bırakılırsa %20, Firma ayarından.")).toBeTruthy();
}, 60_000);
