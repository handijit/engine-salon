import { WriteFormDialog } from "@handijitcom/app-kit/react";
import { useEngine, useFormSave } from "@handijitcom/app-kit/program-react";
import { CONFIRM_METHODS } from "@handijitcom/engine-salon";
import {
  ChipGroup,
  DateField,
  Field,
  FormGrid,
  FormGridItem,
  Input,
  Select,
} from "@handijitcom/ui";
import type { ReactElement } from "react";
import { useState } from "react";

import { useValues } from "../kit";

type Change = "confirm" | "cancel" | "postpone";

const WORDS: Readonly<
  Record<
    Change,
    { readonly title: string; readonly submit: string; readonly list: string }
  >
> = {
  confirm: {
    title: "Teyit edildi",
    submit: "Teyit edildi olarak kaydet",
    list: "",
  },
  cancel: {
    title: "Randevuyu iptal et",
    submit: "Randevuyu iptal et",
    list: "core.cancel-reason",
  },
  postpone: {
    title: "Randevuyu ertele",
    submit: "Randevuyu ertele",
    list: "core.postpone-reason",
  },
};

/** How a visit was confirmed, or why it is given up or put off and when to call again. */
const TransitionDialog = ({
  appointment,
  change,
  onClose,
  onDone,
}: {
  readonly appointment: string;
  readonly change: Change;
  readonly onClose: () => void;
  readonly onDone: () => void;
}): ReactElement => {
  const { call } = useEngine();
  const words = WORDS[change];
  const [method, setMethod] = useState<string>("phone");
  const [reason, setReason] = useState<string | null>(null);
  const [returnOn, setReturnOn] = useState("");
  const [note, setNote] = useState("");
  const save = useFormSave(["reason", "returnOn"]);
  return (
    <WriteFormDialog
      isOpen
      onClose={onClose}
      title={words.title}
      submitLabel={words.submit}
      isSubmitting={save.isSaving}
      isDirty={reason !== null || note !== ""}
      error={save.error}
      onSubmit={async () => {
        const isDone = await save.run(() =>
          call("calendar.appointment.transition", {
            appointment,
            transition: change,
            ...(change === "confirm"
              ? { method }
              : {
                  ...(reason === null ? {} : { reason }),
                  note,
                }),
            ...(change === "postpone"
              ? { returnOn: returnOn === "" ? null : returnOn }
              : {}),
          })
        );
        if (isDone) onDone();
      }}
      size="compact"
      testId="transition-dialog"
    >
      {change === "confirm" ? (
        <Field label="Nasıl teyit edildi">
          {({ id }) => (
            <ChipGroup<string>
              id={id}
              label="Nasıl teyit edildi"
              options={[...CONFIRM_METHODS]}
              value={method}
              onChange={(next) => {
                if (next !== null) setMethod(next);
              }}
            />
          )}
        </Field>
      ) : (
        <FormGrid>
          <FormGridItem span={12}>
            <ReasonField
              channel={words.list}
              value={reason}
              onChange={setReason}
              error={save.fieldError("reason")}
            />
          </FormGridItem>
          {change === "postpone" && (
            <FormGridItem span={12}>
              <Field
                label="Ne zaman aransın"
                hint="Yazarsanız o gün Takip'te çıkar."
                error={save.fieldError("returnOn")}
              >
                {(props) => (
                  <DateField
                    {...props}
                    value={returnOn}
                    onChange={(event) => setReturnOn(event.target.value)}
                  />
                )}
              </Field>
            </FormGridItem>
          )}
          <FormGridItem span={12}>
            <Field label="Not">
              {(props) => (
                <Input
                  {...props}
                  value={note}
                  onChange={(event) => setNote(event.target.value)}
                />
              )}
            </Field>
          </FormGridItem>
        </FormGrid>
      )}
    </WriteFormDialog>
  );
};

/** A reason of one of the salon's lists. */
const ReasonField = ({
  channel,
  value,
  onChange,
  error,
  label = "Neden",
}: {
  readonly channel: string;
  readonly value: string | null;
  readonly onChange: (reason: string) => void;
  readonly error?: string | undefined;
  readonly label?: string;
}): ReactElement => {
  const reasons = useValues(channel);
  return (
    <Field label={label} isRequired error={error}>
      {({ id, ...aria }) => (
        <Select<string>
          id={id}
          {...(aria["aria-describedby"] === undefined
            ? {}
            : { "aria-describedby": aria["aria-describedby"] })}
          {...(aria["aria-invalid"] === undefined
            ? {}
            : { "aria-invalid": aria["aria-invalid"] })}
          label={label}
          placeholder="Seçin"
          options={reasons.map((each) => ({
            value: each.id,
            label: each.label,
          }))}
          value={value}
          onChange={onChange}
        />
      )}
    </Field>
  );
};

export type { Change };
export { ReasonField, TransitionDialog };
