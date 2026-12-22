import { createStore } from "@handijitcom/data/sqlite";
import type { Row } from "@handijitcom/data";
import type { DataContext } from "@handijitcom/data/sqlite";
import type {
  FilterValue,
  RecordService,
  RecordServiceRow,
} from "@handijitcom/engine-kit";
import {
  allOf,
  fieldOf,
  inClause,
  readPage,
  searchClause,
} from "@handijitcom/engine-kit/sqlite";
import type { Clause } from "@handijitcom/engine-kit/sqlite";

import { ENGINE, SALON_TABLE } from "./schema";
import type { SalonTableName } from "./schema";

/** A save as a table record's own part sees it. */
type TableChange = {
  /** A field after the save: the value given, else the stored one, else null. */
  readonly value: (field: string) => unknown;
  readonly previous: RecordServiceRow | null;
};

/** A record over one of the engine's tables (`t`), whose rules a definition cannot say. */
type TableRecordSpec = {
  readonly table: SalonTableName;
  /** The record's fields as columns, beside the common ones; a function reads them each time. */
  readonly select: string | (() => string);
  /** Joins after `<table> t`. */
  readonly joins?: string;
  /** What every row of the record passes. */
  readonly where?: string;
  readonly booleans?: readonly string[];
  /** The fields read beside the row (its child rows). */
  readonly read?: (row: RecordServiceRow) => Readonly<Record<string, unknown>>;
  readonly sorts?: Readonly<Record<string, string>>;
  /** A filter's column, or its clause. */
  readonly filters?: Readonly<
    Record<string, string | ((value: FilterValue) => Clause)>
  >;
  /** The folded search column. Default `t.search`. */
  readonly search?: string;
  /** The order after the one asked for. Default `t.name_sort`. */
  readonly name?: string;
  /** The row's columns after a save. */
  readonly write: (change: TableChange) => Row;
  /** Writes what stands beside the row, in the save's transaction. */
  readonly saved?: (id: string, change: TableChange) => void;
  /** Throws when the record is in use. */
  readonly canRemove?: (row: RecordServiceRow) => void;
};

/** Yes or no as a filter's clause; empty when it is not set. */
const flagClause = (column: string, value: FilterValue): Clause =>
  typeof value === "boolean"
    ? { sql: `${column} = ${value ? 1 : 0}`, params: [] }
    : inClause(column, value);

/** The record service of one of the engine's tables. */
const tableRecord = (
  data: DataContext,
  {
    table,
    select,
    joins = "",
    where = "",
    booleans = [],
    read = () => ({}),
    sorts = {},
    filters = {},
    name = "t.name_sort",
    search: searched = "t.search",
    write,
    saved = () => undefined,
    canRemove = () => undefined,
  }: TableRecordSpec
): Required<Omit<RecordService, "find" | "undoInsert">> => {
  const store = createStore(data, SALON_TABLE[table]);
  const from = `${ENGINE.prefix}${table} t ${joins}`;
  const columns =
    (): string => `t.id AS id, t.version AS version, t.created_at AS created_at,
    t.updated_at AS updated_at, t.deleted_at AS deleted_at, ${typeof select === "string" ? select : select()}`;
  const live = allOf([
    { sql: "t.deleted_at IS NULL", params: [] },
    { sql: where, params: [] },
  ]);
  const asRow = (raw: RecordServiceRow): RecordServiceRow => {
    const row = {
      ...raw,
      ...Object.fromEntries(booleans.map((field) => [field, raw[field] === 1])),
    };
    return { ...row, ...read(row) };
  };
  const get = (id: string): RecordServiceRow | null => {
    const raw = data.db
      .prepare(
        `SELECT ${columns()} FROM ${from} WHERE ${live.sql} AND t.id = ?`
      )
      .get(id) as RecordServiceRow | undefined;
    return raw === undefined ? null : asRow(raw);
  };
  return {
    list: ({ search, filters: asked, sort, offset, limit }) => {
      const direction = sort.direction === "desc" ? "DESC" : "ASC";
      const sorted = sorts[sort.field];
      const page = readPage<RecordServiceRow>(data.db, {
        select: columns(),
        from,
        where: allOf([
          live,
          searchClause(searched, search),
          ...Object.entries(asked).map(([id, value]) => {
            const filter = filters[id] as NonNullable<
              TableRecordSpec["filters"]
            >[string];
            return typeof filter === "string"
              ? flagClause(filter, value)
              : filter(value);
          }),
        ]),
        orderBy:
          sorted === undefined
            ? `${name.replace(/^([^,]+)/, `$1 ${direction}`)}, t.id`
            : `${sorted} ${direction}, ${name}, t.id`,
        offset,
        limit,
      });
      return { rows: page.rows.map(asRow), total: page.total };
    },
    get,
    save: ({ id, version, values }, previous) => {
      const change = { value: fieldOf(values, previous), previous };
      const row = write(change);
      const savedId = (
        id === null
          ? store.insert(row)
          : store.update(id, version as number, row)
      ).id as string;
      saved(savedId, change);
      return savedId;
    },
    remove: ({ id, version }, previous) => {
      canRemove(previous);
      store.remove(id, version);
    },
    restore: ({ id, version }) => {
      store.restore(id, version);
      return get(id) as RecordServiceRow;
    },
  };
};

/**
 * Makes a record's child rows those given, in order: a row whose keys are kept keeps its id (a
 * step an appointment refers to), the others are added and removed.
 */
const replaceChildren = (
  data: DataContext,
  table: SalonTableName,
  parent: Readonly<Record<string, string>>,
  keys: readonly string[],
  rows: readonly Row[]
): string[] => {
  const store = createStore(data, SALON_TABLE[table]);
  const keyOf = (row: Row): string =>
    keys.map((name) => String(row[name])).join("\u0000");
  const stored = new Map(
    store
      .list({
        where: Object.keys(parent)
          .map((column) => `${column} = ?`)
          .join(" AND "),
        params: Object.values(parent),
      })
      .map((row) => [keyOf(row), row])
  );
  const wanted = new Set(rows.map(keyOf));
  for (const [key, row] of stored)
    if (!wanted.has(key))
      store.remove(row["id"] as string, row["version"] as number);
  return rows.map((row) => {
    const kept = stored.get(keyOf(row));
    return (
      kept === undefined
        ? store.insert({ ...row, ...parent })
        : store.update(kept["id"] as string, kept["version"] as number, row)
    )["id"] as string;
  });
};

export type { TableChange, TableRecordSpec };
export { replaceChildren, tableRecord };
