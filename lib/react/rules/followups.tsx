import { useEngine, useLoad } from "@handijitcom/app-kit/program-react";
import { PatternState, TableCard } from "@handijitcom/app-kit/react";
import { DataTable } from "@handijitcom/ui";
import type { DataTableCellEdit } from "@handijitcom/ui";
import { numberCell } from "@handijitcom/ui/table-cells";
import type { ReactElement } from "react";

import { saveCell, useCanWrite } from "../cells";

/** `followups.rules`. */
type Rule = {
  readonly id: string;
  readonly version: number;
  readonly kind: string;
  readonly label: string;
  /** What its measure says ("Kaç seans kalınca"). */
  readonly words: string;
  readonly value: number;
  readonly maxAttempts: number;
  readonly retryDays: number;
};

/** Takip kuralları: when each kind of client comes to the list of calls. */
const FollowupRules = (): ReactElement => {
  const { call } = useEngine();
  const canWrite = useCanWrite();
  const load = useLoad(() => call<readonly Rule[]>("followups.rules"), []);
  /** A measure of a rule, typed in its cell; an emptied one is refused in main's words. */
  const measure = (
    key: "maxAttempts" | "retryDays" | "value"
  ): DataTableCellEdit<Rule> =>
    numberCell<Rule>({
      canEdit: () => canWrite,
      value: (rule) => rule[key],
      onSave: ({ id, version, value, maxAttempts, retryDays }, typed) =>
        typed === null
          ? "Bir sayı yazın."
          : saveCell(async () => {
              await call("followups.rule.save", {
                id,
                version,
                value,
                maxAttempts,
                retryDays,
                [key]: typed,
              });
              load.reload();
            }),
    });
  return (
    <TableCard>
      <PatternState
        isLoading={load.data === null}
        error={load.error}
        onRetry={load.reload}
      >
        <DataTable<Rule>
          label="Takip kuralları"
          rows={[...(load.data ?? [])]}
          getRowKey={(row) => row.id}
          columns={[
            {
              key: "label",
              label: "Kim",
              readOnly: "final",
              isAlwaysVisible: true,
              render: (row) => row.label,
            },
            {
              key: "words",
              label: "Ölçü",
              readOnly: "final",
              render: (row) => row.words,
            },
            {
              key: "value",
              label: "Değer",
              isNumeric: true,
              edit: measure("value"),
              isAlwaysVisible: true,
              render: (row) => row.value,
            },
            {
              key: "attempts",
              label: "En çok arama",
              isNumeric: true,
              edit: measure("maxAttempts"),
              render: (row) => row.maxAttempts,
            },
            {
              key: "retry",
              label: "Yeniden arama",
              isNumeric: true,
              edit: measure("retryDays"),
              render: (row) => `${String(row.retryDays)} gün`,
            },
          ]}
        />
      </PatternState>
    </TableCard>
  );
};

export { FollowupRules };
