import { uniqueKey } from "@handijitcom/data";
import type { DataContext } from "@handijitcom/data/sqlite";
import type { RecordServiceRow } from "@handijitcom/engine-kit";
import { salonError } from "@handijitcom/engine-salon";
import { sortKeyTr } from "@handijitcom/tr";

/** The columns a name is kept in, unique among the live records of its table. */
const named = (name: string): Readonly<Record<string, string>> => ({
  name,
  name_sort: sortKeyTr(name),
  code_key: uniqueKey(name),
});

/** Refuses a name another live record of the table has. */
const freeName = (
  data: DataContext,
  table: string,
  name: string,
  own: RecordServiceRow | null
): void => {
  if (
    data.db
      .prepare(
        `SELECT 1 FROM ${table} WHERE code_key = ? AND id <> ? AND deleted_at IS NULL`
      )
      .get(uniqueKey(name), own?.id ?? "") !== undefined
  )
    throw salonError("CONFLICT", "Bu ad kullanılıyor.", "name");
};

export { freeName, named };
