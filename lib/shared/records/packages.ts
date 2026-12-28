import { defineRecord } from "@handijitcom/engine-kit";

/** Where a package stands today (ux/salon.md section 3); kept as `active` until it is closed. */
const PACKAGE_STATUSES = Object.freeze([
  { value: "active", label: "Aktif" },
  { value: "ending", label: "Bitiyor" },
  { value: "frozen", label: "Dondurulmuş" },
  { value: "finished", label: "Bitti" },
  { value: "expired", label: "Süresi doldu" },
  { value: "refunded", label: "İade" },
  { value: "cancelled", label: "İptal" },
] as const);

type PackageStatus = (typeof PACKAGE_STATUSES)[number]["value"];

/** A package that is nearly over: one session left, or two weeks. */
const ENDING_SESSIONS = 1;
const ENDING_DAYS = 14;
/** The most sessions of a package's line: its price divides to the kuruş up to here. */
const MAX_SESSIONS = 100;

/**
 * Paket (`packages.package`): sessions of services a client bought. It is sold, frozen and given
 * back by the module's own operations; the record itself adds a package sold before the program,
 * with the sessions left of it.
 */
const PACKAGE = defineRecord({
  id: "package",
  module: "packages",
  class: "main",
  channel: "packages.package",
  terms: { one: "package", many: "package.plural" },
  fields: {
    number: { kind: "text", label: "No", readOnly: true, search: true },
    client: {
      kind: "ref",
      label: { term: "client" },
      record: "client",
      display: "name",
      table: "salon_client",
      required: true,
    },
    client_name: { kind: "text", label: { term: "client" }, readOnly: true },
    name: {
      kind: "text",
      label: "Paket",
      required: true,
      search: true,
      maxLength: 120,
    },
    service: {
      kind: "ref",
      label: { term: "service" },
      record: "service",
      display: "name",
      table: "salon_service",
      required: true,
    },
    sessions: {
      kind: "integer",
      label: "Kalan seans",
      required: true,
      min: 1,
      max: MAX_SESSIONS,
    },
    sold_on: { kind: "date", label: "Satış tarihi", readOnly: true },
    expires_on: { kind: "date", label: "Son kullanma" },
    amount: {
      kind: "number",
      label: "Tutar",
      scale: "kurus",
      readOnly: true,
    },
    total: { kind: "integer", label: "Toplam seans", readOnly: true },
    paid: {
      kind: "number",
      label: "Ödenen",
      scale: "kurus",
      readOnly: true,
    },
    open: {
      kind: "number",
      label: "Kalan borç",
      scale: "kurus",
      readOnly: true,
    },
    phone: { kind: "phone", label: "Telefon", readOnly: true },
    status: {
      kind: "choice",
      label: "Durum",
      readOnly: true,
      options: PACKAGE_STATUSES,
    },
    note: { kind: "text", label: "Not", multiline: true, maxLength: 1000 },
  },
  title: "name",
  list: {
    columns: [
      { field: "client_name", sortable: false },
      { field: "name", sortable: false, priority: 1 },
      { field: "sessions", sortable: false },
      { field: "expires_on", priority: 2 },
      { field: "status", sortable: false },
    ],
    defaultSort: { field: "expires_on", direction: "asc" },
    filters: [
      { id: "status", label: "Durum", field: "status", kind: "choice" },
      { id: "client", label: { term: "client" }, field: "client", kind: "ref" },
    ],
  },
  import: {
    headers: {
      client: ["müşteri", "danışan", "ad soyad"],
      name: ["paket", "paket adı"],
      service: ["hizmet"],
      sessions: ["kalan seans", "kalan"],
      expires_on: ["son kullanma", "son kullanım"],
    },
  },
  export: {
    columns: [
      "number",
      "client_name",
      "phone",
      "name",
      "sold_on",
      "expires_on",
      "total",
      "sessions",
      "amount",
      "paid",
      "open",
      "status",
    ],
  },
  print: false,
});

export type { PackageStatus };
export {
  ENDING_DAYS,
  ENDING_SESSIONS,
  MAX_SESSIONS,
  PACKAGE,
  PACKAGE_STATUSES,
};
