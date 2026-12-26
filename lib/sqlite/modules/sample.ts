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

/** The rows a record's page cannot be opened, or read whole, without. */
const PARTS = [
  ["employee_ledger_entry", "staff_id"],
  ["salon_appointment", "scheduling_appointment_id"],
  ["salon_appointment_step", "appointment_id"],
  ["salon_cancelled_invoice", "document_id"],
  ["salon_card_template", "dynamicform_template_id"],
  ["salon_client", "contact_id"],
  ["salon_client_alert", "client_id"],
  ["salon_commission_split", "receipt_line_id"],
  ["salon_cost_change", "receipt_line_id"],
  ["salon_earning_model", "staff_id"],
  ["salon_event_file", "casefile_file_id"],
  ["salon_event_person", "event_file_id"],
  ["salon_consultation", "lead_id"],
  ["salon_form_template", "dynamicform_template_id"],
  ["salon_goods_line", "stock_movement_id"],
  ["salon_interval_step", "rule_id"],
  ["salon_lead", "casefile_file_id"],
  ["salon_package_line", "package_id"],
  ["salon_package_template_line", "template_id"],
  ["salon_product_profile", "product_id"],
  ["salon_receipt", "document_id"],
  ["salon_receipt_line", "receipt_id"],
  ["salon_rent_charge", "staff_id"],
  ["salon_resource_profile", "resource_id"],
  ["salon_service", "product_id"],
  ["salon_service_form", "service_id"],
  ["salon_service_price", "service_id"],
  ["salon_service_recipe", "service_id"],
  ["salon_service_set_step", "set_id"],
  ["salon_service_step", "service_id"],
  ["salon_staff_profile", "staff_id"],
  ["salon_step_requirement", "step_id"],
  ["salon_tip", "receipt_id"],
] as const;
/** Only where a row came from. */
const LOOSE = ["salon_client_alert.source_id", "salon_card.copied_from_id"];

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
    keep: { parts: PARTS, followers: ["salon_gap_offer"], loose: LOOSE },
    // What is left on the accounts and the shelf is what the salon moved itself.
    afterClear: () => {
      services.treasury.rebuildBalances();
      services.party.ledger.rebuildBalances();
      services.stock.rebuild();
      services.scheduling.rebuild();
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
