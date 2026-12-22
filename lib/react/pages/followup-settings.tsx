import {
  PatternState,
  TableCard,
  WriteFormDialog,
} from "@handijitcom/app-kit/react";
import { useEngine, useLoad } from "@handijitcom/app-kit/program-react";
import { DataTable, FormGrid, FormGridItem } from "@handijitcom/ui";
import type { ReactElement } from "react";
import { useState } from "react";

import { useSave } from "../kit";
import { NumberField } from "../number-field";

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
const FollowupSettings = (): ReactElement => {
  const { call } = useEngine();
  const [rule, setRule] = useState<Rule | null>(null);
  const load = useLoad(() => call<readonly Rule[]>("followups.rules"), []);
  return (
    <>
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
            onRowActivate={setRule}
            columns={[
              {
                key: "label",
                label: "Kim",
                isAlwaysVisible: true,
                render: (row) => row.label,
              },
              { key: "words", label: "Ölçü", render: (row) => row.words },
              {
                key: "value",
                label: "Değer",
                isNumeric: true,
                isAlwaysVisible: true,
                render: (row) => row.value,
              },
              {
                key: "attempts",
                label: "En çok arama",
                isNumeric: true,
                render: (row) => row.maxAttempts,
              },
              {
                key: "retry",
                label: "Yeniden arama",
                isNumeric: true,
                render: (row) => `${String(row.retryDays)} gün`,
              },
            ]}
          />
        </PatternState>
      </TableCard>
      {rule !== null && (
        <RuleDialog
          rule={rule}
          onClose={() => setRule(null)}
          onSaved={() => {
            setRule(null);
            load.reload();
          }}
        />
      )}
    </>
  );
};

const RuleDialog = ({
  rule,
  onClose,
  onSaved,
}: {
  readonly rule: Rule;
  readonly onClose: () => void;
  readonly onSaved: () => void;
}): ReactElement => {
  const { call } = useEngine();
  const [value, setValue] = useState<number | null>(rule.value);
  const [attempts, setAttempts] = useState<number | null>(rule.maxAttempts);
  const [retry, setRetry] = useState<number | null>(rule.retryDays);
  const save = useSave(["value", "maxAttempts", "retryDays"]);
  return (
    <WriteFormDialog
      isOpen
      onClose={onClose}
      title={rule.label}
      submitLabel="Kaydet"
      isSubmitting={save.isSaving}
      error={save.error}
      onSubmit={async () => {
        const isDone = await save.run(() =>
          call("followups.rule.save", {
            id: rule.id,
            version: rule.version,
            value: value ?? -1,
            maxAttempts: attempts ?? 0,
            retryDays: retry ?? 0,
          })
        );
        if (isDone) onSaved();
      }}
      size="compact"
      testId="followup-rule"
    >
      <FormGrid>
        <FormGridItem span={12}>
          <NumberField
            label={rule.words}
            value={value}
            onChange={setValue}
            isRequired
            error={save.fieldError("value")}
          />
        </FormGridItem>
        <FormGridItem span={6}>
          <NumberField
            label="En çok kaç kez aransın"
            value={attempts}
            onChange={setAttempts}
            isRequired
            error={save.fieldError("maxAttempts")}
          />
        </FormGridItem>
        <FormGridItem span={6}>
          <NumberField
            label="Kaç gün sonra yeniden"
            hint="Ulaşılamayan kişi için."
            value={retry}
            onChange={setRetry}
            isRequired
            error={save.fieldError("retryDays")}
          />
        </FormGridItem>
      </FormGrid>
    </WriteFormDialog>
  );
};

export { FollowupSettings };
