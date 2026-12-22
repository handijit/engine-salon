import { addDays } from "@handijitcom/date";

import type { SalonWorld } from "./world";

/** The days a client's usual person is looked for in. */
const USUAL_DAYS = 180;

/**
 * Writes a client's visits again (`salon_client_stats`): a day with a paid receipt or a finished
 * appointment is a visit; the people and the services come from the appointments and the lines.
 */
const refreshStats = (
  { clock, data }: Pick<SalonWorld, "clock" | "data">,
  clientId: string
): void => {
  data.db
    .prepare(
      `WITH work AS (
         SELECT substr(p.starts_local, 1, 10) AS day, p.staff_id AS staff, p.service_id AS service,
           p.starts_local AS at
         FROM salon_appointment a JOIN salon_appointment_step p ON p.appointment_id = a.id
         WHERE a.client_id = ?1 AND a.status IN ('completed', 'invoiced')
           AND a.deleted_at IS NULL AND p.deleted_at IS NULL
         UNION ALL
         SELECT d.date, l.performer_staff_id,
           CASE l.line_kind WHEN 'service' THEN l.source_id END, d.date
         FROM salon_receipt r JOIN commercialdocument_document d ON d.id = r.document_id
         LEFT JOIN salon_receipt_line l ON l.receipt_id = r.id AND l.deleted_at IS NULL
         WHERE r.client_id = ?1 AND r.kind = 'sale' AND r.status = 'closed'
           AND r.appointment_id IS NULL AND r.deleted_at IS NULL
       )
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

export { refreshStats };
