import { defineRecord } from "@handijitcom/engine-kit";

import { FORM_FIELDS_COLUMNS, formFieldIssues } from "../form-fields";

/** The forms a client signs; each has its own printed text (`consent`). */
const FORM_KINDS = Object.freeze([
  { value: "info_consent", label: "Bilgilendirme ve onay" },
  { value: "health_declaration", label: "Sağlık beyanı" },
  { value: "pre_assessment", label: "Ön değerlendirme" },
  { value: "photo_permission", label: "Fotoğraf izni" },
  { value: "disclosure", label: "Aydınlatma metni" },
  { value: "other", label: "Diğer" },
] as const);

type FormKind = (typeof FORM_KINDS)[number]["value"];

/** How often a service asks for a form. */
const FORM_SCOPES = Object.freeze([
  { value: "first_session", label: "İlk seansta" },
  { value: "every_session", label: "Her seansta" },
  { value: "renew_days", label: "Belli günde bir" },
] as const);

/** The kinds whose answers are health data: they are kept only with a consent of their own. */
const HEALTH_FORMS: readonly FormKind[] = Object.freeze([
  "health_declaration",
  "pre_assessment",
]);

type ServiceRow = {
  readonly scope: string;
  readonly renew_days: number | null;
};

/** Form (`documents.form`): what a client reads, fills and signs, and the services that ask for it. */
const FORM = defineRecord({
  id: "form",
  module: "documents",
  class: "main",
  channel: "documents.form",
  terms: { one: "formTemplate", many: "formTemplate.plural" },
  fields: {
    name: {
      kind: "text",
      label: "Ad",
      required: true,
      search: true,
      maxLength: 120,
    },
    kind: {
      kind: "choice",
      label: "Tür",
      required: true,
      default: "info_consent",
      options: FORM_KINDS,
    },
    body: {
      kind: "text",
      label: "Ek metin",
      multiline: true,
      maxLength: 10_000,
      help: "Belgenin yasal metni hazırdır; yalnız eklemek istediğinizi yazın.",
    },
    fields: {
      kind: "rows",
      label: "Doldurulan alanlar",
      maxRows: 40,
      columns: FORM_FIELDS_COLUMNS,
    },
    services: {
      kind: "rows",
      label: "İsteyen hizmetler",
      maxRows: 100,
      columns: {
        service: {
          kind: "ref",
          label: { term: "service" },
          record: "service",
          display: "name",
          table: "salon_service",
          required: true,
        },
        scope: {
          kind: "choice",
          label: "Ne zaman",
          required: true,
          options: FORM_SCOPES,
        },
        renew_days: {
          kind: "integer",
          label: "Gün",
          min: 1,
          max: 3650,
        },
        required: { kind: "boolean", label: "İmzasız başlanmaz" },
      },
    },
    revision: { kind: "integer", label: "Sürüm", readOnly: true },
  },
  title: "name",
  rules: (row) => [
    ...formFieldIssues(row.fields),
    ...((row.services ?? []) as readonly ServiceRow[]).flatMap((service) =>
      service.scope === "renew_days" && service.renew_days === null
        ? [{ field: "services", message: "Kaç günde bir istendiğini yazın." }]
        : []
    ),
    ...(row.kind === "other" && (row.body ?? "") === ""
      ? [{ field: "body", message: "Formun metnini yazın." }]
      : []),
  ],
  list: {
    columns: [
      { field: "name" },
      { field: "kind", sortable: false, priority: 1 },
      { field: "revision", sortable: false, priority: 2 },
    ],
    defaultSort: { field: "name", direction: "asc" },
    filters: [{ id: "kind", label: "Tür", field: "kind", kind: "choice" }],
  },
  import: false,
  export: false,
  print: false,
});

export type { FormKind };
export { FORM, FORM_KINDS, FORM_SCOPES, HEALTH_FORMS };
