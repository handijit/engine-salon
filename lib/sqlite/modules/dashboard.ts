import { EMPLOYEE_RECORD_TYPES } from "@handijitcom/domain-employee";
import { reportGroups, salonReports } from "@handijitcom/engine-salon";
import type { BarFigureId } from "@handijitcom/engine-salon";
import { operation, operationTable } from "@handijitcom/engine-kit/sqlite";
import type { OperationTable } from "@handijitcom/engine-kit/sqlite";
import { reportOutput } from "@handijitcom/report/print";
import { createReportOperations } from "@handijitcom/report/sqlite";

import { everyRow } from "../every-row";
import { nothing } from "../input";
import type { SalonWorld } from "../world";

/** `dashboard`: Raporlar, each report as a page, a printout and an Excel file. */
const dashboardModule = ({
  clock,
  hooks,
  services: { party, treasury },
  db,
  operations,
  outputs,
  program,
}: SalonWorld): OperationTable => {
  const reports = createReportOperations({
    db: db.raw,
    definitions: () => salonReports(program.term, clock.today),
    groups: reportGroups(program.term),
    isModuleOn: program.isModuleOn,
    today: clock.today,
    now: clock.now,
    choices: {
      staff: () =>
        db.raw
          .prepare(
            "SELECT id AS value, name AS label FROM employee_staff WHERE deleted_at IS NULL ORDER BY name_sort, id"
          )
          .all() as { value: string; label: string }[],
      service_group: () =>
        db.raw
          .prepare(
            `SELECT i.code AS value, i.label AS label FROM salon_value_item i JOIN salon_value_list l ON l.id = i.list_id
             WHERE l.code = 'service_group' AND i.deleted_at IS NULL ORDER BY i.sort_order, i.id`
          )
          .all() as { value: string; label: string }[],
    },
  });
  outputs.register(reportOutput(reports));
  const { raw } = db;
  const figures: Readonly<Partial<Record<BarFigureId, () => number>>> = {
    // What the day's closed receipts add up to, a refund less.
    income: () =>
      (
        raw
          .prepare(
            `SELECT COALESCE(SUM(CASE r.kind WHEN 'refund' THEN -d.payable_amount ELSE d.payable_amount END), 0) AS total
             FROM commercialdocument_document d CROSS JOIN salon_receipt r ON r.document_id = d.id
             WHERE d.date = ? AND d.deleted_at IS NULL AND r.status = 'closed' AND r.deleted_at IS NULL`
          )
          .get(clock.today()) as { total: number }
      ).total,
    receivable: () => party.ledger.receivables({ today: clock.today() }).amount,
  };
  return operationTable(operations, "dashboard", {
    ...reports.operations,
    /** The bottom bar: the program's figures by their ids. */
    "dashboard.bar": operation({
      input: nothing,
      run: () =>
        Object.fromEntries(
          program.bar.map(({ id }) => [
            id,
            ({ ...figures, ...hooks.figures }[id] as () => number)(),
          ])
        ),
    }),
    /** Bugün's figures and what waits at the till. */
    "dashboard.today": operation({
      input: nothing,
      run: () => {
        const today = clock.today();
        const closed = raw
          .prepare(
            `SELECT COUNT(*) AS count, COALESCE(SUM(d.payable_amount), 0) AS total
             FROM commercialdocument_document d CROSS JOIN salon_receipt r ON r.document_id = d.id
             WHERE d.date = ? AND d.deleted_at IS NULL
               AND r.status = 'closed' AND r.kind = 'sale' AND r.deleted_at IS NULL`
          )
          .get(today) as { count: number; total: number };
        return {
          day: today,
          collected: everyRow((page) =>
            treasury.movements({
              from: today,
              to: today,
              kinds: ["collection", "down_payment"],
              ...page,
            })
          )
            .filter(
              (row) =>
                // A rent the staff paid is no sale.
                row.sourceType !== EMPLOYEE_RECORD_TYPES.ledgerEntry &&
                row.reversalOf === null &&
                row.reversedBy === null &&
                row.takenBackBy === null
            )
            .reduce((sum, row) => sum + row.amount, 0),
          receipts: { ...closed },
          receivables: party.ledger.receivables({ today }),
          ...Object.assign({}, ...hooks.today.map((more) => more())),
          pending: hooks.pendingReceipts.flatMap((source) => source()),
        };
      },
    }),
  });
};

export { dashboardModule };
