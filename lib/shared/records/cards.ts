import { defineRecord } from "@handijitcom/engine-kit";

import { FORM_FIELDS_COLUMNS, formFieldIssues } from "../form-fields";
import { valueRef } from "../lists";

/** What a card of the client's page is about. */
const CARD_KINDS = Object.freeze([
  { value: "color_formula", label: "Renk formülü" },
  { value: "cut_preference", label: "Kesim tercihi" },
  { value: "skin_profile", label: "Cilt profili" },
  { value: "session_note", label: "Seans notu" },
  { value: "laser_setting", label: "Lazer ayarı" },
  { value: "preference", label: "Tercih" },
  { value: "other", label: "Diğer" },
] as const);

/** Hazır kart (`cards.template`): what is written after a service, and how. */
const CARD_TEMPLATE = defineRecord({
  id: "card_template",
  module: "cards",
  class: "main",
  channel: "cards.template",
  terms: { one: "cardTemplate", many: "cardTemplate.plural" },
  fields: {
    name: {
      kind: "text",
      label: "Ad",
      required: true,
      search: true,
      maxLength: 80,
    },
    kind: {
      kind: "choice",
      label: "Tür",
      required: true,
      default: "other",
      options: CARD_KINDS,
    },
    fields: {
      kind: "rows",
      label: "Alanlar",
      maxRows: 20,
      columns: FORM_FIELDS_COLUMNS,
    },
    services: {
      kind: "rows",
      label: "Yazıldığı hizmetler",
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
        required: { kind: "boolean", label: "Yazılmadan bitmez" },
      },
    },
    has_materials: {
      kind: "boolean",
      label: "Malzeme ve miktarı yazılır",
      default: false,
      help: "Yazılan gram ve mililitre stoktan düşer.",
    },
    prefill: {
      kind: "boolean",
      label: "Son kartla dolu açılır",
      default: true,
    },
    reason_on_change: {
      kind: "boolean",
      label: "Değişince nedeni sorulur",
      default: false,
    },
    per_attribute: {
      kind: "boolean",
      label: "Bölge başına ayrı",
      default: false,
    },
  },
  title: "name",
  rules: (row) =>
    (row.fields as readonly unknown[]).length === 0
      ? [{ field: "fields", message: "En az bir alan ekleyin." }]
      : formFieldIssues(row.fields),
  list: {
    columns: [{ field: "name" }, { field: "kind", sortable: false }],
    defaultSort: { field: "name", direction: "asc" },
  },
  import: false,
  export: false,
  print: false,
});

/**
 * Uygulama kartı (`cards.card`): what was done for a client. It is written by `cards.card.save`;
 * the record itself adds an old one with its words alone.
 */
const CARD = defineRecord({
  id: "card",
  module: "cards",
  class: "main",
  channel: "cards.card",
  terms: { one: "card", many: "card.plural" },
  fields: {
    card_on: { kind: "date", label: "Tarih", required: true },
    client: {
      kind: "ref",
      label: { term: "client" },
      record: "client",
      display: "name",
      table: "salon_client",
      required: true,
    },
    template: {
      kind: "ref",
      label: { term: "cardTemplate" },
      record: "card_template",
      display: "name",
      table: "salon_card_template",
      required: true,
    },
    attribute: valueRef("attribute", { term: "attribute" }, {}),
    staff: {
      kind: "ref",
      label: { term: "staff" },
      record: "employee",
      display: "name",
      table: "employee_staff",
    },
    summary: {
      kind: "text",
      label: "Özet",
      required: true,
      multiline: true,
      maxLength: 1000,
      search: true,
    },
    change_reason: { kind: "text", label: "Değişiklik nedeni", readOnly: true },
  },
  title: "summary",
  list: {
    columns: [
      { field: "card_on" },
      { field: "template", sortable: false, priority: 1 },
      { field: "staff", sortable: false, priority: 2 },
      { field: "summary", sortable: false },
    ],
    defaultSort: { field: "card_on", direction: "desc" },
    filters: [
      { id: "client", label: { term: "client" }, field: "client", kind: "ref" },
      {
        id: "template",
        label: { term: "cardTemplate" },
        field: "template",
        kind: "ref",
      },
    ],
  },
  import: {
    headers: {
      client: ["müşteri", "danışan", "ad soyad"],
      card_on: ["tarih"],
      template: ["kart", "tür"],
      summary: ["formül", "renk", "not", "açıklama"],
    },
  },
  export: {
    columns: ["card_on", "client", "template", "attribute", "staff", "summary"],
  },
  print: false,
});

export { CARD, CARD_KINDS, CARD_TEMPLATE };
