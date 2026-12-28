import { useEngine } from "@handijitcom/app-kit/program-react";
import { WriteFormDialog } from "@handijitcom/app-kit/react";
import type { UntaxedLines } from "@handijitcom/domain-commercial-document";
import { ExemptionField } from "@handijitcom/domain-commercial-document/react";
import { FormGrid, FormGridItem } from "@handijitcom/ui";
import type { ReactElement } from "react";
import { useState } from "react";

import { ClientField } from "../kit";
import type { Named } from "../kit";

/**
 * What a receipt's invoice waits for: who it is made out to, and why what has no VAT has none. The debt and the payment
 * stay with the receipt's client.
 */
const InvoiceDialog = ({
  client,
  untaxed,
  isSubmitting,
  onClose,
  onChosen,
}: {
  /** The receipt's own. */
  readonly client: Named;
  readonly untaxed: UntaxedLines;
  readonly isSubmitting: boolean;
  readonly onClose: () => void;
  readonly onChosen: (client: string, exemption: string | null) => void;
}): ReactElement => {
  const { term } = useEngine();
  const [chosen, setChosen] = useState<Named | null>(client);
  const [exemption, setExemption] = useState<string | null>(null);
  const isUnsaid = untaxed.unsaid > 0 && exemption === null;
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
        if (chosen !== null && !isUnsaid) onChosen(chosen.id, exemption);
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
        {untaxed.unsaid > 0 && (
          <FormGridItem span={12}>
            <ExemptionField
              untaxed={untaxed}
              value={exemption}
              onChange={setExemption}
              error={
                isAsked && isUnsaid ? "KDV istisna kodunu seçin." : undefined
              }
            />
          </FormGridItem>
        )}
      </FormGrid>
    </WriteFormDialog>
  );
};

export { InvoiceDialog };
