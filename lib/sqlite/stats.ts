import { addDays } from "@handijitcom/date";

import type { SalonWorld } from "./world";

/** The days a client's usual person is looked for in. */
const USUAL_DAYS = 180;

/**
 * What a client had done, by the day (`?1` is the client): a day with a finished appointment or a
 * closed receipt that has none is one visit. The count on the client and the list of the visits
 * both read it, so that they never differ.
 */
const VISIT_WORK = `work AS (
         SELECT substr(p.starts_local, 1, 10) AS day, p.staff_id AS staff, p.service_id AS service,
           p.starts_local AS at, a.id AS appointment, NULL AS receipt
         FROM salon_appointment a JOIN salon_appointment_step p ON p.appointment_id = a.id
         WHERE a.client_id = ?1 AND a.status IN ('completed', 'invoiced')
           AND a.deleted_at IS NULL AND p.deleted_at IS NULL
         UNION ALL
         SELECT d.date, l.performer_staff_id,
           CASE l.line_kind WHEN 'service' THEN l.source_id END, d.date, NULL, r.id
         FROM salon_receipt r JOIN commercialdocument_document d ON d.id = r.document_id
         LEFT JOIN salon_receipt_line l ON l.receipt_id = r.id AND l.deleted_at IS NULL
         WHERE r.client_id = ?1 AND r.kind = 'sale' AND r.status = 'closed'
           AND r.appointment_id IS NULL AND r.deleted_at IS NULL
       )`;

/**
 * Writes a client's visits again (`salon_client_stats`); the people and the services come from the
 * appointments and the lines.
 */
const refreshStats = (
  { clock, data }: Pick<SalonWorld, "clock" | "data">,
  clientId: string
): void => {
  data.db
    .prepare(
      `WITH ${VISIT_WORK}
       INSERT INTO salon_client_stats (client_id, first_visit_on, last_visit_on, visit_count,
         no_show_count, last_staff_id, top_staff_6m_id, last_service_ids_json)
       SELECT ?1, MIN(day), MAX(day), COUNT(DISTINCT day),
         (SELECT COUNT(*) FROM salon_no_show WHERE client_id = ?1 AND reversed_by IS NULL
           AND deleted_at IS NULL),
         (SELECT staff FROM work WHERE staff IS NOT NULL ORDER BY at DESC LIMIT 1),
         (SELECT staff FROM work WHERE staff IS NOT NULL AND day >= ?2
           GROUP BY staff ORDER BY COUNT(DISTINCT day) DESC, MAX(at) DESC LIMIT 1),
         (SELECT COALESCE(json_group_array(DISTINCT service), '[]') FROM work
           WHERE service IS NOT NULL AND day = (SELECT MAX(day) FROM work))
       FROM work WHERE true
       ON CONFLICT (client_id) DO UPDATE SET first_visit_on = excluded.first_visit_on,
         last_visit_on = excluded.last_visit_on, visit_count = excluded.visit_count,
         no_show_count = excluded.no_show_count, last_staff_id = excluded.last_staff_id,
         top_staff_6m_id = excluded.top_staff_6m_id,
         last_service_ids_json = excluded.last_service_ids_json`
    )
    .run(clientId, addDays(clock.today(), -USUAL_DAYS));
};

type VisitRow = {
  /** Its day: a client's visits of one day are one. */
  readonly id: string;
  readonly services: string;
  readonly staff: string;
  readonly appointment: string | null;
  /** What the day's receipts came to. */
  readonly total: number;
  readonly receipts: readonly {
    readonly id: string;
    readonly number: string;
  }[];
};

/** The visits the count counts, the newest first, each with its receipts (none: not opened yet). */
const clientVisits = (
  { data }: Pick<SalonWorld, "data">,
  clientId: string
): readonly VisitRow[] =>
  (
    data.db
      .prepare(
        `WITH ${VISIT_WORK},
         sold AS (
           SELECT DISTINCT w.day AS day, r.id AS id, d.number AS number, d.payable_amount AS total
           FROM work w JOIN salon_receipt r
             ON r.id = w.receipt OR (r.appointment_id = w.appointment AND r.kind = 'sale')
           JOIN commercialdocument_document d ON d.id = r.document_id
           WHERE r.deleted_at IS NULL
         )
         SELECT v.day AS id,
           (SELECT COALESCE(group_concat(name, ', '), '') FROM (SELECT DISTINCT q.name AS name
             FROM work w JOIN product_product q ON q.id = w.service WHERE w.day = v.day)) AS services,
           (SELECT COALESCE(group_concat(name, ', '), '') FROM (SELECT DISTINCT e.name AS name
             FROM work w JOIN employee_staff e ON e.id = w.staff WHERE w.day = v.day)) AS staff,
           (SELECT appointment FROM work w WHERE w.day = v.day AND appointment IS NOT NULL
             ORDER BY at LIMIT 1) AS appointment,
           (SELECT json_group_array(json_object('id', s.id, 'number', s.number))
             FROM sold s WHERE s.day = v.day) AS receipts,
           (SELECT COALESCE(SUM(s.total), 0) FROM sold s WHERE s.day = v.day) AS total
         FROM (SELECT DISTINCT day FROM work) v ORDER BY v.day DESC`
      )
      .all(clientId) as (Omit<VisitRow, "receipts"> & { receipts: string })[]
  ).map((row) => ({
    ...row,
    receipts: JSON.parse(row.receipts) as VisitRow["receipts"],
  }));

export { refreshStats, clientVisits };
