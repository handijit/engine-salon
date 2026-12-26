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
/** The days the receipts were written on. */
const DAYS = 1_500;
/** Packages sold by instalments and not paid up yet, one to each of these clients. */
const PLANS = 20_000;
/** Receipts an invoice was made of. */
const INVOICES = 60_000;
/** Sales partly on account over the years, one to each of these clients; half were paid up later. */
const CREDITS = 10_000;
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
    // What few rows have: a person and a group of services with one line each.
    const seldom = salon.employee("Nadir");
    const [group] = salon.read<{ id: string; code: string }>(
      `SELECT i.id AS id, i.code AS code FROM salon_value_item i
       JOIN salon_value_list l ON l.id = i.list_id
       WHERE l.code = 'service_group' ORDER BY i.sort_order DESC, i.id LIMIT 1`
    );
    const rare = salon.service("Nadir hizmet", 700, {
      service_group: group?.id,
    });
    salon.pay(salon.receipt(first, [rare, { performer: seldom.id }]), 700);
    // One paid by card, with a tip on it.
    const carded = salon.receipt(first, [cut]);
    salon.call("billing.receipt.pay", {
      receipt: carded,
      payments: [{ method: "card", amount: tl(500) }],
      tips: [{ staff: staff[0]?.id, amount: tl(20), method: "card" }],
    });
    const invoice = salon.call<{ id: string; version: number }>(
      "billing.invoice.draft",
      { receipt: carded }
    );
    salon.call("billing.invoice.issue", {
      invoice: invoice.id,
      version: invoice.version,
    });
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
    const credits = [true, false].map((isPaidUp) => {
      const buyer = salon.client(isPaidUp ? "Ödeyen" : "Borçlu");
      return recordSale(salon.engine(), buyer.id, () => {
        const sold = salon.receipt(buyer, [cut], [cut]);
        salon.pay(sold, 400);
        if (isPaidUp)
          salon.call("billing.collect", {
            client: buyer.id,
            amount: tl(600),
            method: "cash",
          });
      });
    });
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
    const idOf = (sql: string, id: string): string =>
      (db.prepare(sql).get(id) as { id: string }).id;
    const moneyOf = (id: string) =>
      copier(
        db,
        "treasury_movement",
        idOf("SELECT id FROM treasury_movement WHERE source_id = ?", id)
      );
    const [cash, card] = [moneyOf(receipt), moneyOf(carded)];
    const tip = copier(
      db,
      "salon_tip",
      idOf("SELECT id FROM salon_tip WHERE receipt_id = ?", carded)
    );
    const invoices = copier(db, "commercialdocument_document", invoice.id);
    const invoiceLines = copier(
      db,
      "commercialdocument_line",
      idOf(
        "SELECT id FROM commercialdocument_line WHERE document_id = ?",
        invoice.id
      )
    );
    /** One in fifty is a draft, and one in ten has no e-document yet. */
    const invoiced = (index: number, day: string, at: string): string => {
      const isDraft = index % 50 === 0;
      const id = invoices({
        number: isDraft ? null : `FT${String(index)}`,
        status: isDraft ? "draft" : "final",
        finalized_at: isDraft ? null : at,
        date: day,
        party_name: `Alıcı ${String((index * 7919) % INVOICES)}`,
        payable_amount: tl(100 + (index % 5_000)),
        edocument_number:
          index % 10 === 0 ? null : `ABC2026${String(index).padStart(9, "0")}`,
      });
      invoiceLines({ document_id: id });
      return id;
    };
    data.transaction(() => {
      for (let index = 0; index < LINES / lines.length; index += 1) {
        const day = addDays(DAY, -(index % DAYS) - 1);
        const at = `${day}T09:00:00.000Z`;
        const paper = documents({
          number: `V${String(index)}`,
          number_key: `v${String(index)}`,
          date: day,
          finalized_at: at,
        });
        const id = receipts({
          document_id: paper,
          client_id: clients[index % clients.length],
          invoice_document_id:
            index < INVOICES ? invoiced(index, day, at) : null,
        });
        const movement = (index % 2 === 0 ? cash : card)({
          number: `V${String(index)}`,
          amount: tl(2500),
          amount_base: tl(2500),
          date: day,
          created_at: at,
          document_ref: `V${String(index)}`,
          source_id: id,
        });
        if (index % 6 === 1)
          tip({
            receipt_id: id,
            treasury_movement_id: movement,
            created_at: at,
          });
        for (const line of lines)
          line.own({
            receipt_id: id,
            document_line_id: line.paper({ id: newId(), document_id: paper }),
          });
      }
    });

    // The till's only day has been open since the first of them.
    db.exec(`UPDATE treasury_session SET opening_date = '${addDays(DAY, -DAYS)}',
      opened_at = '${addDays(DAY, -DAYS)}T06:00:00.000Z'`);

    const buyers = clients.slice(0, PLANS);
    writeSales(salon.engine(), {
      sales,
      clients: buyers,
      daysAgo: (index) => (index * 7) % 180,
    });
    writeSales(salon.engine(), {
      sales: credits,
      clients: clients.slice(PLANS, PLANS + CREDITS),
      daysAgo: (index) => (index * 7) % DAYS,
    });
    db.exec(`UPDATE treasury_balance SET (balance, balance_base) =
      (SELECT SUM(m.amount), SUM(m.amount_base) FROM treasury_movement m
        WHERE m.account_id = treasury_balance.account_id)`);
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
    // Every filter and every heading of the invoices' list.
    const invoiceList = (name: string, query: Record<string, unknown>): void =>
      measure(`invoices${name}`, 300, () =>
        salon.list("billing.invoice", { limit: 50, ...query })
      );
    invoiceList("", {});
    invoiceList(" by a name", { search: "alıcı 123" });
    for (const [filter, value] of [
      ["date", { from: addDays(DAY, -30), to: DAY }],
      ["status", ["draft"]],
      ["status", ["final"]],
      ["status", ["cancelled"]],
      ["type", ["sales_invoice"]],
      ["type", ["sales_return"]],
      ["no-e-document", true],
      ["no-e-document", false],
    ] as const)
      invoiceList(`, ${filter} ${JSON.stringify(value)}`, {
        filters: { [filter]: value },
      });
    for (const field of ["number", "date", "party_name", "payable"])
      for (const direction of ["asc", "desc"])
        invoiceList(` by ${field} ${direction}`, {
          sort: { field, direction },
        });
    measure("collect of an instalment", 300, () =>
      salon.call("billing.collect", {
        client: buyer,
        amount: tl(10),
        method: "cash",
      })
    );
    // Every sold line was done by one of the four.
    const people = staff
      .map(({ id }, index) => `WHEN ${String(index)} THEN '${id}'`)
      .join(" ");
    salon.engine().data.db.exec(`
      INSERT INTO salon_commission_split (id, version, created_at, updated_at, receipt_line_id, staff_id, share_pct, base_amount)
        SELECT l.id, 1, l.created_at, l.created_at, l.id, CASE l.rowid % 4 ${people} END, 10000, n.payable_amount
        FROM salon_receipt_line l JOIN commercialdocument_line n ON n.id = l.document_line_id
        WHERE NOT EXISTS (SELECT 1 FROM salon_commission_split p WHERE p.receipt_line_id = l.id)`);
    // Every fifth sold line had its card written again the day after.
    salon.engine().data.db.exec(`
      INSERT INTO salon_cost_change (id, version, created_at, updated_at, receipt_line_id, changed_on, amount)
        SELECT l.id, 1, l.created_at, l.created_at, l.id, date(d.date, '+1 day'), 500
        FROM salon_receipt_line l JOIN salon_receipt r ON r.id = l.receipt_id
        JOIN commercialdocument_document d ON d.id = r.document_id WHERE l.rowid % 5 = 0`);
    const reports = salon
      .call<{ reports: { id: string }[] }[]>("dashboard.report.list")
      .flatMap((group) => group.reports);
    /**
     * Every report as its screen opens it, then its rows one by one; then the few rows a filter
     * leaves of all the days.
     */
    const measureReports = (state: string): void => {
      const everyDay = { from: addDays(DAY, -2 * DAYS), to: DAY };
      for (const { id } of reports) {
        const { definition } = salon.call<OpenedReport>(
          "dashboard.report.get",
          { id }
        );
        const own = initialValues(definition, DAY);
        const days = Object.fromEntries(
          (definition.filters ?? [])
            .filter(({ type }) => type === "dateRange")
            .map(({ key }) => [key, everyDay])
        );
        const page = (what: string, request: Record<string, unknown>): void =>
          measure(`report ${id}${what}, ${state}`, 1_000, () =>
            salon.call("dashboard.report.page", { id, request })
          );
        page("", { filters: own });
        if (Object.keys(days).length > 0)
          measure(`report ${id}, every day, ${state}`, 3_000, () =>
            salon.call("dashboard.report.page", {
              id,
              request: { filters: { ...own, ...days }, grouping: null },
            })
          );
        page(", rows", { filters: own, grouping: null });
        const few: Readonly<Record<string, unknown>> = {
          staff: seldom.id,
          service_group: group?.code,
        };
        for (const { key, type } of definition.filters ?? []) {
          const value = type === "search" ? "Taksitli 4-0" : few[key];
          if (value !== undefined)
            page(`, few by ${key}`, {
              filters: { ...own, ...days, [key]: value },
              grouping: null,
            });
        }
      }
    };
    type Till = {
      summary: { session: { id: string }; expected: number };
      comparisons: { label: string; expected: number }[];
    };
    const till = (): Till =>
      salon.call<{ tills: Till[]; blockers: unknown[] }>(
        "treasury.session.read"
      ).tills[0] as Till;
    const close = (): unknown => {
      const { summary, comparisons } = till();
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
    const measureDayEnd = (state: string, limit: number): void => {
      measure(`day end, ${state}`, 300, till);
      measure(`tip pool, ${state}`, 300, () =>
        salon.call("billing.tips.pool", {})
      );
      measureReports(state);
      const began = performance.now();
      close();
      const name = `day end closed, ${state}`;
      times[name] = Math.round(performance.now() - began);
      process.stderr.write(`${name}: ${String(times[name])} ms\n`);
      expect.soft(times[name], name).toBeLessThanOrEqual(limit);
    };
    // The day's own visit is paid, so that nothing holds the close.
    db.prepare(
      "UPDATE salon_appointment SET status = 'invoiced' WHERE id = ?"
    ).run(appointment);
    // A salon that has never closed a day, then the same one with every day closed in its evening.
    // The first close of years happens once: its time is printed and has no limit.
    measureDayEnd("never closed", Infinity);
    const closed = copier(
      db,
      "treasury_session",
      idOf("SELECT id FROM treasury_session WHERE status = ?", "closed")
    );
    data.transaction(() => {
      const move = db.prepare(
        `UPDATE treasury_movement SET session_id = ?
         WHERE session_id IS NOT NULL AND date = ?`
      );
      for (let daysAgo = DAYS; daysAgo > 0; daysAgo -= 1) {
        const day = addDays(DAY, -daysAgo);
        move.run(
          closed({
            opened_at: `${day}T06:00:00.000Z`,
            opening_date: day,
            closed_at: `${day}T18:00:00.000Z`,
            closing_date: day,
          }),
          day
        );
      }
    });
    measureDayEnd("closed every day", 300);
    measure("past day ends", 300, () => {
      // Page after page, as the screen reads them all.
      for (let offset = 0; ; offset += 200) {
        const { rows } = salon.call<{ rows: unknown[] }>(
          "treasury.session.list",
          { offset, limit: 200 }
        );
        if (rows.length < 200) return;
      }
    });
    // The year before was approved month by month.
    const rule = salon.add("commission.rule", {
      name: "Hizmet primi",
      applies_to: "service",
      method: "percent",
      rate: 1_000,
    });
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
