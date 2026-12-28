import { EXEMPTION_FIELD } from "@handijitcom/domain-commercial-document";
import { PRODUCT_FIELDS } from "@handijitcom/domain-product";
import type { FieldIssue } from "@handijitcom/data";
import { defineRecord } from "@handijitcom/engine-kit";

import { valueRef } from "../lists";

/** The places and devices a step may need (`salon_resource_profile.kind_code`). */
const RESOURCE_KINDS = Object.freeze([
  { value: "chair", label: { term: "chair" } },
  { value: "room", label: { term: "room" } },
  { value: "cabin", label: { term: "cabin" } },
  { value: "wet_area", label: { term: "wetArea" } },
  { value: "device", label: { term: "device" } },
] as const);

/** What a step of a service is: at work, waiting (a colour develops), the finish. */
const STEP_KINDS = Object.freeze([
  { value: "apply", label: "Uygulama" },
  { value: "wait", label: "Bekleme" },
  { value: "finish", label: "Bitiş" },
] as const);

const STOCK_KINDS = Object.freeze([
  { value: "retail", label: "Satış" },
  { value: "cabin", label: "Salonda kullanılır" },
  { value: "both", label: "Satış ve salonda kullanım" },
] as const);

const SERVICE_REF = {
  kind: "ref",
  label: { term: "service" },
  record: "service",
  display: "name",
  table: "salon_service",
} as const;
const ATTRIBUTE_REF = valueRef("attribute", { term: "attribute" }, {});

const active = {
  kind: "boolean",
  label: "Kullanımda",
  default: true,
} as const;
const activeFilter = {
  id: "active",
  label: "Kullanımda",
  field: "active",
  kind: "boolean",
} as const;

/** The rows of a `rows` field, as a rule reads them. */
const rowsOf = <Row>(value: unknown): readonly Row[] => value as readonly Row[];

type StepRow = {
  readonly kind: string;
  readonly commission_share: number | null;
};
type NeedRow = {
  readonly step: number;
  readonly same_as: number | null;
};

/** The steps' own rule: their shares are all empty or make 100%, and a need names a step. */
const serviceIssues = (row: {
  readonly steps?: unknown;
  readonly needs?: unknown;
}): FieldIssue[] => {
  const steps = rowsOf<StepRow>(row.steps);
  const needs = rowsOf<NeedRow>(row.needs);
  const shares = steps.reduce(
    (sum, step) => sum + (step.commission_share ?? 0),
    0
  );
  const issues: FieldIssue[] = [];
  // Without steps the service is one step of its own time (`duration`).
  if (steps.length > 0 && steps.every((step) => step.kind === "wait"))
    issues.push({
      field: "steps",
      message: "Bekleme dışında en az bir adım yazın.",
    });
  if (shares !== 0 && shares !== 10_000)
    issues.push({
      field: "steps",
      message: "Prim payları toplamı %100 olmalı ya da hepsi boş kalmalı.",
    });
  for (const need of needs)
    if (need.step > steps.length)
      issues.push({ field: "needs", message: `${need.step}. adım yok.` });
    else if (need.same_as !== null && need.same_as >= need.step)
      issues.push({
        field: "needs",
        message: "Aynı yer yalnız önceki bir adımdan alınır.",
      });
  return issues;
};

/** Hizmet (`catalog.service`): domain-product's card of kind service and `salon_service`. */
const SERVICE = defineRecord({
  id: "service",
  module: "catalog",
  class: "main",
  channel: "catalog.service",
  terms: { one: "service", many: "service.plural" },
  fields: {
    name: PRODUCT_FIELDS.name,
    service_group: valueRef("service_group", "Grup", { required: true }),
    sale_price: {
      ...PRODUCT_FIELDS.sale_price,
      label: "Fiyat",
      required: true,
    },
    vat_rate: PRODUCT_FIELDS.vat_rate,
    exemption: EXEMPTION_FIELD,
    duration: {
      kind: "integer",
      label: "Süre (dk)",
      min: 1,
      max: 720,
      help: "Boş bırakılırsa 30 dakika; birden çok adımı varsa adımlardan toplanır.",
    },
    steps: {
      kind: "rows",
      label: "Adımlar",
      maxRows: 20,
      columns: {
        name: { kind: "text", label: "Adım", required: true, maxLength: 80 },
        kind: {
          kind: "choice",
          label: "Tür",
          required: true,
          options: STEP_KINDS,
        },
        minutes: {
          kind: "integer",
          label: "Süre (dk)",
          required: true,
          min: 1,
          max: 720,
        },
        role: valueRef("staff_role", { term: "staffRole" }, {}),
        commission_share: {
          kind: "number",
          label: "Prim payı",
          scale: "pct2",
          min: 0,
          max: 10_000,
        },
      },
    },
    needs: {
      kind: "rows",
      label: "Gereken yer ve cihazlar",
      maxRows: 40,
      columns: {
        step: { kind: "integer", label: "Adım no", required: true, min: 1 },
        kind: {
          kind: "choice",
          label: "Yer ya da cihaz",
          required: true,
          options: RESOURCE_KINDS,
        },
        qty: { kind: "integer", label: "Adet", required: true, min: 1, max: 9 },
        same_as: { kind: "integer", label: "Şu adımla aynısı", min: 1 },
      },
    },
    is_regional: {
      kind: "boolean",
      label: "Bölgeye göre yapılır",
      default: false,
    },
    prices: {
      kind: "rows",
      label: "Bölge fiyatları",
      columns: {
        attribute: { ...ATTRIBUTE_REF, required: true },
        price: {
          kind: "number",
          label: "Fiyat",
          scale: "price4",
          required: true,
          min: 0,
        },
      },
    },
    recipe: {
      kind: "rows",
      label: "Kullanılan malzeme",
      columns: {
        product: {
          kind: "ref",
          label: { term: "product" },
          record: "product",
          display: "name",
          table: "product_product",
          required: true,
        },
        qty: {
          kind: "number",
          label: "Miktar",
          scale: "qty4",
          required: true,
          min: 1,
        },
        disposable: { kind: "boolean", label: "Tek kullanımlık" },
      },
    },
    interval_days: {
      kind: "integer",
      label: "Önerilen aralık (gün)",
      min: 1,
      max: 730,
    },
    interval_rule: {
      kind: "ref",
      label: { term: "intervalRule" },
      record: "interval_rule",
      display: "name",
      table: "salon_interval_rule",
    },
    skill: {
      kind: "ref",
      label: { term: "skill" },
      record: "skill",
      display: "name",
      table: "employee_skill",
      help: "Bu hizmeti yalnız bu yetkinliği olanlar yapar.",
    },
    adults_only: {
      kind: "boolean",
      label: "18 yaş altına yapılmaz",
      default: false,
    },
    is_laser: {
      kind: "boolean",
      label: "Lazer ya da IPL epilasyon",
      default: false,
      help: "Bilgilendirme formuna cihaz ve belge satırı eklenir.",
    },
    about: {
      kind: "text",
      label: "Nasıl yapılır",
      multiline: true,
      maxLength: 2000,
      help: "Bilgilendirme formunda yazar; cihazın ve ürünün kılavuzuna göre yazın.",
    },
    effects: {
      kind: "text",
      label: "Görülebilecek etkiler",
      multiline: true,
      maxLength: 2000,
    },
    care: {
      kind: "text",
      label: "Öncesinde ve sonrasında bakım",
      multiline: true,
      maxLength: 2000,
    },
    active,
  },
  title: "name",
  rules: serviceIssues,
  list: {
    columns: [
      { field: "name" },
      { field: "service_group", sortable: false, priority: 1 },
      { field: "duration", sortable: false, priority: 2 },
      { field: "sale_price" },
    ],
    defaultSort: { field: "name", direction: "asc" },
    filters: [
      {
        id: "service-group",
        label: "Grup",
        field: "service_group",
        kind: "ref",
      },
      activeFilter,
    ],
  },
  import: {
    key: "name",
    headers: {
      name: ["ad", "hizmet", "hizmet adı", "işlem"],
      sale_price: ["fiyat", "tutar", "ücret"],
      vat_rate: ["kdv"],
      service_group: ["kategori", "hizmet grubu"],
      duration: ["süre", "dakika"],
    },
  },
  export: {
    columns: ["name", "service_group", "duration", "sale_price", "vat_rate"],
  },
  print: false,
});

/** Hizmet seti (`catalog.serviceSet`): services done one after another under one price. */
const SERVICE_SET = defineRecord({
  id: "service_set",
  module: "catalog",
  class: "main",
  channel: "catalog.service-set",
  terms: { one: "serviceSet", many: "serviceSet.plural" },
  fields: {
    name: { kind: "text", label: "Ad", required: true, search: true },
    steps: {
      kind: "rows",
      label: "Hizmetler",
      maxRows: 20,
      columns: {
        service: { ...SERVICE_REF, required: true },
        minutes: {
          kind: "integer",
          label: "Süre (dk)",
          min: 1,
          max: 720,
        },
        kind: {
          kind: "choice",
          label: "Yer ya da cihaz",
          options: RESOURCE_KINDS,
        },
      },
    },
    transition_min: {
      kind: "integer",
      label: "Hizmetler arası (dk)",
      required: true,
      default: 0,
      min: 0,
      max: 120,
    },
    price: {
      kind: "number",
      label: "Set fiyatı",
      scale: "kurus",
      min: 0,
      help: "Boş bırakılırsa hizmetlerin fiyatları toplanır.",
    },
    duration: { kind: "integer", label: "Süre (dk)", readOnly: true },
    total: {
      kind: "number",
      label: "Fiyat",
      scale: "kurus",
      readOnly: true,
    },
    active,
  },
  title: "name",
  rules: (row) =>
    rowsOf(row.steps).length === 0
      ? [{ field: "steps", message: "En az bir hizmet ekleyin." }]
      : [],
  list: {
    columns: [
      { field: "name" },
      { field: "duration", sortable: false, priority: 1 },
      { field: "total", sortable: false },
    ],
    defaultSort: { field: "name", direction: "asc" },
    filters: [activeFilter],
  },
  import: false,
  print: false,
});

type IntervalRow = {
  readonly from: number;
  readonly to: number | null;
};

/** Aralık kuralı (`catalog.intervalRule`): how many days between one session and the next. */
const INTERVAL_RULE = defineRecord({
  id: "interval_rule",
  module: "catalog",
  class: "main",
  channel: "catalog.interval-rule",
  terms: { one: "intervalRule", many: "intervalRule.plural" },
  fields: {
    name: { kind: "text", label: "Ad", required: true, search: true },
    service: SERVICE_REF,
    attribute: ATTRIBUTE_REF,
    wait_days: {
      kind: "integer",
      label: "Aralık (gün)",
      required: true,
      min: 1,
      max: 730,
    },
    grace_days: {
      kind: "integer",
      label: "Gecikince ara (gün sonra)",
      required: true,
      default: 14,
      min: 0,
      max: 365,
    },
    steps: {
      kind: "rows",
      label: "Seansa göre aralık",
      columns: {
        from: { kind: "integer", label: "Seanstan", required: true, min: 1 },
        to: { kind: "integer", label: "Seansa", min: 1 },
        days: {
          kind: "integer",
          label: "Aralık (gün)",
          required: true,
          min: 1,
          max: 730,
        },
      },
    },
  },
  title: "name",
  rules: (row) => {
    const steps = [...rowsOf<IntervalRow>(row.steps)].sort(
      (a, b) => a.from - b.from
    );
    const isBroken = steps.some((step, index) => {
      const before = steps[index - 1];
      return (
        (step.to !== null && step.to < step.from) ||
        (before !== undefined && (before.to === null || before.to >= step.from))
      );
    });
    return isBroken
      ? [{ field: "steps", message: "Seans aralıkları birbirine girmez." }]
      : [];
  },
  list: {
    columns: [
      { field: "name" },
      { field: "service", sortable: false },
      { field: "attribute", sortable: false, priority: 1 },
      { field: "wait_days", priority: 2 },
    ],
    defaultSort: { field: "name", direction: "asc" },
  },
  import: false,
  print: false,
});

/** Ürün (`catalog.product`): what is sold and what the salon uses. */
const PRODUCT = defineRecord({
  id: "product",
  module: "catalog",
  class: "main",
  channel: "catalog.product",
  terms: { one: "product", many: "product.plural" },
  fields: {
    name: PRODUCT_FIELDS.name,
    barcode: PRODUCT_FIELDS.barcode,
    brand: PRODUCT_FIELDS.brand,
    stock_kind: {
      kind: "choice",
      label: "Kullanım",
      required: true,
      default: "retail",
      options: STOCK_KINDS,
    },
    unit: PRODUCT_FIELDS.unit,
    sale_price: PRODUCT_FIELDS.sale_price,
    // The last delivery writes it too (`stock.receive`).
    purchase_price: {
      ...PRODUCT_FIELDS.purchase_price,
      label: "Son alış fiyatı (KDV dahil)",
    },
    vat_rate: PRODUCT_FIELDS.vat_rate,
    exemption: EXEMPTION_FIELD,
    content_qty: {
      kind: "number",
      label: "İçerik miktarı (gr ya da ml)",
      scale: "qty4",
      min: 1,
      help: "Bir tüpün gramı ya da bir şişenin mililitresi.",
    },
    usage_days: {
      kind: "integer",
      label: "Ortalama kullanım (gün)",
      min: 1,
      max: 730,
    },
    recommendable: {
      kind: "boolean",
      label: "Satarken önerilir",
      default: false,
    },
    critical: {
      kind: "number",
      label: "Kritik seviye",
      scale: "qty4",
      min: 0,
      help: "Stok bunun altına inince sipariş listesine girer.",
    },
    opening: {
      kind: "number",
      label: "Eldeki adet",
      scale: "qty4",
      min: 0,
      help: "Yeni ürünün açılış stoğu; sonrası mal kabul ve sayımladır.",
    },
    on_hand: { kind: "number", label: "Stok", scale: "qty4", readOnly: true },
    below_critical: {
      kind: "boolean",
      label: "Kritik seviyenin altında",
      readOnly: true,
    },
    active,
  },
  title: "name",
  list: {
    columns: [
      { field: "name" },
      { field: "brand", sortable: false, priority: 2 },
      { field: "stock_kind", sortable: false, priority: 1 },
      { field: "on_hand", sortable: false },
      { field: "sale_price" },
    ],
    defaultSort: { field: "name", direction: "asc" },
    filters: [
      {
        id: "stock-kind",
        label: "Kullanım",
        field: "stock_kind",
        kind: "choice",
      },
      {
        id: "critical",
        label: "Kritik seviyenin altında",
        field: "below_critical",
        kind: "boolean",
      },
      activeFilter,
    ],
  },
  import: {
    key: "barcode",
    headers: {
      name: ["ad", "ürün", "ürün adı", "stok adı"],
      barcode: ["barkod", "barkod no"],
      sale_price: ["fiyat", "satış fiyatı"],
      purchase_price: ["alış", "alış fiyatı", "maliyet"],
      vat_rate: ["kdv"],
      critical: ["kritik", "minimum stok"],
      opening: ["stok", "adet", "miktar"],
    },
  },
  export: {
    columns: [
      "name",
      "barcode",
      "brand",
      "stock_kind",
      "unit",
      "on_hand",
      "sale_price",
      "purchase_price",
      "vat_rate",
    ],
  },
  print: false,
});

/** Paket şablonu (`catalog.packageTemplate`): sessions of services sold under one price. */
const PACKAGE_TEMPLATE = defineRecord({
  id: "package_template",
  module: "catalog",
  class: "main",
  channel: "catalog.package-template",
  terms: { one: "packageTemplate", many: "packageTemplate.plural" },
  fields: {
    name: { kind: "text", label: "Ad", required: true, search: true },
    lines: {
      kind: "rows",
      label: "Paketteki hizmetler",
      columns: {
        service: { ...SERVICE_REF, required: true },
        attribute: ATTRIBUTE_REF,
        sessions: {
          kind: "integer",
          label: "Seans",
          required: true,
          min: 1,
          max: 999,
        },
      },
    },
    sessions: { kind: "integer", label: "Seans", readOnly: true },
    price: {
      kind: "number",
      label: "Fiyat",
      scale: "kurus",
      required: true,
      min: 0,
    },
    validity_days: {
      kind: "integer",
      label: "Geçerlilik (gün)",
      min: 1,
      max: 3650,
      help: "Boş bırakılırsa paketin süresi dolmaz.",
    },
    max_installments: {
      kind: "integer",
      label: "En çok taksit",
      required: true,
      default: 1,
      min: 1,
      max: 36,
    },
    active,
  },
  title: "name",
  rules: (row) =>
    rowsOf(row.lines).length === 0
      ? [{ field: "lines", message: "En az bir hizmet ekleyin." }]
      : [],
  list: {
    columns: [
      { field: "name" },
      { field: "sessions", sortable: false, priority: 1 },
      { field: "price" },
    ],
    defaultSort: { field: "name", direction: "asc" },
    filters: [activeFilter],
  },
  import: false,
  print: false,
});

export {
  INTERVAL_RULE,
  PACKAGE_TEMPLATE,
  PRODUCT,
  RESOURCE_KINDS,
  SERVICE,
  SERVICE_SET,
  STEP_KINDS,
  STOCK_KINDS,
};
