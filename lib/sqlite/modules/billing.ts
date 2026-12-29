import type { Discount } from "@handijitcom/app-kit";
import { formatMoney } from "@handijitcom/app-kit";
import { duePartsSql } from "@handijitcom/domain-party";
import type { AccountId } from "@handijitcom/domain-party";
import { newId, searchText, searchWords } from "@handijitcom/data";
import { getIsoWeekday } from "@handijitcom/date";
import { allocate } from "@handijitcom/decimal";
import type { Kurus } from "@handijitcom/decimal";
import {
  SALES_INVOICE_TYPES,
  untaxedLines,
} from "@handijitcom/domain-commercial-document";
import type { CommercialDocument } from "@handijitcom/domain-commercial-document";
import { documentRecordService } from "@handijitcom/domain-commercial-document/sqlite";
import type {
  CashSession,
  MovementListRow,
} from "@handijitcom/domain-treasury";
import type { RecordService, RecordServiceRow } from "@handijitcom/engine-kit";
import {
  INVOICE,
  omit,
  RECEIPT,
  salonError,
  SALON_RECORD_TYPES,
} from "@handijitcom/engine-salon";
import {
  allOf,
  inClause,
  operation,
  operationTable,
} from "@handijitcom/engine-kit/sqlite";
import type { OperationTable } from "@handijitcom/engine-kit/sqlite";
import { z } from "zod";
import { askOfHandedBack } from "../handed-back";
import { needClient } from "../client-row";
import {
  columnReader,
  withColumns,
  workText,
} from "@handijitcom/engine-kit/sqlite";

import type { ClientAccount } from "../account";
import type { SessionBlocker } from "../hooks";
import { throughDayLock } from "../day-lock";
import {
  accept,
  day,
  id,
  kurus,
  nothing,
  optionalReason,
  reason,
} from "../input";
import { givingBack, givingBackOf, PAY_METHODS } from "../receipts";
import type { LineRow, ReceiptRow, Receipts } from "../receipts";
import { tableRecord } from "@handijitcom/engine-kit/sqlite";
import type { Appointments } from "../appointments";
import type { Materials } from "../materials";
import type { Packages } from "../packages";
import type { SalonWorld } from "../world";
import { SALON_TABLE } from "../schema";

const [SALES_INVOICE] = SALES_INVOICE_TYPES;
const method = z.enum(PAY_METHODS);
const refundLines = z.array(
  z.object({ line: id, quantity: z.number().int().min(1) })
);

const PART = duePartsSql("agreed");
/** A sale's open debt on the ledger. */
const DEBT = `FROM party_movement m JOIN party_open_item o ON o.movement_id = m.id`;
const OF_SALE = `m.source_type = '${SALON_RECORD_TYPES.receipt}' AND m.source_id = t.id AND m.side = 'debit'`;
const OPEN_DEBT = `COALESCE((SELECT o.open_amount ${DEBT} WHERE ${OF_SALE}), 0)`;
/** What was given back of a sale. */
const GIVEN_BACK = `COALESCE((SELECT SUM(g.payable_amount) FROM salon_receipt b
  JOIN commercialdocument_document g ON g.id = b.document_id
  WHERE b.refund_of_id = t.id AND b.deleted_at IS NULL), 0)`;
/** Some of a sale's debt is past its day: of a package's, an instalment. */
const lateSql = (today: string): string => `EXISTS (SELECT 1 ${DEBT}
  LEFT JOIN party_item_due d ON d.movement_id = m.id AND d.deleted_at IS NULL ${PART.join}
  WHERE ${OF_SALE} AND ${PART.open} > 0 AND ${PART.day} < '${today}')`;

/** The rows of services or products still sold, by name. */
const soldRows = (
  world: SalonWorld,
  kind: "service" | "product",
  search: string
): readonly RecordServiceRow[] =>
  world.record(kind).list({
    search,
    filters: { active: true },
    sort: { field: "name", direction: "asc" },
    offset: 0,
    limit: 20,
  }).rows;

/** What a search box finds to sell: a service of regions also by a region's name ("koltuk altı"). */
const itemsFound = (world: SalonWorld, search: string) => {
  const words = searchWords(search);
  const holds = (text: string): boolean =>
    words.every((word) => searchText(text).includes(word));
  const item = (kind: "service" | "product", row: RecordServiceRow) => ({
    kind,
    item: row.id,
    name: row["name"] as string,
    price: row["sale_price"] as number | null,
    barcode: (row["barcode"] ?? null) as string | null,
    regions: (
      (row["prices"] ?? []) as readonly { attribute: string; price: number }[]
    ).map(({ attribute, price }) => ({
      id: attribute,
      price,
      label: world.record("attribute").get(attribute)?.["label"] as string,
    })),
  });
  const named = soldRows(world, "service", search);
  const byRegion = (
    world.data.db
      .prepare(
        "SELECT DISTINCT service_id AS id FROM salon_service_price WHERE deleted_at IS NULL"
      )
      .all() as { id: string }[]
  )
    .filter(({ id: service }) => named.every((row) => row.id !== service))
    .map(({ id: service }) => world.record("service").get(service))
    .filter((row) => row?.["active"] === true)
    .map((row) => item("service", row as RecordServiceRow))
    .map((found) => ({
      ...found,
      regions: found.regions.filter(({ label }) =>
        holds(`${found.name} ${label}`)
      ),
    }))
    .filter(({ regions }) => regions.length > 0);
  return [
    ...named.map((row) => item("service", row)),
    ...byRegion,
    ...soldRows(world, "product", search)
      .filter((row) => row["stock_kind"] !== "cabin")
      .map((row) => item("product", row)),
  ];
};

/** What was done, what was paid of it and whom to call, of the receipts a page lists. */
const RECEIPT_MORE = `SELECT t.id AS id, c.phone_e164 AS phone,
    (SELECT json_group_array(n.description) FROM salon_receipt_line l
      JOIN commercialdocument_line n ON n.id = l.document_line_id
      WHERE l.receipt_id = t.id AND l.deleted_at IS NULL) AS names,
    CASE WHEN t.status = 'closed' AND t.kind = 'sale'
      THEN MAX(0, d.payable_amount - ${OPEN_DEBT} - ${GIVEN_BACK}) END AS paid
  FROM json_each(?1) j CROSS JOIN salon_receipt t ON t.id = j.value
  CROSS JOIN commercialdocument_document d ON d.id = t.document_id
  LEFT JOIN salon_client s ON s.id = t.client_id
  LEFT JOIN party_contact c ON c.id = s.contact_id`;
/** The same of the invoices: their lines, and the phone of whom they are made out to. */
const INVOICE_MORE = `SELECT d.id AS id, c.phone_e164 AS phone,
    (SELECT json_group_array(n.description) FROM commercialdocument_line n
      WHERE n.document_id = d.id AND n.deleted_at IS NULL) AS names
  FROM json_each(?1) j CROSS JOIN commercialdocument_document d ON d.id = j.value
  LEFT JOIN party_account a ON a.id = d.account_id
  LEFT JOIN party_contact c ON c.id = a.contact_id`;
const workOf = ({ names }: Readonly<Record<string, unknown>>) => ({
  work: workText(names as string | null),
});

/** The receipts as Kasa lists them. */
const receiptRecord = (
  { clock, data }: SalonWorld,
  receipts: Receipts
): RecordService => {
  const status = (): string => `CASE
    WHEN t.status = 'open' THEN 'open'
    WHEN t.kind = 'refund' THEN 'refund'
    WHEN ${OPEN_DEBT} = 0 THEN CASE
      WHEN NOT EXISTS (SELECT 1 FROM salon_receipt b WHERE b.refund_of_id = t.id AND b.deleted_at IS NULL)
        THEN 'paid'
      WHEN ${GIVEN_BACK} >= d.payable_amount THEN 'returned' ELSE 'partly_returned' END
    WHEN ${lateSql(clock.today())} THEN 'overdue'
    ELSE 'credit' END`;
  const record = tableRecord(data, {
    table: SALON_TABLE.receipt,
    joins: "JOIN commercialdocument_document d ON d.id = t.document_id",
    select:
      () => `COALESCE(d.number, '') AS number, d.date AS date, d.time AS time,
      t.client_id AS client, NULLIF(t.walk_in_name, '') AS walk_in_name,
      d.party_name AS client_name, t.kind AS kind, ${status()} AS status,
      d.payable_amount AS total, d.document_discount AS discount,
      d.discount_amount AS discount_amount, d.discount_rate AS discount_rate,
      ${OPEN_DEBT} AS open_debt`,
    search: "d.search",
    name: "t.created_at",
    sorts: { date: "d.date" },
    filters: {
      client: "t.client_id",
      status: (value) => inClause(status(), value),
      date: (value) => {
        const { from = null, to = null } = value as {
          from?: string | null;
          to?: string | null;
        };
        return allOf([
          {
            sql: from === null ? "" : "d.date >= ?",
            params: from === null ? [] : [from],
          },
          {
            sql: to === null ? "" : "d.date <= ?",
            params: to === null ? [] : [to],
          },
        ]);
      },
    },
    write: ({ value, previous }) => {
      const client = value("client") as string | null;
      const name = ((value("walk_in_name") ?? "") as string).trim();
      return previous === null
        ? receipts.opened(client, name)
        : receipts.renamed(receipts.needOpen(previous.id), client, name);
    },
  });
  return {
    ...withColumns(record, {
      columns: ["phone", "work", "paid"],
      read: columnReader(data, RECEIPT_MORE, workOf),
    }),
    remove: (item) => {
      const receipt = receipts.needOpen(item.id);
      if (receipts.packageOf(receipt.id) !== null)
        throw salonError(
          "WRONG_STATUS",
          "Paket satışı paketin sayfasından iptal edilir."
        );
      // A session used at the till alone goes back with the receipt; an appointment's stays used.
      for (const line of receipts.linesOf(receipt.id))
        if (line.coverage === "package" && line.appointment_step_id === null)
          receipts.cover(receipt, line.id, null);
      const document = receipts.documentOf(receipt);
      receipts.receipts.remove(receipt.id, item.version);
      receipts.removeDraft(document);
    },
    restore: (item) => {
      const row = record.restore(item) as RecordServiceRow;
      receipts.restoreDraft(item.id);
      return row;
    },
  };
};

/** `billing`: the receipts, the clients' payments and deposits, the invoices and the day end. */
const billingModule = (
  world: SalonWorld,
  {
    account,
    appointments,
    materials,
    packages,
    receipts,
  }: {
    account: ClientAccount;
    materials: Materials;
    appointments: Appointments;
    packages: Packages;
    receipts: Receipts;
  }
): OperationTable => {
  const { bridge, clock, data, hooks, operations, outputs, services } = world;
  const { cards, documents, employee, invoices, party, plan, treasury } =
    services;
  const { deposits, tips } = receipts;
  const { db } = data;

  const clientOf = (clientId: string): RecordServiceRow =>
    needClient(world, clientId);
  const staffName = (staffId: string | null): string | null =>
    staffId === null ? null : services.staffName(staffId);

  // --- Invoices --------------------------------------------------------------------------------
  const invoiceRow = (document: {
    readonly id: string;
    readonly type: string;
    readonly finalizedAt: string | null;
    readonly cancelledAt: string | null;
    readonly eDocumentNumber: string | null;
    readonly totals: CommercialDocument["totals"];
  }) => {
    const receipt = receipts.ofInvoice(document.id);
    const isStanding =
      document.finalizedAt !== null && document.cancelledAt === null;
    // Given back at the till after it was issued: what the refund closed was not paid.
    const isGivenBack =
      document.type === SALES_INVOICE &&
      isStanding &&
      receipts
        .refundsOf(receipt.id)
        .some(
          (refund) =>
            (receipts.documentOf(refund).finalizedAt as string) >=
            (document.finalizedAt as string)
        );
    return {
      ...(isGivenBack
        ? {
            return_state: documents
              .remaining(receipt.document_id, receipts.refundType)
              .every(({ remaining }) => remaining === 0)
              ? "full"
              : "partial",
          }
        : {}),
      client: receipt.client_id,
      receipt: receipt.id,
      open_amount:
        document.type === SALES_INVOICE && isStanding
          ? Math.min(receipts.debtOf(receipt).open, document.totals.payable)
          : null,
      lacks_e_document: isStanding && document.eDocumentNumber === null,
    };
  };
  // Without a restore: a removed draft is prepared again from its receipt, which may have
  // another invoice by then.
  const invoiceRecord = omit(
    documentRecordService(documents, {
      types: [...SALES_INVOICE_TYPES],
      row: invoiceRow,
      filters: {
        "no-e-document": {
          query: (value) => ({ lacksEDocument: value === true }),
        },
      },
    }),
    "restore"
  );
  const needInvoice = (documentId: string): CommercialDocument => {
    const document = documents.get(documentId);
    if (
      document === null ||
      !(SALES_INVOICE_TYPES as readonly string[]).includes(document.type)
    )
      throw salonError("NOT_FOUND", "Fatura bulunamadı.");
    return document;
  };
  /** The live invoice of a receipt; a removed draft is none. */
  const invoiceOf = (receipt: ReceiptRow): CommercialDocument | null => {
    const document =
      receipt.invoice_document_id === null
        ? null
        : documents.get(receipt.invoice_document_id);
    return document === null || document.status === "cancelled"
      ? null
      : document;
  };
  const freeOfInvoice = (receipt: ReceiptRow): void => {
    if (invoiceOf(receipt) !== null)
      throw salonError("CONFLICT", "Bu fişin faturası zaten var.");
  };
  const bindInvoice = (
    receipt: ReceiptRow,
    document: CommercialDocument
  ): { id: string; version: number } => {
    receipts.receipts.update(receipt.id, receipt.version, {
      invoice_document_id: document.id,
    });
    return { id: document.id, version: document.version };
  };

  // --- Reading ---------------------------------------------------------------------------------
  /**
   * Whether `billing.collect.reverse` takes it: not a deposit spent or forfeited, not what a refund
   * gave back, nor the payment of a receipt without a client (nobody would owe it).
   */
  const isTakeable = (row: MovementListRow): boolean => {
    const { sourceType, sourceId } = treasury.getMovement(row.id);
    if (sourceType === SALON_RECORD_TYPES.deposit)
      return deposits.require(sourceId as string)["status"] === "held";
    if (sourceType !== SALON_RECORD_TYPES.receipt || row.kind === "tip")
      return true;
    return (
      row.kind === "collection" &&
      receipts.need(sourceId as string).client_id !== null
    );
  };
  const paymentView = (row: MovementListRow) => ({
    id: row.id,
    number: row.number,
    kind: row.kind,
    method: row.method,
    amount: row.amount,
    currency: row.currency,
    date: row.date,
    accountName: row.accountName,
    undo: isTakeable(row) ? row.undo : null,
    isTakenBack: row.reversedBy !== null || row.takenBackBy !== null,
  });
  /** What moved for a receipt; a line taken back shows as taken back, its counter-line does not. */
  const movesOf = (receiptId: string) =>
    receipts
      .movementsOf(SALON_RECORD_TYPES.receipt, receiptId)
      .filter((row) => row.reversalOf === null)
      .map(paymentView);
  const depositView = (deposit: Readonly<Record<string, unknown>>) => ({
    id: deposit["id"] as string,
    amount: deposit["amount"] as number,
    status: deposit["status"] as string,
    receipt: deposit["receipt_id"] as string | null,
    movement: deposit["treasury_movement_id"] as string,
    date: treasury.getMovement(deposit["treasury_movement_id"] as never).date,
  });

  const soldPackage = (packageId: string) => {
    const row = packages.need(packageId);
    return {
      id: packageId,
      name: row.name,
      downPayment: row.installment_count === 0 ? null : row.down_payment,
      firstDue: row.first_due_on,
    };
  };

  const detail = (receiptId: string) => {
    const receipt = receipts.need(receiptId);
    const document = receipts.documentOf(receipt);
    const row = world.record(RECEIPT.id).get(receiptId) as RecordServiceRow;
    const accountId = receipts.accountOf(receipt);
    const left = new Map(
      receipt.kind === "sale" && receipt.status === "closed"
        ? documents
            .remaining(document.id, receipts.refundType)
            .map((line) => [line.lineId, line.remaining as number])
        : []
    );
    const byDocumentLine = new Map(
      receipts.linesOf(receiptId).map((line) => [line.document_line_id, line])
    );
    const invoice = invoiceOf(receipt);
    const sold = receipts.packageOf(receiptId);
    /** The package's line this service could be paid with. */
    const usableFor = (line: LineRow) =>
      receipt.status === "open" &&
      receipt.client_id !== null &&
      line.line_kind === "service" &&
      line.coverage === "paid"
        ? (packages
            .usable(
              receipt.client_id,
              line.source_id as string,
              line.attribute_code
            )
            .map(({ id: packageLine, packageName, left: sessions }) => ({
              id: packageLine,
              packageName,
              left: sessions,
            }))[0] ?? null)
        : null;
    return {
      receipt: row,
      /** The package this receipt sells, with what was agreed to be paid now. */
      package: sold === null ? null : soldPackage(sold),
      reason: document.note,
      lines: document.lines.map((line) => {
        const own = byDocumentLine.get(line.id) as LineRow;
        return {
          id: own.id,
          kind: own.line_kind,
          name: line.description,
          quantity: line.quantity,
          left: left.get(line.id) ?? 0,
          unitPrice: line.unitPrice,
          discountRate: line.discountRates[0] ?? 0,
          gross: line.grossAmount,
          total: line.lineTotal,
          coverage: own.coverage,
          usable: usableFor(own),
          performer: own.performer_staff_id,
          performerName: staffName(own.performer_staff_id),
          seller: own.seller_staff_id,
          sellerName: staffName(own.seller_staff_id),
        };
      }),
      totals: {
        gross: document.lines.reduce((sum, line) => sum + line.grossAmount, 0),
        discount: document.totals.documentDiscount,
        /** As it was said: an amount, or a share that follows the lines. */
        discountInput: document.documentDiscountInput,
        vat: document.totals.vatTotal,
        /** Told apart only when there is more than one rate. */
        vatRates: document.taxes
          .filter((tax) => tax.type === "kdv" && tax.amount !== 0)
          .map(({ rate, amount }) => ({ rate, amount })),
        payable: document.totals.payable,
      },
      payments: movesOf(receiptId),
      tips: tips
        .list({
          where: "receipt_id = ? AND reversed_by IS NULL",
          params: [receiptId],
        })
        .map((tip) => ({
          id: tip["id"] as string,
          amount: tip["amount"] as number,
          staff: tip["staff_id"] as string | null,
          staffName: staffName(tip["staff_id"] as string | null),
        })),
      deposits: receipts.depositsOf(receiptId).map(depositView),
      heldDeposits:
        receipt.client_id === null || receipt.status === "closed"
          ? []
          : deposits
              .list({
                where: "client_id = ? AND status = 'held'",
                params: [receipt.client_id],
              })
              .map(depositView),
      account: accountId === null ? null : account.state(accountId),
      dueOn: receipts.debtOf(receipt).dueOn,
      isDiscounted:
        receipt.status === "open" && receipts.isDiscounted(document),
      refundOf:
        receipt.refund_of_id === null
          ? null
          : {
              id: receipt.refund_of_id,
              number: receipts.documentOf(receipts.need(receipt.refund_of_id))
                .number,
            },
      refunds: receipts.refundsOf(receiptId).map((refund) => ({
        id: refund.id,
        number: receipts.documentOf(refund).number,
        total: receipts.documentOf(refund).totals.payable,
      })),
      invoice:
        invoice === null
          ? null
          : {
              id: invoice.id,
              number: invoice.number,
              isDraft: invoice.finalizedAt === null,
            },
      /** What its invoice would have without VAT: why is asked before one is prepared. */
      untaxed: untaxedLines(
        document.lines.filter((line) => (left.get(line.id) ?? 0) > 0)
      ),
      /** Whether one was taken back: the next asks who it is made out to. */
      hasCancelledInvoice: receipts.cancelledInvoicesOf(receiptId) > 0,
    };
  };

  // --- The day end -----------------------------------------------------------------------------
  const blockersOf = (today: string): SessionBlocker[] => {
    const open = receipts.receipts.count({ where: "status = 'open'" });
    return [
      ...(open === 0
        ? []
        : [
            {
              action: "receipts",
              text: `${String(open)} açık fiş var; ödemesini alın ya da silin.`,
            },
          ]),
      ...hooks.sessionBlockers.flatMap((source) => source(today)),
    ];
  };
  /**
   * The money of the till's day: all since its last count, not the calendar day's. The day a row is
   * written on only narrows the search.
   */
  const daySum = (sql: string, since: string): Kurus =>
    (db.prepare(sql).get(since) as { amount: number }).amount as Kurus;
  const dayLines = (since: string): { label: string; amount: Kurus }[] =>
    [
      {
        label: "Bahşiş (ciroya girmez)",
        amount: daySum(
          // One taken back since the count is off it, whichever day it was taken on.
          `SELECT COALESCE(SUM(CASE WHEN m.date >= substr(?1, 1, 10) AND m.created_at > ?1 THEN p.amount ELSE 0 END), 0)
             - COALESCE(SUM(CASE WHEN b.date >= substr(?1, 1, 10) AND b.created_at > ?1 THEN p.amount ELSE 0 END), 0) AS amount
           FROM salon_tip p JOIN treasury_movement m ON m.id = p.treasury_movement_id
           LEFT JOIN treasury_movement b ON b.id = p.reversed_by
           WHERE p.deleted_at IS NULL AND (p.reversed_by IS NULL OR b.id IS NOT NULL)`,
          since
        ),
      },
      {
        label: "Veresiye bırakılan",
        amount: daySum(
          // Less what was given back of the same days' sales: nobody owes it.
          `SELECT COALESCE(SUM(CASE r.kind WHEN 'sale' THEN r.credit_amount ELSE -r.credit_amount END), 0) AS amount
           FROM salon_receipt r JOIN commercialdocument_document d ON d.id = r.document_id
           LEFT JOIN salon_receipt s ON s.id = r.refund_of_id
           LEFT JOIN commercialdocument_document o ON o.id = s.document_id
           WHERE d.date >= substr(?1, 1, 10) AND d.finalized_at > ?1
             AND (r.kind = 'sale' OR o.finalized_at > ?1) AND r.status = 'closed' AND r.deleted_at IS NULL`,
          since
        ),
      },
    ].filter((line) => line.amount !== 0);
  const readSession = () => {
    const today = clock.today();
    const till = treasury.accountFor({ method: "cash" });
    // One left open overnight is counted with the evening before, one closed twice a day from its
    // first count.
    const { since } = db
      .prepare(
        "SELECT COALESCE(MAX(closed_at), '') AS since FROM treasury_session WHERE account_id = ?"
      )
      .get(till.id) as { since: string };
    const card = daySum(
      `SELECT COALESCE(SUM(m.amount), 0) AS amount FROM treasury_movement m
       JOIN treasury_account a ON a.id = m.account_id AND a.kind = 'pos'
       WHERE m.date >= substr(?1, 1, 10) AND m.created_at > ?1`,
      since
    );
    // Asking for the till opened its day.
    const { id: sessionId } = treasury.currentSession(till.id) as CashSession;
    return {
      tills: [
        {
          accountId: till.id,
          summary: treasury.sessionSummary(sessionId),
          comparisons: card === 0 ? [] : [{ label: "Kart", expected: card }],
          lines: dayLines(since),
        },
      ],
      blockers: blockersOf(today),
    };
  };

  // --- The tip pool ----------------------------------------------------------------------------
  const poolOf = (date: string) =>
    db
      .prepare(
        `SELECT p.id AS id, p.receipt_id AS receipt, p.amount AS amount,
           p.treasury_movement_id AS movement
         FROM salon_tip p JOIN treasury_movement m ON m.id = p.treasury_movement_id
         WHERE m.date = ? AND p.staff_id IS NULL AND p.reversed_by IS NULL AND p.deleted_at IS NULL
         ORDER BY p.created_at, p.id`
      )
      .all(date) as {
      id: string;
      receipt: string;
      amount: number;
      movement: string;
    }[];
  /** The oldest day whose shared tips still wait: an evening counted the next morning is one. */
  const poolDay = (): string =>
    (
      db
        .prepare(
          `SELECT MIN(m.date) AS day FROM salon_tip p JOIN treasury_movement m ON m.id = p.treasury_movement_id
           WHERE p.staff_id IS NULL AND p.reversed_by IS NULL AND p.deleted_at IS NULL`
        )
        .get() as { day: string | null }
    ).day ?? clock.today();
  const minutes = (time: string): number =>
    Number(time.slice(0, 2)) * 60 + Number(time.slice(3, 5));
  /** Who works on a day by their weekly hours, and how long. */
  const workingOn = (date: string) => {
    const weekday = getIsoWeekday(date);
    return employee.staff
      .list({ status: ["active"], limit: 500 })
      .rows.map((card) => ({
        id: card.id as string,
        name: card.name,
        minutes: plan
          .hours(card.id)
          .filter((row) => row.weekday === weekday)
          .reduce((sum, row) => sum + minutes(row.end) - minutes(row.start), 0),
      }));
  };

  // --- Money without a receipt -----------------------------------------------------------------
  const needDeposit = (depositId: string) => {
    const deposit = deposits.require(depositId);
    if (deposit["status"] !== "held")
      throw salonError("WRONG_STATUS", "Bu kapora kullanılmış ya da kapanmış.");
    return deposit;
  };
  const returnDeposit = (
    deposit: Readonly<Record<string, unknown>>,
    why: string
  ) => {
    const back = treasury.takeBack(deposit["treasury_movement_id"] as never, {
      reason: why,
    });
    askOfHandedBack(treasury, back, services.answered());
    deposits.update(deposit["id"] as string, deposit["version"] as number, {
      status: "refunded",
    });
    return back;
  };
  const forfeitDeposit = (
    deposit: Readonly<Record<string, unknown>>,
    why: string
  ): void => {
    const depositId = deposit["id"] as string;
    receipts.spendDeposit(
      { id: depositId, movement: deposit["treasury_movement_id"] as string },
      clientOf(deposit["client_id"] as string)["account_id"] as never,
      deposit["amount"] as number,
      "Yanan kapora"
    );
    deposits.update(
      depositId,
      deposit["version"] as number,
      { status: "forfeited" },
      { reason: why }
    );
  };
  // A visit given up asks what becomes of the money taken for it.
  hooks.events.on(
    "salon.appointment.cancelled",
    ({ appointmentId, deposit }) => {
      const held = deposits.list({
        where: "target_type = ? AND target_id = ? AND status = 'held'",
        params: [SALON_RECORD_TYPES.appointment, appointmentId],
      });
      if (held.length === 0 || deposit === "kept") return;
      if (deposit === undefined)
        throw salonError(
          "INVALID",
          `Bu randevu için ${formatMoney(
            held.reduce(
              (sum, row) => sum + (row["amount"] as number),
              0
            ) as Kurus
          )} kapora alındı; geri mi verdiniz, hesabında mı kalsın? Seçin.`,
          "deposit"
        );
      for (const row of held)
        if (deposit === "returned") returnDeposit(row, "Randevu iptal edildi");
        else forfeitDeposit(row, "Randevu iptal edildi");
    }
  );
  const collected = (movementId: string) => {
    const movement = treasury.getMovement(movementId as never);
    outputs.render({ output: "payment", record: movement.id });
    return { id: movement.id, number: movement.number };
  };

  return {
    ...bridge(RECEIPT, receiptRecord(world, receipts)),
    ...bridge(
      INVOICE,
      withColumns(invoiceRecord as unknown as RecordService, {
        columns: ["phone", "work"],
        read: columnReader(data, INVOICE_MORE, workOf),
      })
    ),
    ...operationTable(operations, "billing", {
      "billing.pending": operation({
        input: nothing,
        run: () => hooks.pendingReceipts.flatMap((source) => source()),
      }),
      // A service or a product as the receipt's search box finds it; a scanned barcode finds one.
      "billing.items.find": operation({
        input: z.object({ search: z.string().default("") }),
        run: ({ search }) => itemsFound(world, search),
      }),
      "billing.receipt.detail": operation({
        input: z.object({ receipt: id }),
        run: ({ receipt }) => detail(receipt),
      }),
      // Ödemeyi al: a visit still going on is completed with it, or neither happens.
      "billing.receipt.open": operation({
        input: z.object({
          appointment: id,
          override: reason.nullable().default(null),
        }),
        write: true,
        run: ({ appointment, override }) => {
          const { status } = appointments.need(appointment);
          if (status === "arrived" || status === "in_service")
            appointments.transition(appointment, "complete", { override });
          return { id: receipts.openFor(appointment) };
        },
      }),
      "billing.receipt.cover": operation({
        input: z.object({ receipt: id, line: id, packageLine: id.nullable() }),
        write: true,
        run: ({ receipt, line, packageLine }) => {
          receipts.cover(receipts.needOpen(receipt), line, packageLine);
        },
      }),
      "billing.receipt.useSession": operation({
        input: z.object({
          packageLine: id,
          performer: id.nullable().default(null),
        }),
        write: true,
        run: ({ packageLine, performer }) => ({
          id: receipts.useSession(packageLine, performer),
        }),
      }),
      "billing.receipt.addLine": operation({
        input: z.object({
          receipt: id,
          kind: z.enum(["service", "product"]),
          item: id,
          attribute: id.nullable().default(null),
          quantity: z.number().int().min(1).max(100_000_000).default(10_000),
          performer: id.nullable().default(null),
          seller: id.nullable().default(null),
        }),
        undo: "Fişe eklendi",
        run: ({ receipt, ...line }) => ({
          line: receipts.addLine(receipts.needOpen(receipt), line),
        }),
      }),
      "billing.receipt.updateLine": operation({
        input: z.object({
          receipt: id,
          line: id,
          quantity: z.number().int().min(1).max(100_000_000).optional(),
          unitPrice: z.number().int().min(0).max(10_000_000_000).optional(),
          discountRate: z.number().int().min(0).max(10_000).optional(),
          performer: id.nullable().optional(),
          seller: id.nullable().optional(),
        }),
        undo: "Satır değişti",
        run: ({ receipt: receiptId, line, ...change }) => {
          const receipt = receipts.need(receiptId);
          const { performer, seller, ...rest } = change;
          // Closed, only who did it is put right; what was paid stays as it was.
          if (
            receipt.status === "closed" &&
            Object.values(rest).every((value) => value === undefined)
          )
            receipts.setPerson(receipt, line, { performer, seller });
          else receipts.updateLine(receipts.needOpen(receiptId), line, change);
        },
      }),
      "billing.receipt.removeLine": operation({
        input: z.object({ receipt: id, line: id }),
        undo: "Satır silindi",
        run: ({ receipt, line }) => {
          receipts.removeLine(receipts.needOpen(receipt), line);
        },
      }),
      "billing.receipt.discount": operation({
        input: z.object({
          receipt: id,
          discount: z
            .union([
              z.strictObject({
                amount: z.number().int().min(1).max(100_000_000_000),
              }),
              z.strictObject({ rate: z.number().int().min(1).max(10_000) }),
            ])
            .nullable(),
        }),
        undo: "İskonto değişti",
        run: ({ receipt, discount }) => {
          receipts.discount(
            receipts.needOpen(receipt),
            discount as Discount | null
          );
        },
      }),
      "billing.receipt.pay": operation({
        input: z.object({
          receipt: id,
          payments: z.array(z.object({ method, amount: kurus })).max(20),
          deposits: z.array(id).max(20).default([]),
          tips: z
            .array(z.object({ staff: id.nullable(), amount: kurus, method }))
            .max(20)
            .default([]),
          dueOn: day.nullable().default(null),
          discountReason: reason.nullable().default(null),
          /** Whom what is left is written for, when the receipt names nobody on the books. */
          client: id.nullable().default(null),
          /** Who did the services nobody was named for. */
          performers: z
            .array(z.object({ line: id, performer: id }))
            .max(200)
            .default([]),
          accept,
        }),
        write: true,
        run: ({ accept: answers, receipt, client, performers, ...paying }) => {
          const shortage = materials.shortage(receipt);
          if (shortage !== null && !answers.includes("over_stock"))
            throw salonError("BLOCKED", shortage, undefined, {
              accept: "over_stock",
            });
          if (paying.dueOn !== null && paying.dueOn < clock.today())
            throw salonError(
              "INVALID",
              "Ödeme tarihi bugünden önce olamaz.",
              "dueOn"
            );
          const open = receipts.needOpen(receipt);
          if (client !== null && open.client_id === null)
            receipts.receipts.update(
              open.id,
              open.version,
              receipts.renamed(open, client, "")
            );
          for (const { line, performer } of performers)
            receipts.updateLine(open, line, { performer });
          receipts.pay(receipts.needOpen(receipt), paying);
          return world.record(RECEIPT.id).get(receipt);
        },
      }),
      "billing.refund": operation({
        input: z.object({
          receipt: id,
          lines: refundLines.min(1, "İade edilecek satırı seçin."),
          ...givingBack,
        }),
        write: true,
        run: ({ receipt, lines, ...back }) => ({
          id: services.answering(back.accept, () =>
            receipts.refund(
              receipts.needClosed(receipt),
              lines,
              givingBackOf(back),
              back.reason
            )
          ),
        }),
      }),
      // What the refund's window says before it is made: the money to hand over, and how it came in.
      "billing.refund.preview": operation({
        input: z.object({ receipt: id, lines: refundLines }),
        run: ({ receipt, lines }) =>
          receipts.refundTotals(receipts.needClosed(receipt), lines),
      }),

      "billing.collect": operation({
        input: z.object({ client: id, amount: kurus, method, accept }),
        write: true,
        run: ({ accept: answers, client, amount, method: how }) => {
          const { cash } = party.ledger.collect({
            accept: answers,
            accountId: clientOf(client)["account_id"] as never,
            date: clock.today(),
            amount: amount as Kurus,
            cashAccountId: treasury.accountFor({ method: how }).id,
            method: how,
            allocate: "oldest",
          });
          return collected(cash.sourceId);
        },
      }),
      // A payment as its row in the client's statement opens it: its receipt, and taking it back.
      "billing.payment.detail": operation({
        input: z.object({ movement: id }),
        run: ({ movement }) => {
          const { sourceType, sourceId } = treasury.getMovement(
            movement as never
          );
          const row = receipts
            .movementsOf(sourceType as string, sourceId as string)
            .find((each) => each.id === movement) as MovementListRow;
          return paymentView(row);
        },
      }),
      "billing.collect.reverse": operation({
        input: z.object({ movement: id, reason: optionalReason, accept }),
        write: true,
        run: ({ accept: answers, movement: movementId, reason: why }) => {
          const movement = treasury.getMovement(movementId as never);
          const deposit = deposits.list({
            where: "treasury_movement_id = ?",
            params: [movementId],
          })[0];
          const back =
            movement.sourceType === SALON_RECORD_TYPES.receipt
              ? receipts.takeBackPayment(movement, why)
              : deposit === undefined
                ? treasury.takeBack(movement.id, { reason: why })
                : services.answering(answers, () =>
                    returnDeposit(needDeposit(deposit["id"] as string), why)
                  );
          // A payment of a closed day goes back with a receipt of its own.
          for (const row of back)
            if (row.number !== null)
              outputs.render({ output: "payment", record: row.id });
          return { movements: back.map((row) => row.id) };
        },
      }),

      "billing.deposit.list": operation({
        input: z.object({ client: id }),
        run: ({ client }) =>
          deposits
            .list({
              where: "client_id = ? AND status <> 'requested'",
              params: [client],
              orderBy: "created_at DESC, id",
            })
            .map(depositView),
      }),
      "billing.deposit.take": operation({
        input: z.object({
          client: id,
          target: z.object({ type: z.string(), id }).nullable().default(null),
          amount: kurus,
          method,
        }),
        write: true,
        run: ({ client, target, amount, method: how }) => {
          const depositId = newId();
          const row = clientOf(client);
          const movement = receipts.receive(
            "down_payment",
            how,
            amount,
            { type: SALON_RECORD_TYPES.deposit, id: depositId },
            {
              partyName: row["name"] as string,
              reference: "",
              partyAccountId: row["account_id"] as never,
            }
          );
          deposits.insert({
            id: depositId,
            client_id: client,
            target_type: target?.type ?? null,
            target_id: target?.id ?? null,
            amount,
            treasury_movement_id: movement.id,
            status: "held",
          });
          return { deposit: depositId, ...collected(movement.id) };
        },
      }),
      "billing.deposit.forfeit": operation({
        input: z.object({ deposit: id, reason }),
        write: true,
        run: ({ deposit: depositId, reason: why }) => {
          forfeitDeposit(needDeposit(depositId), why);
        },
      }),

      "billing.invoice.draft": operation({
        input: z.object({
          receipt: id,
          /** Who it is made out to, when it is not the receipt's own client. */
          client: id.nullable().default(null),
        }),
        undo: "Fatura taslağı hazırlandı",
        run: ({ receipt: receiptId, client }) => {
          const receipt = receipts.needClosed(receiptId);
          if (receipt.kind === "refund")
            throw salonError(
              "WRONG_STATUS",
              "İade fişinden iade faturası kesilir."
            );
          if (receipt.client_id === null)
            throw salonError(
              "WRONG_STATUS",
              "Fatura kayıtlı birine kesilir; bu fişte kimse seçilmemiş."
            );
          freeOfInvoice(receipt);
          // What was given back before the invoice is not invoiced.
          const lines = documents
            .remaining(receipt.document_id, receipts.refundType)
            .flatMap((line) =>
              line.remaining === null || line.remaining === 0
                ? []
                : [{ line: line.lineId, quantity: line.remaining }]
            );
          if (lines.length === 0)
            throw salonError("WRONG_STATUS", "Bu fişin tamamı iade edilmiş.");
          const draft = cards.renew(
            documents.convert([receipt.document_id], SALES_INVOICE, {
              date: clock.today(),
              note: null,
              lines,
            })
          );
          // The debt and what was paid stay with the receipt's client: the invoice is a paper.
          return bindInvoice(
            receipt,
            client === null || client === receipt.client_id
              ? draft
              : documents.updateDraft(draft.id, draft.version, {
                  accountId: needClient(world, client)[
                    "account_id"
                  ] as AccountId,
                })
          );
        },
      }),
      "billing.invoice.return": operation({
        input: z.object({ receipt: id }),
        undo: "İade faturası taslağı hazırlandı",
        run: ({ receipt: refundId }) => {
          const refund = receipts.needClosed(refundId);
          if (refund.kind !== "refund")
            throw salonError(
              "WRONG_STATUS",
              "Önce fişi iade edin; iade faturası iade fişinden kesilir."
            );
          freeOfInvoice(refund);
          const invoice = invoiceOf(
            receipts.need(refund.refund_of_id as string)
          );
          if (invoice === null || invoice.finalizedAt === null)
            throw salonError(
              "WRONG_STATUS",
              "İade edilen fişin kesilmiş faturası yok."
            );
          if (
            (receipts.documentOf(refund).finalizedAt as string) <
            invoice.createdAt
          )
            throw salonError(
              "WRONG_STATUS",
              "Bu iade faturadan önce yapılmış; fatura zaten iadesiz kesildi."
            );
          const invoiced = new Map(
            invoice.lines.map((line) => [line.sourceLineId, line.id])
          );
          const lines = receipts
            .documentOf(refund)
            .lines.map(({ sourceLineId, quantity }) => {
              return { line: invoiced.get(sourceLineId) as string, quantity };
            });
          return bindInvoice(
            refund,
            cards.renew(
              invoices.returnDraft(invoice.id, { date: clock.today(), lines })
            )
          );
        },
      }),
      "billing.invoice.issue": operation({
        input: z.object({
          invoice: id,
          version: z.number().int().min(1),
          /** Why the lines without VAT that do not say it have none. */
          exemption: id.nullable().default(null),
        }),
        write: true,
        run: ({ exemption, invoice, version }) => {
          needInvoice(invoice);
          const issued = invoices.issue(invoice, version, { exemption });
          outputs.render({ output: "invoice", record: issued.id });
          return { id: issued.id, number: issued.number };
        },
      }),
      // Why lines of a draft have no VAT, written before it is issued.
      "billing.invoice.exemption": operation({
        input: z.object({
          invoice: id,
          version: z.number().int().min(1),
          exemption: id,
          lines: z.array(id).max(500).optional(),
        }),
        write: true,
        run: ({ exemption, invoice, lines, version }) => {
          needInvoice(invoice);
          const draft = invoices.exempt(invoice, version, exemption, lines);
          return { id: draft.id, version: draft.version };
        },
      }),
      // The invoice alone is taken back, and its number is never given again: the receipt, its
      // debt, what was paid and the commission stay, and another may be made out to the right one.
      "billing.invoice.cancel": operation({
        input: z.object({ invoice: id }),
        write: true,
        run: ({ invoice: documentId }) => {
          const { cancelledAt, finalizedAt } = needInvoice(documentId);
          if (cancelledAt !== null)
            throw salonError("CONFLICT", "Bu fatura zaten iptal edilmiş.");
          if (finalizedAt === null)
            throw salonError(
              "WRONG_STATUS",
              "Kesilmemiş fatura iptal edilmez; taslağı silin."
            );
          const { number } = documents.cancel(documentId, {
            reason: "Fatura iptal edildi",
            date: clock.today(),
          });
          receipts.cancelInvoice(documentId);
          return { id: documentId, number };
        },
      }),
      "billing.invoice.detail": operation({
        input: z.object({ invoice: id }),
        run: ({ invoice: documentId }) => {
          const document = needInvoice(documentId);
          const row = invoiceRow(document);
          const slip = receipts.documentOf(receipts.need(row.receipt));
          return {
            document,
            ...row,
            receipt_number: slip.number,
            /** Whose the receipt is, always a client's: another may be on the invoice. */
            client_name: (slip.party as { name: string }).name,
            related: invoices.related(documentId),
          };
        },
      }),
      "billing.invoice.eInvoice.check": operation({
        input: z.object({ invoice: id }),
        run: ({ invoice }) => invoices.check(invoice),
      }),
      "billing.invoice.eInvoice": operation({
        input: z.object({ invoice: id }),
        run: ({ invoice }) => invoices.file(invoice),
      }),
      "billing.invoice.eArchive.portal": operation({
        input: z.object({ invoice: id }),
        run: ({ invoice }) => invoices.portal(invoice),
      }),
      "billing.invoice.eDocument": operation({
        input: z.object({
          invoice: id,
          number: z.string().trim().max(40),
          uuid: z.string().trim().max(40),
        }),
        write: true,
        run: ({ invoice, number, uuid }) => {
          invoices.recordEDocument(invoice, {
            number: number === "" ? null : number,
            uuid: uuid === "" ? null : uuid,
          } as never);
        },
      }),

      "billing.tips.pool": operation({
        input: z.object({ day: day.optional() }),
        run: ({ day: date = poolDay() }) => ({
          day: date,
          amount: poolOf(date).reduce((sum, tip) => sum + tip.amount, 0),
          staff: workingOn(date),
        }),
      }),
      "billing.tips.distribute": operation({
        input: z.object({
          day,
          rule: z.enum(["equal", "hours"]),
          staff: z.array(id).min(1, "En az bir çalışan seçin."),
        }),
        write: true,
        run: ({ day: date, rule, staff }) => {
          const pool = poolOf(date);
          if (pool.length === 0)
            throw salonError("WRONG_STATUS", "Dağıtılacak bahşiş yok.");
          const working = new Map(
            workingOn(date).map((person) => [person.id, person.minutes])
          );
          const weights = staff.map((person) =>
            rule === "equal" ? 1 : (working.get(person) ?? 0)
          );
          if (weights.every((weight) => weight === 0))
            throw salonError(
              "INVALID",
              "Seçilenlerin o gün çalışma saati yok; eşit dağıtın.",
              "rule"
            );
          const shares = allocate(
            pool.reduce((sum, tip) => sum + tip.amount, 0) as Kurus,
            weights,
            "largestShare"
          );
          // Each pooled tip is spread in turn, so every row keeps the receipt it came from.
          const left: number[] = [...shares];
          for (const tip of pool) {
            let rest = tip.amount;
            let first: string | null = null;
            for (const [index, person] of staff.entries()) {
              const amount = Math.min(rest, left[index] as number);
              if (amount === 0) continue;
              rest -= amount;
              left[index] = (left[index] as number) - amount;
              const row = tips.insert({
                receipt_id: tip.receipt,
                staff_id: person,
                amount,
                treasury_movement_id: tip.movement,
              });
              first ??= row["id"] as string;
              hooks.events.emit({
                type: "salon.tip.posted",
                tipId: row["id"] as string,
                staffId: person,
                amount,
              });
            }
            tips.link(tip.id, "reversed_by", first);
          }
          return staff.map((person, index) => ({
            staff: person,
            name: staffName(person),
            amount: shares[index] as number,
          }));
        },
      }),

      "treasury.session.read": operation({
        input: nothing,
        write: true,
        run: readSession,
      }),
      "treasury.session.close": operation({
        input: z.object({
          counts: z
            .array(
              z.object({
                sessionId: id,
                counted: z.number().int().min(0),
                comparisons: z
                  .array(
                    z.object({
                      label: z.string(),
                      expected: z.number().int(),
                      reported: z.number().int(),
                    })
                  )
                  .default([]),
                note: z.string().nullable().default(null),
              })
            )
            .min(1),
          accept,
        }),
        write: true,
        run: ({ accept: answers, counts }) => {
          const [blocker] = blockersOf(clock.today());
          if (blocker !== undefined) throw salonError("BLOCKED", blocker.text);
          const closed = treasury.closeSessions(
            counts.map((count) => ({
              ...(count as never as Record<string, never>),
              accept: answers,
              date: clock.today(),
            })) as never
          );
          for (const session of closed)
            outputs.render({ output: "cash-close", record: session.id });
          return closed.map(({ id: sessionId, difference }) => ({
            id: sessionId,
            difference,
          }));
        },
      }),
      // The till was counted wrong, or closed too early: its day goes on from where it was.
      "treasury.session.reopen": operation({
        input: z.object({ session: id }),
        write: true,
        run: ({ session }) => ({
          id: throughDayLock(data.db, () =>
            treasury.reopenSession(session as never)
          ).id,
        }),
      }),
      "treasury.session.list": operation({
        input: z.object({
          offset: z.number().int().min(0).default(0),
          limit: z.number().int().min(1).max(200).default(50),
        }),
        run: (page) => treasury.listSessions(page),
      }),
    }),
  };
};

export { billingModule };
