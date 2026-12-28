import { WriteFormDialog, useAcceptQuestion } from "@handijitcom/app-kit/react";
import {
  useEngine,
  useFormSave,
  useLoad,
} from "@handijitcom/app-kit/program-react";
import {
  Field,
  FormGrid,
  FormGridItem,
  Input,
  ScaledInput,
} from "@handijitcom/ui";
import type { ReactElement } from "react";
import { useState } from "react";

import { METHOD_OF } from "../kit";
import { quantityText } from "../receipt";
import type { ReceiptDetail } from "../receipt";
import { MethodField } from "./deposit";

/** Fişi iade et: how many of each line comes back; the debt goes down first, the rest is paid. */
const RefundDialog = ({
  detail,
  onClose,
  onRefunded,
}: {
  readonly detail: ReceiptDetail;
  readonly onClose: () => void;
  /** With the refund's own receipt. */
  readonly onRefunded: (id: string) => void;
}): ReactElement => {
  const { call } = useEngine();
  const ask = useAcceptQuestion();
  const lines = detail.lines.filter((line) => line.left > 0);
  const [back, setBack] = useState<Readonly<Record<string, number | null>>>(
    lines.length === 1
      ? {
          [(lines[0] as { id: string }).id]: (lines[0] as { left: number })
            .left,
        }
      : {}
  );
  const [method, setMethod] = useState<PaymentMethod>("cash");
  const [reason, setReason] = useState("");
  const save = useFormSave(["reason"]);
  const owes = detail.receipt.open_debt;
  return (
    <WriteFormDialog
      isOpen
      onClose={onClose}
      title={`${detail.receipt.number} iadesi`}
      submitLabel="İade et"
      isSubmitting={save.isSaving}
      isDirty={reason !== ""}
      error={save.error}
      onSubmit={async () => {
        await save.run(async () => {
          const { id } = await call<{ id: string }>("billing.refund", {
            receipt: detail.receipt.id,
            lines: lines.flatMap((line) => {
              const quantity = back[line.id] ?? 0;
              return quantity > 0 ? [{ line: line.id, quantity }] : [];
            }),
            method: METHOD_OF[method],
            reason,
          };
          const given = await ask((yes) =>
            call<{ id: string }>("billing.refund", { ...input, ...yes })
          );
          if (given !== null) onRefunded(given.id);
        });
      }}
      size="standard"
      testId="refund-dialog"
    >
      <FormGrid>
        {lines.map((line) => (
          <FormGridItem key={line.id} span={6}>
            <Field
              label={line.name}
              hint={`En çok ${quantityText(line.left)} iade edilir.`}
            >
              {(props) => (
                <ScaledInput
                  {...props}
                  scaleDigits={4}
                  placeholder="0"
                  value={back[line.id] ?? null}
                  onChange={(quantity) =>
                    setBack({ ...back, [line.id]: quantity })
                  }
                />
              )}
            </Field>
          </FormGridItem>
        ))}
        <FormGridItem span={12}>
          <MethodField
            label={
              owes > 0
                ? "Borçtan artan para nasıl verilecek"
                : "Para nasıl verilecek"
            }
            value={method}
            onChange={setMethod}
          />
        </FormGridItem>
        <FormGridItem span={12}>
          <Field label="Neden" isRequired error={save.fieldError("reason")}>
            {(props) => (
              <Input
                {...props}
                value={reason}
                onChange={(event) => setReason(event.target.value)}
              />
            )}
          </Field>
        </FormGridItem>
      </FormGrid>
    </WriteFormDialog>
  );
};

export { RefundDialog };
