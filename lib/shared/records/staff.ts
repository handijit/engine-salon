import { SKILL_FIELDS, STAFF_FIELDS } from "@handijitcom/domain-employee";
import type { FieldIssue } from "@handijitcom/data";
import { defineRecord } from "@handijitcom/engine-kit";

import { valueRef } from "../lists";
import { RESOURCE_KINDS } from "./catalog";
import { GENDERS } from "./party";

const WEEKDAYS = Object.freeze([
  { value: "1", label: "Pazartesi" },
  { value: "2", label: "Salı" },
  { value: "3", label: "Çarşamba" },
  { value: "4", label: "Perşembe" },
  { value: "5", label: "Cuma" },
  { value: "6", label: "Cumartesi" },
  { value: "7", label: "Pazar" },
] as const);

/** How a person earns: a share of the work, the rent of a chair paid by them, or both. */
const EARNING_MODELS = Object.freeze([
  { value: "commission", label: "Prim" },
  { value: "chair_rent", label: "Koltuk kirası" },
  { value: "mixed", label: "Prim ve koltuk kirası" },
] as const);

const RENT_PERIODS = Object.freeze([
  { value: "weekly", label: "Haftalık" },
  { value: "monthly", label: "Aylık" },
] as const);

type HoursRow = {
  readonly day: string;
  readonly start: string;
  readonly end: string;
};

/** The hours' and the rent's own rules. */
const staffIssues = (row: {
  readonly hours?: unknown;
  readonly earning_model?: unknown;
  readonly rent_amount?: unknown;
  readonly rent_period?: unknown;
}): FieldIssue[] => {
  const hours = [...(row.hours as readonly HoursRow[])].sort((a, b) =>
    `${a.day}${a.start}`.localeCompare(`${b.day}${b.start}`)
  );
  const issues: FieldIssue[] = [];
  const isBroken = hours.some((each, index) => {
    const before = hours[index - 1];
    return (
      each.end <= each.start ||
      (before !== undefined &&
        before.day === each.day &&
        before.end > each.start)
    );
  });
  if (isBroken)
    issues.push({
      field: "hours",
      message: "Bitiş başlangıçtan sonra olmalı; saatler üst üste gelmez.",
    });
  if (row.earning_model !== "commission") {
    if (!row.rent_amount)
      issues.push({ field: "rent_amount", message: "Kira tutarını yazın." });
    if (!row.rent_period)
      issues.push({ field: "rent_period", message: "Kira dönemini seçin." });
  }
  return issues;
};

/** Çalışan (`staff.employee`): domain-employee's card, `salon_staff_profile` and the plan. */
const EMPLOYEE = defineRecord({
  id: "employee",
  module: "staff",
  class: "main",
  channel: "staff.employee",
  terms: { one: "staff", many: "staff.plural" },
  fields: {
    name: STAFF_FIELDS.name,
    phone: STAFF_FIELDS.phone,
    primary_role: valueRef(
      "staff_role",
      { term: "staffRole" },
      {
        required: true,
      }
    ),
    roles: {
      kind: "ref-list",
      label: "Diğer görevleri",
      record: "staff_role",
      display: "label",
      table: "salon_value_item",
    },
    gender: {
      kind: "choice",
      label: "Cinsiyet",
      required: true,
      default: "unspecified",
      options: GENDERS,
    },
    skills: { ...STAFF_FIELDS.skills, label: { term: "skill.plural" } },
    devices: {
      kind: "ref-list",
      label: "Kullanabildiği cihazlar",
      record: "resource",
      display: "name",
      table: "scheduling_resource",
    },
    certificate: {
      kind: "text",
      label: "Belgesi",
      maxLength: 120,
      help: "Ustalık ya da kurs belgesi; bilgilendirme formunda yazar.",
    },
    hours: {
      kind: "rows",
      label: "Çalışma saatleri",
      maxRows: 21,
      columns: {
        day: {
          kind: "choice",
          label: "Gün",
          required: true,
          options: WEEKDAYS,
        },
        start: { kind: "time-of-day", label: "Başlangıç", required: true },
        end: { kind: "time-of-day", label: "Bitiş", required: true },
      },
    },
    earning_model: {
      kind: "choice",
      label: "Kazanç",
      required: true,
      default: "commission",
      options: EARNING_MODELS,
    },
    rent_amount: {
      kind: "number",
      label: "Koltuk kirası",
      scale: "kurus",
      min: 1,
    },
    rent_period: {
      kind: "choice",
      label: "Kira dönemi",
      options: RENT_PERIODS,
    },
    hired_on: STAFF_FIELDS.hired_on,
    left_on: { ...STAFF_FIELDS.left_on, readOnly: true },
    note: STAFF_FIELDS.note,
    active: { ...STAFF_FIELDS.active, readOnly: true },
  },
  title: "name",
  rules: staffIssues,
  list: {
    columns: [
      { field: "name" },
      { field: "primary_role", sortable: false },
      { field: "phone", sortable: false, priority: 2 },
      { field: "earning_model", sortable: false, priority: 1 },
    ],
    defaultSort: { field: "name", direction: "asc" },
    filters: [
      { id: "active", label: "Çalışıyor", field: "active", kind: "boolean" },
    ],
  },
  import: {
    key: "name",
    headers: {
      name: ["ad", "personel", "çalışan", "ad soyad"],
      primary_role: ["görev", "unvan"],
      phone: ["telefon", "cep"],
      hired_on: ["işe giriş", "başlama tarihi"],
    },
  },
  export: {
    columns: [
      "name",
      "phone",
      "primary_role",
      "earning_model",
      "rent_amount",
      "hired_on",
      "left_on",
    ],
  },
  print: false,
});

/** Yetkinlik (`staff.skill`): what a service asks of who does it. */
const SKILL = defineRecord({
  id: "skill",
  module: "staff",
  class: "main",
  channel: "staff.skill",
  terms: { one: "skill", many: "skill.plural" },
  fields: {
    name: SKILL_FIELDS.name,
    active: SKILL_FIELDS.active,
  },
  title: "name",
  list: {
    columns: [{ field: "name" }, { field: "active", sortable: false }],
    defaultSort: { field: "name", direction: "asc" },
    filters: [
      { id: "active", label: "Kullanımda", field: "active", kind: "boolean" },
    ],
  },
  import: false,
  export: false,
  print: false,
});

/** Yer ve cihaz (`resources.resource`): a place or a device one client has at a time. */
const RESOURCE = defineRecord({
  id: "resource",
  module: "resources",
  class: "main",
  channel: "resources.resource",
  terms: { one: "resource", many: "resource.plural" },
  fields: {
    name: { kind: "text", label: "Ad", required: true, search: true },
    kind: {
      kind: "choice",
      label: "Tür",
      required: true,
      default: "chair",
      options: RESOURCE_KINDS,
    },
    capacity: {
      kind: "integer",
      label: "Aynı anda kaç kişi",
      required: true,
      default: 1,
      min: 1,
      max: 50,
    },
    prep_min: {
      kind: "integer",
      label: "Sonrası hazırlık (dk)",
      required: true,
      default: 0,
      min: 0,
      max: 240,
    },
    room: {
      kind: "ref",
      label: "Bulunduğu oda",
      record: "resource",
      display: "name",
      table: "scheduling_resource",
    },
    tags: {
      kind: "ref-list",
      label: "Uygun cilt tipleri",
      record: "eligibility_tag",
      display: "label",
      table: "salon_value_item",
      help: "Boş bırakılırsa herkese uygundur.",
    },
    counter_limit: {
      kind: "integer",
      label: "Bakım sınırı (atış)",
      min: 1,
      help: "Sayaç sınırın yüzde 90'ına gelince uyarılır.",
    },
    counter: { kind: "integer", label: "Sayaç (atış)", readOnly: true },
    active: { kind: "boolean", label: "Kullanımda", default: true },
  },
  title: "name",
  rules: (row) =>
    row.kind === "device"
      ? []
      : [
          ...(row.counter_limit === null
            ? []
            : [
                {
                  field: "counter_limit",
                  message: "Bakım sınırı yalnız cihazda olur.",
                },
              ]),
          ...((row.tags as readonly string[]).length === 0
            ? []
            : [
                {
                  field: "tags",
                  message: "Uygun cilt tipleri yalnız cihazda olur.",
                },
              ]),
          ...(row.room === null
            ? []
            : [
                {
                  field: "room",
                  message: "Bulunduğu oda yalnız cihazda olur.",
                },
              ]),
        ],
  list: {
    columns: [
      { field: "name" },
      { field: "kind" },
      { field: "counter", sortable: false, priority: 1 },
    ],
    defaultSort: { field: "name", direction: "asc" },
    filters: [
      { id: "kind", label: "Tür", field: "kind", kind: "choice" },
      { id: "active", label: "Kullanımda", field: "active", kind: "boolean" },
    ],
  },
  import: false,
  print: false,
});

export { EARNING_MODELS, EMPLOYEE, RESOURCE, SKILL, WEEKDAYS };
