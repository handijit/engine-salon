import { defineRecord } from "@handijitcom/engine-kit";

import { valueRef } from "../lists";

/** How far an application has come (ux/salon.md section 3): the stages of its case file. */
const LEAD_STAGES = Object.freeze([
  { value: "new", label: "Yeni" },
  { value: "consulted", label: "Ön görüşme yapıldı" },
  { value: "waiting", label: "Karar bekliyor" },
  { value: "won", label: "Pakete döndü" },
  { value: "lost", label: "Kaybedildi" },
] as const);
type LeadStage = (typeof LEAD_STAGES)[number]["value"];

/** What came of a consultation; a package's sale is written by the sale itself. */
const CONSULTATION_RESULTS = Object.freeze([
  { value: "pending", label: "Karar bekliyor" },
  { value: "thinking", label: "Düşünüyor" },
  { value: "no_answer", label: "Ulaşılamadı" },
  { value: "declined", label: "Vazgeçti" },
  { value: "package_sold", label: "Paket aldı" },
] as const);
type ConsultationResult = (typeof CONSULTATION_RESULTS)[number]["value"];

const EVENT_STATUSES = Object.freeze([
  { value: "open", label: "Hazırlanıyor" },
  { value: "done", label: "Tamamlandı" },
  { value: "cancelled", label: "İptal" },
] as const);

const STAFF = {
  kind: "ref",
  label: { term: "staff" },
  record: "employee",
  display: "name",
  table: "employee_staff",
} as const;
const CLIENT_REF = {
  kind: "ref",
  label: { term: "client" },
  record: "client",
  display: "name",
  table: "salon_client",
} as const;

/** Başvuru (`leads.lead`): somebody who asked, before they are a client. */
const LEAD = defineRecord({
  id: "lead",
  module: "leads",
  class: "main",
  channel: "leads.lead",
  terms: { one: "lead", many: "lead.plural" },
  fields: {
    name: { kind: "text", label: "Ad soyad", required: true, search: true },
    phone: { kind: "phone", label: "Telefon", required: true, search: true },
    source_channel: valueRef("source_channel", "Nereden geldi", {
      required: true,
    }),
    campaign: { kind: "text", label: "Kampanya", maxLength: 80 },
    interests: {
      kind: "ref-list",
      label: "İlgilendiği hizmetler",
      record: "service",
      display: "name",
      table: "salon_service",
    },
    staff: { ...STAFF, label: "Sorumlu" },
    note: { kind: "text", label: "Not", multiline: true, maxLength: 1000 },
    stage: {
      kind: "choice",
      label: "Durum",
      readOnly: true,
      options: LEAD_STAGES,
    },
    client: { ...CLIENT_REF, readOnly: true },
    arrived_on: { kind: "date", label: "Geliş", readOnly: true },
    return_on: { kind: "date", label: "Dönüş günü", readOnly: true },
    lost_reason: { kind: "text", label: "Kaybetme nedeni", readOnly: true },
  },
  title: "name",
  list: {
    columns: [
      { field: "arrived_on" },
      { field: "name" },
      { field: "source_channel", sortable: false, priority: 1 },
      { field: "return_on", sortable: false, priority: 2 },
      { field: "stage", sortable: false },
    ],
    defaultSort: { field: "arrived_on", direction: "desc" },
    filters: [
      { id: "stage", label: "Durum", field: "stage", kind: "choice" },
      {
        id: "source",
        label: "Nereden geldi",
        field: "source_channel",
        kind: "ref",
      },
    ],
  },
  import: {
    // The same telephone is the same person, whichever form they filled.
    key: "phone",
    headers: {
      name: ["ad", "ad soyad", "isim", "full name", "full_name"],
      phone: ["telefon", "cep", "phone number", "phone_number"],
      source_channel: ["kaynak", "geliş", "platform", "kanal"],
      campaign: ["kampanya", "campaign name", "campaign_name"],
      note: ["not", "mesaj"],
    },
  },
  export: {
    columns: [
      "arrived_on",
      "name",
      "phone",
      "source_channel",
      "campaign",
      "stage",
      "lost_reason",
    ],
  },
  print: false,
});

/** Ön görüşme (`leads.consultation`): what was advised, what it would cost, what they said. */
const CONSULTATION = defineRecord({
  id: "consultation",
  module: "leads",
  class: "main",
  channel: "leads.consultation",
  terms: { one: "consultation", many: "consultation.plural" },
  fields: {
    lead: {
      kind: "ref",
      label: { term: "lead" },
      record: "lead",
      display: "name",
      table: "salon_lead",
    },
    client: CLIENT_REF,
    person: { kind: "text", label: "Kiminle", readOnly: true, search: true },
    consulted_on: { kind: "date", label: "Tarih", required: true },
    staff: { ...STAFF, label: "Görüşen" },
    recommended: {
      kind: "ref-list",
      label: "Önerilen hizmetler",
      record: "service",
      display: "name",
      table: "salon_service",
    },
    quote: { kind: "number", label: "Verilen fiyat", scale: "kurus", min: 0 },
    objection: valueRef("objection", "Çekincesi", {}),
    note: { kind: "text", label: "Not", multiline: true, maxLength: 1000 },
    return_on: { kind: "date", label: "Dönüş günü" },
    result: {
      kind: "choice",
      label: "Sonuç",
      required: true,
      default: "pending",
      options: CONSULTATION_RESULTS,
    },
  },
  title: "person",
  rules: (row) => [
    ...(row.lead === null && row.client === null
      ? [{ field: "client", message: "Kiminle görüştüğünüzü seçin." }]
      : []),
    ...(row.result === "declined" && row.objection === null
      ? [{ field: "objection", message: "Neden vazgeçtiğini seçin." }]
      : []),
    ...(row.result === "thinking" && row.return_on === null
      ? [{ field: "return_on", message: "Ne zaman aranacağını yazın." }]
      : []),
  ],
  list: {
    columns: [
      { field: "consulted_on" },
      { field: "person", sortable: false },
      { field: "quote", sortable: false, priority: 1 },
      { field: "return_on", priority: 1 },
      { field: "result", sortable: false },
    ],
    defaultSort: { field: "consulted_on", direction: "desc" },
    filters: [
      { id: "result", label: "Sonuç", field: "result", kind: "choice" },
      { id: "lead", label: { term: "lead" }, field: "lead", kind: "ref" },
      { id: "client", label: { term: "client" }, field: "client", kind: "ref" },
    ],
  },
  import: false,
  export: {
    columns: [
      "consulted_on",
      "person",
      "quote",
      "objection",
      "return_on",
      "result",
    ],
  },
  print: false,
});

/** Organizasyon dosyası (`leads.event`): a wedding day or another one, and its people. */
const EVENT_FILE = defineRecord({
  id: "event_file",
  module: "leads",
  class: "main",
  channel: "leads.event",
  terms: { one: "eventFile", many: "eventFile.plural" },
  fields: {
    client: { ...CLIENT_REF, required: true },
    client_name: {
      kind: "text",
      label: { term: "client" },
      readOnly: true,
      search: true,
    },
    event_kind: valueRef("event_kind", "Tür", { required: true }),
    event_on: { kind: "date", label: "Gün", required: true },
    event_time: { kind: "time-of-day", label: "Saat" },
    venue: { kind: "text", label: "Yer", maxLength: 200 },
    trial_on: { kind: "date", label: "Prova günü" },
    amount: {
      kind: "number",
      label: "Anlaşılan tutar",
      scale: "kurus",
      required: true,
      min: 0,
    },
    deposit: { kind: "number", label: "Kapora", scale: "kurus", min: 0 },
    remaining_due_on: { kind: "date", label: "Kalanın ödeme günü" },
    people: {
      kind: "rows",
      label: "Kişiler",
      maxRows: 30,
      columns: {
        name: { kind: "text", label: "Ad", required: true },
        role: { kind: "text", label: "Kim (gelin, anne …)" },
        service: {
          kind: "ref",
          label: { term: "service" },
          record: "service",
          display: "name",
          table: "salon_service",
        },
        staff: STAFF,
        time: { kind: "time-of-day", label: "Saat" },
      },
    },
    note: { kind: "text", label: "Not", multiline: true, maxLength: 1000 },
    status: {
      kind: "choice",
      label: "Durum",
      readOnly: true,
      options: EVENT_STATUSES,
    },
    next_step: { kind: "text", label: "Sıradaki iş", readOnly: true },
    next_step_on: { kind: "date", label: "Günü", readOnly: true },
    paid: { kind: "number", label: "Alınan", scale: "kurus", readOnly: true },
    remaining: {
      kind: "number",
      label: "Kalan",
      scale: "kurus",
      readOnly: true,
    },
  },
  title: "client_name",
  rules: (row) =>
    (row.deposit ?? 0) > row.amount
      ? [
          {
            field: "deposit",
            message: "Kapora anlaşılan tutardan çok olamaz.",
          },
        ]
      : [],
  list: {
    columns: [
      { field: "event_on" },
      { field: "client_name", sortable: false },
      { field: "event_kind", sortable: false, priority: 2 },
      { field: "next_step", sortable: false, priority: 1 },
      { field: "remaining", sortable: false },
      { field: "status", sortable: false },
    ],
    defaultSort: { field: "event_on", direction: "asc" },
    filters: [
      { id: "status", label: "Durum", field: "status", kind: "choice" },
      { id: "client", label: { term: "client" }, field: "client", kind: "ref" },
    ],
  },
  import: false,
  export: {
    columns: [
      "event_on",
      "client_name",
      "event_kind",
      "amount",
      "paid",
      "remaining",
      "status",
    ],
  },
  print: false,
});

export type { ConsultationResult, LeadStage };
export {
  CONSULTATION,
  CONSULTATION_RESULTS,
  EVENT_FILE,
  EVENT_STATUSES,
  LEAD,
  LEAD_STAGES,
};
