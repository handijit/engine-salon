import { createStore } from "@handijitcom/data/sqlite";
import { TREASURY_TABLES } from "@handijitcom/domain-treasury/sqlite";
import { expect, it } from "vitest";

import { openSalon, tl } from "../support/salon";
import type { Row } from "../support/salon";

/** What the till, the debts and the receipts say. */
const seen = (
  salon: ReturnType<typeof openSalon>,
  client: Row,
  id: string
) => ({
  account: salon.account(client).balance,
  receipt: salon.detail(id).totals,
  lines: salon.detail(id).lines.length,
  money: salon
    .engine()
    .data.db.prepare(
      "SELECT id, amount, reversed_by, deleted_at FROM treasury_movement ORDER BY id"
    )
    .all(),
  days: salon
    .engine()
    .data.db.prepare(
      "SELECT id, status, version, deleted_at FROM treasury_session ORDER BY id"
    )
    .all(),
});

it("keeps a closed day as it was counted: neither an undo nor a write changes it", () => {
  const salon = openSalon();
  const veli = salon.client("Veli Can");
  const cut = salon.service("Saç kesimi", 400);
  const other = salon.service("Fön", 100);
  // Each of these steps is on the undo stack when the day is closed.
  const id = salon.receipt(veli, [cut], [other]);
  salon.pay(id, 300);
  const { tills } = salon.call<{
    tills: { summary: { session: { id: string } } }[];
  }>("treasury.session.read");
  const session = tills[0]!.summary.session.id;
  salon.call("treasury.session.close", {
    counts: [{ sessionId: session, counted: tl(300) }],
  });
  const before = seen(salon, veli, id);

  const { data, undo } = salon.engine();
  expect(undo.peek()?.label).toBe("Fişe eklendi");
  expect(() => undo.undo()).toThrow();
  expect(undo.steps()).toEqual([]);
  expect(seen(salon, veli, id)).toEqual(before);

  // The till's money is a ledger; the closing has the lock, for a write no operation makes today.
  const refusals = { movement: /is a ledger/u, session: /kasası kapandı/u };
  for (const name of ["movement", "session"] as const) {
    const store = createStore(data, TREASURY_TABLES[name]);
    const [row] = store.list();
    expect(() =>
      store.remove(row!["id"] as string, row!["version"] as number)
    ).toThrow(refusals[name]);
  }
  expect(seen(salon, veli, id)).toEqual(before);
  // An open day's movement has no lock.
  salon.days(1);
  salon.call("billing.collect", {
    client: veli.id,
    amount: tl(50),
    method: "cash",
  });
  expect(salon.account(veli).balance).toBe(tl(150));
});
