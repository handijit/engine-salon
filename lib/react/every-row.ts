import type { Page } from "./kit";

/** The most rows one answer of a list brings here. */
const PAGE = 200;

/**
 * Every row of a list, page after page: for a list without a search in the data process, where a
 * row past the first page could never be reached. A record's list (`<record>:list`) goes on from
 * its cursor, an operation's from the number of rows read.
 */
const everyRow = async <Row>(
  call: <T>(channel: string, input?: unknown) => Promise<T>,
  channel: string,
  input?: object
): Promise<Page<Row>> => {
  const rows: Row[] = [];
  let next = {};
  for (;;) {
    const page = await call<
      Page<Row> & { readonly nextCursor?: string | null }
    >(channel, { ...input, ...next, limit: PAGE });
    rows.push(...page.rows);
    const cursor = page.nextCursor;
    // A row taken away meanwhile leaves a total that is never reached.
    if (
      cursor === null ||
      page.rows.length === 0 ||
      (cursor === undefined && rows.length >= page.total)
    )
      return { rows, total: rows.length };
    next = cursor === undefined ? { offset: rows.length } : { cursor };
  }
};

export { everyRow };
