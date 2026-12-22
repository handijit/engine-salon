import { Field, ScaledInput } from "@handijitcom/ui";
import type { ReactElement } from "react";

/** A whole number with its label: sessions, instalments, days. */
const NumberField = ({
  label,
  value,
  onChange,
  hint,
  error,
  isRequired = false,
}: {
  readonly label: string;
  readonly value: number | null;
  readonly onChange: (value: number | null) => void;
  readonly hint?: string;
  readonly error?: string | undefined;
  readonly isRequired?: boolean;
}): ReactElement => (
  <Field
    label={label}
    isRequired={isRequired}
    error={error}
    {...(hint === undefined ? {} : { hint })}
  >
    {(props) => (
      <ScaledInput
        {...props}
        scaleDigits={0}
        value={value}
        onChange={onChange}
      />
    )}
  </Field>
);

export { NumberField };
