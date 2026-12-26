import { debtorsReport, PARTY_TEXTS } from "@handijitcom/domain-party";
import { cashDayReport } from "@handijitcom/domain-treasury";
import type { ReportDefinition, ReportGroup } from "@handijitcom/report";

import { hours, missed, occupancy } from "./reports/calendar";
import { alerts, followups, leads, packages } from "./reports/care";
import { groupFilter, staffFilter, TIP_ROWS } from "./reports/common";
import type { Term } from "./reports/common";
import { materials, performance, profit, stock } from "./reports/work";

/** Raporlar's headings: the modules that have reports, in order. */
const reportGroups = (term: Term): readonly ReportGroup[] => [
  { id: "billing", label: "Kasa ve satış" },
  { id: "party", label: term("client.plural") },
  { id: "calendar", label: "Randevular" },
  { id: "packages", label: "Paketler" },
  { id: "followups", label: "Takip" },
  { id: "leads", label: "Başvurular" },
  { id: "staff", label: "Personel" },
  { id: "stock", label: "Stok ve kârlılık" },
  { id: "resources", label: "Cihazlar" },
];

/** What was sold, line by line: a refund's lines are below zero (R03). */
const sales = (term: Term): ReportDefinition => ({
  id: "sales",
  group: "billing",
  title: "Satış",
  description:
    "Hizmet ve ürün satışları, yapan çalışana ve geliş kanalına göre.",
  keywords: "satış ciro hizmet ürün kampanya",
  source: `SELECT l.id AS id, d.date AS date, d.number AS number,
      COALESCE(d.party_name, '') AS client_name,
      CASE l.line_kind WHEN 'product' THEN 'product' WHEN 'package_sale' THEN 'package'
        ELSE 'service' END AS kind,
      n.description AS name, COALESCE(g.label, '') AS service_group,
      COALESCE(w.name, '') AS performer, e.id AS performer_id, v.group_code AS group_code, COALESCE(h.label, '') AS source_channel,
      COALESCE(s.campaign_code, '') AS campaign,
      CASE r.kind WHEN 'refund' THEN -n.quantity ELSE n.quantity END AS quantity,
      CASE r.kind WHEN 'refund' THEN -n.vat_amount ELSE n.vat_amount END AS vat,
      CASE r.kind WHEN 'refund' THEN -n.payable_amount ELSE n.payable_amount END AS total
    FROM salon_receipt_line l
    JOIN salon_receipt r ON r.id = l.receipt_id AND r.deleted_at IS NULL AND r.status = 'closed'
    JOIN commercialdocument_document d ON d.id = r.document_id
    JOIN commercialdocument_line n ON n.id = l.document_line_id
    LEFT JOIN salon_service v ON v.id = l.source_id
    LEFT JOIN salon_value_item g ON g.code = v.group_code AND g.deleted_at IS NULL
      AND g.list_id = (SELECT id FROM salon_value_list WHERE code = 'service_group' AND deleted_at IS NULL)
    LEFT JOIN employee_staff e ON e.id = l.performer_staff_id
    LEFT JOIN party_contact w ON w.id = e.contact_id
    LEFT JOIN salon_client s ON s.id = r.client_id
    LEFT JOIN party_contact c ON c.id = s.contact_id
    LEFT JOIN salon_value_item h ON h.code = c.source AND h.deleted_at IS NULL
      AND h.list_id = (SELECT id FROM salon_value_list WHERE code = 'source_channel' AND deleted_at IS NULL)
    WHERE l.deleted_at IS NULL AND d.deleted_at IS NULL`,
  rowKey: "id",
  fields: ["performer_id", "group_code"],
  columns: [
    { key: "date", label: "Tarih", kind: "date", sort: true },
    { key: "number", label: term("receipt"), kind: "code" },
    { key: "client_name", label: "Kime", kind: "text" },
    { key: "name", label: "Hizmet ya da ürün", kind: "text" },
    { key: "service_group", label: "Grup", kind: "text" },
    { key: "performer", label: "Yapan", kind: "text" },
    { key: "source_channel", label: "Geliş kanalı", kind: "text" },
    { key: "campaign", label: "Kampanya", kind: "text" },
    { key: "vat", label: "KDV", kind: "money", total: "sum" },
    { key: "total", label: "Tutar", kind: "money", total: "sum", sort: true },
  ],
  filters: [
    {
      key: "date",
      label: "Tarih",
      type: "dateRange",
      column: "date",
      default: "month",
    },
    staffFilter(term, "performer_id"),
    groupFilter(term, "group_code"),
  ],
  groupings: [
    { key: "name", label: "Hizmet ve ürüne göre", columns: ["name"] },
    { key: "service_group", label: "Gruba göre", columns: ["service_group"] },
    {
      key: "source_channel",
      label: "Geliş kanalına göre",
      columns: ["source_channel", "campaign"],
    },
  ],
  sort: { key: "date", direction: "desc" },
});

/** The tips of the days asked about and whose they are; the pool's have nobody yet (R12). */
const tips = (term: Term): ReportDefinition => ({
  id: "tips",
  group: "billing",
  title: "Bahşiş",
  description: "Toplanan bahşişler ve kime yazıldığı; ciroya girmez.",
  keywords: "bahşiş tip",
  source: `SELECT p.id AS id, p.date AS date, d.number AS number,
      COALESCE(e.name, 'Havuzda') AS staff, p.amount AS amount
    FROM ${TIP_ROWS} p JOIN salon_receipt r ON r.id = p.receipt_id
    JOIN commercialdocument_document d ON d.id = r.document_id
    LEFT JOIN employee_staff e ON e.id = p.staff_id`,
  rowKey: "id",
  columns: [
    { key: "date", label: "Tarih", kind: "date", sort: true },
    { key: "staff", label: term("staff"), kind: "text" },
    { key: "number", label: term("receipt"), kind: "code" },
    { key: "amount", label: "Tutar", kind: "money", total: "sum", sort: true },
  ],
  filters: [
    {
      key: "period",
      label: "Tarih",
      type: "dateRange",
      column: "date",
      default: "month",
    },
  ],
  groupings: [
    { key: "staff", label: `${term("staff")} başına`, columns: ["staff"] },
  ],
  sort: { key: "date", direction: "desc" },
});

/** The devices' counters against the limit they are serviced at (R14). */
const deviceCounters = (term: Term): ReportDefinition => ({
  id: "device-counters",
  group: "resources",
  title: "Cihaz sayacı",
  description: "Cihazların atış sayacı ve bakım sınırına kalan.",
  keywords: "cihaz atış bakım sayaç",
  source: `SELECT p.id AS id, r.name AS name, c.value AS counter, p.counter_limit AS counter_limit,
      p.counter_limit - c.value AS remaining
    FROM salon_resource_profile p JOIN scheduling_resource r ON r.id = p.resource_id
    JOIN (SELECT o.id AS object_id, COALESCE((SELECT k.value FROM asset_meter_reading k
        WHERE k.object_id = o.id AND k.kind = 'reading' AND k.voided_by IS NULL ORDER BY k.read_at DESC, k.id DESC LIMIT 1), 0) AS value
      FROM asset_object o) c ON c.object_id = p.asset_object_id
    WHERE p.deleted_at IS NULL AND p.kind_code = 'device'`,
  rowKey: "id",
  columns: [
    { key: "name", label: term("device"), kind: "text" },
    { key: "counter", label: "Sayaç", kind: "integer", sort: true },
    { key: "counter_limit", label: "Bakım sınırı", kind: "integer" },
    { key: "remaining", label: "Kalan atış", kind: "integer", sort: true },
  ],
  sort: { key: "remaining", direction: "asc" },
});

/**
 * The engine's reports (Raporlar) in the program's words: the screen, printout and Excel of each
 * come from its definition. `today` is the program's clock: what is owed and what is left of the
 * packages are always told as they stand today.
 */
const salonReports = (
  term: Term,
  today: () => string
): readonly ReportDefinition[] => [
  cashDayReport({
    id: "cash-day",
    group: "billing",
    partyLabel: term("client"),
    kinds: [{ id: "tip", label: "Bahşiş" }, { id: "refund" }],
  }),
  sales(term),
  tips(term),
  debtorsReport({
    id: "debtors",
    group: "party",
    partyLabel: term("client"),
    today,
    texts: {
      ...PARTY_TEXTS,
      columns: { ...PARTY_TEXTS.columns, accountCode: term("client.no") },
    },
  }),
  alerts(term),
  occupancy(term),
  hours,
  missed(term),
  packages(term, today),
  followups(term),
  leads(term),
  performance(term),
  profit(term),
  materials(term),
  stock(term),
  deviceCounters(term),
];

export { reportGroups, salonReports };
