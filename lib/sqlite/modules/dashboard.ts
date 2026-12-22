import { EMPLOYEE_RECORD_TYPES } from "@handijitcom/domain-employee";
import { REPORT_GROUPS, salonReports } from "@handijitcom/engine-salon";
import { operation, operationTable } from "@handijitcom/engine-kit/sqlite";
import type { OperationTable } from "@handijitcom/engine-kit/sqlite";
import { reportOutput } from "@handijitcom/report/print";
import {
  createReportOperations,
  registerReportFunctions,
} from "@handijitcom/report/sqlite";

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
  registerReportFunctions(db.raw);
  const definitions = salonReports(program.term);
  const reports = createReportOperations({
    db: db.raw,
    definitions: () => definitions,
    groups: REPORT_GROUPS,
    isModuleOn: program.isModuleOn,
    today: clock.today,
    now: clock.now,
  });
  outputs.register(reportOutput(reports));
  const { raw } = db;
  return operationTable(operations, "dashboard", {
    ...reports.operations,
    /** Bugün's figures and what waits at the till. */
    "dashboard.today": operation({
      input: nothing,
      run: () => {
        const today = clock.today();
        const closed = raw
          .prepare(
            `SELECT COUNT(*) AS count, COALESCE(SUM(d.payable_amount), 0) AS total
             FROM salon_receipt r JOIN commercialdocument_document d ON d.id = r.document_id
             WHERE r.status = 'closed' AND r.kind = 'sale' AND r.deleted_at IS NULL AND d.date = ?`
          )
          .get(today) as { count: number; total: number };
        return {
          day: today,
          collected: treasury
            .movements({
              from: today,
              to: today,
              kinds: ["collection", "down_payment"],
              limit: 1000,
            })
            .rows.filter(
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
