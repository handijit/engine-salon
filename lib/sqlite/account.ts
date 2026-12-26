import { instantToZonedTime } from "@handijitcom/date";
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
  /** What of the balance is past its payment day. */
  readonly overdueAmount: number;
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
        overdueAmount: summary.overdueAmount,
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
          // An invoice posts no debt, and still has its line. One cancelled on a later day keeps it,
          // and has another on that day; on its own day it never was. An older one may have been
          // cancelled in the days asked for, so they are not cut from the start.
          documents: (account, { to }) =>
            everyRow((page) =>
              documents.list({
                types: [...SALES_INVOICE_TYPES],
                accountIds: [account],
                ...(to === undefined ? {} : { to }),
                ...page,
              })
            ).flatMap((invoice) => {
              const { cancelledAt, date, finalizedAt, id } = invoice;
              if (finalizedAt === null) return [];
              const number = invoice.number as string;
              const cut = {
                id: id as string,
                date,
                postedAt: finalizedAt,
                document: "invoice",
                documentId: id,
                number,
                label: `${program.term("invoice")} ${number}`,
              };
              if (cancelledAt === null) return [cut];
              const cancelledOn = instantToZonedTime(
                new Date(cancelledAt)
              ).date;
              return cancelledOn <= date
                ? []
                : [
                    cut,
                    {
                      ...cut,
                      id: `${id}:cancelled`,
                      date: cancelledOn,
                      postedAt: cancelledAt,
                      label: `${cut.label} iptal edildi`,
                    },
                  ];
            }),
        },
        accountId as AccountId,
        range
      ),
  };
};

export type { AccountState, ClientAccount, OpenReceipt };
export { createClientAccount };
