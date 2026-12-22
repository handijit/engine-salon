import { WriteFormDialog } from "@handijitcom/app-kit/react";
import type { PaymentMethod } from "@handijitcom/app-kit/react";
import { useEngine, useFormSave } from "@handijitcom/app-kit/program-react";
import { SALON_RECORD_TYPES } from "@handijitcom/engine-salon";
import {
  ChipGroup,
  Field,
  FormGrid,
  FormGridItem,
  formatMoney,
  MoneyInput,
  toast,
} from "@handijitcom/ui";
import type { ReactElement } from "react";
import { useState } from "react";

import { METHOD_OF } from "../kit";
import type { Named } from "../kit";

const METHODS: readonly { value: PaymentMethod; label: string }[] = [
  { value: "cash", label: "Nakit" },
  { value: "card", label: "Kart" },
  { value: "transfer", label: "Havale" },
];

/** How it is paid, as chips: one press. */
const MethodField = ({
  value,
  onChange,
  label = "Ödeme türü",
}: {
  readonly value: PaymentMethod;
  readonly onChange: (method: PaymentMethod) => void;
  readonly label?: string;
}): ReactElement => (
  <Field label={label}>
    {({ id }) => (
      <ChipGroup<PaymentMethod>
        id={id}
        label={label}
        options={[...METHODS]}
        value={value}
        onChange={(method) => {
          if (method !== null) onChange(method);
        }}
      />
    )}
  </Field>
);

/** Kapora al: money taken before the work, the client's until a receipt uses it. */
const DepositDialog = ({
  client,
  appointment,
  event,
  suggested = null,
  onClose,
  onTaken,
}: {
  readonly client: Named;
  /** The visit it is taken for. */
  readonly appointment?: string;
  /** The event file it is taken for. */
  readonly event?: string;
  /** What was agreed. */
  readonly suggested?: number | null;
  readonly onClose: () => void;
  readonly onTaken: () => void;
}): ReactElement => {
  const { call, print } = useEngine();
  const [amount, setAmount] = useState<number | null>(suggested);
  const [method, setMethod] = useState<PaymentMethod>("cash");
  const save = useFormSave(["amount"]);
  return (
    <WriteFormDialog
      isOpen
      onClose={onClose}
      title={`Kapora al · ${client.name}`}
      submitLabel="Kaporayı al"
      isSubmitting={save.isSaving}
      isDirty={amount !== suggested}
      error={save.error}
      onSubmit={async () => {
        const isDone = await save.run(async () => {
          const { id } = await call<{ id: string }>("billing.deposit.take", {
            client: client.id,
            target:
              appointment !== undefined
                ? { type: SALON_RECORD_TYPES.appointment, id: appointment }
                : event !== undefined
                  ? { type: SALON_RECORD_TYPES.eventFile, id: event }
                  : null,
            amount: amount ?? 0,
            method: METHOD_OF[method],
          });
          toast.success(`${formatMoney(amount ?? 0)} kapora alındı.`, {
            action: {
              label: "Makbuzu yazdır",
              onClick: () => void print({ output: "payment", record: id }),
            },
          });
        });
        if (isDone) onTaken();
      }}
      size="compact"
      testId="deposit-dialog"
    >
      <FormGrid>
        <FormGridItem span={12}>
          <Field label="Tutar" isRequired error={save.fieldError("amount")}>
            {(props) => (
              <MoneyInput
                {...props}
                minorDigits={2}
                currency="TL"
                value={amount}
                onChange={setAmount}
              />
            )}
          </Field>
        </FormGridItem>
        <FormGridItem span={12}>
          <MethodField value={method} onChange={setMethod} />
        </FormGridItem>
      </FormGrid>
    </WriteFormDialog>
  );
};

export { DepositDialog, MethodField };
