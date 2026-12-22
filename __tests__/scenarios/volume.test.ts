import { addDays } from "@handijitcom/date";
import { newId } from "@handijitcom/data";
import { initialValues } from "@handijitcom/report";
import type { OpenedReport } from "@handijitcom/report";
import { expect, it } from "vitest";

import { copier, writeHistory } from "../support/history";
import { DAY, openSalon } from "../support/salon";

/**
 * S16: ten years of a busy salon in one file. Written once in minutes, so it runs only when asked:
 * `VOLUME=1 npx vitest run __tests__/scenarios/volume.test.ts`.
 */
const CLIENTS = 30_000;
const VISITS = 10;
const LINES = 500_000;

it.runIf(process.env["VOLUME"] === "1")(
  "S16: 30.000 clients, 300.000 appointments and 500.000 receipt lines answer at once",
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
    db.exec("ANALYZE");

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
    const start = performance.now();
    salon.call("followups.scan");
    times["followups.scan"] = Math.round(performance.now() - start);
    expect.soft(times["followups.scan"], "scan").toBeLessThanOrEqual(30_000);
    process.stderr.write(`${JSON.stringify({ ...counts[0], times })}\n`);
  }
);
