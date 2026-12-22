// What the salon writes on the sample's records while it is loaded stays when the sample goes, whole
// with the records it stands on; nothing refuses "Örnek veriyi sil".
import { ALL_RECORDS } from "@handijitcom/engine-salon";
import { moduleTables } from "@handijitcom/engine-kit/sqlite";
import { auditSampleRemoval } from "@handijitcom/engine-kit/testing";
import {
  createSectorWriter,
  SALON_MIGRATION_CHAIN,
} from "@handijitcom/engine-salon/sqlite";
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

const ACTS: readonly (readonly [name: string, act: (salon: Salon) => void])[] =
  [
    [
      "a sale of a sample service to somebody at the door",
      (salon) => {
        const manicure = only(salon, "catalog.service", "Manikür");
        const write = createSectorWriter(salon.call);
        salon.pay(write.receipt("Kapıdan gelen", [[manicure]]), 350);
      },
    ],
    [
      "a sale to a sample client",
      (salon) => {
        const own = salon.service("Kendi hizmetim", 100);
        const derya = only(salon, "party.client", "Derya");
        salon.pay(salon.receipt(derya, [own]), 100);
      },
    ],
    ["a debt collected in cash", (salon) => collect(salon, "cash")],
    [
      "a debt collected by transfer",
      (salon) => collect(salon, "wire_transfer"),
    ],
    [
      "a deposit",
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
      (salon) => {
        const free = receipts(salon).find(
          ({ id }) =>
            salon.refusal("billing.invoice.draft", { receipt: id }) ===
            undefined
        );
        const draft = salon.detail(String(free?.id)).invoice as { id: string };
        const { version } = salon.get("billing.invoice", draft.id);
        salon.call("billing.invoice.issue", { invoice: draft.id, version });
      },
    ],
    [
      "a refund of a sample receipt",
      (salon) => {
        const sold = receipts(salon).find(
          ({ id }) =>
            salon.refusal("billing.refund", {
              receipt: id,
              lines: [
                { line: salon.detail(id).lines[0]?.id, quantity: 10_000 },
              ],
              reason: "İade",
            }) === undefined
        );
        expect(sold).toBeDefined();
      },
    ],
    [
      "a sample template's package, sold to the salon's own client",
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
      "an hour given to the salon's own client",
      (salon) => {
        salon.call("calendar.appointment.book", {
          client: salon.client("Kendi Müşterim").id,
          items: [{ service: only(salon, "catalog.service", "Manikür").id }],
          startsAt: "2027-01-08T15:00",
          override: "Deneme",
        });
      },
    ],
    [
      "a session of a sample package used",
      (salon) => {
        const held = only(salon, "packages.package");
        salon.call("packages.extend", {
          package: held.id,
          until: "2028-01-05",
          reason: "Uzatma",
        });
      },
    ],
    [
      "a card written for a sample client",
      (salon) => {
        const last = only(salon, "cards.card");
        salon.call("cards.card.write", {
          client: last["client"],
          template: last["template"],
          appointment: null,
          answers: { bekleme: 300_000 },
          materials: [],
        });
      },
    ],
    [
      "a photo kept with a sample client",
      (salon) => {
        const { attachments } = salon.engine().services;
        const hash = "a".repeat(64);
        attachments.putFile({
          hash,
          storedName: `${hash}.jpg`,
          size: 1,
          mime: "image/jpeg",
          extension: "jpg",
          kind: "image",
          width: 1,
          height: 1,
          thumbnail: null,
        });
        attachments.createDocument({
          entity: {
            type: "salon.client",
            id: only(salon, "party.client", "Derya").id,
          },
          category: "photo",
          file: { hash, fileName: "once.jpg" },
        });
      },
    ],
    [
      "goods received of a sample product",
      (salon) => {
        const product = only(salon, "catalog.product").id;
        salon.call("stock.receive", { lines: [{ product, quantity: 10_000 }] });
      },
    ],
    [
      "a talk with a sample lead",
      (salon) => {
        salon.add("leads.consultation", {
          lead: only(salon, "leads.lead", "Merve").id,
          consulted_on: TODAY,
          result: "thinking",
          return_on: "2026-12-29",
        });
      },
    ],
    [
      "the nights and the rent they charge",
      (salon) => {
        salon.days(14);
        salon.call("shell.day.start");
        pay(salon, "Serkan", "personnel.rent.receive");
      },
    ],
    [
      "the month's commission approved and paid",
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

/** Opens every record that is left, with what its page reads. */
const openAll = (salon: Salon): void => {
  for (const { channel = "" } of ALL_RECORDS)
    for (const { id } of salon.list(channel, { limit: 100 }).rows)
      salon.get(channel, id);
  const each = (record: string, read: (id: string) => void): void => {
    for (const { id } of salon.list(record, { limit: 100 }).rows) read(id);
  };
  each("party.client", (client) => {
    salon.call("party.client.summary", { client });
    salon.call("party.account.state", { client });
    salon.call("party.account.statement", { client });
    salon.call("calendar.visits", { client });
    salon.call("documents.ofClient", { client });
  });
  each("billing.receipt", (id) => {
    expect(salon.detail(id).lines).not.toEqual([]);
  });
  each("packages.package", (id) => {
    salon.call("packages.detail", { package: id });
  });
  each("calendar.appointment", (appointment) => {
    salon.call("calendar.appointment.detail", { appointment });
  });
  salon.call("dashboard.today");
  salon.call("shell.day.start");
};

const paymentsOf = (salon: Salon) =>
  Object.fromEntries(
    receipts(salon).map(({ id }) => {
      const { payments, tips, totals } = salon.detail(id);
      return [id, { payments, tips, totals }];
    })
  );

it.each(ACTS)("goes, and leaves the salon its own: %s", (_, act) => {
  const salon = openSalon({ sector: { sample: SAMPLE } });
  salon.call("sample.load");
  const sample = rowsOf(salon);
  act(salon);
  const own = [...rowsOf(salon)].filter((row) => !sample.has(row));
  expect(own).not.toEqual([]);
  const paid = paymentsOf(salon);
  expect(
    auditSampleRemoval({
      data: salon.engine().data,
      registry: moduleTables(SALON_MIGRATION_CHAIN),
      clear: () => salon.call("sample.clear"),
      // Who stays keeps their card: what else they bought was the sample's.
      holders: ["salon_client", "salon_package_template", "salon_service"],
    })
  ).toEqual([]);
  const left = rowsOf(salon);
  expect(own.filter((row) => !left.has(row))).toEqual([]);
  const { db } = salon.engine().data;
  expect(db.prepare("PRAGMA foreign_key_check").all()).toEqual([]);
  expect(db.prepare("SELECT 1 FROM data_sample").all()).toEqual([]);
  // Only what was built on is left, and every page of it opens.
  expect(salon.list("party.client").total).toBeLessThan(6);
  openAll(salon);
  // A receipt that stays was paid as it was.
  expect(paid).toMatchObject(paymentsOf(salon));
  // The accounts say what their movements say.
  expect(
    db
      .prepare(
        `SELECT a.id FROM treasury_account a LEFT JOIN treasury_balance b ON b.account_id = a.id
         WHERE COALESCE(b.balance, 0) <> (SELECT COALESCE(SUM(m.amount), 0)
           FROM treasury_movement m WHERE m.account_id = a.id)`
      )
      .all()
  ).toEqual([]);
});
