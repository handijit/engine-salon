import { WriteFormDialog } from "@handijitcom/app-kit/react";
import { useEngine, useFormSave } from "@handijitcom/app-kit/program-react";
import {
  Field,
  FormGrid,
  FormGridItem,
  MoneyInput,
  PercentInput,
  ScaledInput,
  Select,
} from "@handijitcom/ui";
import type { ReactElement } from "react";
import { useState } from "react";

import { useStaff } from "../kit";
import type { ReceiptLine } from "../receipt";

const NOBODY = "";
/** price4 to kuruş and back. */
const PRICE = 100;

/** A line of an open receipt: how many, at what price, who did it and who sold it. */
const LineDialog = ({
  receipt,
  line,
  onClose,
  onSaved,
}: {
  readonly receipt: string;
  readonly line: ReceiptLine;
  readonly onClose: () => void;
  readonly onSaved: () => void;
}): ReactElement => {
  const { call } = useEngine();
  const staff = useStaff();
  const [quantity, setQuantity] = useState<number | null>(line.quantity);
  const [price, setPrice] = useState<number | null>(
    Math.round(line.unitPrice / PRICE)
  );
  const [discount, setDiscount] = useState<number | null>(line.discountRate);
  const [performer, setPerformer] = useState(line.performer ?? NOBODY);
  const [seller, setSeller] = useState(line.seller ?? NOBODY);
  const save = useFormSave(["quantity", "unitPrice", "discountRate"]);
  const people = [
    { value: NOBODY, label: "Seçilmedi" },
    ...staff.map((person) => ({ value: person.id, label: person.name })),
  ];
  return (
    <WriteFormDialog
      isOpen
      onClose={onClose}
      title={line.name}
      submitLabel="Kaydet"
      isSubmitting={save.isSaving}
      error={save.error}
      onSubmit={async () => {
        const isDone = await save.run(() =>
          call("billing.receipt.updateLine", {
            receipt,
            line: line.id,
            quantity: quantity ?? 0,
            // A price left as it was keeps its hidden digits.
            ...(price === Math.round(line.unitPrice / PRICE)
              ? {}
              : { unitPrice: (price ?? 0) * PRICE }),
            discountRate: discount ?? 0,
            performer: performer === NOBODY ? null : performer,
            seller: seller === NOBODY ? null : seller,
          })
        );
        if (isDone) onSaved();
      }}
      size="standard"
      testId="line-dialog"
    >
      <FormGrid>
        <FormGridItem span={4}>
          <Field label="Adet" isRequired error={save.fieldError("quantity")}>
            {(props) => (
              <ScaledInput
                {...props}
                scaleDigits={4}
                value={quantity}
                onChange={setQuantity}
              />
            )}
          </Field>
        </FormGridItem>
        <FormGridItem span={4}>
          <Field
            label="Fiyat (KDV dahil)"
            isRequired
            error={save.fieldError("unitPrice")}
          >
            {(props) => (
              <MoneyInput
                {...props}
                minorDigits={2}
                currency="TL"
                value={price}
                onChange={setPrice}
              />
            )}
          </Field>
        </FormGridItem>
        <FormGridItem span={4}>
          <Field label="İndirim" error={save.fieldError("discountRate")}>
            {(props) => (
              <PercentInput
                {...props}
                value={discount}
                onChange={setDiscount}
              />
            )}
          </Field>
        </FormGridItem>
        {line.kind === "service" && (
          <FormGridItem span={6}>
            <Field label="Yapan">
              {({ id }) => (
                <Select<string>
                  id={id}
                  label="Yapan"
                  options={people}
                  value={performer}
                  onChange={setPerformer}
                />
              )}
            </Field>
          </FormGridItem>
        )}
        <FormGridItem span={6}>
          <Field label="Satan">
            {({ id }) => (
              <Select<string>
                id={id}
                label="Satan"
                options={people}
                value={seller}
                onChange={setSeller}
              />
            )}
          </Field>
        </FormGridItem>
      </FormGrid>
    </WriteFormDialog>
  );
};

/** İndirim: an amount off the whole receipt; nought takes it back. */
const DiscountDialog = ({
  receipt,
  amount: current,
  onClose,
  onSaved,
}: {
  readonly receipt: string;
  readonly amount: number;
  readonly onClose: () => void;
  readonly onSaved: () => void;
}): ReactElement => {
  const { call } = useEngine();
  const [amount, setAmount] = useState<number | null>(
    current === 0 ? null : current
  );
  const save = useFormSave(["amount"]);
  return (
    <WriteFormDialog
      isOpen
      onClose={onClose}
      title="Fişe indirim"
      submitLabel="İndirimi uygula"
      isSubmitting={save.isSaving}
      error={save.error}
      onSubmit={async () => {
        const isDone = await save.run(() =>
          call("billing.receipt.discount", { receipt, amount: amount ?? 0 })
        );
        if (isDone) onSaved();
      }}
      size="compact"
      testId="discount-dialog"
    >
      <Field
        label="İndirim tutarı"
        hint="Fişin tamamından düşülür; boş bırakılırsa indirim kalkar."
        error={save.fieldError("amount")}
      >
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
    </WriteFormDialog>
  );
};

export { DiscountDialog, LineDialog };
