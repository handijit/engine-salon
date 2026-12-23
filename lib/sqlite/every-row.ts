/** The most rows a shared package answers at once. */
const PAGE = 1000;

/** Every row of a shared package's list, page after page: a sum is never made of the first page. */
const everyRow = <Row>(
  read: (page: { readonly offset: number; readonly limit: number }) => {
    readonly rows: readonly Row[];
    readonly total: number;
  }
): readonly Row[] => {
  const rows: Row[] = [];
  let total: number;
  do {
    const page = read({ offset: rows.length, limit: PAGE });
    rows.push(...page.rows);
    total = page.total;
  } while (rows.length < total);
  return rows;
};

export { everyRow };
