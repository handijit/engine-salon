import { instantToZonedTime } from "@handijitcom/date";
import { createSequences, createStore } from "@handijitcom/data/sqlite";
import type { Store } from "@handijitcom/data/sqlite";
import type { Row } from "@handijitcom/data";
import type { Kurus, Qty4 } from "@handijitcom/decimal";
import type {
  CommercialDocument,
  DocumentLine,
  DraftInput,
  LineInput,
} from "@handijitcom/domain-commercial-document";
import type { AccountId, MovementId } from "@handijitcom/domain-party";
import type { Movement, MovementListRow } from "@handijitcom/domain-treasury";
import type { RecordServiceRow } from "@handijitcom/engine-kit";
import {
  CLIENT,
  REFUND_SLIP,
  SALE_SLIP,
  salonError,
  SALON_RECORD_TYPES,
  SERVICE,
} from "@handijitcom/engine-salon";

import type { ClientAccount } from "./account";
import { SALON_TABLE } from "./schema";
import type { SalonWorld } from "./world";

/** How a customer pays (ORTAK section 17): the till, the card reader, the one bank. */
const PAY_METHODS = ["cash", "card", "wire_transfer"] as const;
type PayMethod = (typeof PAY_METHODS)[number];

/** `salon_receipt` as the engine reads it. */
type ReceiptRow = {
  readonly id: string;
  readonly version: number;
  readonly document_id: string;
  readonly client_id: string | null;
  readonly walk_in_name: string;
  readonly kind: "sale" | "refund";
  readonly refund_of_id: string | null;
  readonly status: "open" | "closed";
  readonly credit_amount: number;
  readonly invoice_document_id: string | null;
};

type LineRow = {
  readonly id: string;
  readonly version: number;
  readonly document_line_id: string;
  readonly line_kind: string;
  readonly source_type: string | null;
  readonly source_id: string | null;
  readonly performer_staff_id: string | null;
  readonly seller_staff_id: string | null;
  readonly coverage: string;
};

/** What a line is added with; the price is the card's unless one is given. */
type NewLine = {
  readonly kind: "service" | "product";
  readonly item: string;
  readonly attribute: string | null;
  readonly quantity: number;
  readonly performer: string | null;
  readonly seller: string | null;
};

type LineChange = {
  readonly quantity?: number | undefined;
  readonly unitPrice?: number | undefined;
  readonly discountRate?: number | undefined;
  readonly performer?: string | null | undefined;
  readonly seller?: string | null | undefined;
};

type Paying = {
  readonly payments: readonly {
    readonly method: PayMethod;
    readonly amount: number;
  }[];
  readonly deposits: readonly string[];
  readonly tips: readonly {
    readonly staff: string | null;
    readonly amount: number;
    readonly method: PayMethod;
  }[];
  readonly dueOn: string | null;
  readonly discountReason: string | null;
};

/** The share of the full price a receipt may lose without a reason (pct2). */
const DISCOUNT_LIMIT = "billing.discountLimitPct";

/** A stored line as a draft takes it back. */
const lineInput = (line: DocumentLine): LineInput => ({
  id: line.id,
  item: line.item,
  description: line.description,
  quantity: line.quantity,
  unitCode: line.unitCode,
  unitPrice: line.unitPrice,
  discountRates: line.discountRates,
  vatRate: line.vatRate,
  origin: line.origin,
});

const total = (rows: readonly { readonly amount: number }[]): number =>
  rows.reduce((sum, row) => sum + row.amount, 0);

/** Whom money is written for: an account of the ledger, or a name alone. */
type Payer = {
  readonly partyName: string;
  readonly reference: string;
  readonly partyAccountId?: AccountId;
};

/** The receipts of one open file (`createReceipts`). */
type Receipts = {
  /** The tables, for what a screen reads of them. */
  readonly receipts: Store;
  readonly tips: Store;
  readonly deposits: Store;
  readonly need: (id: string) => ReceiptRow;
  readonly needOpen: (id: string) => ReceiptRow;
  readonly needClosed: (id: string) => ReceiptRow;
  readonly documentOf: (receipt: ReceiptRow) => CommercialDocument;
  /** The account of its client; null for a name alone. */
  readonly accountOf: (receipt: ReceiptRow) => AccountId | null;
  readonly linesOf: (receiptId: string) => LineRow[];
  readonly movementsOf: (
    type: string,
    id: string
  ) => readonly MovementListRow[];
  readonly paymentsOf: (receiptId: string) => MovementListRow[];
  readonly refundsOf: (receiptId: string) => ReceiptRow[];
  readonly depositsOf: (receiptId: string) => Row[];
  readonly ofInvoice: (documentId: string) => ReceiptRow;
  readonly debtOf: (receipt: ReceiptRow) => {
    readonly open: number;
    readonly dueOn: string | null;
  };
  readonly refundType: string;
  readonly opened: (client: string | null, walkInName: string) => Row;
  readonly renamed: (
    receipt: ReceiptRow,
    client: string | null,
    walkInName: string
  ) => Row;
  readonly removeDraft: (document: CommercialDocument) => void;
  readonly restoreDraft: (receiptId: string) => void;
  readonly addLine: (receipt: ReceiptRow, line: NewLine) => string;
  readonly updateLine: (
    receipt: ReceiptRow,
    id: string,
    change: LineChange
  ) => void;
  readonly removeLine: (receipt: ReceiptRow, id: string) => void;
  readonly discount: (receipt: ReceiptRow, amount: number) => void;
  /** Whether what was taken off its full price needs a reason. */
  readonly isOverDiscountLimit: (document: CommercialDocument) => boolean;
  readonly pay: (receipt: ReceiptRow, paying: Paying) => void;
  readonly refund: (
    receipt: ReceiptRow,
    wanted: readonly { readonly line: string; readonly quantity: number }[],
    method: PayMethod,
    reason: string
  ) => string;
  readonly receive: (
    kind: string,
    method: PayMethod,
    amount: number,
    source: { readonly type: string; readonly id: string },
    of: Payer
  ) => Movement;
  readonly takeBackPayment: (
    movement: Movement,
    reason: string
  ) => readonly Movement[];
  readonly spendDeposit: (
    deposit: { readonly id: string; readonly movement: string },
    accountId: AccountId,
    amount: number,
    reference: string
  ) => void;
};

/**
 * The receipts (engine document section 3.4, 3 and 7). A receipt is a slip of
 * domain-commercial-document, whose lines and totals are its own; what is paid for it is in
 * domain-treasury under its id, and what is left is one debt of the client on domain-party's
 * ledger (`salon.receipt`). A deposit set off against it is a debt of the deposit's own
 * (`salon.deposit`), which its credit closes.
 */
const createReceipts = (
  world: SalonWorld,
  account: ClientAccount
): Receipts => {
  const { clock, data, hooks, outputs, services, settings } = world;
  const { documents, party, treasury } = services;
  const { ledger } = party;
  const receipts = createStore(data, SALON_TABLE.receipt);
  const lines = createStore(data, SALON_TABLE.receipt_line);
  const tips = createStore(data, SALON_TABLE.tip);
  const deposits = createStore(data, SALON_TABLE.deposit);
  const numbers = createSequences(data);

  const need = (id: string): ReceiptRow => {
    const row = receipts.get(id);
    if (row === undefined) throw salonError("NOT_FOUND", "Fiş bulunamadı.");
    return row as unknown as ReceiptRow;
  };
  const documentOf = ({ document_id }: ReceiptRow): CommercialDocument =>
    documents.get(document_id) as CommercialDocument;
  const needOpen = (id: string): ReceiptRow => {
    const receipt = need(id);
    if (receipt.status !== "open")
      throw salonError("WRONG_STATUS", "Fiş kapanmış; artık değişmez.");
    return receipt;
  };
  const needClosed = (id: string): ReceiptRow => {
    const receipt = need(id);
    if (receipt.status === "open")
      throw salonError("WRONG_STATUS", "Önce fişin ödemesini alın.");
    return receipt;
  };
  const accountOf = (receipt: ReceiptRow): AccountId | null =>
    receipt.client_id === null
      ? null
      : (world.record(CLIENT.id).get(receipt.client_id)?.[
          "account_id"
        ] as AccountId);
  const linesOf = (receiptId: string): LineRow[] =>
    lines.list({
      where: "receipt_id = ?",
      params: [receiptId],
      orderBy: "created_at, id",
    }) as unknown as LineRow[];
  const movementsOf = (type: string, id: string): readonly MovementListRow[] =>
    treasury.movements({ sourceType: type, sourceId: id, limit: 1000 }).rows;

  // --- Opening and its lines -------------------------------------------------------------------
  const whoseColumns = (client: string | null, walkInName: string): Row => ({
    client_id: client,
    walk_in_name: client === null ? walkInName : "",
  });
  const headOf = (
    client: string | null,
    walkInName: string
  ): Pick<DraftInput, "accountId" | "party"> => {
    if (client === null) {
      if (walkInName === "")
        throw salonError(
          "INVALID",
          "Müşteri seçin ya da adını yazın.",
          "client"
        );
      return { accountId: null, party: { name: walkInName } };
    }
    // The record's save checked that the client is there. The party printed on it is the client's card as it is now (`partyOf`).
    const row = world.record(CLIENT.id).get(client) as RecordServiceRow;
    return { accountId: row["account_id"] as string };
  };

  /** The columns of a new receipt, its slip's draft made. */
  const opened = (client: string | null, walkInName: string): Row => ({
    document_id: documents.createDraft({
      type: SALE_SLIP,
      date: clock.today(),
      time: instantToZonedTime(new Date(clock.now())).time.slice(0, 5),
      pricesIncludeVat: true,
      ...headOf(client, walkInName),
      lines: [],
    }).id,
    kind: "sale",
    status: "open",
    credit_amount: 0,
    ...whoseColumns(client, walkInName),
  });

  /** The columns of an open receipt that is another's now, its slip's draft with it. */
  const renamed = (
    receipt: ReceiptRow,
    client: string | null,
    walkInName: string
  ): Row => {
    const document = documentOf(receipt);
    documents.updateDraft(
      document.id,
      document.version,
      headOf(client, walkInName)
    );
    return whoseColumns(client, walkInName);
  };

  /** What a line of an item says and costs: the card's price, or the region's own. */
  const itemOf = ({ kind, item, attribute }: NewLine) => {
    const card = world.record(kind).get(item);
    if (card === null)
      throw salonError(
        "NOT_FOUND",
        kind === "service" ? "Hizmet bulunamadı." : "Ürün bulunamadı.",
        "item"
      );
    const region =
      attribute === null ? null : world.record("attribute").get(attribute);
    const prices = (card["prices"] ?? []) as readonly {
      readonly attribute: string;
      readonly price: number;
    }[];
    const price =
      prices.find((row) => row.attribute === attribute)?.price ??
      card["sale_price"];
    if (typeof price !== "number")
      throw salonError(
        "INVALID",
        `“${card["name"] as string}” için satış fiyatı yazılmamış.`,
        "item"
      );
    return {
      description:
        region === null
          ? (card["name"] as string)
          : `${card["name"] as string} (${region["label"] as string})`,
      price,
      vatRate: card["vat_rate"] as number,
      item: {
        type:
          kind === SERVICE.id
            ? SALON_RECORD_TYPES.service
            : SALON_RECORD_TYPES.product,
        id: item,
      },
    };
  };

  const addLine = (receipt: ReceiptRow, line: NewLine): string => {
    const { description, price, vatRate, item } = itemOf(line);
    const document = documentOf(receipt);
    const known = new Set(document.lines.map((each) => each.id));
    const saved = documents.updateDraft(document.id, document.version, {
      lines: [
        ...document.lines.map(lineInput),
        {
          item,
          description,
          quantity: line.quantity as Qty4,
          unitCode: "C62",
          unitPrice: price as never,
          vatRate: vatRate as never,
        },
      ],
    });
    const added = saved.lines.find((each) => !known.has(each.id));
    return lines.insert({
      document_line_id: (added as DocumentLine).id,
      receipt_id: receipt.id,
      line_kind: line.kind,
      source_type: item.type,
      source_id: item.id,
      performer_staff_id: line.performer,
      seller_staff_id: line.seller,
      coverage: "paid",
      material_cost: 0,
    })["id"] as string;
  };

  const needLine = (receipt: ReceiptRow, id: string): LineRow => {
    const line = linesOf(receipt.id).find((each) => each.id === id);
    if (line === undefined) throw salonError("NOT_FOUND", "Satır bulunamadı.");
    return line;
  };

  const updateLine = (
    receipt: ReceiptRow,
    id: string,
    { quantity, unitPrice, discountRate, performer, seller }: LineChange
  ): void => {
    const line = needLine(receipt, id);
    const document = documentOf(receipt);
    documents.updateDraft(document.id, document.version, {
      lines: document.lines.map((each) => {
        const kept = lineInput(each);
        return each.id !== line.document_line_id
          ? kept
          : {
              ...kept,
              ...(quantity === undefined ? {} : { quantity: quantity as Qty4 }),
              ...(unitPrice === undefined
                ? {}
                : { unitPrice: unitPrice as never }),
              ...(discountRate === undefined
                ? {}
                : {
                    discountRates:
                      discountRate === 0 ? [] : [discountRate as never],
                  }),
            };
      }),
    });
    lines.update(line.id, line.version, {
      ...(performer === undefined ? {} : { performer_staff_id: performer }),
      ...(seller === undefined ? {} : { seller_staff_id: seller }),
    });
  };

  const removeLine = (receipt: ReceiptRow, id: string): void => {
    const line = needLine(receipt, id);
    const document = documentOf(receipt);
    documents.updateDraft(document.id, document.version, {
      lines: document.lines
        .filter((each) => each.id !== line.document_line_id)
        .map(lineInput),
    });
    lines.remove(line.id, line.version);
  };

  /** The receipt's own discount, an amount off its total; none for 0. */
  const discount = (receipt: ReceiptRow, amount: number): void => {
    const document = documentOf(receipt);
    if (amount > document.totals.payable + document.totals.documentDiscount)
      throw salonError(
        "INVALID",
        "İndirim fiş tutarından büyük olamaz.",
        "amount"
      );
    documents.updateDraft(document.id, document.version, {
      documentDiscount: amount === 0 ? null : { amount: amount as Kurus },
    });
  };

  const removeDraft = ({ id, version }: CommercialDocument): void =>
    documents.removeDraft(id, version);
  const restoreDraft = (receiptId: string): void => {
    const { document_id: documentId } = need(receiptId);
    const { version } = data.db
      .prepare("SELECT version FROM commercialdocument_document WHERE id = ?")
      .get(documentId) as { version: number };
    documents.restoreDraft(documentId, version);
  };

  // --- What is owed for it ---------------------------------------------------------------------
  /** What was paid for a sale, or paid back by a refund, less what was taken back since. */
  const paymentsOf = (receiptId: string): MovementListRow[] =>
    movementsOf(SALON_RECORD_TYPES.receipt, receiptId).filter(
      (row) =>
        row.kind ===
          (need(receiptId).kind === "sale" ? "collection" : "refund") &&
        row.reversalOf === null &&
        row.reversedBy === null &&
        row.takenBackBy === null
    );
  /** The receipt an invoice or a return was made from. */
  const ofInvoice = (documentId: string): ReceiptRow =>
    receipts.list({
      where: "invoice_document_id = ?",
      params: [documentId],
    })[0] as unknown as ReceiptRow;
  const refundsOf = (receiptId: string): ReceiptRow[] =>
    receipts.list({
      where: "refund_of_id = ?",
      params: [receiptId],
      orderBy: "created_at, id",
    }) as unknown as ReceiptRow[];
  const depositsOf = (receiptId: string) =>
    deposits.list({ where: "receipt_id = ?", params: [receiptId] });

  /**
   * Writes what a deposit was used for as a debt its own credit closes, whatever else is open: a
   * sale it paid, or itself when it is forfeited.
   */
  const spendDeposit = (
    deposit: { readonly id: string; readonly movement: string },
    accountId: AccountId,
    amount: number,
    reference: string
  ): void => {
    const { movement } = ledger.setSourceDebt({
      accountId,
      sourceType: SALON_RECORD_TYPES.deposit,
      sourceId: deposit.id,
      amount: amount as Kurus,
      date: clock.today(),
      reference,
    });
    const debt = (movement as { id: MovementId }).id;
    const credit = treasury.getMovement(deposit.movement as never)
      .partyMovementId as MovementId;
    // Both are freed of what the oldest-first rule matched them with, then matched together.
    ledger.reallocate(credit, []);
    ledger.reallocate(debt, [{ movementId: credit, amount: amount as Kurus }]);
    ledger.settle(accountId);
  };

  /** Sets a closed sale's one debt again: its unpaid part less what its refunds took off it. */
  const postDebt = (receiptId: string, dueOn?: string | null): void => {
    const receipt = need(receiptId);
    const accountId = accountOf(receipt);
    if (accountId === null) return;
    const document = documentOf(receipt);
    const forgiven = refundsOf(receiptId).reduce(
      (sum, refund) => sum + refund.credit_amount,
      0
    );
    ledger.setSourceDebt({
      accountId,
      sourceType: SALON_RECORD_TYPES.receipt,
      sourceId: receiptId,
      amount: (receipt.credit_amount - forgiven) as Kurus,
      date: document.date,
      reference: document.number as string,
      ...(dueOn === undefined ? {} : { dueOn }),
    });
  };

  const debtOf = (receipt: ReceiptRow) => {
    const accountId = accountOf(receipt);
    const debt =
      accountId === null
        ? undefined
        : account
            .openDebts(accountId)
            .find((each) => each.receipt === receipt.id);
    return { open: debt?.open ?? 0, dueOn: debt?.dueOn ?? null };
  };

  // --- Closing ---------------------------------------------------------------------------------
  const receive = (
    kind: string,
    method: PayMethod,
    amount: number,
    source: { readonly type: string; readonly id: string },
    of: Payer
  ): Movement =>
    treasury.recordMovement({
      kind,
      accountId: treasury.accountFor({ method }).id,
      amount: amount as Kurus,
      date: clock.today(),
      method,
      ...(of.partyAccountId === undefined
        ? { partyName: of.partyName }
        : { partyAccountId: of.partyAccountId }),
      documentRef: of.reference === "" ? null : of.reference,
      sourceType: source.type,
      sourceId: source.id,
    });

  /** A client's first and last visit and how many there were, from their closed receipts. */
  const refreshStats = (clientId: string): void => {
    data.db
      .prepare(
        `INSERT INTO salon_client_stats (client_id, first_visit_on, last_visit_on, visit_count,
           no_show_count, last_service_ids_json)
         SELECT ?1, MIN(d.date), MAX(d.date), COUNT(DISTINCT d.date), 0, '[]'
         FROM salon_receipt r JOIN commercialdocument_document d ON d.id = r.document_id
         WHERE r.client_id = ?1 AND r.kind = 'sale' AND r.status = 'closed' AND r.deleted_at IS NULL
         ON CONFLICT (client_id) DO UPDATE SET first_visit_on = excluded.first_visit_on,
           last_visit_on = excluded.last_visit_on, visit_count = excluded.visit_count`
      )
      .run(clientId);
  };

  hooks.events.on("salon.client.merged", ({ to }) => {
    refreshStats(to.clientId);
  });

  const discountLimit = (): number => settings.read(DISCOUNT_LIMIT) as number;
  const isOverDiscountLimit = ({ lines: rows, totals }: CommercialDocument) => {
    const gross = rows.reduce((sum, line) => sum + line.grossAmount, 0);
    return (gross - totals.payable) * 10_000 > gross * discountLimit();
  };

  const pay = (receipt: ReceiptRow, paying: Paying): void => {
    const draft = documentOf(receipt);
    if (draft.lines.length === 0)
      throw salonError("INVALID", "Fişe önce hizmet ya da ürün ekleyin.");
    const accountId = accountOf(receipt);
    const { payable } = draft.totals;
    if (isOverDiscountLimit(draft) && paying.discountReason === null)
      throw salonError(
        "INVALID",
        `İndirim %${String(discountLimit() / 100).replace(".", ",")} sınırını aşıyor; nedenini yazın.`,
        "discountReason"
      );
    const paid = total(paying.payments);
    if (paid > payable)
      throw salonError(
        "INVALID",
        "Alınan para fiş tutarından fazla; bahşişi ayrı yazın.",
        "payments"
      );
    const held = paying.deposits.map((id) => {
      const deposit = deposits.require(id);
      if (
        deposit["status"] !== "held" ||
        deposit["client_id"] !== receipt.client_id
      )
        throw salonError(
          "WRONG_STATUS",
          "Bu kapora kullanılmış ya da başka bir müşterinin.",
          "deposits"
        );
      return deposit;
    });
    // More deposit than is left to pay: the rest stays the client's, for their next debt.
    const applied = Math.min(
      payable - paid,
      held.reduce((sum, deposit) => sum + (deposit["amount"] as number), 0)
    );
    const credit = payable - paid - applied;
    if (credit > 0 && accountId === null)
      throw salonError(
        "INVALID",
        "Müşterisi seçilmemiş fişin tamamı ödenir; borç bırakmak için müşteri seçin.",
        "payments"
      );

    const noted =
      paying.discountReason === null
        ? draft
        : documents.updateDraft(draft.id, draft.version, {
            note: `İndirim nedeni: ${paying.discountReason}`,
          });
    const document = documents.finalize(noted.id, noted.version, {
      number: numbers.next("salon.receipt", { prefix: "F", width: 6 }).text,
    });
    const source = { type: SALON_RECORD_TYPES.receipt, id: receipt.id };
    const of = {
      partyName: document.party?.name as string,
      reference: document.number as string,
    };
    for (const { method, amount } of paying.payments)
      receive("collection", method, amount, source, of);
    let left = applied;
    for (const deposit of held) {
      const used = Math.min(left, deposit["amount"] as number);
      left -= used;
      if (used === 0) continue;
      deposits.update(deposit["id"] as string, deposit["version"] as number, {
        status: "applied",
        receipt_id: receipt.id,
      });
      spendDeposit(
        {
          id: deposit["id"] as string,
          movement: deposit["treasury_movement_id"] as string,
        },
        accountId as AccountId,
        used,
        `Kapora mahsubu ${document.number as string}`
      );
    }
    receipts.update(receipt.id, receipt.version, {
      status: "closed",
      credit_amount: credit,
    });
    postDebt(receipt.id, credit > 0 ? paying.dueOn : null);
    for (const { staff, amount, method } of paying.tips) {
      const movement = receive("tip", method, amount, source, of);
      const tip = tips.insert({
        receipt_id: receipt.id,
        staff_id: staff,
        amount,
        treasury_movement_id: movement.id,
      });
      if (staff !== null)
        hooks.events.emit({
          type: "salon.tip.posted",
          tipId: tip["id"] as string,
          staffId: staff,
          amount,
        });
    }
    if (receipt.client_id !== null) refreshStats(receipt.client_id);
    hooks.events.emit({ type: "salon.receipt.closed", receiptId: receipt.id });
    // What the client is given is kept as it is now, printed today or years later.
    outputs.render({ output: "receipt", record: receipt.id });
  };

  // --- Giving back -----------------------------------------------------------------------------
  const refund = (
    receipt: ReceiptRow,
    wanted: readonly { readonly line: string; readonly quantity: number }[],
    method: PayMethod,
    reason: string
  ): string => {
    if (receipt.kind === "refund")
      throw salonError("WRONG_STATUS", "İade fişi iade edilmez.");
    const own = new Map(linesOf(receipt.id).map((line) => [line.id, line]));
    const draft = documents.convert([receipt.document_id], REFUND_SLIP, {
      date: clock.today(),
      note: reason,
      lines: wanted.map(({ line, quantity }) => ({
        line: needLine(receipt, line).document_line_id,
        quantity: quantity as Qty4,
      })),
    });
    const document = documents.finalize(draft.id, draft.version, {
      number: numbers.next("salon.refund", { prefix: "IA", width: 6 }).text,
    });
    const amount = document.totals.payable;
    // The refund first takes off what is still owed for the sale, then money goes back.
    const forgiven = Math.min(amount, debtOf(receipt).open);
    const refundId = receipts.insert({
      document_id: document.id,
      client_id: receipt.client_id,
      walk_in_name: receipt.walk_in_name,
      kind: "refund",
      refund_of_id: receipt.id,
      status: "closed",
      credit_amount: forgiven,
    })["id"] as string;
    const byDocumentLine = new Map(
      [...own.values()].map((line) => [line.document_line_id, line])
    );
    for (const line of document.lines) {
      const sold = byDocumentLine.get(line.sourceLineId as string) as LineRow;
      lines.insert({
        document_line_id: line.id,
        receipt_id: refundId,
        line_kind: sold.line_kind,
        source_type: sold.source_type,
        source_id: sold.source_id,
        performer_staff_id: sold.performer_staff_id,
        seller_staff_id: sold.seller_staff_id,
        coverage: sold.coverage,
        material_cost: 0,
      });
    }
    if (forgiven > 0) postDebt(receipt.id);
    if (amount > forgiven)
      receive(
        "refund",
        method,
        amount - forgiven,
        { type: SALON_RECORD_TYPES.receipt, id: refundId },
        {
          partyName: document.party?.name as string,
          reference: document.number as string,
        }
      );
    hooks.events.emit({
      type: "salon.receipt.refunded",
      receiptId: receipt.id,
      refundId,
    });
    outputs.render({ output: "receipt", record: refundId });
    return refundId;
  };

  /** Takes money back that was taken for a receipt: what it paid is owed again. */
  const takeBackPayment = (
    movement: Movement,
    reason: string
  ): readonly Movement[] => {
    const receipt = need(movement.sourceId as string);
    if (movement.kind === "tip") {
      const back = treasury.takeBack(movement.id, { reason });
      for (const tip of tips.list({
        where: "treasury_movement_id = ? AND reversed_by IS NULL",
        params: [movement.id],
      })) {
        tips.link(tip["id"] as string, "reversed_by", (back[0] as Movement).id);
        if (tip["staff_id"] !== null)
          hooks.events.emit({
            type: "salon.tip.posted",
            tipId: tip["id"] as string,
            staffId: tip["staff_id"] as string,
            amount: -(tip["amount"] as number),
          });
      }
      return back;
    }
    if (movement.kind !== "collection")
      throw salonError("WRONG_STATUS", "Bu hareket geri alınmaz.");
    if (receipt.client_id === null)
      throw salonError(
        "WRONG_STATUS",
        "Müşterisi seçilmemiş fişin ödemesi tek başına geri alınmaz; fişi iade edin."
      );
    const back = treasury.takeBack(movement.id, { reason });
    receipts.update(receipt.id, receipt.version, {
      credit_amount: receipt.credit_amount + movement.amount,
    });
    postDebt(receipt.id);
    return back;
  };

  return {
    accountOf,
    addLine,
    debtOf,
    deposits,
    depositsOf,
    discount,
    documentOf,
    linesOf,
    movementsOf,
    need,
    needClosed,
    needOpen,
    ofInvoice,
    opened,
    isOverDiscountLimit,
    pay,
    paymentsOf,
    receive,
    receipts,
    refund,
    refundsOf,
    refundType: REFUND_SLIP,
    removeDraft,
    removeLine,
    renamed,
    restoreDraft,
    spendDeposit,
    takeBackPayment,
    tips,
    updateLine,
  };
};

export type { LineRow, PayMethod, ReceiptRow, Receipts };
export { createReceipts, PAY_METHODS };
