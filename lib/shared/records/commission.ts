import type { FieldIssue } from "@handijitcom/data";
import { COMMISSION_RULE_FIELDS } from "@handijitcom/domain-commission";
import { defineRecord } from "@handijitcom/engine-kit";

/** What a rule pays for. */
const COMMISSION_KINDS = Object.freeze([
  { value: "service", label: "Hizmet" },
  { value: "product", label: "Ürün satışı" },
  { value: "package_sale", label: "Paket satışı" },
] as const);

/** What a percentage is taken of. */
const COMMISSION_BASES = Object.freeze([
  { value: "receipt", label: "Fişteki tutar" },
  { value: "collected", label: "Tahsil edilen tutar" },
  { value: "less_cost", label: "Malzeme düşülmüş tutar" },
] as const);

/** Prim kuralı (`commission.rule`): domain-commission's rule with the salon's own scopes. */
const COMMISSION_RULE = defineRecord({
  id: "commission_rule",
  module: "commission",
  class: "main",
  channel: "commission.rule",
  terms: { one: "commissionRule", many: "commissionRule.plural" },
  fields: {
    name: COMMISSION_RULE_FIELDS.name,
    applies_to: {
      kind: "choice",
      label: "Neyden",
      required: true,
      default: "service",
      options: COMMISSION_KINDS,
    },
    service_groups: {
      kind: "ref-list",
      label: "Hizmet grupları",
      record: "service_group",
      display: "label",
      table: "salon_value_item",
      help: "Boş bırakılırsa bütün hizmetler.",
    },
    method: {
      ...COMMISSION_RULE_FIELDS.method,
      label: "Nasıl",
      options: [
        { value: "percent", label: "Yüzde" },
        { value: "per_session", label: "Seans ya da adet başına" },
      ],
    },
    rate: { ...COMMISSION_RULE_FIELDS.rate, label: "Oran (%)", max: 10_000 },
    basis: {
      kind: "choice",
      label: "Hangi tutardan",
      default: "receipt",
      options: COMMISSION_BASES,
    },
    amount: COMMISSION_RULE_FIELDS.amount,
    employee: {
      ...COMMISSION_RULE_FIELDS.employee,
      label: { term: "staff" },
      help: "Boş bırakılırsa herkes.",
    },
    roles: {
      kind: "ref-list",
      label: "Görevler",
      record: "staff_role",
      display: "label",
      table: "salon_value_item",
      help: "Boş bırakılırsa her görev.",
    },
    valid_from: COMMISSION_RULE_FIELDS.valid_from,
    valid_until: COMMISSION_RULE_FIELDS.valid_until,
    active: { ...COMMISSION_RULE_FIELDS.active, label: "Kullanımda" },
    note: COMMISSION_RULE_FIELDS.note,
  },
  title: "name",
  rules: (row): FieldIssue[] => [
    ...(row.method === "percent" && !row.rate
      ? [{ field: "rate", message: "Oranı yazın." }]
      : []),
    ...(row.method === "per_session" && !row.amount
      ? [{ field: "amount", message: "Tutarı yazın." }]
      : []),
    ...(row.applies_to !== "service" &&
    (row.service_groups as readonly string[]).length > 0
      ? [
          {
            field: "service_groups",
            message: "Hizmet grubu yalnız hizmet priminde seçilir.",
          },
        ]
      : []),
  ],
  list: {
    columns: [
      { field: "name" },
      { field: "applies_to", sortable: false },
      { field: "method", sortable: false },
      { field: "rate", sortable: false },
      { field: "amount", sortable: false },
    ],
    defaultSort: { field: "name", direction: "asc" },
    filters: [
      { id: "active", label: "Kullanımda", field: "active", kind: "boolean" },
    ],
  },
  import: false,
  export: {
    columns: ["name", "applies_to", "method", "rate", "amount", "employee"],
  },
  print: false,
});

export { COMMISSION_BASES, COMMISSION_KINDS, COMMISSION_RULE };
