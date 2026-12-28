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
import { columnReader, workText } from "@handijitcom/engine-kit/sqlite";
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

  /** Whether the receipt of an invoice is on this account's statement, and so names it. */
  const isToldBy = (invoiceId: string, accountId: string): boolean =>
    data.db
      .prepare(
        `SELECT 1 FROM salon_receipt r CROSS JOIN salon_client c ON c.id = r.client_id
          CROSS JOIN party_account a ON a.contact_id = c.contact_id
          CROSS JOIN commercialdocument_document d ON d.id = r.document_id
          WHERE r.invoice_document_id = ? AND a.id = ? AND d.payable_amount > 0`
      )
      .get(invoiceId, accountId) !== undefined;
  /** The debt a deposit was set off with; one forfeited is a debt of its own. */
  const isSetOff = ({ documentId, documentType }: AccountStatementRow) =>
    documentType === SALON_RECORD_TYPES.deposit &&
    data.db
      .prepare(
        "SELECT 1 FROM salon_deposit WHERE id = ? AND receipt_id IS NOT NULL"
      )
      .get(documentId) !== undefined;
  /** The ledger's statement with every receipt told in full; each day ends with the same balance. */
  const accountStatement = (
    accountId: AccountId,
    range: { readonly from?: string; readonly to?: string }
  ) => {
    const statement = ledger.accountStatement({ accountId, ...range });
    const told = (
      data.db.prepare(RECEIPT_ROWS).all(accountId) as {
        id: string;
        date: string;
        postedAt: string;
        number: string;
        type: string;
        amount: number;
      }[]
    ).filter(
      ({ date }) =>
        (range.from === undefined || date >= range.from) &&
        (range.to === undefined || date <= range.to)
    );
    let balance: number = statement.opening;
    const rows = [
      ...statement.rows
        .filter(
          (row) =>
            row.documentType !== SALON_RECORD_TYPES.receipt && !isSetOff(row)
        )
        // Money paid on the account says how it was paid, like that of a receipt.
        .map((row) =>
          row.documentType === TREASURY_RECORD_TYPES.movement &&
          row.kind === "collection" &&
          row.credit > 0
            ? { ...row, documentType: PAID }
            : row
        ),
      ...told.map(
        ({ amount, date, id, number, postedAt, type }) =>
          ({
            id,
            date,
            postedAt,
            kind: "charge",
            documentType: type,
            documentId: id,
            documentLabel: number,
            debit: Math.max(0, amount) as Kurus,
            credit: Math.max(0, -amount) as Kurus,
          }) as Omit<AccountStatementRow, "runningBalance">
      ),
    ]
      .map((row) => ({ row, at: `${row.date}|${row.postedAt}` }))
      .sort((a, b) => (a.at < b.at ? -1 : a.at > b.at ? 1 : 0))
      .map(({ row }) => {
        balance += row.debit - row.credit;
        return { ...row, runningBalance: balance as Kurus };
      });
    // The totals are those of the rows told here, not of the ledger's own.
    const sum = (side: "debit" | "credit"): Kurus =>
      rows.reduce((total, row) => total + row[side], 0) as Kurus;
    return {
      ...statement,
      rows,
      debitTotal: sum("debit"),
      creditTotal: sum("credit"),
    };
  };

  /** What a debt's receipt was cut for and what it came to, by the receipt's id. */
  const workOf = columnReader(
    data,
    `SELECT r.id AS id, d.payable_amount - COALESCE((SELECT SUM(bd.payable_amount) FROM salon_receipt b
          JOIN commercialdocument_document bd ON bd.id = b.document_id
          WHERE b.refund_of_id = r.id AND b.status = 'closed' AND b.deleted_at IS NULL), 0) AS total,
        (SELECT json_group_array(n.description) FROM commercialdocument_line n
          WHERE n.document_id = d.id) AS names
      FROM json_each(?1) j CROSS JOIN salon_receipt r ON r.id = j.value
      CROSS JOIN commercialdocument_document d ON d.id = r.document_id`,
    ({ names }) => ({ work: workText(names as string) })
  );
  const openDebts: ClientAccount["openDebts"] = (accountId) => {
    const debts = ledger.openDebts({
      accountId: accountId as AccountId,
      today: clock.today(),
    });
    const receiptOf = ({ movement }: (typeof debts)[number]): string | null =>
      movement.sourceType === SALON_RECORD_TYPES.receipt
        ? movement.sourceId
        : null;
    const works = new Map(
      workOf(JSON.stringify(debts.map(receiptOf).filter(Boolean))).map(
        (row) => [row.id, row as unknown as { work: string; total: number }]
      )
    );
    return debts.map((debt) => {
      const { dueOn, movement, overdue } = debt;
      const receipt = receiptOf(debt);
      const of = receipt === null ? undefined : works.get(receipt);
      const isCharge = movement.sourceType === SALON_RECORD_TYPES.charge;
      return {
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
