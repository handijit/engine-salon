import { everyRow } from "../../lib/react/every-row";
import { expect, it } from "vitest";

import { copier } from "../support/history";
import { DAY, openSalon, tl } from "../support/salon";
import type { Row } from "../support/salon";

/** The programs' `call`, answered by a test. */
const answer =
  (
    read: (channel: string, input: Readonly<Record<string, unknown>>) => unknown
  ) =>
  <T>(channel: string, input?: unknown): Promise<T> =>
    Promise.resolve(read(channel, input as Record<string, unknown>) as T);

/** A list, a sum or a paper past the most rows one answer brings: nothing is left out in silence. */
const MANY = 205;

it("reads a list to its end, and stops when a row went meanwhile", async () => {
  const all = Array.from({ length: 450 }, (_, index) => index);
  const asked: number[] = [];
  const page = await everyRow(
    answer((_, input) => {
      const { offset = 0, limit } = input as { offset?: number; limit: number };
      asked.push(offset);
      return { rows: all.slice(offset, offset + limit), total: all.length };
    }),
    "numbers"
  );
  expect(page).toEqual({ rows: all, total: 450 });
  expect(asked).toEqual([0, 200, 400]);
  await expect(
    everyRow(
      answer((_, input) => ({
        rows: "offset" in input ? [] : [1, 2],
        total: 3,
      })),
      "numbers"
    )
  ).resolves.toEqual({ rows: [1, 2], total: 2 });
});

it("reaches the first closed day, the first delivery and the last product", async () => {
  const salon = openSalon();
  const every = (channel: string) =>
    everyRow<Row>(
      answer((name, input) => salon.call(name, input)),
      channel
    );
  const goods = Array.from({ length: MANY }, (_, index) =>
    salon.product(`Ürün ${String(index).padStart(3, "0")}`, 10)
  );
  const [first, ...rest] = goods.map(
    ({ id }) =>
      salon.call<Row>("stock.receive", {
        lines: [{ product: id, quantity: 10_000 }],
      }).id
  );
  const received = (await every("stock.receive.list")).rows.map(({ id }) => id);
  expect(received).toHaveLength(rest.length + 1);
  expect(received).toContain(first);
  const products = await everyRow<Row>(
    answer((_, input) => salon.list("catalog.product", input)),
    "catalog.product:list",
    { filters: { active: true } }
  );
  expect(products.total).toBe(MANY);
  expect(products.rows.at(-1)).toMatchObject({ id: goods.at(-1)?.id });

  const { tills } = salon.call<{
    tills: { summary: { session: { id: string } } }[];
  }>("treasury.session.read");
  const sessionId = tills[0]?.summary.session.id as string;
  salon.call("treasury.session.close", { counts: [{ sessionId, counted: 0 }] });
  const { data } = salon.engine();
  const session = copier(data.db, "treasury_session", sessionId);
  for (let index = 0; index < MANY; index += 1)
    session({ opened_at: "2027-01-01T06:00:00.000Z" });
  const days = (await every("treasury.session.list")).rows;
  expect(days).toHaveLength(MANY + 1);
  expect(days.at(-1)?.id).toBe(sessionId);
});

it("sums a day of more payments than one answer brings", () => {
  const salon = openSalon();
  const cut = salon.service("Kesim", 100);
  salon.pay(salon.receipt("Veli", [cut]), 100);
  const { data } = salon.engine();
  const [{ id }] = data.db
    .prepare("SELECT id FROM treasury_movement WHERE kind = 'collection'")
    .all() as [{ id: string }];
  const payment = copier(data.db, "treasury_movement", id);
  data.transaction(() => {
    for (let index = 0; index < 1_004; index += 1)
      payment({ number: `V${String(index)}` });
  });
  expect(salon.call("dashboard.today")).toMatchObject({
    collected: tl(100_500),
  });
});

it("names everyone who has a birthday and prints every call", () => {
  const salon = openSalon();
  const born = `1990-${DAY.slice(5)}`;
  const clients = Array.from({ length: 60 }, (_, index) =>
    salon.client(`Kişi ${String(index)}`, { birth_date: born })
  );
  expect(
    salon.call<{ birthdays: Row[] }>("dashboard.today").birthdays
  ).toHaveLength(clients.length);

  salon.call("followups.add", {
    client: clients[0]?.id,
    dueOn: DAY,
    detail: "Sor",
  });
  const { data } = salon.engine();
  const [{ id }] = data.db
    .prepare("SELECT id FROM reminder_followup")
    .all() as [{ id: string }];
  const call = copier(data.db, "reminder_followup", id);
  data.transaction(() => {
    for (let index = 0; index < 505; index += 1)
      call({ detail: `Sor ${String(index)}.` });
  });
  const paper = salon.text(salon.print("call-list", "all").html);
  expect(paper.match(/Sor/g)).toHaveLength(506);
});
