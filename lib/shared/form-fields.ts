import type { Field, FieldInput } from "@handijitcom/domain-dynamic-form";
import type { FieldIssue } from "@handijitcom/data";
import { uniqueKey } from "@handijitcom/data";

/** What a form's or a card's field may be, as its user writes it. */
const FORM_FIELD_KINDS = Object.freeze([
  { value: "text", label: "Yazı" },
  { value: "yes_no", label: "Evet / hayır" },
  { value: "choice", label: "Seçim" },
  { value: "number", label: "Sayı" },
  { value: "table", label: "Tablo" },
] as const);

type FormFieldRow = {
  readonly label: string;
  readonly kind: (typeof FORM_FIELD_KINDS)[number]["value"];
  /** The choices, a number's unit or a table's columns: "Soğuk; Sıcak", "ml", "Ton; Gram (gr)". */
  readonly detail: string | null;
  readonly required: boolean;
};

/** The `rows` field a form and a card write their fields in. */
const FORM_FIELDS_COLUMNS = {
  label: { kind: "text", label: "Alan", required: true, maxLength: 80 },
  kind: {
    kind: "choice",
    label: "Tür",
    required: true,
    options: FORM_FIELD_KINDS,
  },
  detail: {
    kind: "text",
    label: "Seçenekler ya da birim",
    maxLength: 500,
  },
  required: { kind: "boolean", label: "Zorunlu" },
} as const;

const partsOf = (detail: string | null): string[] =>
  (detail ?? "")
    .split(";")
    .map((part) => part.trim())
    .filter((part) => part !== "");

/** Codes made of labels: small letters, digits and `_`, each once. */
const coder = () => {
  const used = new Set<string>();
  return (label: string): string => {
    const folded = uniqueKey(label)
      .toLowerCase()
      .replace(/[^a-z0-9]+/gu, "_")
      .replace(/^[^a-z]+|_+$/gu, "")
      .slice(0, 40);
    const base = folded === "" ? "alan" : folded;
    let code = base;
    for (let next = 2; used.has(code); next += 1)
      code = `${base}_${String(next)}`;
    used.add(code);
    return code;
  };
};

/** "Gram (gr)" is a number in grams; "Ton" is words. */
const UNIT = /^(.*)\((.*)\)$/u;

/** What the user wrote, as domain-dynamic-form keeps it. */
const toFormFields = (rows: readonly FormFieldRow[]): FieldInput[] => {
  const codeOf = coder();
  return rows.map(({ label, kind, detail, required }): FieldInput => {
    const base = { code: codeOf(label), label, required };
    if (kind === "yes_no") return { ...base, kind };
    if (kind === "text")
      return { ...base, kind, multiline: true, maxLength: 1000 };
    if (kind === "number")
      return { ...base, kind, unit: detail?.trim() ?? "", decimals: 2 };
    const inner = coder();
    if (kind === "choice")
      return {
        ...base,
        kind,
        options: partsOf(detail).map((option) => ({
          code: inner(option),
          label: option,
        })),
      };
    return {
      ...base,
      kind,
      columns: partsOf(detail).map((column) => {
        const [, name, unit] = UNIT.exec(column) ?? [];
        return name === undefined
          ? { code: inner(column), label: column, kind: "text" as const }
          : {
              code: inner(name),
              label: name.trim(),
              kind: "number" as const,
              unit: unit as string,
              decimals: 2,
            };
      }),
    };
  });
};

/** The stored fields as the user wrote them. */
const fromFormFields = (fields: readonly Field[]): FormFieldRow[] =>
  fields.map((field) => ({
    label: field.label,
    kind: field.kind as FormFieldRow["kind"],
    required: field.required,
    detail:
      field.kind === "choice"
        ? field.options.map(({ label }) => label).join("; ")
        : field.kind === "number"
          ? field.unit || null
          : field.kind === "table"
            ? field.columns
                .map((column) =>
                  column.kind === "number"
                    ? `${column.label} (${column.unit})`
                    : column.label
                )
                .join("; ")
            : null,
  }));

/** The record's own rule: a choice has two options at least, a table a column. */
const formFieldIssues = (value: unknown): FieldIssue[] =>
  (value as readonly FormFieldRow[]).flatMap(({ label, kind, detail }) => {
    const count = partsOf(detail).length;
    if (kind === "choice" && count < 2)
      return [
        {
          field: "fields",
          message: `“${label}” için seçenekleri noktalı virgülle ayırıp yazın.`,
        },
      ];
    return kind === "table" && count === 0
      ? [
          {
            field: "fields",
            message: `“${label}” tablosunun sütunlarını yazın.`,
          },
        ]
      : [];
  });

export type { FormFieldRow };
export {
  FORM_FIELD_KINDS,
  FORM_FIELDS_COLUMNS,
  formFieldIssues,
  fromFormFields,
  toFormFields,
};
