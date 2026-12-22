import { defineRecord } from "@handijitcom/engine-kit";

import { valueRef } from "../lists";

/** Where an appointment stands (`salon_appointment.status`; ux/salon.md section 3). */
const APPOINTMENT_STATUSES = Object.freeze([
  { value: "planned", label: "Planlandı" },
  { value: "confirmed", label: "Teyit edildi" },
  { value: "arrived", label: "Geldi" },
  { value: "in_service", label: "Hizmette" },
  { value: "completed", label: "Kasaya gönderildi" },
  { value: "invoiced", label: "Ödendi" },
  { value: "no_show", label: "Gelmedi" },
  { value: "cancelled", label: "İptal" },
  { value: "postponed", label: "Ertelendi" },
] as const);

type AppointmentStatus = (typeof APPOINTMENT_STATUSES)[number]["value"];

/** The statuses whose steps still hold their people and places. */
const HELD_STATUSES: readonly AppointmentStatus[] = Object.freeze([
  "planned",
  "confirmed",
  "arrived",
  "in_service",
  "completed",
  "invoiced",
]);
/** The statuses in which an appointment may still move or change. */
const OPEN_STATUSES: readonly AppointmentStatus[] = Object.freeze([
  "planned",
  "confirmed",
  "arrived",
]);

/** What moves an appointment on (`calendar.appointment.transition`); `undo` goes one back. */
const TRANSITIONS = Object.freeze([
  "confirm",
  "arrive",
  "start",
  "complete",
  "no_show",
  "cancel",
  "postpone",
  "undo",
] as const);

type AppointmentTransition = (typeof TRANSITIONS)[number];

/** How the client said they come. */
const CONFIRM_METHODS = Object.freeze([
  { value: "phone", label: "Telefonla" },
  { value: "message", label: "Mesajla" },
  { value: "in_person", label: "Yüz yüze" },
] as const);

/**
 * Randevu (`calendar.appointment`): one visit with its services. It is booked, moved and closed by
 * the calendar's own operations; the record keeps its note and where it came from.
 */
const APPOINTMENT = defineRecord({
  id: "appointment",
  module: "calendar",
  class: "main",
  channel: "calendar.appointment",
  terms: { one: "appointment", many: "appointment.plural" },
  fields: {
    date: { kind: "date", label: "Tarih", readOnly: true },
    time: { kind: "text", label: "Saat", readOnly: true },
    ends: { kind: "text", label: "Bitiş", readOnly: true },
    client: {
      kind: "ref",
      label: { term: "client" },
      record: "client",
      display: "name",
      table: "salon_client",
      readOnly: true,
    },
    client_name: { kind: "text", label: "Kim", readOnly: true, search: true },
    services: { kind: "text", label: "Hizmet", readOnly: true },
    staff_names: { kind: "text", label: { term: "staff" }, readOnly: true },
    status: {
      kind: "choice",
      label: "Durum",
      readOnly: true,
      options: APPOINTMENT_STATUSES,
    },
    source_channel: valueRef("source_channel", { term: "sourceChannel" }, {}),
    note: { kind: "text", label: "Not", multiline: true, maxLength: 1000 },
  },
  title: "client_name",
  list: {
    columns: [
      { field: "date" },
      { field: "time", sortable: false },
      { field: "client_name", sortable: false },
      { field: "services", sortable: false, priority: 2 },
      { field: "staff_names", sortable: false, priority: 1 },
      { field: "status", sortable: false },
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
      "date",
      "time",
      "client_name",
      "services",
      "staff_names",
      "status",
      "note",
    ],
  },
  print: false,
});

export type { AppointmentStatus, AppointmentTransition };
export {
  APPOINTMENT,
  APPOINTMENT_STATUSES,
  CONFIRM_METHODS,
  HELD_STATUSES,
  OPEN_STATUSES,
  TRANSITIONS,
};
