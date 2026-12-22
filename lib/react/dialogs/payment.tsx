import { formatDay, ProgramRefusalError } from "@handijitcom/app-kit";
import {
  PatternState,
  WriteButton,
  WriteFormDialog,
} from "@handijitcom/app-kit/react";
import { useEngine, useLoad } from "@handijitcom/app-kit/program-react";
import { ReverseMovementDialog } from "@handijitcom/domain-treasury/react";
import type { ReverseMovementDialogProps } from "@handijitcom/domain-treasury/react";
import {
  FormGrid,
  FormGridItem,
  formatMoney,
  ReadOnlyValue,
  toast,
  UIVariant,
} from "@handijitcom/ui";
import type { ReactElement } from "react";
import { useState } from "react";

import { METHOD_LABELS } from "../kit";

/** A movement of the till as the screens read it (`paymentView`). */
type Payment = Omit<ReverseMovementDialogProps["movement"], "undo"> & {
  readonly number: string | null;
  readonly method: string | null;
  readonly undo: ReverseMovementDialogProps["movement"]["undo"] | null;
  readonly isTakenBack: boolean;
};

/**
 * A payment taken: its facts, its receipt to print and, while it can be, "Geri al" (the money
 * goes back out of the same till and the debt opens again).
 */
const PaymentDialog = ({
  movement,
  onClose,
  onChanged,
}: {
  /** The movement's id. */
  readonly movement: string;
  readonly onClose: () => void;
  /** It was taken back. */
  readonly onChanged: () => void;
}): ReactElement => {
  const { call, print } = useEngine();
  const [isReversing, setReversing] = useState(false);
  const load = useLoad(
    () => call<Payment>("billing.payment.detail", { movement }),
    [movement]
  );
  const payment = load.data;
  if (isReversing && payment !== null && payment.undo !== null)
    return (
      <ReverseMovementDialog
        movement={{ ...payment, undo: payment.undo }}
        port={{
          takeBack: async (id, { reason }) => {
            if (reason === null)
              throw new ProgramRefusalError({
                ok: false,
                code: "INVALID",
                message: "Nedenini yazın.",
                fields: [{ field: "reason", message: "Nedenini yazın." }],
              });
            await call("billing.collect.reverse", { movement: id, reason });
          },
        }}
        onClose={onClose}
        onDone={() => {
          toast.success("Tahsilat geri alındı.");
          onChanged();
        }}
      />
    );
  return (
    <WriteFormDialog
      isWrite={false}
      isOpen
      onClose={onClose}
      title={
        payment === null
          ? "Tahsilat"
          : `Tahsilat ${payment.number ?? formatDay(payment.date)}`
      }
      cancelLabel="Kapat"
      submitLabel="Makbuzu yazdır"
      onSubmit={async () => {
        onClose();
        await print({ output: "payment", record: movement });
      }}
      {...(payment === null || payment.undo === null
        ? {}
        : {
            footerNote: (
              <WriteButton
                type="button"
                variant={UIVariant.DANGER}
                onClick={() => setReversing(true)}
              >
                Geri al
              </WriteButton>
            ),
          })}
      size="compact"
      testId="payment-dialog"
    >
      <PatternState
        isLoading={payment === null}
        error={load.error}
        onRetry={load.reload}
      >
        {payment !== null && (
          <FormGrid>
            <FormGridItem span={6}>
              <ReadOnlyValue
                label="Tutar"
                value={formatMoney(payment.amount)}
              />
            </FormGridItem>
            <FormGridItem span={6}>
              <ReadOnlyValue label="Tarih" value={formatDay(payment.date)} />
            </FormGridItem>
            <FormGridItem span={6}>
              <ReadOnlyValue
                label="Ödeme türü"
                value={METHOD_LABELS[payment.method ?? ""] ?? null}
              />
            </FormGridItem>
            <FormGridItem span={6}>
              <ReadOnlyValue label="Kasa" value={payment.accountName} />
            </FormGridItem>
            {payment.isTakenBack && (
              <FormGridItem span={12}>
                <ReadOnlyValue label="Durum" value="Geri alındı" />
              </FormGridItem>
            )}
          </FormGrid>
        )}
      </PatternState>
    </WriteFormDialog>
  );
};

export type { Payment };
export { PaymentDialog };
