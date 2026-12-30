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

import { quantityText } from "../receipt";
import type { ReceiptDetail } from "../receipt";
import { useMoneyBack } from "./money-back";
import type { RefundTotals } from "./money-back";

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
  const [reason, setReason] = useState("");
  const [isAsked, setAsked] = useState(false);
  const save = useFormSave(["reason"]);
  const wanted = lines.flatMap((line) => {
    const quantity = back[line.id] ?? 0;
    return quantity > 0 ? [{ line: line.id, quantity }] : [];
  });
  const isTooMuch = lines.some((line) => (back[line.id] ?? 0) > line.left);
  const totals = useLoad(
    () =>
      wanted.length === 0 || isTooMuch
        ? Promise.resolve(null)
        : call<RefundTotals>("billing.refund.preview", {
            receipt: detail.receipt.id,
            lines: wanted,
          }),
    [JSON.stringify(wanted)]
  );
  const money = useMoneyBack(totals.data, detail.receipt.client !== null);
  return (
    <WriteFormDialog
      isOpen
      onClose={onClose}
      title={`${detail.receipt.number} iadesi`}
      reads={[totals]}
      submitLabel="İade et"
      isSubmitting={save.isSaving}
      isDirty={reason !== ""}
      error={save.error}
      onSubmit={async () => {
        if (wanted.length === 0 || isTooMuch) {
          setAsked(true);
          return;
        }
        const givingBack = money.input();
        if (givingBack === null) return;
        await save.run(async () => {
          const input = {
            receipt: detail.receipt.id,
            lines: wanted,
            ...givingBack,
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
        {lines.map((line, index) => (
          <FormGridItem key={line.id} span={6}>
            <Field
              label={line.name}
              hint={`En çok ${quantityText(line.left)} iade edilir.`}
              error={
                (back[line.id] ?? 0) > line.left
                  ? "Satılandan çoğu iade edilmez."
                  : isAsked && wanted.length === 0 && index === 0
                    ? "Kaç tane iade edildiğini yazın."
                    : undefined
              }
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
        {money.fields}
        <FormGridItem span={12}>
          <Field label="Neden" error={save.fieldError("reason")}>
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
