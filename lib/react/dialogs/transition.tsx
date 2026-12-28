import { useAcceptQuestion, WriteFormDialog } from "@handijitcom/app-kit/react";
import { useEngine, useFormSave } from "@handijitcom/app-kit/program-react";
import { CONFIRM_METHODS } from "@handijitcom/engine-salon";
import {
  ChipGroup,
  DateField,
  Field,
  FormGrid,
  FormGridItem,
  formatMoney,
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

/** What becomes of the deposit of a visit given up. */
const FATES = [
  { value: "returned", label: "Geri verdim" },
  { value: "kept", label: "Hesabında kalsın" },
  { value: "forfeited", label: "İade edilmez" },
] as const;
const FATES_SAID: Readonly<Record<string, string>> = {
  returned: "Para bugün, alındığı kasadan çıkar.",
  kept: "Sonraki ödemesinden düşülür.",
  forfeited: "Kapora sizde kalır; müşteri artık kullanamaz.",
};

/** How a visit was confirmed, or why it is given up or put off and when to call again. */
const TransitionDialog = ({
  appointment,
  deposit = 0,
  change,
  onClose,
  onDone,
}: {
  readonly appointment: string;
  /** The money taken for it and not used yet: a visit given up asks what becomes of it. */
  readonly deposit?: number;
  readonly change: Change;
  readonly onClose: () => void;
  readonly onDone: () => void;
}): ReactElement => {
  const { call } = useEngine();
  const ask = useAcceptQuestion();
  const words = WORDS[change];
  const [method, setMethod] = useState<string>("phone");
  const [reason, setReason] = useState<string | null>(null);
  const [returnOn, setReturnOn] = useState("");
  const [note, setNote] = useState("");
  const [fate, setFate] = useState<string | null>(null);
  const save = useFormSave(["reason", "returnOn", "deposit"]);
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
        let isGoneBack = false;
        const isDone = await save.run(async () => {
          const written = await ask((yes) =>
            call<object>("calendar.appointment.transition", {
              ...yes,
              appointment,
              transition: change,
              ...(change === "confirm"
                ? { method }
                : {
                    ...(reason === null ? {} : { reason }),
                    note,
                  }),
              ...(change === "cancel" && fate !== null
                ? { deposit: fate }
                : {}),
              ...(change === "postpone"
                ? { returnOn: returnOn === "" ? null : returnOn }
                : {}),
            })
          );
          isGoneBack = written === null;
        });
        if (isDone && !isGoneBack) onDone();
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
          {change === "cancel" && deposit > 0 && (
            <FormGridItem span={12}>
              <Field
                label={`${formatMoney(deposit)} kapora alındı`}
                hint={fate === null ? undefined : FATES_SAID[fate]}
                isRequired
                error={save.fieldError("deposit")}
              >
                {({ id }) => (
                  <ChipGroup<string>
                    id={id}
                    label="Kapora"
                    options={[...FATES]}
                    value={fate}
                    onChange={setFate}
                  />
                )}
              </Field>
            </FormGridItem>
          )}
          <FormGridItem span={12}>
            <ReasonField
              isRequired={change !== "cancel"}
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
  isRequired = true,
}: {
  readonly channel: string;
  readonly value: string | null;
  readonly onChange: (reason: string) => void;
  readonly error?: string | undefined;
  readonly label?: string;
  readonly isRequired?: boolean;
}): ReactElement => {
  const reasons = useValues(channel);
  return (
    <Field label={label} isRequired={isRequired} error={error}>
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
