import type { ReportFilter } from "@handijitcom/report";

type Term = (key: string) => string;

/** A value list's label of a code column, as SQL; empty when the code is none of the list's. */
const valueLabel = (list: string, column: string): string =>
  `COALESCE((SELECT i.label FROM salon_value_item i JOIN salon_value_list v ON v.id = i.list_id
    WHERE v.code = '${list}' AND i.code = ${column} AND i.deleted_at IS NULL), '')`;

/** One person; the data process gives the names. */
const staffFilter = (term: Term, column: string): ReportFilter => ({
  key: "staff",
  label: term("staff"),
  type: "choice",
  column,
});

/** One group of services; the data process gives the groups. */
const groupFilter = (term: Term, column: string): ReportFilter => ({
  key: "service_group",
  label: term("serviceGroup"),
  type: "choice",
  column,
});

const MONTH_FILTER: ReportFilter = Object.freeze({
  key: "period",
  label: "Tarih",
  type: "dateRange",
  column: "date",
  default: "month",
});

/**
 * The tips as a period counts them: each on its day, and one taken back on a later day off again
 * on that day; one taken back on its own day is in neither. A pooled tip is its shares.
 */
const TIP_ROWS = `(SELECT p.id AS id, m.date AS date, p.receipt_id AS receipt_id, p.staff_id AS staff_id,
      p.amount AS amount
    FROM salon_tip p JOIN treasury_movement m ON m.id = p.treasury_movement_id
    LEFT JOIN treasury_movement b ON b.id = p.reversed_by
    WHERE p.deleted_at IS NULL AND (p.reversed_by IS NULL OR b.date > m.date)
    UNION ALL
    SELECT p.id || ':back', b.date, p.receipt_id, p.staff_id, -p.amount
    FROM salon_tip p JOIN treasury_movement m ON m.id = p.treasury_movement_id
    JOIN treasury_movement b ON b.id = p.reversed_by AND b.date > m.date
    WHERE p.deleted_at IS NULL)`;

export type { Term };
export { groupFilter, MONTH_FILTER, staffFilter, TIP_ROWS, valueLabel };
