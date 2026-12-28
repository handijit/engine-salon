import type { RecordService, RecordServiceRow } from "@handijitcom/engine-kit";
import { COMMISSION_RULE, salonError } from "@handijitcom/engine-salon";
import {
  statementDocumentData,
  statementTemplate,
} from "@handijitcom/domain-commission";
import type { CommissionPeriods } from "@handijitcom/domain-commission";
import {
  commissionPeriodOps,
  commissionRuleRecord,
} from "@handijitcom/domain-commission/sqlite";
import type { OperationTable } from "@handijitcom/engine-kit/sqlite";

import type { SalonWorld } from "../world";

/** The rule's scopes by the fact each looks at. */
const SCOPES = { applies_to: "kind", service_groups: "group", roles: "role" };

/** `commission`: the rules, and the months computed, approved and posted to the accounts. */
const commissionModule = (
  world: SalonWorld,
  periods: CommissionPeriods
): OperationTable => {
  const { bridge, clock, lists, operations, outputs, services } = world;
  const rules = commissionRuleRecord(services.commissions, {
    scopes: SCOPES,
  }) as RecordService;
  // A rule is of one kind: the package keeps every scope as a list.
  const single = (row: RecordServiceRow): RecordServiceRow => ({
    ...row,
    applies_to: (row["applies_to"] as readonly string[])[0],
  });
  const record: RecordService = {
    ...rules,
    list: (query) => {
      const { rows, total } = rules.list(query);
      return { rows: rows.map(single), total };
    },
    get: (id) => {
      const row = rules.get(id);
      return row === null ? null : single(row);
    },
    save: (input, previous) =>
      rules.save(
        {
          ...input,
          values: {
            ...input.values,
            ...(input.values["applies_to"] === undefined
              ? {}
              : { applies_to: [input.values["applies_to"] as string] }),
            ...(input.values["method"] === "per_session" ? { rate: null } : {}),
            ...(input.values["method"] === "percent" ? { amount: null } : {}),
          },
        },
        previous
      ),
  };

  outputs.register({
    code: "commission-statement",
    fileName: (periodId) => ({
      document: "Prim dökümü",
      detail: periods.statement(periodId).period.label,
    }),
    layouts: { A4: statementTemplate() },
    title: (periodId) =>
      `Prim dökümü ${periods.statement(periodId).period.label}`,
    data: (periodId, company, { staff }) => {
      const statement = periods.statement(
        periodId,
        typeof staff === "string" ? staff : undefined
      );
      if (statement.entries.length === 0)
        throw salonError("NOT_FOUND", "Bu dönemde prim yok.");
      return statementDocumentData({
        statement,
        company,
        printedOn: clock.today(),
        sourceOf: periods.sourceOf,
      }) as unknown as Record<string, unknown>;
    },
  });

  return {
    ...bridge(
      COMMISSION_RULE,
      lists.named(record, {
        service_groups: "service_group",
        roles: "staff_role",
      })
    ),
    ...commissionPeriodOps(operations, periods),
  };
};

export { commissionModule };
