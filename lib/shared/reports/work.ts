import type { ReportDefinition } from "@handijitcom/report";

import {
  groupFilter,
  MONTH_FILTER,
  staffFilter,
  TIP_ROWS,
  valueLabel,
} from "./common";
import type { Term } from "./common";

/** A person's part of a sold line (`x`, `o`) that a refund's line (`n`) gave back, below zero. */
const GIVEN_BACK = `CAST(ROUND(CASE WHEN o.payable_amount > 0
        THEN -1.0 * x.base_amount * n.payable_amount / o.payable_amount
        ELSE -1.0 * x.base_amount * n.quantity / o.quantity END) AS INTEGER)`;

/**
 * What each person did and sold (R04): their parts of the receipts' lines, and their tips. A refund
 * takes their part of what it gave back on its own day; the job goes with the last of the line.
 *
 * A month starts from its documents and a person from their own parts, by the index each has: the
 * index of the days knows the documents that are not deleted, so the source says so. The refunds
 * are the receipts that name a sale, found by that name's index.
 */
const performance = (term: Term): ReportDefinition => ({
  id: "performance",
  group: "staff",
  title: "Çalışan performansı",
  description:
    "Kim ne yaptı, ne sattı: işlem, ciro payı, ürün satışı ve bahşiş.",
  keywords: "performans çalışan ciro prim satış bahşiş",
  source: `SELECT x.id AS id, d.date AS date, d.number AS number, e.id AS staff_id, e.name AS staff,
      e.name_sort AS name_sort, n.description AS name, v.group_code AS group_code,
      l.line_kind <> 'product' AND r.kind = 'sale' AS jobs,
      CASE WHEN l.line_kind = 'product' THEN 0 ELSE x.base_amount END AS service_amount,
      CASE WHEN l.line_kind = 'product' THEN x.base_amount ELSE 0 END AS product_amount, 0 AS tips
    FROM salon_commission_split x JOIN salon_receipt_line l ON l.id = x.receipt_line_id
    JOIN salon_receipt r ON r.id = l.receipt_id JOIN commercialdocument_document d ON d.id = r.document_id
    JOIN commercialdocument_line n ON n.id = l.document_line_id
    JOIN employee_staff e ON e.id = x.staff_id LEFT JOIN salon_service v ON v.id = l.source_id
    WHERE x.reversed_by IS NULL AND x.deleted_at IS NULL AND r.deleted_at IS NULL AND d.deleted_at IS NULL
    UNION ALL
    SELECT x.id || ':' || l.id, d.date, d.number, e.id, e.name, e.name_sort, n.description, v.group_code,
      CASE WHEN l.line_kind <> 'product' AND o.quantity = (SELECT SUM(g.quantity) FROM commercialdocument_line g
        JOIN salon_receipt_line h ON h.document_line_id = g.id WHERE g.source_line_id = o.id AND h.id <= l.id)
        THEN -1 ELSE 0 END,
      CASE WHEN l.line_kind = 'product' THEN 0 ELSE ${GIVEN_BACK} END,
      CASE WHEN l.line_kind = 'product' THEN ${GIVEN_BACK} ELSE 0 END, 0
    FROM salon_receipt r CROSS JOIN salon_receipt_line l ON l.receipt_id = r.id
    CROSS JOIN commercialdocument_document d ON d.id = r.document_id
    CROSS JOIN commercialdocument_line n ON n.id = l.document_line_id
    CROSS JOIN commercialdocument_line o ON o.id = n.source_line_id
    CROSS JOIN salon_receipt_line s ON s.document_line_id = o.id AND s.deleted_at IS NULL
    CROSS JOIN salon_commission_split x ON x.receipt_line_id = s.id AND x.reversed_by IS NULL AND x.deleted_at IS NULL
    JOIN employee_staff e ON e.id = x.staff_id LEFT JOIN salon_service v ON v.id = l.source_id
    WHERE r.refund_of_id > '' AND r.deleted_at IS NULL
    UNION ALL
    SELECT p.id, p.date, d.number, e.id, e.name, e.name_sort, 'Bahşiş', NULL, 0, 0, 0, p.amount
    FROM ${TIP_ROWS} p JOIN salon_receipt r ON r.id = p.receipt_id JOIN commercialdocument_document d ON d.id = r.document_id
    JOIN employee_staff e ON e.id = p.staff_id`,
  rowKey: "id",
  columns: [
    { key: "staff", label: term("staff"), kind: "text", sort: "name_sort" },
    { key: "date", label: "Tarih", kind: "date", sort: true },
    { key: "number", label: term("receipt"), kind: "code" },
    { key: "name", label: "Hizmet ya da ürün", kind: "text" },
    { key: "jobs", label: "İşlem", kind: "integer", total: "sum", sort: true },
    {
      key: "service_amount",
      label: "Hizmet",
      kind: "money",
      total: "sum",
      sort: true,
    },
    {
      key: "product_amount",
      label: "Ürün satışı",
      kind: "money",
      total: "sum",
      sort: true,
    },
    { key: "tips", label: "Bahşiş", kind: "money", total: "sum", sort: true },
  ],
  fields: ["name_sort", "group_code", "staff_id"],
  filters: [
    MONTH_FILTER,
    staffFilter(term, "staff_id"),
    groupFilter(term, "group_code"),
  ],
  groupings: [
    { key: "staff", label: `${term("staff")} başına`, columns: ["staff"] },
  ],
  defaultGrouping: "staff",
  sort: { key: "service_amount", direction: "desc" },
});

/** What a line's materials (`l`) came to after the day of its sale. */
const CHANGED = `COALESCE((SELECT SUM(c.amount) FROM salon_cost_change c
        WHERE c.receipt_line_id = l.id AND c.deleted_at IS NULL), 0)`;

/**
 * What is left of a sale after the tax and the materials (R10). A cost that changed after the day of
 * the sale is on the day it changed, as Kullanılan malzeme has it.
 */
const profit = (term: Term): ReportDefinition => ({
  id: "profit",
  group: "stock",
  title: "Hizmet ve ürün kârlılığı",
  description:
    "KDV'siz satıştan malzeme ve ürün maliyeti düşülünce kalan; personel gideri dahil değildir.",
  keywords: "kâr maliyet malzeme sarf hizmet kârlılık",
  source: `SELECT l.id AS id, d.date AS date, n.description AS name, v.group_code AS group_code,
      COALESCE(${valueLabel("service_group", "v.group_code")}, '') AS service_group,
      CASE l.line_kind WHEN 'product' THEN 'Ürün' WHEN 'package_sale' THEN 'Paket' ELSE 'Hizmet' END AS kind,
      CASE r.kind WHEN 'refund' THEN -n.quantity ELSE n.quantity END AS quantity,
      CASE r.kind WHEN 'refund' THEN n.vat_amount - n.payable_amount
        ELSE n.payable_amount - n.vat_amount END AS net,
      l.material_cost - ${CHANGED} AS cost,
      CASE r.kind WHEN 'refund' THEN n.vat_amount - n.payable_amount
        ELSE n.payable_amount - n.vat_amount END - l.material_cost + ${CHANGED} AS profit
    FROM salon_receipt_line l
    JOIN salon_receipt r ON r.id = l.receipt_id AND r.deleted_at IS NULL AND r.status = 'closed'
    JOIN commercialdocument_document d ON d.id = r.document_id
    JOIN commercialdocument_line n ON n.id = l.document_line_id
    LEFT JOIN salon_service v ON v.id = l.source_id
    WHERE l.deleted_at IS NULL AND d.deleted_at IS NULL
    UNION ALL
    SELECT l.id || ':' || c.changed_on, c.changed_on, n.description, v.group_code,
      COALESCE(${valueLabel("service_group", "v.group_code")}, ''), 'Hizmet', 0, 0, c.amount, -c.amount
    FROM (SELECT receipt_line_id, changed_on, SUM(amount) AS amount FROM salon_cost_change
      WHERE deleted_at IS NULL GROUP BY receipt_line_id, changed_on HAVING SUM(amount) <> 0) c
    JOIN salon_receipt_line l ON l.id = c.receipt_line_id
    JOIN commercialdocument_line n ON n.id = l.document_line_id
    LEFT JOIN salon_service v ON v.id = l.source_id`,
  rowKey: "id",
  columns: [
    { key: "date", label: "Tarih", kind: "date", sort: true },
    { key: "kind", label: "Tür", kind: "text" },
    { key: "name", label: "Hizmet ya da ürün", kind: "text" },
    { key: "service_group", label: "Grup", kind: "text" },
    {
      key: "quantity",
      label: "Adet",
      kind: "quantity",
      decimals: 0,
      total: "sum",
    },
    {
      key: "net",
      label: "Satış (KDV'siz)",
      kind: "money",
      total: "sum",
      sort: true,
    },
    { key: "cost", label: "Malzeme", kind: "money", total: "sum", sort: true },
    { key: "profit", label: "Kalan", kind: "money", total: "sum", sort: true },
  ],
  fields: ["group_code"],
  filters: [MONTH_FILTER, groupFilter(term, "group_code")],
  groupings: [
    { key: "name", label: "Hizmete göre", columns: ["kind", "name"] },
    {
      key: "group",
      label: `${term("serviceGroup")} başına`,
      columns: ["service_group"],
    },
  ],
  defaultGrouping: "name",
  sort: { key: "profit", direction: "desc" },
});

/** What was used, on its day; what was given back on a later day is off again on that day. */
const USE_ROWS = `(SELECT u.id AS id, report_day(u.created_at) AS date, u.variant_id AS variant_id,
      u.service_id AS service_id, u.appointment_id AS appointment_id, u.qty AS qty, u.amount AS amount
    FROM salon_material_use u LEFT JOIN stock_movement b ON b.id = u.reversed_by
    WHERE u.deleted_at IS NULL AND (u.reversed_by IS NULL OR b.date > report_day(u.created_at))
    UNION ALL
    SELECT u.id || ':back', b.date, u.variant_id, u.service_id, u.appointment_id, -u.qty, -u.amount
    FROM salon_material_use u JOIN stock_movement b ON b.id = u.reversed_by
    WHERE u.deleted_at IS NULL AND b.date > report_day(u.created_at))`;

/** What was used in the cabin and what is on the shelf (R10). */
const materials = (term: Term): ReportDefinition => ({
  id: "materials",
  group: "stock",
  title: "Kullanılan malzeme",
  description:
    "Hizmetlerde kullanılan ürünler; uygulama yazılınca ya da fiş kapanınca düşer.",
  keywords: "sarf malzeme kullanım maliyet stok",
  source: `SELECT u.id AS id, u.date AS date, q.name AS product,
      COALESCE(w.name, '') AS service, COALESCE(s.name, '') AS client_name,
      u.qty AS quantity, u.amount AS amount
    FROM ${USE_ROWS} u JOIN product_variant v ON v.id = u.variant_id
    JOIN product_product q ON q.id = v.product_id
    LEFT JOIN product_product w ON w.id = u.service_id
    LEFT JOIN salon_appointment a ON a.id = u.appointment_id
    LEFT JOIN salon_client k ON k.id = a.client_id LEFT JOIN party_contact s ON s.id = k.contact_id`,
  rowKey: "id",
  columns: [
    { key: "date", label: "Tarih", kind: "date", sort: true },
    { key: "product", label: term("product"), kind: "text" },
    { key: "service", label: term("service"), kind: "text" },
    { key: "client_name", label: term("client"), kind: "text" },
    {
      key: "quantity",
      label: "Kullanılan (adet)",
      kind: "quantity",
      total: "sum",
      sort: true,
    },
    {
      key: "amount",
      label: "Maliyet",
      kind: "money",
      total: "sum",
      sort: true,
    },
  ],
  filters: [MONTH_FILTER],
  groupings: [
    { key: "product", label: "Ürüne göre", columns: ["product"] },
    { key: "service", label: "Hizmete göre", columns: ["service"] },
  ],
  defaultGrouping: "product",
  sort: { key: "amount", direction: "desc" },
});

/** What is on the shelf and what it cost (R10). */
const stock = (term: Term): ReportDefinition => ({
  id: "stock",
  group: "stock",
  title: "Stok durumu",
  description: "Eldeki ürünler, maliyetiyle tutarı.",
  keywords: "stok envanter değer eldeki",
  source: `SELECT q.id AS id, q.name AS name, q.name_sort AS name_sort,
      COALESCE(t.quantity, 0) AS quantity, COALESCE(t.value, 0) AS amount,
      CASE WHEN COALESCE(t.quantity, 0) > 0 THEN t.value * 1000000 / t.quantity ELSE 0 END AS cost
    FROM salon_product_profile f JOIN product_product q ON q.id = f.product_id AND q.deleted_at IS NULL
    JOIN product_variant v ON v.product_id = q.id AND v.deleted_at IS NULL
    LEFT JOIN stock_item_total t ON t.variant_id = v.id
    WHERE f.deleted_at IS NULL`,
  rowKey: "id",
  columns: [
    { key: "name", label: term("product"), kind: "text", sort: "name_sort" },
    { key: "quantity", label: "Eldeki", kind: "quantity", sort: true },
    { key: "cost", label: "Birim maliyet", kind: "price" },
    { key: "amount", label: "Tutar", kind: "money", total: "sum", sort: true },
  ],
  fields: ["name_sort"],
  sort: { key: "name", direction: "asc" },
});

export { materials, performance, profit, stock };
