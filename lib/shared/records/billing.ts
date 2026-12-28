import { documentFields } from "@handijitcom/domain-commercial-document";
import { defineRecord } from "@handijitcom/engine-kit";

import { omit } from "../omit";

/** Where a receipt stands: its own state, then how its unpaid part does (ux/salon.md section 3). */
const RECEIPT_STATUSES = Object.freeze([
  { value: "open", label: "Açık" },
  { value: "credit", label: "Veresiye" },
  { value: "overdue", label: "Vadesi geçti" },
  { value: "paid", label: "Ödendi" },
  { value: "partly_returned", label: "Kısmen iade edildi" },
  { value: "returned", label: "İade edildi" },
  { value: "refund", label: "İade" },
] as const);

const RECEIPT_KINDS = Object.freeze([
  { value: "sale", label: "Satış" },
  { value: "refund", label: "İade" },
] as const);

/** Where a deposit stands (`salon_deposit.status`). */
const DEPOSIT_STATUSES: Readonly<Record<string, string>> = Object.freeze({
  requested: "İstendi",
  held: "Alındı",
  applied: "Mahsup edildi",
  refunded: "İade",
  forfeited: "Yandı",
});

/**
 * Fiş (`billing.receipt`): what a client had in one visit and how it was paid. Its lines, payments
 * and closing are the receipt page's own operations; the record opens one and names its client.
 */
const RECEIPT = defineRecord({
  id: "receipt",
  module: "billing",
  class: "main",
  channel: "billing.receipt",
  terms: { one: "receipt", many: "receipt.plural" },
  fields: {
    number: { kind: "text", label: "Fiş no", readOnly: true, search: true },
    date: { kind: "date", label: "Tarih", readOnly: true },
    time: { kind: "text", label: "Saat", readOnly: true },
    client: {
      kind: "ref",
      label: { term: "client" },
      record: "client",
      display: "name",
      table: "salon_client",
    },
    walk_in_name: {
      kind: "text",
      label: "Adı",
      maxLength: 120,
      help: "Kişi kaydı açılmayacaksa yazılır; o zaman fişin tamamı ödenir.",
    },
    client_name: { kind: "text", label: "Kime", readOnly: true },
    kind: {
      kind: "choice",
      label: "Tür",
      readOnly: true,
      options: RECEIPT_KINDS,
    },
    status: {
      kind: "choice",
      label: "Durum",
      readOnly: true,
      options: RECEIPT_STATUSES,
    },
    total: { kind: "number", label: "Tutar", scale: "kurus", readOnly: true },
    discount: {
      kind: "number",
      label: "İskonto",
      scale: "kurus",
      readOnly: true,
    },
    open_debt: {
      kind: "number",
      label: "Kalan borç",
      scale: "kurus",
      readOnly: true,
    },
    paid: { kind: "number", label: "Ödenen", scale: "kurus", readOnly: true },
    work: { kind: "text", label: "Yapılanlar", readOnly: true },
    phone: { kind: "phone", label: "Telefon", readOnly: true },
  },
  // Its number is given at the close: until then it is known by whose it is.
  title: "client_name",
  rules: (row) =>
    row.client === null && String(row.walk_in_name ?? "").trim() === ""
      ? [
          {
            field: "client",
            message: "Kayıtlı birini seçin ya da adını yazın.",
          },
        ]
      : [],
  list: {
    columns: [
      { field: "number", sortable: false },
      { field: "date" },
      { field: "time", sortable: false, priority: 3 },
      { field: "client_name", sortable: false },
      { field: "status", sortable: false, priority: 1 },
      { field: "total", sortable: false },
      { field: "open_debt", sortable: false, priority: 2 },
    ],
    defaultSort: { field: "date", direction: "desc" },
    filters: [
      { id: "date", label: "Tarih", field: "date", kind: "date-range" },
      { id: "status", label: "Durum", field: "status", kind: "choice" },
      { id: "client", label: { term: "client" }, field: "client", kind: "ref" },
    ],
  },
  import: false,
  export: {
    columns: [
      "client_name",
      "work",
      "discount",
      "total",
      "paid",
      "open_debt",
      "status",
      "number",
      "date",
      "time",
      "phone",
    ],
  },
  print: false,
});

/** Fatura (`billing.invoice`): a sales invoice made from a closed receipt, or its return. */
const INVOICE = defineRecord({
  id: "invoice",
  module: "billing",
  class: "main",
  channel: "billing.invoice",
  terms: { one: "invoice", many: "invoice.plural" },
  fields: {
    // Made whole from the receipt: what stays unpaid is the receipt's debt with its own day, and
    // nobody writes a note on it.
    ...omit(documentFields(), "account", "due_date", "note"),
    client: {
      kind: "ref",
      label: { term: "client" },
      record: "client",
      display: "name",
      table: "salon_client",
      readOnly: true,
    },
    receipt: { kind: "text", label: { term: "receipt" }, readOnly: true },
    work: { kind: "text", label: "Yapılanlar", readOnly: true },
    phone: { kind: "phone", label: "Telefon", readOnly: true },
    lacks_e_document: {
      kind: "boolean",
      label: "e-Belgesi girilmemiş",
      readOnly: true,
    },
  },
  title: "number",
  list: {
    columns: [
      { field: "number" },
      { field: "date" },
      { field: "party_name" },
      { field: "status", sortable: false, priority: 1 },
      { field: "payable" },
      { field: "e_document_number", sortable: false, priority: 2 },
    ],
    defaultSort: { field: "date", direction: "desc" },
    filters: [
      { id: "date", label: "Tarih", field: "date", kind: "date-range" },
      { id: "status", label: "Durum", field: "status", kind: "choice" },
      { id: "type", label: "Tür", field: "document_type", kind: "choice" },
      {
        id: "no-e-document",
        label: "e-Belgesi girilmemiş",
        field: "lacks_e_document",
        kind: "boolean",
      },
    ],
  },
  import: false,
  export: {
    columns: [
      "number",
      "date",
      "party_name",
      "phone",
      "work",
      "status",
      "subtotal",
      "vat_total",
      "payable",
      "e_document_number",
    ],
  },
  print: false,
});

export { DEPOSIT_STATUSES, INVOICE, RECEIPT, RECEIPT_KINDS, RECEIPT_STATUSES };
