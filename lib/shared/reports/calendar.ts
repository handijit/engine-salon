import { calendarHoursOnSql } from "@handijitcom/domain-scheduling";
import type { FilterValues, ReportDefinition } from "@handijitcom/report";

import { MONTH_FILTER, staffFilter, valueLabel } from "./common";
import type { Term } from "./common";

/** The days a report that counts by the period reads; both ends are open when it says all. */
const daysOf = (
  values: FilterValues
): { readonly from: string | null; readonly to: string | null } =>
  (values["period"] ?? { from: null, to: null }) as {
    from: string | null;
    to: string | null;
  };

/**
 * How full the people, the places and the devices were (R02): the minutes they were booked
 * against the hours the salon was open on each day. One taken off the list later is still in the
 * days before, one that came later is not.
 */
const occupancy = (term: Term): ReportDefinition => ({
  id: "occupancy",
  group: "calendar",
  title: "Doluluk",
  description:
    "Çalışanların, yerlerin ve cihazların dolu süresi; salonun açık saatlerine göre.",
  keywords: "doluluk boş koltuk oda kabin cihaz yoğunluk",
  source: (values) => {
    const { from, to } = daysOf(values);
    return {
      sql: `WITH RECURSIVE span AS (
          SELECT COALESCE(?1, MIN(substr(starts_at, 1, 10))) AS first,
            COALESCE(?2, MAX(substr(starts_at, 1, 10))) AS last FROM scheduling_allocation),
        day AS (
          SELECT first AS date FROM span WHERE first IS NOT NULL
          UNION ALL SELECT date(date, '+1 day') FROM day, span WHERE date < last),
        company AS (SELECT id, hours FROM scheduling_calendar WHERE deleted_at IS NULL
          ORDER BY created_at LIMIT 1),
        open AS (
          SELECT COALESCE(SUM((SELECT SUM((unixepoch('2000-01-01 ' || json_extract(h.value, '$.end'))
              - unixepoch('2000-01-01 ' || json_extract(h.value, '$.start'))) / 60)
            FROM json_each(COALESCE(x.hours, ${calendarHoursOnSql("company", "day.date")})) h)), 0) AS minutes
          FROM day JOIN company
          LEFT JOIN scheduling_calendar_exception x ON x.calendar_id = company.id
            AND x.date = day.date AND x.deleted_at IS NULL),
        busy AS (
          SELECT a.resource_id AS resource, COUNT(*) AS times,
            SUM((unixepoch(replace(a.ends_at, 'T', ' ')) - unixepoch(replace(a.starts_at, 'T', ' '))) / 60) AS minutes
          FROM scheduling_allocation a, span
          WHERE a.starts_at >= span.first AND a.starts_at < date(span.last, '+1 day')
          GROUP BY a.resource_id)
        SELECT r.id AS id, r.name AS name, r.name_sort AS name_sort,
          CASE WHEN r.subject_type = 'employee.staff' THEN 1 WHEN r.kind = 'device' THEN 3 ELSE 2 END AS kind_order,
          CASE WHEN r.subject_type = 'employee.staff' THEN '${term("staff")}' WHEN r.kind = 'device' THEN '${term("device")}'
            ELSE 'Yer' END AS kind,
          COALESCE(busy.times, 0) AS times, COALESCE(busy.minutes, 0) AS busy_minutes,
          open.minutes AS open_minutes,
          CASE WHEN open.minutes = 0 THEN 0
            ELSE COALESCE(busy.minutes, 0) * 10000 / open.minutes END AS filled
        FROM scheduling_resource r JOIN open LEFT JOIN busy ON busy.resource = r.id
        WHERE busy.times > 0 OR ((?2 IS NULL OR report_day(r.created_at) <= ?2)
          AND (r.deleted_at IS NULL OR report_day(r.deleted_at) > ?2))`,
      params: [from, to],
    };
  },
  rowKey: "id",
  columns: [
    { key: "kind", label: "Tür", kind: "text", sort: "kind_order" },
    { key: "name", label: "Ad", kind: "text", sort: "name_sort" },
    { key: "times", label: "İşlem", kind: "integer", total: "sum", sort: true },
    {
      key: "busy_minutes",
      label: "Dolu (dk)",
      kind: "integer",
      total: "sum",
      sort: true,
    },
    { key: "open_minutes", label: "Açık (dk)", kind: "integer" },
    { key: "filled", label: "Doluluk", kind: "pct", sort: true },
  ],
  fields: ["name_sort", "kind_order"],
  filters: [
    { key: "period", label: "Tarih", type: "dateRange", default: "month" },
  ],
  sort: { key: "filled", direction: "desc" },
});

/** Who did not come, who cancelled and who put it off, with the reason (R05). */
const missed = (term: Term): ReportDefinition => ({
  id: "missed",
  group: "calendar",
  title: "Gelmeyenler ve iptaller",
  description: "Gelinmeyen, iptal edilen ve ertelenen randevular, nedeniyle.",
  keywords: "gelmedi iptal erteleme no-show neden",
  source: `SELECT a.id AS id, substr(p.starts_local, 1, 10) AS date, substr(p.starts_local, 12) AS time,
      COALESCE(c.name, a.walk_in_name) AS client_name, q.name AS service, p.staff_id AS staff_id,
      COALESCE(e.name, '') AS staff,
      CASE a.status WHEN 'no_show' THEN 'Gelmedi' WHEN 'cancelled' THEN 'İptal' ELSE 'Ertelendi' END AS status,
      CASE a.status WHEN 'cancelled' THEN ${valueLabel("cancel_reason", "a.cancel_reason_code")}
        WHEN 'postponed' THEN ${valueLabel("postpone_reason", "a.postpone_reason_code")}
        ELSE '' END AS reason, 1 AS count
    FROM salon_appointment a JOIN salon_appointment_step p ON p.appointment_id = a.id AND p.seq = 1
      AND p.deleted_at IS NULL
    JOIN product_product q ON q.id = p.service_id
    LEFT JOIN employee_staff e ON e.id = p.staff_id
    LEFT JOIN salon_client s ON s.id = a.client_id LEFT JOIN party_contact c ON c.id = s.contact_id
    WHERE a.deleted_at IS NULL AND a.status IN ('no_show', 'cancelled', 'postponed')`,
  rowKey: "id",
  fields: ["staff_id"],
  columns: [
    { key: "date", label: "Tarih", kind: "date", sort: true },
    { key: "time", label: "Saat", kind: "text" },
    { key: "client_name", label: term("client"), kind: "text" },
    { key: "service", label: term("service"), kind: "text" },
    { key: "staff", label: term("staff"), kind: "text" },
    { key: "status", label: "Durum", kind: "text" },
    { key: "reason", label: "Neden", kind: "text" },
    { key: "count", label: "Adet", kind: "integer", total: "sum", sort: true },
  ],
  filters: [MONTH_FILTER, staffFilter(term, "staff_id")],
  groupings: [
    { key: "reason", label: "Nedene göre", columns: ["status", "reason"] },
    { key: "staff", label: `${term("staff")} başına`, columns: ["staff"] },
  ],
  sort: { key: "date", direction: "desc" },
});

/** The hours of the day: how many came in each and how long they waited (R11). */
const hours: ReportDefinition = {
  id: "hours",
  group: "calendar",
  title: "Saatlik yoğunluk",
  description: "Hangi saatte kaç randevu başladı, başlaması ne kadar gecikti.",
  keywords: "yoğunluk saat bekleme gecikme",
  source: (values) => {
    const { from, to } = daysOf(values);
    return {
      sql: `SELECT substr(p.starts_local, 12, 2) AS id, substr(p.starts_local, 12, 2) || ':00' AS hour,
          COUNT(*) AS count,
          CAST(ROUND(AVG(CASE WHEN p.actual_start_at IS NOT NULL THEN
            MAX(0, unixepoch(p.actual_start_at) - (unixepoch(replace(p.starts_local, 'T', ' ')) - 10800)) / 60.0
            END)) AS INTEGER) AS waited
        FROM salon_appointment_step p JOIN salon_appointment a ON a.id = p.appointment_id
        WHERE p.seq = 1 AND p.deleted_at IS NULL AND a.deleted_at IS NULL
          AND a.status NOT IN ('no_show', 'cancelled', 'postponed')
          AND (?1 IS NULL OR p.starts_local >= ?1) AND (?2 IS NULL OR p.starts_local < date(?2, '+1 day'))
        GROUP BY substr(p.starts_local, 12, 2)`,
      params: [from, to],
    };
  },
  rowKey: "id",
  columns: [
    { key: "hour", label: "Saat", kind: "text", sort: "id" },
    {
      key: "count",
      label: "Randevu",
      kind: "integer",
      total: "sum",
      sort: true,
    },
    {
      key: "waited",
      label: "Ortalama gecikme (dk)",
      kind: "integer",
      sort: true,
    },
  ],
  filters: [
    { key: "period", label: "Tarih", type: "dateRange", default: "month" },
  ],
  sort: { key: "hour", direction: "asc" },
};

export { hours, missed, occupancy };
