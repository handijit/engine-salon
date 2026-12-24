import { useEngine } from "@handijitcom/app-kit/program-react";
import { WriteFormDialog } from "@handijitcom/app-kit/react";
import { FormGrid, FormGridItem } from "@handijitcom/ui";
import type { ReactElement } from "react";
import { useState } from "react";

import { ClientField } from "../kit";
import type { Named } from "../kit";

/** Who a receipt's invoice is made out to; the debt and the payment stay with the receipt's client. */
const RecipientDialog = ({
  client,
  isSubmitting,
  onClose,
  onChosen,
}: {
  /** The receipt's own. */
  readonly client: Named;
  readonly isSubmitting: boolean;
  readonly onClose: () => void;
  readonly onChosen: (client: string) => void;
}): ReactElement => {
  const { term } = useEngine();
  const [chosen, setChosen] = useState<Named | null>(client);
  const [isAsked, setAsked] = useState(false);
  return (
    <WriteFormDialog
      isOpen
      title="Fatura kes"
      submitLabel="Fatura kes"
      isSubmitting={isSubmitting}
      onClose={onClose}
      onSubmit={() => {
        setAsked(true);
        if (chosen !== null) onChosen(chosen.id);
      }}
      size="compact"
      testId="invoice-recipient"
    >
      <FormGrid>
        <FormGridItem span={12}>
          <ClientField
            label="Fatura alıcısı"
            value={chosen}
            onChange={setChosen}
            isRequired
            error={
              isAsked && chosen === null
                ? `${term("client")} seçin.`
                : undefined
            }
          />
        </FormGridItem>
        {chosen !== null && chosen.id !== client.id && (
          <FormGridItem span={12}>
            <p className="salon-body-text">
              {`Borç ve ödeme ${client.name} hesabında kalır.`}
            </p>
          </FormGridItem>
        )}
      </FormGrid>
    </WriteFormDialog>
  );
};

export { RecipientDialog };
