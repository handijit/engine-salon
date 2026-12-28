import { contactFields, contactFilters } from "@handijitcom/domain-party";
import { defineRecord } from "@handijitcom/engine-kit";
import type { FieldMap } from "@handijitcom/engine-kit";

import { valueRef } from "../lists";
import { omit } from "../omit";

const GENDERS = Object.freeze([
  { value: "unspecified", label: "Belirtilmedi" },
  { value: "female", label: "Kadın" },
  { value: "male", label: "Erkek" },
  { value: "other", label: "Diğer" },
] as const);

const CLIENT_STATUSES = Object.freeze([
  { value: "active", label: "Etkin" },
  { value: "passive", label: "Pasif" },
  { value: "blocked", label: "Randevu verilmez" },
] as const);

// The card's fields are domain-party's; those a salon does not ask for are left out, and the
// source is a value of the engine's own list.
const card = omit(
  contactFields({
    kinds: [{ value: "person", label: { term: "client" } }],
    person: true,
  }),
  "kind",
  "source",
  "person_no",
  "card_no",
  "qr_code"
);

const CLIENT_FIELDS: FieldMap = {
  ...card,
  // Beside "Geliş kanalı", domain-party's "Tercih kanalı" does not say of what.
  preferred_channel: {
    ...card.preferred_channel,
    label: "İletişim tercihi",
  } as FieldMap[string],
  client_no: {
    kind: "text",
    label: { term: "client.no" },
    readOnly: true,
    search: true,
  },
  gender: {
    kind: "choice",
    label: "Cinsiyet",
    required: true,
    default: "unspecified",
    options: GENDERS,
  },
  source_channel: valueRef("source_channel", { term: "sourceChannel" }, {}),
  campaign_code: {
    kind: "text",
    label: "Kampanya kodu",
    maxLength: 60,
    search: true,
  },
  skin_type: valueRef(
    "eligibility_tag",
    { term: "eligibilityTag" },
    {
      help: "Cihazlar bununla eşleşir.",
    }
  ),
  preferred_staff: {
    kind: "ref",
    label: "Tercih ettiği çalışan",
    record: "employee",
    display: "name",
    table: "employee_staff",
  },
  warning_note: {
    kind: "text",
    label: "Uyarı notu",
    multiline: true,
    maxLength: 500,
    help: "Randevuda ve fişte adının yanında görünür.",
  },
  deposit_required: {
    kind: "boolean",
    label: "Kapora gerekir",
    help: "Randevu alırken kapora istenir.",
  },
  client_status: {
    kind: "choice",
    label: "Durum",
    required: true,
    default: "active",
    options: CLIENT_STATUSES,
  },
  last_visit: { kind: "date", label: "Son ziyaret", readOnly: true },
  visit_count: { kind: "integer", label: "Ziyaret", readOnly: true },
  last_work: { kind: "text", label: "Son yapılan", readOnly: true },
  last_total: {
    kind: "number",
    label: "Son tutar",
    scale: "kurus",
    readOnly: true,
  },
  next_visit: { kind: "text", label: "Gelecek randevu", readOnly: true },
};

/**
 * Müşteri (`party.client`): domain-party's contact with its TRY account, and `salon_client`
 * beside it. The record's id is the client's (`salon_client.id`).
 */
const CLIENT = defineRecord({
  id: "client",
  module: "party",
  class: "main",
  channel: "party.client",
  terms: { one: "client", many: "client.plural" },
  fields: CLIENT_FIELDS,
  title: "name",
  list: {
    columns: [
      { field: "name" },
      { field: "phone", priority: 1 },
      { field: "last_visit", priority: 2 },
      { field: "visit_count", priority: 3 },
      { field: "balance" },
    ],
    defaultSort: { field: "name", direction: "asc" },
    filters: [
      ...contactFilters(["debtor", "overdue"]),
      {
        id: "source",
        label: { term: "sourceChannel" },
        field: "source_channel",
        kind: "ref",
      },
      {
        id: "staff",
        label: "Tercih ettiği çalışan",
        field: "preferred_staff",
        kind: "ref",
      },
      {
        id: "status",
        label: "Durum",
        field: "client_status",
        kind: "choice",
      },
    ],
  },
  import: {
    duplicates: ["phone"],
    headers: {
      name: ["ad", "müşteri", "müşteri adı", "ad soyad", "isim"],
      phone: ["telefon", "cep", "cep telefonu", "gsm"],
      birth_date: ["doğum günü", "doğum tarihi"],
      opening_balance: ["borç", "bakiye", "veresiye", "önceki borcu"],
      preferred_channel: ["iletişim tercihi", "tercih kanalı"],
      warning_note: ["not", "uyarı"],
    },
  },
  export: {
    columns: [
      "client_no",
      "name",
      "phone",
      "email",
      "gender",
      "birth_date",
      "source_channel",
      "campaign_code",
      "client_status",
      "warning_note",
      "balance",
      "last_visit",
      "last_work",
      "last_total",
      "tax_number",
      "tax_office",
      "address",
      "district",
      "city",
    ],
  },
  print: false,
});

/** Uyarı (`party.alert`): what the staff must know before the client's appointment. */
const ALERT = defineRecord({
  id: "client_alert",
  module: "party",
  class: "main",
  channel: "party.alert",
  terms: { one: "alert", many: "alert.plural" },
  fields: {
    client: {
      kind: "ref",
      label: { term: "client" },
      record: "client",
      display: "name",
      table: "salon_client",
      required: true,
    },
    alert_kind: valueRef("alert_kind", "Tür", { required: true }),
    body: {
      kind: "text",
      label: "Açıklama",
      required: true,
      multiline: true,
      maxLength: 500,
      search: true,
    },
    requires_ack: {
      kind: "boolean",
      label: "Okundu istensin",
      default: false,
      help: "Randevu başlatılırken okunduğu işaretlenir.",
    },
    opened_on: { kind: "date", label: "Açılış", readOnly: true },
    is_open: { kind: "boolean", label: "Açık", readOnly: true },
    close_reason: { kind: "text", label: "Kapanış nedeni", readOnly: true },
  },
  title: "body",
  list: {
    columns: [
      { field: "body" },
      { field: "alert_kind" },
      { field: "opened_on", priority: 1 },
      { field: "is_open", priority: 2 },
    ],
    defaultSort: { field: "opened_on", direction: "desc" },
    filters: [
      {
        id: "client",
        label: { term: "client" },
        field: "client",
        kind: "ref",
      },
      { id: "open", label: "Açık", field: "is_open", kind: "boolean" },
    ],
  },
  import: false,
  export: false,
  print: false,
});

export { ALERT, CLIENT, CLIENT_STATUSES, GENDERS };
