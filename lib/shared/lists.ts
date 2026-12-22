import { defineRecord } from "@handijitcom/engine-kit";
import type { FieldDef, RecordDefinition } from "@handijitcom/engine-kit";

/** An entry of a value list a program starts with. */
type ValueSeed = {
  /** What the engine's tables keep; never changes. */
  readonly code: string;
  readonly label: string;
  /** A region's treatment time in minutes. */
  readonly minutes?: number;
};

const SEEDS = {
  service_group: [
    { code: "hair", label: "Saç" },
    { code: "care", label: "Bakım" },
    { code: "nails", label: "El ve ayak" },
    { code: "other", label: "Diğer" },
  ],
  source_channel: [
    { code: "walk_in", label: "Kapıdan" },
    { code: "referral", label: "Tavsiye" },
    { code: "instagram", label: "Instagram" },
    { code: "google", label: "Google" },
    { code: "other", label: "Diğer" },
  ],
  staff_role: [
    { code: "master", label: "Usta" },
    { code: "assistant", label: "Asistan" },
    { code: "reception", label: "Karşılama" },
  ],
  alert_kind: [
    { code: "allergy", label: "Alerji" },
    { code: "health", label: "Sağlık durumu" },
    { code: "other", label: "Diğer" },
  ],
  attribute: [],
  eligibility_tag: [],
  cancel_reason: [
    { code: "client_request", label: "Müşteri istedi" },
    { code: "staff_absent", label: "Çalışan gelemedi" },
    { code: "other", label: "Diğer" },
  ],
  postpone_reason: [
    { code: "client_request", label: "Müşteri istedi" },
    { code: "health", label: "Sağlık nedeniyle" },
    { code: "other", label: "Diğer" },
  ],
  photo_angle: [
    { code: "front", label: "Ön" },
    { code: "left", label: "Sol yan" },
    { code: "right", label: "Sağ yan" },
    { code: "back", label: "Arka" },
    { code: "close", label: "Yakın" },
  ],
  objection: [
    { code: "price", label: "Fiyat" },
    { code: "time", label: "Süre" },
    { code: "result", label: "Sonuç kaygısı" },
    { code: "other", label: "Diğer" },
  ],
  lost_reason: [
    { code: "price", label: "Fiyatı uymadı" },
    { code: "no_answer", label: "Ulaşılamadı" },
    { code: "elsewhere", label: "Başka yere gitti" },
    { code: "other", label: "Diğer" },
  ],
  event_kind: [
    { code: "wedding", label: "Gelin" },
    { code: "engagement", label: "Nişan" },
    { code: "henna", label: "Kına" },
    { code: "special", label: "Özel gün" },
  ],
} satisfies Readonly<Record<string, readonly ValueSeed[]>>;

/** A value list of `salon_value_list` by its code. */
type ValueListCode = keyof typeof SEEDS;

/** What each list starts with; a sector gives its own (`lists` of `defineSalonProgram`). */
const VALUE_SEEDS: Readonly<Record<ValueListCode, readonly ValueSeed[]>> =
  Object.freeze(SEEDS);

const VALUE_LISTS = Object.freeze(
  Object.keys(VALUE_SEEDS) as ValueListCode[]
) as readonly ValueListCode[];

const TERM_OF: Readonly<Record<ValueListCode, string>> = {
  service_group: "serviceGroup",
  source_channel: "sourceChannel",
  staff_role: "staffRole",
  alert_kind: "alertKind",
  attribute: "attribute",
  eligibility_tag: "eligibilityTag",
  cancel_reason: "cancelReason",
  postpone_reason: "postponeReason",
  photo_angle: "photoAngle",
  objection: "objection",
  lost_reason: "lostReason",
  event_kind: "eventKind",
};
const MODULE_OF: Readonly<Record<ValueListCode, string>> = {
  service_group: "catalog",
  source_channel: "party",
  staff_role: "staff",
  alert_kind: "party",
  attribute: "catalog",
  eligibility_tag: "resources",
  cancel_reason: "calendar",
  postpone_reason: "calendar",
  photo_angle: "attachments",
  objection: "leads",
  lost_reason: "leads",
  event_kind: "leads",
};

const listRecord = (list: ValueListCode): RecordDefinition =>
  defineRecord({
    id: list,
    module: MODULE_OF[list],
    class: "main",
    channel: `core.${list.replace("_", "-")}`,
    terms: { one: TERM_OF[list], many: `${TERM_OF[list]}.plural` },
    fields: {
      label: {
        kind: "text",
        label: "Ad",
        required: true,
        search: true,
        maxLength: 80,
      },
      ...(list === "attribute"
        ? {
            minutes: {
              kind: "integer",
              label: "Süre (dk)",
              min: 1,
              max: 600,
            } as const,
          }
        : {}),
      active: { kind: "boolean", label: "Kullanımda", default: true },
    },
    title: "label",
    list: {
      columns: [{ field: "label" }, { field: "active" }],
      defaultSort: { field: "label", direction: "asc" },
      filters: [
        { id: "active", label: "Kullanımda", field: "active", kind: "boolean" },
      ],
    },
    import: false,
    export: false,
    print: false,
  }) as RecordDefinition;

/** A record per value list, in the order of `VALUE_LISTS`. */
const VALUE_LIST_RECORDS: readonly RecordDefinition[] = Object.freeze(
  VALUE_LISTS.map(listRecord)
);

/** A field that names one value of a list; the engine's tables keep its code. */
const valueRef = <More extends object>(
  list: ValueListCode,
  label: FieldDef["label"],
  more: More
): {
  readonly kind: "ref";
  readonly label: FieldDef["label"];
  readonly record: ValueListCode;
  readonly display: "label";
  readonly table: "salon_value_item";
} & More => ({
  kind: "ref" as const,
  label,
  record: list,
  display: "label",
  table: "salon_value_item",
  ...more,
});

export type { ValueListCode, ValueSeed };
export { VALUE_LIST_RECORDS, VALUE_LISTS, VALUE_SEEDS, valueRef };
