import { useEngine, useFormSave } from "@handijitcom/app-kit/program-react";
import { WriteFormDialog } from "@handijitcom/app-kit/react";
import type { ReactElement } from "react";
import { useState } from "react";

import { WhoField } from "../kit";
import type { Who } from "../kit";

/** Who a receipt is for: a new one is opened for them, one already open is put right. */
const ReceiptWhoDialog = ({
  receipt,
  who: given,
  onClose,
  onSaved,
}: {
  /** The open receipt that is put right; none: a new one. */
  readonly receipt?: { readonly id: string; readonly version: number };
  readonly who?: Who;
  readonly onClose: () => void;
  readonly onSaved: (id: string) => void;
}): ReactElement => {
  const { call, lower } = useEngine();
  const [opened] = useState<Who>(given ?? { client: null, name: "" });
  const [who, setWho] = useState(opened);
  const save = useFormSave(["client", "walk_in_name"]);
  return (
    <WriteFormDialog
      isOpen
      onClose={onClose}
      title={
        receipt === undefined ? "Yeni fiş" : `Fişin ${lower("client")} bilgisi`
      }
      submitLabel={receipt === undefined ? "Fişi aç" : "Kaydet"}
      isSubmitting={save.isSaving}
      isDirty={who.client?.id !== opened.client?.id || who.name !== opened.name}
      error={save.error}
      onSubmit={async () => {
        let id = "";
        const isDone = await save.run(async () => {
          ({ id } = await call<{ id: string }>("billing.receipt:save", {
            ...receipt,
            client: who.client?.id ?? null,
            walk_in_name: who.client === null ? who.name : null,
          }));
        });
        if (isDone) onSaved(id);
      }}
      size="compact"
      testId="receipt-who-dialog"
    >
      <WhoField
        value={who}
        onChange={setWho}
        hint="Kaydı olmayanın yalnız adını yazın; o zaman fişin tamamı ödenir."
        error={save.fieldError("client") ?? save.fieldError("walk_in_name")}
      />
    </WriteFormDialog>
  );
};

export { ReceiptWhoDialog };
