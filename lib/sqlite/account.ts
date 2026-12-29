import { instantToZonedTime } from "@handijitcom/date";
import { SALES_INVOICE_TYPES } from "@handijitcom/domain-commercial-document";
import type { Kurus } from "@handijitcom/decimal";
import { buildCustomerStatement } from "@handijitcom/domain-party";
import {
  TREASURY_RECORD_TYPES,
  TREASURY_TEXTS,
} from "@handijitcom/domain-treasury";
import type {
  AccountId,
  AccountStatementRow,
  CustomerStatement,
  StatementSource,
} from "@handijitcom/domain-party";
import { SALON_RECORD_TYPES } from "@handijitcom/engine-salon";
import { columnReader, workText } from "@handijitcom/engine-kit/sqlite";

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
  /** What its receipt was cut for; "" when it is no receipt's. */
  readonly work: string;
  /** What it came to, less what was given back. */
  readonly total: number;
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

/** A debt written by hand, by what it was written for. */
const chargeName = (description: string): string =>
  description === "" ? "Borç" : `Borç · ${description}`;

/** The document types of the statement's rows the ledger does not have by themselves. */
const REFUND = "statement.refund";
const PAID = "statement.paid";
const PAID_BACK = "statement.paid_back";
const TAKEN_BACK = "statement.taken_back";

/**
 * What happened of an account's receipts (`?1`), each on its own day: the work done, the money
 * taken for it, what was given back and the money given back. The ledger has only what was left
 * unpaid, so a refund made there read as if the work had been paid. A payment taken back on its
 * own day never was, and a tip is nobody's debt.
 */
const RECEIPT_ROWS = `WITH own AS (
    SELECT r.id AS id, r.kind AS kind, d.number AS number, d.date AS date,
      d.finalized_at AS postedAt, d.payable_amount AS amount
    FROM party_account a CROSS JOIN salon_client c ON c.contact_id = a.contact_id
    CROSS JOIN salon_receipt r ON r.client_id = c.id
    CROSS JOIN commercialdocument_document d ON d.id = r.document_id
    WHERE a.id = ?1 AND r.status = 'closed' AND r.deleted_at IS NULL
  )
  SELECT id, date, postedAt, number,
    CASE kind WHEN 'sale' THEN '${SALON_RECORD_TYPES.receipt}' ELSE '${REFUND}' END AS type,
    CASE kind WHEN 'sale' THEN amount ELSE -amount END AS amount
  FROM own WHERE amount > 0
  UNION ALL
  SELECT m.id, m.date, m.created_at, COALESCE(m.number, ''),
    CASE WHEN m.amount > 0 THEN '${PAID}' WHEN own.kind = 'sale' THEN '${TAKEN_BACK}'
      ELSE '${PAID_BACK}' END, -m.amount
  FROM own CROSS JOIN treasury_movement m
    ON m.source_type = '${SALON_RECORD_TYPES.receipt}' AND m.source_id = own.id
  LEFT JOIN treasury_movement other ON other.id = COALESCE(m.reversed_by, m.reversal_of)
  WHERE m.deleted_at IS NULL AND m.kind <> 'tip' AND (other.id IS NULL OR other.date <> m.date)
    AND NOT EXISTS (SELECT 1 FROM salon_tip p
      WHERE p.receipt_id = own.id AND m.id IN (p.treasury_movement_id, p.reversed_by))`;

const createClientAccount = ({
  clock,
  data,
  program,
  services: { documents, party },
}: Pick<
  SalonWorld,
  "clock" | "data" | "program" | "services"
>): ClientAccount => {
  const { ledger } = party;
  /** The invoice a receipt has now, in words after its name: it is not a line of its own. */
  const invoiced = (receiptId: string): string => {
    const invoice = data.db
      .prepare(
        `SELECT d.number AS number FROM salon_receipt r
          CROSS JOIN commercialdocument_document d ON d.id = r.invoice_document_id
          WHERE r.id = ? AND d.finalized_at IS NOT NULL`
      )
      .get(receiptId) as { number: string } | undefined;
    return invoice === undefined
      ? ""
      : ` · ${program.term("invoice")} ${invoice.number}`;
  };
  /** What a receipt was cut for: "Kesim, Fön". */
  const workIn = (receiptId: string): string => {
    const { names } = data.db
      .prepare(
        `SELECT json_group_array(n.description) AS names FROM (SELECT l.description
          FROM salon_receipt r CROSS JOIN commercialdocument_line l ON l.document_id = r.document_id AND l.deleted_at IS NULL
          WHERE r.id = ? ORDER BY l.position) n`
      )
      .get(receiptId) as { names: string };
    return workText(names);
  };
  const receiptAs =
    (words: string): StatementSource =>
    (documentId, row) => ({
      document: "receipt",
      documentId,
      number: row.documentLabel,
      label: `${words} ${row.documentLabel}${invoiced(documentId)}`,
      type: words,
      description: `${workIn(documentId)}${invoiced(documentId)}`.replace(
        /^ · /u,
        ""
      ),
    });
  /** A payment by how it was made, which its number does not say. */
  const paid: StatementSource = (documentId, row) => {
    const { method } = data.db
      .prepare("SELECT method FROM treasury_movement WHERE id = ?")
      .get(documentId) as { method: string };
    const how = TREASURY_TEXTS.methods[method as "cash"];
    return {
      document: "collection",
      documentId,
      number: row.documentLabel,
      label: `Tahsilat · ${how} ${row.documentLabel}`,
      type: "Tahsilat",
      description: how,
    };
  };
  // What a deposit was used for: the receipt it paid, or itself when it was forfeited.
  const spent: StatementSource = (documentId, row) => ({
    document: "deposit",
    documentId,
    number: row.documentLabel,
    label: row.documentLabel,
    type: "Kapora",
  });
  /** A row that opens the refund's own receipt, or the payment. */
  const named =
    (document: string, words: string): StatementSource =>
    (documentId, row) => ({
      document,
      documentId,
      number: row.documentLabel,
      label: `${words} ${row.documentLabel}`.trim(),
      type: words,
    });
  /**
   * A debt written by hand goes by what was written of it, and opens its window from each of its
   * lines, corrected or not; one deleted has nothing left to open.
   */
  const handWritten: StatementSource = (documentId, { id }) => {
    const { description, stands } = data.db
      .prepare(
        `SELECT o.description, EXISTS (SELECT 1 FROM party_movement s
            WHERE s.source_type = m.source_type AND s.source_id = m.source_id
              AND s.reversed_by IS NULL AND s.reversal_of IS NULL) AS stands
          FROM party_movement m
          JOIN party_movement o ON o.id = COALESCE(m.reversal_of, m.id) WHERE m.id = ?`
      )
      .get(id) as { description: string; stands: number };
    return {
      document: stands === 1 ? "charge" : "deleted-charge",
      documentId,
      number: "",
      label: chargeName(description),
      type: "Borç",
      description,
    };
  };
  const sources = new Map([
    [SALON_RECORD_TYPES.receipt, receiptAs(program.term("receipt"))],
    [REFUND, receiptAs("İade")],
    [PAID, paid],
    [PAID_BACK, named("collection", "Geri verilen para")],
    [TAKEN_BACK, named("collection", "Geri alınan tahsilat")],
    [SALON_RECORD_TYPES.deposit, spent],
    [SALON_RECORD_TYPES.charge, handWritten],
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
          WHERE n.document_id = d.id AND n.deleted_at IS NULL) AS names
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
        receipt,
        label:
          // What else is owed is what the client owed before the program ("Önceki borcu").
          receipt !== null
            ? `${program.term("receipt")} ${movement.reference}`
            : isCharge
              ? chargeName(movement.description)
              : "Devir",
        work: of?.work ?? "",
        total: of?.total ?? movement.amount,
        // One changed later is written on that day and still counts from its first.
        date: movement.countsFrom ?? movement.date,
        open: movement.openAmount,
        dueOn,
        isOverdue: overdue,
      };
    });
  };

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
      buildCustomerStatement(accountStatement(accountId as AccountId, range), {
        sources,
        // An invoice is named on its receipt's line; one made out to another has its own, though
        // it posts no debt. One cancelled on a later day keeps its line,
        // and has another on that day; on its own day it never was. An older one may have been
        // cancelled in the days asked for, so they are not cut from the start.
        documents: everyRow((page) =>
          documents.list({
            types: [...SALES_INVOICE_TYPES],
            accountIds: [accountId],
            ...(range.to === undefined ? {} : { to: range.to }),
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
          if (cancelledAt === null) return isToldBy(id, accountId) ? [] : [cut];
          const cancelledOn = instantToZonedTime(new Date(cancelledAt)).date;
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
      }),
  };
};

export type { AccountState, ClientAccount, OpenReceipt };
export { createClientAccount };
