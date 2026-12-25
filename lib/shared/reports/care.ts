import { addDays, zonedTimeToInstant } from "@handijitcom/date";
import type { ReportDefinition } from "@handijitcom/report";

import { SALON_RECORD_TYPES } from "../documents";
import { FOLLOWUP_KINDS, MANUAL_FOLLOWUP } from "../followups";
import { MONTH_FILTER, valueLabel } from "./common";
import type { Term } from "./common";

/** The instant a day ends at in Turkey, as the ledgers write one. */
const dayEnd = (day: string): string =>
  new Date(zonedTimeToInstant(addDays(day, 1), "00:00")).toISOString();

/**
 * The packages and what was left of them at the end of the day asked about (R06): the sessions, the
 * last day and the status come from what the ledger held by then, so a session used, given back or
 * refunded later, more time, a freeze or a package sold later changes no past day. A merged
 * client's packages are told under the card that stayed.
 */
const packages = (term: Term): ReportDefinition => ({
  id: "packages",
  group: "packages",
  title: `${term("package.plural")} ve kalan seanslar`,
  description:
    "Seçilen günün sonunda paketlerin kullanılan ve kalan seansları, kalanların tutarı, son kullanma günü.",
  keywords: "paket seans kalan süresi dolan hak",
  source: ({ today }) => ({
    sql: `WITH line AS (
        SELECT l.package_id AS package_id, l.sessions AS sessions, l.line_amount AS amount,
          SUM(CASE m.kind WHEN 'close' THEN 0 ELSE m.units END) AS remaining,
          SUM(m.extend_days) AS extended, MAX(m.kind = 'close') AS is_closed
        FROM salon_package_line l JOIN entitlement_movement m
          ON m.package_id = l.entitlement_package_id AND m.created_at < ?2
        WHERE l.deleted_at IS NULL GROUP BY l.id),
      stood AS (
        SELECT package_id, SUM(sessions) AS total, SUM(remaining) AS remaining,
          SUM(amount * remaining / sessions) AS left_amount, MAX(extended) AS extended,
          MAX(is_closed) AS is_closed
        FROM line GROUP BY package_id),
      package AS (
        SELECT k.*, z.total - z.remaining AS used, z.remaining AS remaining,
          z.left_amount AS left_amount, z.is_closed AS is_closed,
          date(k.expires_on, z.extended || ' days') AS ends_on
        FROM salon_package k JOIN stood z ON z.package_id = k.id WHERE k.deleted_at IS NULL)
      SELECT k.id AS id, k.sold_on AS date, k.package_no AS number, c.name AS client_name,
        c.name_sort AS name_sort, k.name AS name, k.used AS used, k.remaining AS remaining,
        k.ends_on AS expires_on,
        CASE WHEN k.is_closed THEN CASE k.status WHEN 'refunded' THEN 'İade edildi' ELSE 'İptal' END
          WHEN k.remaining = 0 THEN 'Bitti'
          WHEN k.ends_on < ?1 THEN 'Süresi doldu'
          WHEN EXISTS (SELECT 1 FROM entitlement_freeze f
            WHERE f.owner_type = '${SALON_RECORD_TYPES.package}' AND f.owner_id = k.id
              AND f.deleted_at IS NULL AND f.status <> 'cancelled' AND f.starts_on <= ?1
              AND COALESCE(f.ended_on, f.ends_on) >= ?1) THEN 'Donduruldu'
          ELSE 'Aktif' END AS status,
        CASE WHEN k.is_closed THEN 0 ELSE k.left_amount END AS left_amount,
        k.amount AS amount, 1 AS count
      FROM package k JOIN salon_client s ON s.id = k.client_id
      JOIN party_contact c ON c.id = s.contact_id`,
    params: [today as string, dayEnd(today as string)],
  }),
  rowKey: "id",
  columns: [
    { key: "date", label: "Satış", kind: "date", sort: true },
    { key: "number", label: "No", kind: "code" },
    {
      key: "client_name",
      label: term("client"),
      kind: "text",
      sort: "name_sort",
    },
    { key: "name", label: term("package"), kind: "text" },
    { key: "status", label: "Durum", kind: "text" },
    {
      key: "count",
      label: "Adet",
      kind: "integer",
      total: "sum",
      hidden: true,
    },
    { key: "used", label: "Kullanılan", kind: "integer", total: "sum" },
    {
      key: "remaining",
      label: "Kalan",
      kind: "integer",
      total: "sum",
      sort: true,
    },
    { key: "expires_on", label: "Son gün", kind: "date", sort: true },
    { key: "amount", label: "Tutar", kind: "money", total: "sum", sort: true },
    {
      key: "left_amount",
      label: "Kalan seansların tutarı",
      kind: "money",
      total: "sum",
      sort: true,
    },
  ],
  fields: ["name_sort"],
  filters: [
    {
      key: "period",
      label: "Satış",
      type: "dateRange",
      column: "date",
      default: "year",
    },
    {
      key: "today",
      label: "Hangi güne göre",
      type: "date",
      default: "today",
      required: true,
    },
    {
      key: "status",
      label: "Durum",
      type: "choice",
      column: "status",
      options: [
        "Aktif",
        "Donduruldu",
        "Süresi doldu",
        "Bitti",
        "İade edildi",
        "İptal",
      ].map((value) => ({ value, label: value })),
    },
  ],
  groupings: [
    { key: "status", label: "Duruma göre", columns: ["status"] },
    { key: "name", label: `${term("package")} adına göre`, columns: ["name"] },
  ],
  sort: { key: "date", direction: "desc" },
});

/** What was written on the clients to be careful of, a side effect among them (R15). */
const alerts = (term: Term): ReportDefinition => ({
  id: "alerts",
  group: "party",
  title: "Uyarılar",
  description:
    "Alerji, yan etki ve öteki uyarılar; açık olanlar ve kapananlar.",
  keywords: "uyarı alerji yan etki reaksiyon",
  source: `SELECT a.id AS id, a.opened_on AS date, c.name AS client_name,
      ${valueLabel("alert_kind", "a.kind_code")} AS kind, a.body AS body,
      CASE WHEN a.closed_at IS NULL THEN 'Açık' ELSE 'Kapandı' END AS status,
      COALESCE(a.close_reason, '') AS close_reason, 1 AS count
    FROM salon_client_alert a JOIN salon_client s ON s.id = a.client_id
    JOIN party_contact c ON c.id = s.contact_id
    WHERE a.deleted_at IS NULL`,
  rowKey: "id",
  columns: [
    { key: "date", label: "Tarih", kind: "date", sort: true },
    { key: "client_name", label: term("client"), kind: "text" },
    { key: "kind", label: "Tür", kind: "text" },
    { key: "body", label: "Açıklama", kind: "text" },
    { key: "status", label: "Durum", kind: "text" },
    { key: "close_reason", label: "Kapanış nedeni", kind: "text" },
    {
      key: "count",
      label: "Adet",
      kind: "integer",
      total: "sum",
      hidden: true,
      sort: true,
    },
  ],
  filters: [
    {
      key: "period",
      label: "Tarih",
      type: "dateRange",
      column: "date",
      default: "year",
    },
    {
      key: "status",
      label: "Durum",
      type: "choice",
      column: "status",
      options: ["Açık", "Kapandı"].map((value) => ({ value, label: value })),
    },
  ],
  groupings: [{ key: "kind", label: "Türe göre", columns: ["kind"] }],
  sort: { key: "date", direction: "desc" },
});

/** What came of the calls (R08). */
const followups = (term: Term): ReportDefinition => ({
  id: "followups",
  group: "followups",
  title: "Takip dönüşümü",
  description:
    "Listelere girenler: kaçı arandı, kaçına listeden randevu verildi, kaçı geldi.",
  keywords: "takip arama dönüşüm geri gelen",
  source: `SELECT f.id AS id, f.due_on AS date, c.name AS client_name, f.detail AS detail,
      CASE f.trigger_code ${[...FOLLOWUP_KINDS, MANUAL_FOLLOWUP]
        .map(({ id, label }) => `WHEN '${id}' THEN '${label}'`)
        .join(" ")} ELSE '' END AS kind,
      1 AS listed, f.attempts > 0 AND f.result_note NOT LIKE 'Randevusu listeden değil%' AS called,
      f.status = 'booked' AND f.result_note NOT LIKE 'Randevusu listeden değil%' AS booked,
      f.status = 'booked' AND f.result_note LIKE 'Randevusu listeden değil%' AS direct,
      COALESCE(a.status IN ('completed', 'invoiced'), 0) AS came
    FROM reminder_followup f
    LEFT JOIN party_account k ON f.subject_type = 'party.account' AND k.id = f.subject_id
    LEFT JOIN salon_lead l ON f.subject_type = 'salon.lead' AND l.id = f.subject_id
    JOIN party_contact c ON c.id = COALESCE(k.contact_id, l.contact_id)
    LEFT JOIN salon_appointment a ON f.booking_type = 'salon.appointment' AND a.id = f.booking_id
    WHERE f.deleted_at IS NULL`,
  rowKey: "id",
  columns: [
    { key: "kind", label: "Liste", kind: "text" },
    { key: "date", label: "Tarih", kind: "date", sort: true },
    { key: "client_name", label: term("client"), kind: "text" },
    { key: "detail", label: "Neden", kind: "text" },
    {
      key: "listed",
      label: "Listeye giren",
      kind: "integer",
      total: "sum",
      sort: true,
    },
    { key: "called", label: "Aranan", kind: "integer", total: "sum" },
    {
      key: "booked",
      label: "Listeden randevu",
      kind: "integer",
      total: "sum",
      sort: true,
    },
    {
      key: "direct",
      label: "Kendiliğinden randevu",
      kind: "integer",
      total: "sum",
    },
    { key: "came", label: "Gelen", kind: "integer", total: "sum", sort: true },
  ],
  filters: [MONTH_FILTER],
  groupings: [{ key: "kind", label: "Listeye göre", columns: ["kind"] }],
  defaultGrouping: "kind",
  sort: { key: "listed", direction: "desc" },
});

/** The applications to the package they came to (R09). */
const leads = (term: Term): ReportDefinition => ({
  id: "leads",
  group: "leads",
  title: "Başvurudan pakete",
  description:
    "Başvurular nereden geldi, kaçı görüşmeye, kaçı pakete döndü; dönmeyenlerin çekincesi.",
  keywords: "başvuru ön görüşme dönüşüm kaynak çekince reklam",
  source: `SELECT l.id AS id, f.opened_on AS date, c.name AS client_name,
      ${valueLabel("source_channel", "l.source_channel_code")} AS source,
      l.campaign_code AS campaign,
      CASE f.stage WHEN 'new' THEN 'Yeni' WHEN 'consulted' THEN 'Ön görüşme yapıldı'
        WHEN 'waiting' THEN 'Karar bekliyor' WHEN 'won' THEN 'Pakete döndü' ELSE 'Kaybedildi' END AS stage,
      COALESCE((SELECT ${valueLabel("objection", "t.objection_code")} FROM salon_consultation t
        WHERE t.lead_id = l.id AND t.objection_code <> '' AND t.deleted_at IS NULL
        ORDER BY t.consulted_on DESC, t.created_at DESC LIMIT 1), '') AS objection,
      1 AS arrived, EXISTS (SELECT 1 FROM salon_consultation t WHERE t.lead_id = l.id
        AND t.deleted_at IS NULL) AS consulted,
      f.stage = 'won' AS won, f.stage = 'lost' AS lost,
      CASE f.stage WHEN 'won' THEN COALESCE(k.amount, 0) ELSE 0 END AS amount
    FROM salon_lead l JOIN casefile_file f ON f.id = l.casefile_file_id
    JOIN party_contact c ON c.id = l.contact_id
    LEFT JOIN salon_package k ON k.id = f.converted_id
    WHERE l.deleted_at IS NULL`,
  rowKey: "id",
  columns: [
    { key: "date", label: "Tarih", kind: "date", sort: true },
    { key: "client_name", label: "Kim", kind: "text" },
    { key: "source", label: "Nereden geldi", kind: "text" },
    { key: "campaign", label: "Kampanya", kind: "text" },
    { key: "stage", label: "Durum", kind: "text" },
    { key: "objection", label: "Çekincesi", kind: "text" },
    {
      key: "arrived",
      label: "Başvuru",
      kind: "integer",
      total: "sum",
      sort: true,
    },
    { key: "consulted", label: "Görüşme", kind: "integer", total: "sum" },
    {
      key: "won",
      label: "Pakete dönen",
      kind: "integer",
      total: "sum",
      sort: true,
    },
    { key: "lost", label: "Kaybedilen", kind: "integer", total: "sum" },
    {
      key: "amount",
      label: `${term("package")} tutarı`,
      kind: "money",
      total: "sum",
      sort: true,
    },
  ],
  filters: [MONTH_FILTER],
  groupings: [
    { key: "source", label: "Geldiği yere göre", columns: ["source"] },
    {
      key: "campaign",
      label: "Kampanyaya göre",
      columns: ["source", "campaign"],
    },
    { key: "objection", label: "Çekinceye göre", columns: ["objection"] },
  ],
  sort: { key: "date", direction: "desc" },
});

export { alerts, followups, leads, packages };
