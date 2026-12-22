import type { DataContext } from "@handijitcom/data/sqlite";
import type { TableDefinition } from "@handijitcom/data";

/** A package's face that moves what it keeps about a merged card (ORTAK section 17). */
type SubjectMover = {
  readonly moveSubject: (type: string, from: string, to: string) => unknown;
};

/** A ledger package's face that moves an account's entries to the account that stays. */
type AccountMover = {
  readonly movePartyAccount: (from: never, to: never) => unknown;
};

/** What a merge of two cards moves. */
type CardMovers = {
  /** Every package with a `moveSubject`, the follow-ups among them. */
  readonly subjects: readonly SubjectMover[];
  /** The packages that keep money by account. */
  readonly accounts: readonly AccountMover[];
};

/** Moves every package's rows of one card's record (`party.contact`, `party.account`, the engine's own). */
type CardMove = (type: string, from: string, to: string) => void;

/**
 * The one place a merge calls the packages from. The movers are read on every call: the party
 * store is made first and the packages over it. A package whose tables are in the chain and whose
 * face is missing here fails the merge test (`auditPartyMerge`).
 */
const createCardMove =
  (movers: () => CardMovers): CardMove =>
  (type, from, to) => {
    const { subjects, accounts } = movers();
    if (type === "party.account")
      for (const mover of accounts)
        mover.movePartyAccount(from as never, to as never);
    for (const mover of subjects) mover.moveSubject(type, from, to);
  };

/** A column naming another table's records. */
type Reference = { readonly table: string; readonly column: string };

/** The columns of these tables that name `target`'s records, by their foreign keys. */
const referencesTo = (
  tables: readonly TableDefinition[],
  target: string
): readonly Reference[] =>
  tables.flatMap((table) =>
    Object.entries(table.columns).flatMap(([column, { references }]) =>
      references === target ? [{ table: table.name, column }] : []
    )
  );

/** The engine's own mover: its rows name the record that stays, each in the journal. */
const moveReferences = (
  data: DataContext,
  references: readonly Reference[],
  from: string,
  to: string
): void => {
  for (const { table, column } of references) {
    const rows = data.db
      .prepare(`SELECT id FROM ${table} WHERE ${column} = ?`)
      .all(from) as { id: string }[];
    for (const { id } of rows) {
      data.db
        .prepare(`UPDATE ${table} SET ${column} = ? WHERE id = ?`)
        .run(to, id);
      data.journal.append({
        table,
        rowId: id,
        op: "update",
        version: null,
        changes: { [column]: [from, to] },
        reason: null,
      });
    }
  }
};

/**
 * The derived rows of a merged card: the record that stays takes those it has none of, the rest
 * go. They are no records (no journal); their owner computes them again on `…client.merged`.
 */
const moveDerived = (
  data: DataContext,
  references: readonly Reference[],
  from: string,
  to: string
): void => {
  for (const { table, column } of references) {
    data.db
      .prepare(
        `UPDATE OR IGNORE ${table} SET ${column} = ? WHERE ${column} = ?`
      )
      .run(to, from);
    data.db.prepare(`DELETE FROM ${table} WHERE ${column} = ?`).run(from);
  }
};

export type { CardMove, CardMovers };
export { createCardMove, moveDerived, moveReferences, referencesTo };
