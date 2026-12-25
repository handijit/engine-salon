import { SALES_INVOICE_TYPES } from "@handijitcom/domain-commercial-document";
import type {
  AccountId,
  CustomerStatement,
  StatementSource,
} from "@handijitcom/domain-party";
import { customerStatement } from "@handijitcom/domain-party/sqlite";
import { SALON_RECORD_TYPES } from "@handijitcom/engine-salon";

import { everyRow } from "./every-row";
import type { SalonWorld } from "./world";

/** A client's account now (Güncel borç). */
type AccountState = {
  readonly balance: number;
  readonly overdue: number;
  readonly dueDate: string | null;
  readonly overdueDays: number;
  readonly oldestOpenDate: string | null;
};

/** An open debt of a client, oldest first. */
type OpenReceipt = {
  readonly movement: string;
  readonly receipt: string | null;
  readonly label: string;
  readonly date: string;
  readonly open: number;
  readonly dueOn: string | null;
  readonly isOverdue: boolean;
};

/** The clients' account (ORTAK section 17) as the engine's modules read it. */
type ClientAccount = {
  readonly state: (accountId: string) => AccountState;
  readonly openDebts: (accountId: string) => readonly OpenReceipt[];
  /** Every movement and invoice named by its document, with what is owed after each. */
  readonly statement: (
    accountId: string,
    range?: { readonly from?: string; readonly to?: string }
  ) => CustomerStatement;
};

const createClientAccount = ({
  clock,
  program,
  services: { documents, party },
}: Pick<SalonWorld, "clock" | "program" | "services">): ClientAccount => {
  const { ledger } = party;
  const receipt: StatementSource = (documentId, row) => ({
    document: "receipt",
    documentId,
    number: row.documentLabel,
    label: `${program.term("receipt")} ${row.documentLabel}`,
  });
  // What a deposit was used for: the receipt it paid, or itself when it was forfeited.
  const spent: StatementSource = (documentId, row) => ({
    document: "deposit",
    documentId,
    number: row.documentLabel,
    label: row.documentLabel,
  });
  const sources = new Map([
    [SALON_RECORD_TYPES.receipt, receipt],
    [SALON_RECORD_TYPES.deposit, spent],
  ]);

  const openDebts: ClientAccount["openDebts"] = (accountId) =>
    ledger
      .openDebts({ accountId: accountId as AccountId, today: clock.today() })
      .map(({ movement, dueOn, overdue }) => ({
        movement: movement.id,
        receipt:
          movement.sourceType === SALON_RECORD_TYPES.receipt
            ? movement.sourceId
            : null,
        label:
          // What else is owed is what the client owed before the program ("Önceki borcu").
          movement.sourceType === SALON_RECORD_TYPES.receipt
            ? `${program.term("receipt")} ${movement.reference}`
            : "Devir",
        // One changed later is written on that day and still counts from its first.
        date: movement.countsFrom ?? movement.date,
        open: movement.openAmount,
        dueOn,
        isOverdue: overdue,
      }));

  return {
    openDebts,
    state: (accountId) => {
      const summary = ledger.accountSummary(accountId as AccountId, {
        today: clock.today(),
      });
      return {
        balance: summary.balance,
        overdue: openDebts(accountId)
          .filter((debt) => debt.isOverdue)
          .reduce((sum, debt) => sum + debt.open, 0),
        dueDate: summary.dueDate,
        overdueDays: summary.overdueDays,
        oldestOpenDate: summary.oldestOpenDate,
      };
    },
    statement: (accountId, range = {}) =>
      customerStatement(
        {
          ledger,
          sources,
          documents: (account, { from, to }) =>
            everyRow((page) =>
              documents.list({
                types: [...SALES_INVOICE_TYPES],
                accountIds: [account],
                ...(from === undefined ? {} : { from }),
                ...(to === undefined ? {} : { to }),
                ...page,
              })
            )
              .filter(
                (invoice) =>
                  invoice.finalizedAt !== null && invoice.cancelledAt === null
              )
              .map((invoice) => ({
                id: invoice.id,
                date: invoice.date,
                postedAt: invoice.finalizedAt as string,
                document: "invoice",
                documentId: invoice.id,
                number: invoice.number as string,
                label: `${program.term("invoice")} ${invoice.number as string}`,
              })),
        },
        accountId as AccountId,
        range
      ),
  };
};

export type { AccountState, ClientAccount, OpenReceipt };
export { createClientAccount };
