import { addDays, addMonths } from "@handijitcom/date";
import { newId } from "@handijitcom/data";
import { initialValues } from "@handijitcom/report";
import type { OpenedReport } from "@handijitcom/report";
import { expect, it } from "vitest";

import {
  copier,
  recordSale,
  writeHistory,
  writeSales,
} from "../support/history";
import { DAY, openSalon, tl } from "../support/salon";

/**
 * S16: ten years of a busy salon in one file. Written once in minutes, so it runs only when asked:
 * `VOLUME=1 npx vitest run __tests__/scenarios/volume.test.ts`. `VOLUME_ONLY=prim` measures only
 * what has that in its name.
 */
const CLIENTS = 30_000;
const VISITS = 10;
const LINES = 500_000;
/** Packages sold by instalments and not paid up yet, one to each of these clients. */
const PLANS = 20_000;
const ONLY = process.env["VOLUME_ONLY"] ?? "";

it.runIf(process.env["VOLUME"] === "1")(
  "S16: 30.000 clients, 300.000 appointments and 500.000 receipt lines and 20.000 packages by instalments answer at once",
  { timeout: 1_800_000 },
  () => {
    const salon = openSalon();
    const staff = ["Elif", "Murat", "Zeynep", "Can"].map((name) =>
      salon.employee(name)
    );
    const cut = salon.service("Kesim", 500);
    const first = salon.client("Derya Kaya");
    const { id: appointment } = salon.call<{ id: string }>(
      "calendar.appointment.book",
      {
        client: first.id,
        items: [{ service: cut.id, staff: staff[0]?.id }],
        startsAt: `${DAY}T13:00`,
      }
    );
    for (const transition of ["start", "complete"])
      salon.call("calendar.appointment.transition", {
        appointment,
        transition,
      });
    const receipt = salon.receipt(
      first,
      ...Array.from({ length: 5 }, () => [cut] as const)
    );
    salon.pay(receipt, 2500);
    // Of four, five and six instalments: none paid yet, one, one and a half, all but the last.
    const sales = [4, 5, 6].flatMap((count) =>
      [0, 1, 1.5, count - 1].map((paid) => {
        const { id } = salon.client(
          `Taksitli ${String(count)}-${String(paid)}`
        );
        return recordSale(salon.engine(), id, () => {
          const sold = salon.call<{ receipt: string }>("packages.sell", {
            client: id,
            name: `${String(count)} taksitli paket`,
            lines: [{ service: cut.id, sessions: 10 }],
            amount: tl(2000 + count * 1000),
            expiresOn: null,
            plan: {
              downPayment: tl(2000),
              count,
              firstDue: addDays(DAY, 30),
            },
          });
          salon.pay(sold.receipt, 2000);
          if (paid > 0)
            salon.call("billing.collect", {
              client: id,
              amount: tl(paid * 1000),
              method: "cash",
            });
        });
      })
    );
    const clients = writeHistory(salon.engine(), {
      client: first.id,
      appointment,
      count: CLIENTS,
      status: "invoiced",
      dayOf: (daysAgo) => addDays(DAY, -daysAgo),
      daysOf: (index) =>
        Array.from({ length: VISITS }, (_, nth) => (index % 365) + nth * 365),
    });

    const { data } = salon.engine();
    const { db } = data;
    const [{ document }] = db
      .prepare("SELECT document_id AS document FROM salon_receipt WHERE id = ?")
      .all(receipt) as [{ document: string }];
    const receipts = copier(db, "salon_receipt", receipt);
    const documents = copier(db, "commercialdocument_document", document);
    const lines = (
      db
        .prepare(
          "SELECT id, document_line_id AS document FROM salon_receipt_line WHERE receipt_id = ?"
        )
        .all(receipt) as { id: string; document: string }[]
    ).map((line) => ({
      own: copier(db, "salon_receipt_line", line.id),
      paper: copier(db, "commercialdocument_line", line.document),
    }));
    data.transaction(() => {
      for (let index = 0; index < LINES / lines.length; index += 1) {
        const day = addDays(DAY, -(index % 1_500) - 1);
        const paper = documents({
          number: `V${String(index)}`,
          number_key: `v${String(index)}`,
          date: day,
        });
        const id = receipts({
          document_id: paper,
          client_id: clients[index % clients.length],
        });
        for (const line of lines)
          line.own({
            receipt_id: id,
            document_line_id: line.paper({ id: newId(), document_id: paper }),
          });
      }
    });

    const buyers = clients.slice(0, PLANS);
    writeSales(salon.engine(), {
      sales,
      clients: buyers,
      daysAgo: (index) => (index * 7) % 180,
    });
    const [plans] = salon.read<{ open: number; late: number; partly: number }>(
      `SELECT COUNT(*) AS open, SUM(late > 0) AS late, SUM(late > 0 AND late < open) AS partly
       FROM (SELECT SUM(MAX(0, MIN(p.amount, o.open_amount - p.after))) AS open,
           SUM(CASE WHEN p.due_on < '${DAY}'
             THEN MAX(0, MIN(p.amount, o.open_amount - p.after)) ELSE 0 END) AS late
         FROM party_due_part p JOIN party_open_item o ON o.movement_id = p.movement_id
         GROUP BY p.movement_id)`
    );

    if (process.env["VOLUME_COPY"] !== undefined)
      db.prepare("VACUUM INTO ?").run(process.env["VOLUME_COPY"]);

    const counts = salon.read<{
      clients: number;
      visits: number;
      lines: number;
    }>(
      `SELECT (SELECT COUNT(*) FROM salon_client) AS clients,
         (SELECT COUNT(*) FROM salon_appointment) AS visits,
         (SELECT COUNT(*) FROM salon_receipt_line) AS lines`
    );
    const times: Record<string, number> = {};
    /** The middle of five: the first one fills the cache a program in use has. */
    const measure = (name: string, limit: number, ask: () => unknown): void => {
      if (!name.includes(ONLY)) return;
      const began = performance.now();
      ask();
      const cold = Math.round(performance.now() - began);
      const taken = Array.from({ length: cold > 5_000 ? 1 : 5 }, () => {
        const start = performance.now();
        ask();
        return performance.now() - start;
      }).sort((a, b) => a - b);
      times[name] = Math.round(taken[Math.floor(taken.length / 2)] as number);
      process.stderr.write(
        `${name}: ${String(times[name])} ms (first ${String(cold)})\n`
      );
      expect.soft(times[name], name).toBeLessThanOrEqual(limit);
    };
    measure("client search", 150, () =>
      salon.call("shell.search", { text: "geçmiş 12345" })
    );
    measure("client list search", 150, () =>
      salon.list("party.client", { search: "geçmiş 2", limit: 50 })
    );
    measure("client by telephone", 150, () =>
      salon.list("party.client", { search: "1012345", limit: 50 })
    );
    measure("calendar day", 300, () =>
      salon.call("calendar.day", { from: DAY, to: DAY, axis: "staff" })
    );
    measure("slots", 500, () =>
      salon.call("calendar.slots.suggest", {
        items: [{ service: cut.id }],
        client: clients[0],
        from: addDays(DAY, 1),
      })
    );
    measure("today", 300, () => salon.call("dashboard.today"));
    measure("client page", 300, () =>
      salon.call("party.client.summary", { client: clients[0] })
    );
    const buyer = buyers[6] as string;
    measure("client page, by instalments", 300, () =>
      salon.call("party.client.summary", { client: buyer })
    );
    measure("debtors", 300, () => salon.call("party.account.debtors", {}));
    measure("debtors, late", 300, () =>
      salon.call("party.account.debtors", { overdue: true })
    );
    measure("debtors search", 150, () =>
      salon.call("party.account.debtors", { search: "geçmiş 123" })
    );
    measure("debtors search, late", 150, () =>
      salon.call("party.account.debtors", {
        search: "geçmiş 123",
        overdue: true,
      })
    );
    measure("instalments", 300, () =>
      salon.call("packages.installments.due", {})
    );
    measure("instalments search", 300, () =>
      salon.call("packages.installments.due", { search: "geçmiş 123" })
    );
    measure("receipts", 300, () => salon.list("billing.receipt"));
    measure("receipts, late", 300, () =>
      salon.list("billing.receipt", { filters: { status: ["overdue"] } })
    );
    measure("collect of an instalment", 300, () =>
      salon.call("billing.collect", {
        client: buyer,
        amount: tl(10),
        method: "cash",
      })
    );
    // Every fifth sold line had its card written again the day after.
    salon.engine().data.db.exec(`
      INSERT INTO salon_cost_change (id, version, created_at, updated_at, receipt_line_id, changed_on, amount)
        SELECT l.id, 1, l.created_at, l.created_at, l.id, date(d.date, '+1 day'), 500
        FROM salon_receipt_line l JOIN salon_receipt r ON r.id = l.receipt_id
        JOIN commercialdocument_document d ON d.id = r.document_id WHERE l.rowid % 5 = 0`);
    const reports = salon
      .call<{ reports: { id: string }[] }[]>("dashboard.report.list")
      .flatMap((group) => group.reports);
    for (const { id } of reports) {
      // As its screen opens it: the first page of its own filters.
      const { definition } = salon.call<OpenedReport>("dashboard.report.get", {
        id,
      });
      const filters = initialValues(definition, DAY);
      measure(`report ${id}`, 1_000, () =>
        salon.call("dashboard.report.page", { id, request: { filters } })
      );
    }
    // Every sold line was done by one of the four; the year before was approved month by month.
    const rule = salon.add("commission.rule", {
      name: "Hizmet primi",
      applies_to: "service",
      method: "percent",
      rate: 1_000,
    });
    const people = staff
      .map(({ id }, index) => `WHEN ${String(index)} THEN '${id}'`)
      .join(" ");
    salon.engine().data.db.exec(`
      INSERT INTO salon_commission_split (id, version, created_at, updated_at, receipt_line_id, staff_id, share_pct, base_amount)
        SELECT l.id, 1, l.created_at, l.created_at, l.id, CASE l.rowid % 4 ${people} END, 10000, n.payable_amount
        FROM salon_receipt_line l JOIN commercialdocument_line n ON n.id = l.document_line_id
        WHERE NOT EXISTS (SELECT 1 FROM salon_commission_split p WHERE p.receipt_line_id = l.id)`);
    const months = Array.from({ length: 13 }, (_, index) =>
      addMonths(`${DAY.slice(0, 7)}-01`, index - 13).slice(0, 7)
    );
    const last = months.pop() as string;
    const seen = (month: string) =>
      salon.call<{
        startsOn: string;
        endsOn: string;
        entries: { staffId: string; payableAmount: number }[];
      }>("commission.period.preview", { month });
    const approving = performance.now();
    for (const month of months) {
      const { startsOn, endsOn, entries } = seen(month);
      expect(entries).toHaveLength(4);
      salon.call("commission.period.approve", {
        startsOn,
        endsOn,
        shown: entries.map(({ staffId, payableAmount }) => ({
          staffId,
          amount: payableAmount,
        })),
      });
    }
    times["twelve months approved"] = Math.round(performance.now() - approving);
    expect
      .soft(times["twelve months approved"], "twelve months approved")
      .toBeLessThanOrEqual(60_000);
    measure("month's prim", 300, () => seen(last));
    measure("month's prim, approved", 300, () => seen(months.at(-1) as string));
    salon.change("commission.rule", salon.get("commission.rule", rule.id), {
      basis: "collected",
    });
    measure("month's prim, as it is collected", 300, () => seen(last));
    if (ONLY !== "") return;
    const start = performance.now();
    salon.call("followups.scan");
    times["followups.scan"] = Math.round(performance.now() - start);
    expect.soft(times["followups.scan"], "scan").toBeLessThanOrEqual(30_000);

    // The first opening after a version before 1.1.2, whose debts had one day: the next instalment's.
    const reopen = (): number => {
      const began = performance.now();
      salon.restart();
      return Math.round(performance.now() - began);
    };
    times["opening"] = reopen();
    salon.engine().data.db.exec(`
      UPDATE party_item_due SET due_on = (SELECT MIN(p.due_on) FROM party_due_part p
          JOIN party_open_item o ON o.movement_id = p.movement_id
          WHERE p.movement_id = party_item_due.movement_id AND o.open_amount > p.after)
        WHERE parts IS NOT NULL;
      UPDATE party_item_due SET parts = NULL WHERE parts IS NOT NULL;
      DELETE FROM salon_setting WHERE key = 'packages.instalmentsWritten'`);
    times["opening, instalments written"] = reopen();
    expect
      .soft(times["opening, instalments written"], "first opening")
      .toBeLessThanOrEqual(15_000);
    const [written] = salon.read<{ count: number }>(
      "SELECT COUNT(*) AS count FROM party_item_due WHERE parts IS NOT NULL"
    );
    expect(written?.count).toBe(PLANS + sales.length);
    process.stderr.write(`${JSON.stringify({ ...counts[0], plans, times })}\n`);
  }
);
