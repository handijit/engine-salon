// What the salon writes on the sample's records while it is loaded: "Örnek veriyi sil" either is
// refused and touches nothing, or leaves every row of the salon's own.
import { createSectorWriter } from "@handijitcom/engine-salon/sqlite";
import { expect, it } from "vitest";

import { SAMPLE } from "../../host/sample";
import { openSalon } from "../support/salon";
import type { Row, Salon } from "../support/salon";

const TODAY = "2026-12-22";
const only = (salon: Salon, channel: string, search = ""): Row =>
  salon.list(channel, { search }).rows[0] as Row;
const receipts = (salon: Salon): readonly Row[] =>
  salon.list("billing.receipt", { limit: 100 }).rows;
const pay = (salon: Salon, name: string, channel: string, more = {}): void => {
  salon.call(channel, {
    staff: only(salon, "staff.employee", name).id,
    date: TODAY,
    amount: 10_000,
    method: "cash",
    ...more,
  });
};
const collect = (salon: Salon, method: string): void => {
  const owed = receipts(salon).find((row) => Number(row["open_debt"]) > 0);
  salon.call("billing.collect", {
    client: owed?.["client"],
    amount: 10_000,
    method,
  });
};
const computeMonth = (salon: Salon): Row => {
  salon.call("commission.period.compute", {
    startsOn: "2026-12-01",
    endsOn: "2026-12-31",
  });
  return salon.call<{ period: Row }>("commission.month", { month: "2026-12" })
    .period;
};

/** Each with what the clearing answers: refused, or done with the salon's own left. */
const ACTS: readonly (readonly [
  name: string,
  answer: "CONFLICT" | undefined,
  act: (salon: Salon) => void,
])[] = [
  [
    "a sale of a sample service to somebody at the door",
    undefined,
    (salon) => {
      const manicure = only(salon, "catalog.service", "Manikür");
      const write = createSectorWriter(salon.call);
      salon.pay(write.receipt("Kapıdan gelen", [[manicure]]), 350);
    },
  ],
  [
    "a sale to a sample client",
    "CONFLICT",
    (salon) => {
      const own = salon.service("Kendi hizmetim", 100);
      const derya = only(salon, "party.client", "Derya");
      salon.pay(salon.receipt(derya, [own]), 100);
    },
  ],
  ["a debt collected in cash", "CONFLICT", (salon) => collect(salon, "cash")],
  [
    "a debt collected by transfer",
    "CONFLICT",
    (salon) => collect(salon, "wire_transfer"),
  ],
  [
    "a deposit",
    "CONFLICT",
    (salon) => {
      salon.call("billing.deposit.take", {
        client: only(salon, "party.client", "Derya").id,
        amount: 10_000,
        method: "cash",
      });
    },
  ],
  [
    "an invoice of a sample receipt",
    "CONFLICT",
    (salon) => {
      const free = receipts(salon).find(
        ({ id }) =>
          salon.refusal("billing.invoice.draft", { receipt: id }) === undefined
      );
      const draft = salon.detail(String(free?.id)).invoice as { id: string };
      const { version } = salon.get("billing.invoice", draft.id);
      salon.call("billing.invoice.issue", { invoice: draft.id, version });
    },
  ],
  [
    "a refund of a sample receipt",
    "CONFLICT",
    (salon) => {
      const sold = receipts(salon).find(
        ({ id }) =>
          salon.refusal("billing.refund", {
            receipt: id,
            lines: [{ line: salon.detail(id).lines[0]?.id, quantity: 10_000 }],
            reason: "İade",
          }) === undefined
      );
      expect(sold).toBeDefined();
    },
  ],
  [
    "a sample template's package, sold to the salon's own client",
    "CONFLICT",
    (salon) => {
      const { receipt } = salon.call<{ receipt: string }>("packages.sell", {
        client: salon.client("Kendi Müşterim").id,
        template: only(salon, "catalog.package-template").id,
      });
      salon.pay(receipt, 100, { dueOn: "2027-01-10" });
    },
  ],
  [
    "a sample package frozen",
    "CONFLICT",
    (salon) => {
      salon.call("packages.freeze", {
        package: only(salon, "packages.package").id,
        from: TODAY,
        until: "2027-01-05",
        reason: "Tatil",
      });
    },
  ],
  [
    "the month's commission approved and paid",
    "CONFLICT",
    (salon) => {
      const { id, version } = computeMonth(salon);
      salon.call("commission.period.approve", { id, version });
      pay(salon, "Elif", "personnel.payment.record", {
        kind: "salary_payment",
      });
    },
  ],
  [
    "the chair's rent received",
    "CONFLICT",
    (salon) => pay(salon, "Serkan", "personnel.rent.receive"),
  ],
];

/** Every row of the file by its table; a search index has tables of its own. */
const rowsOf = (salon: Salon): ReadonlySet<string> => {
  const { db } = salon.engine().data;
  const tables = db
    .prepare(
      `SELECT m.name AS name FROM sqlite_master m WHERE m.type = 'table'
        AND m.name NOT LIKE '%fts%' AND EXISTS (SELECT 1 FROM pragma_table_info(m.name) WHERE name = 'id')`
    )
    .all() as { name: string }[];
  return new Set(
    tables.flatMap(({ name }) =>
      (db.prepare(`SELECT id FROM "${name}"`).all() as { id: string }[]).map(
        ({ id }) => `${name}/${id}`
      )
    )
  );
};

it.each(ACTS)("loses nothing of the salon's own: %s", (_, answer, act) => {
  const salon = openSalon({ sector: { sample: SAMPLE } });
  salon.call("sample.load");
  const sample = rowsOf(salon);
  act(salon);
  const all = rowsOf(salon);
  const own = [...all].filter((row) => !sample.has(row));
  expect(own).not.toEqual([]);
  expect(salon.refusal("sample.clear", {})).toBe(answer);
  const left = rowsOf(salon);
  const kept = answer === undefined ? own : [...all];
  expect(kept.filter((row) => !left.has(row))).toEqual([]);
});
