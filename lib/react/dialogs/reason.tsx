import { WriteFormDialog } from "@handijitcom/app-kit/react";
import { Field, Textarea } from "@handijitcom/ui";
import type { ReactElement } from "react";
import { useState } from "react";

import { useSave } from "../kit";

/** An act that asks only why (an alert closed, a deposit kept). */
const ReasonDialog = ({
  title,
  description,
  submitLabel,
  onSubmit,
  onClose,
}: {
  readonly title: string;
  readonly description?: string;
  readonly submitLabel: string;
  /** Does it and closes the dialog; a refusal stays on it. */
  readonly onSubmit: (reason: string) => Promise<void>;
  readonly onClose: () => void;
}): ReactElement => {
  const [reason, setReason] = useState("");
  const save = useSave(["reason"]);
  return (
    <WriteFormDialog
      isOpen
      onClose={onClose}
      title={title}
      {...(description === undefined ? {} : { description })}
      submitLabel={submitLabel}
      isSubmitting={save.isSaving}
      isDirty={reason !== ""}
      error={save.error}
      onSubmit={async () => {
        await save.run(() => onSubmit(reason));
      }}
      size="compact"
      testId="reason-dialog"
    >
      <Field label="Neden" isRequired error={save.fieldError("reason")}>
        {(props) => (
          <Textarea
            {...props}
            rows={3}
            value={reason}
            onChange={(event) => setReason(event.target.value)}
          />
        )}
      </Field>
    </WriteFormDialog>
  );
};

export { ReasonDialog };
