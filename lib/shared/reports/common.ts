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

export type { Term };
export { groupFilter, MONTH_FILTER, staffFilter, valueLabel };
