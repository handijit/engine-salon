import { markSample } from "@handijitcom/data/sqlite";
import { isForeignKeyError, refusalOf } from "@handijitcom/engine-kit";
import { moduleTables, sampleOps } from "@handijitcom/engine-kit/sqlite";
import type {
  OperationTable,
  SampleScript,
} from "@handijitcom/engine-kit/sqlite";

import {
  SALON_RECORD_TYPES,
  salonError,
  SETUP_SETTING,
} from "@handijitcom/engine-salon";

import { SALON_MIGRATION_CHAIN } from "../chain";
import type { SalonWorld } from "../world";

/** A sector's sample script, told the kinds of business the file was set up as. */
type SalonSampleScript = SampleScript<{ readonly chosen: readonly string[] }>;

const CLEAR = "sample.clear";

/** `sample`: the sector's sample through the engine's own operations, removed row by row. */
const sampleModule = (
  { clock, data, operations, ops, settings, undo }: SalonWorld,
  script: SalonSampleScript,
  startDay: () => void
): OperationTable => {
  const { db } = data;
  const table = sampleOps(operations, {
    data,
    // Today's rents and calls are written with it, not by the coming night.
    script: (call, context) => {
      script(call, context);
      startDay();
    },
    ops,
    registry: moduleTables(SALON_MIGRATION_CHAIN),
    clock,
    undo,
    extra: {
      get chosen() {
        return settings.read(SETUP_SETTING) as readonly string[];
      },
    },
  });
  /** The nights since wrote for the sample's people too: their rents go with them. */
  const markNights = (): void => {
    const idsOf = (sql: string): readonly string[] =>
      (db.prepare(sql).all() as { id: string }[]).map(({ id }) => id);
    const unmarked = (name: string): string =>
      `NOT EXISTS (SELECT 1 FROM data_sample m WHERE m.table_name = '${name}' AND m.row_id = t.id)`;
    markSample(
      data,
      "salon_rent_charge",
      idsOf(`SELECT t.id AS id FROM salon_rent_charge t JOIN data_sample s
        ON s.table_name = 'employee_staff' AND s.row_id = t.staff_id
        WHERE ${unmarked("salon_rent_charge")}`)
    );
    markSample(
      data,
      "employee_ledger_entry",
      idsOf(`SELECT t.id AS id FROM employee_ledger_entry t JOIN data_sample s
        ON s.table_name = 'salon_rent_charge' AND s.row_id = t.source_id
        WHERE t.source_type = '${SALON_RECORD_TYPES.rent}' AND ${unmarked("employee_ledger_entry")}`)
    );
    // Counted again below, for the clients that stay.
    db.exec("DELETE FROM salon_visit_rhythm");
  };
  const clear = table[CLEAR] as OperationTable[string];
  return {
    ...table,
    [CLEAR]: (input) => {
      try {
        return data.transaction(() => {
          markNights();
          const answer = clear(input);
          startDay();
          return answer;
        });
      } catch (error) {
        if (!isForeignKeyError(error)) throw error;
        return refusalOf(
          salonError(
            "CONFLICT",
            "Örnek kayıtlardan birine kendi kaydınızı yazdınız (örnek müşteriye randevu gibi). Önce onu silin ya da başka kayda taşıyın."
          )
        );
      }
    },
  };
};

export type { SalonSampleScript };
export { sampleModule };
