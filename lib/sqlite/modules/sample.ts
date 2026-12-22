import { moduleTables, sampleOps } from "@handijitcom/engine-kit/sqlite";
import type {
  OperationTable,
  SampleCall,
  SampleScript,
} from "@handijitcom/engine-kit/sqlite";

import { SALON_RECORD_TYPES, SETUP_SETTING } from "@handijitcom/engine-salon";

import { SALON_MIGRATION_CHAIN } from "../chain";
import type { SalonWorld } from "../world";

/** A sector's sample script, told the kinds of business the file was set up as. */
type SalonSampleScript = SampleScript<{ readonly chosen: readonly string[] }>;

const LOAD = "sample.load";

/** `sample`: the sector's sample through the engine's own operations, removed row by row. */
const sampleModule = (
  { clock, data, operations, ops, services, settings, undo }: SalonWorld,
  script: SalonSampleScript,
  startDay: () => void
): OperationTable => {
  const { db } = data;
  const idsOf = (sql: string): readonly string[] =>
    (db.prepare(sql).all() as { id: string }[]).map(({ id }) => id);
  const unmarked = (name: string): string =>
    `NOT EXISTS (SELECT 1 FROM data_sample m WHERE m.table_name = '${name}' AND m.row_id = t.id)`;
  const table = sampleOps(operations, {
    data,
    // Today's rents and calls are written with it, not by the coming night.
    script: (call, context) => {
      // A till the salon opened is the salon's to count: the sample's money stands in its day.
      const isTillOpen =
        db
          .prepare("SELECT 1 FROM treasury_session WHERE status = 'open'")
          .get() !== undefined;
      script(
        ((channel, input) =>
          isTillOpen && channel === "treasury.session.close"
            ? []
            : call(channel, input)) as SampleCall,
        context
      );
      startDay();
    },
    ops,
    registry: moduleTables(SALON_MIGRATION_CHAIN),
    clock,
    undo,
    // The nights since wrote for the sample's people too: their rents go with them.
    alsoCleared: () => {
      // The sample's till day with the salon's own money in it is the salon's day.
      db.exec(`DELETE FROM data_sample WHERE table_name = 'treasury_session' AND row_id IN (
        SELECT m.session_id FROM treasury_movement m
         WHERE m.session_id IS NOT NULL AND m.id NOT IN (
           SELECT row_id FROM data_sample WHERE table_name = 'treasury_movement'))`);
      // Counted again below, for the clients that stay.
      db.exec("DELETE FROM salon_visit_rhythm");
      return {
        salon_rent_charge:
          idsOf(`SELECT t.id AS id FROM salon_rent_charge t JOIN data_sample s
            ON s.table_name = 'employee_staff' AND s.row_id = t.staff_id
            WHERE ${unmarked("salon_rent_charge")}`),
        employee_ledger_entry:
          idsOf(`SELECT t.id AS id FROM employee_ledger_entry t
            JOIN salon_rent_charge c ON c.id = t.source_id
            JOIN data_sample s ON s.table_name = 'employee_staff' AND s.row_id = c.staff_id
            WHERE t.source_type = '${SALON_RECORD_TYPES.rent}'
              AND ${unmarked("employee_ledger_entry")}`),
      };
    },
    afterClear: () => {
      services.treasury.rebuildBalances();
      // An open day began with the sample's money in the till: now with the salon's alone.
      db.exec(`UPDATE treasury_session AS s SET opening_count = MAX(0, (
          SELECT COALESCE(SUM(m.amount), 0) FROM treasury_movement m
           WHERE m.account_id = s.account_id AND m.deleted_at IS NULL
             AND m.session_id IS NOT s.id))
        WHERE s.status = 'open'`);
      startDay();
    },
    extra: {
      get chosen() {
        return settings.read(SETUP_SETTING) as readonly string[];
      },
    },
  });
  const load = table[LOAD] as OperationTable[string];
  return {
    ...table,
    [LOAD]: (input) =>
      data.transaction(() => {
        const answer = load(input);
        // The till, the bank and the POS it opened stay: the salon's own money goes on them.
        db.exec(
          "DELETE FROM data_sample WHERE table_name IN ('treasury_account', 'treasury_balance')"
        );
        return answer;
      }),
  };
};

export type { SalonSampleScript };
export { sampleModule };
