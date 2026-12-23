import type { Page } from "./kit";

/** The most rows one answer of a list brings here. */
const PAGE = 200;

/**
 * Every row of an operation's list, page after page: for a list without a search in the data
 * process, where a row past the first page could never be reached.
 */
const everyRow = async <Row>(
  read: (page: {
    readonly offset: number;
    readonly limit: number;
  }) => Promise<Page<Row>>
): Promise<Page<Row>> => {
  const rows: Row[] = [];
  for (;;) {
    const page = await read({ offset: rows.length, limit: PAGE });
    rows.push(...page.rows);
    // A row taken away meanwhile leaves a total that is never reached.
    if (page.rows.length === 0 || rows.length >= page.total)
      return { rows, total: rows.length };
  }
};

/** The same of a record's list (`<record>:list`), which goes on from a cursor. */
const everyRecord = async <Row>(
  read: (page: {
    readonly cursor: string | null;
    readonly limit: number;
  }) => Promise<Page<Row> & { readonly nextCursor?: string | null }>
): Promise<Page<Row>> => {
  const rows: Row[] = [];
  let cursor: string | null = null;
  do {
    const page: Awaited<ReturnType<typeof read>> = await read({
      cursor,
      limit: PAGE,
    });
    rows.push(...page.rows);
    cursor = page.nextCursor ?? null;
  } while (cursor !== null);
  return { rows, total: rows.length };
};

export { everyRecord, everyRow };
