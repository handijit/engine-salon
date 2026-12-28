import { formatMoney } from "@handijitcom/app-kit";
import type { ProductVat } from "@handijitcom/domain-product";
import { instantToZonedTime } from "@handijitcom/date";
import { createSequences, createStore } from "@handijitcom/data/sqlite";
import type { Store } from "@handijitcom/data/sqlite";
import type { Row } from "@handijitcom/data";
import { allocate } from "@handijitcom/decimal";
import type { Kurus, Qty4 } from "@handijitcom/decimal";
import type {
  CommercialDocument,
  DocumentLine,
  DraftInput,
  LineInput,
} from "@handijitcom/domain-commercial-document";
import type { AccountId, MovementId } from "@handijitcom/domain-party";
import type { Movement, MovementListRow } from "@handijitcom/domain-treasury";
import {
  CLIENT,
  REFUND_SLIP,
  SALE_SLIP,
  salonError,
  SALON_RECORD_TYPES,
  SERVICE,
} from "@handijitcom/engine-salon";
import { z } from "zod";

import type { Discount } from "@handijitcom/engine-salon";
import { needClient } from "./client-row";

import type { ClientAccount } from "./account";
import type { Appointments } from "./appointments";
import { accept, kurus } from "./input";
import { sessionPrice } from "./packages";
import type { Packages } from "./packages";
import { SALON_TABLE } from "./schema";
import { refreshStats } from "./stats";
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
  readonly appointment_id: string | null;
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
  readonly attribute_code: string;
  readonly appointment_step_id: string | null;
  readonly session_use_id: string | null;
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

type Payment = { readonly method: PayMethod; readonly amount: number };

/** How a refund's money goes back: these ways, one way, the ways it came in, or kept on account. */
type GivingBack = readonly Payment[] | PayMethod | "as_paid" | "kept";

/** The input of a refund that says how its money goes back; nothing said: the ways it came in. */
const givingBack = {
  method: z.enum(PAY_METHODS).optional(),
  payments: z
    .array(z.object({ method: z.enum(PAY_METHODS), amount: kurus }))
    .max(20)
    .optional(),
  /** Hesabında kalsın: the money stays the client's, for their next debt. */
  keep: z.boolean().default(false),
  reason: z.string().trim().max(300).default(""),
  accept,
};
const givingBackOf = ({
  keep,
  method,
  payments,
}: {
  readonly keep: boolean;
  readonly method?: PayMethod | undefined;
  readonly payments?: readonly Payment[] | undefined;
}): GivingBack => (keep ? "kept" : (payments ?? method ?? "as_paid"));

/** What a refund comes to: of the debt first, and the money the customer is to be given. */
type RefundTotals = {
  readonly amount: number;
  readonly forgiven: number;
  readonly money: number;
  /** The money by the ways it came in. */
  readonly payments: readonly Payment[];
};

type RefundLines = readonly {
  readonly line: string;
  readonly quantity: number;
}[];

/** The share of the full price a receipt may lose without a reason (pct2). */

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
  exemptionCode: line.exemptionCode,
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
  readonly cancelInvoice: (documentId: string) => void;
  readonly cancelledInvoicesOf: (receiptId: string) => number;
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
  /** The receipt of a finished appointment, made with its services when it has none. */
  readonly openFor: (appointmentId: string) => string;
  /** Pays a service's line with a session of a package's line; null: with money again. */
  readonly cover: (
    receipt: ReceiptRow,
    line: string,
    packageLine: string | null
  ) => void;
  /** A session used without an appointment: a line of the client's open receipt. */
  readonly useSession: (
    packageLine: string,
    performer: string | null
  ) => string;
  /** Seansı geri al: one used without an appointment is the package's again. */
  readonly undoSession: (useId: string) => void;
  readonly updateLine: (
    receipt: ReceiptRow,
    id: string,
    change: LineChange
  ) => void;
  /** Who did a closed sale's line, or sold it: put right until its commission is approved. */
  readonly setPerson: (
    receipt: ReceiptRow,
    id: string,
    person: Pick<LineChange, "performer" | "seller">
  ) => void;
  readonly removeLine: (receipt: ReceiptRow, id: string) => void;
  readonly discount: (receipt: ReceiptRow, given: Discount | null) => void;
  /** Whether what was taken off its full price needs a reason. */
  readonly isDiscounted: (document: CommercialDocument) => boolean;
  readonly pay: (receipt: ReceiptRow, paying: Paying) => void;
  readonly refund: (
    receipt: ReceiptRow,
    wanted: RefundLines,
    givingBack: GivingBack,
    reason: string
  ) => string;
  /** What `refund` would come to; nothing is written. */
  readonly refundTotals: (
    receipt: ReceiptRow,
    wanted: RefundLines
  ) => RefundTotals;
  /** The lines of a package's receipt that give back these sessions. */
  readonly packageLines: (
    receipt: ReceiptRow,
    given: readonly {
      readonly packageLine: string;
      readonly sessions: number;
    }[]
  ) => RefundLines;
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
  /**
   * Once in a file: the packages sold before 1.1.2 have their next instalment's day on the whole
   * debt. It takes all of them; a day the user gave stays.
   */
  readonly writeInstalments: () => void;
  /** The package a receipt sells; null for any other receipt. */
  readonly packageOf: (receiptId: string) => string | null;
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
  {
    account,
    appointments,
    packages,
  }: {
    readonly account: ClientAccount;
    readonly appointments: Appointments;
    readonly packages: Packages;
  }
): Receipts => {
  const { clock, data, hooks, lists, outputs, services } = world;
  const { billingSchedule, documents, party, treasury } = services;
  const { ledger } = party;
  const receipts = createStore(data, SALON_TABLE.receipt);
  const lines = createStore(data, SALON_TABLE.receipt_line);
  const tips = createStore(data, SALON_TABLE.tip);
  const deposits = createStore(data, SALON_TABLE.deposit);
  const cancelledInvoices = createStore(data, SALON_TABLE.cancelled_invoice);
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
    // A receipt names its client or a walk-in: the record's own rule.
    if (client === null)
      return { accountId: null, party: { name: walkInName } };
    // The record's save checked that the client is there. The party printed on it is the client's card as it is now (`partyOf`).
    const row = needClient(world, client);
    return { accountId: row["account_id"] as string };
  };

  /** The day and the time a slip has. */
  const now = () => ({
    date: clock.today(),
    time: instantToZonedTime(new Date(clock.now())).time.slice(0, 5),
  });

  /** The columns of a new receipt, its slip's draft made. */
  const opened = (client: string | null, walkInName: string): Row => ({
    document_id: documents.createDraft({
      type: SALE_SLIP,
      ...now(),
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
  const itemOf = ({
    kind,
    item,
    attribute,
  }: Pick<NewLine, "kind" | "item" | "attribute">) => {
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
    // Asked as the line is written, which keeps it from then on.
    const { exemptionCode, rate: vatRate } = services.products.vat.of(
      item as never,
      "sale"
    ) as ProductVat;
    return {
      description:
        region === null
          ? (card["name"] as string)
          : `${card["name"] as string} (${region["label"] as string})`,
      price,
      vatRate,
      exemptionCode,
      item: {
        type:
          kind === SERVICE.id
            ? SALON_RECORD_TYPES.service
            : SALON_RECORD_TYPES.product,
        id: item,
      },
    };
  };

  /** A line of the receipt's slip with what the engine keeps beside it. */
  const insertLine = (
    receipt: ReceiptRow,
    line: LineInput,
    beside: Row
  ): string => {
    const document = documentOf(receipt);
    const known = new Set(document.lines.map((each) => each.id));
    const saved = documents.updateDraft(document.id, document.version, {
      lines: [...document.lines.map(lineInput), line],
    });
    const added = saved.lines.find((each) => !known.has(each.id));
    return lines.insert({
      document_line_id: (added as DocumentLine).id,
      receipt_id: receipt.id,
      source_type: line.item?.type,
      source_id: line.item?.id,
      coverage: "paid",
      material_cost: 0,
      ...beside,
    })["id"] as string;
  };
  const packageOf = (receiptId: string): string | null =>
    (
      data.db
        .prepare(
          `SELECT l.package_id AS id FROM salon_receipt_line x
           JOIN salon_package_line l ON l.id = x.source_id
           WHERE x.receipt_id = ? AND x.line_kind = 'package_sale' AND x.deleted_at IS NULL`
        )
        .get(receiptId) as { id: string } | undefined
    )?.id ?? null;
  /** A package's own receipt: its instalments are the days of that receipt's one debt. */
  const freeOfPackage = (receipt: ReceiptRow): void => {
    if (packageOf(receipt.id) !== null)
      throw salonError(
        "WRONG_STATUS",
        "Bu fiş paket satışının; tutarı paketten gelir. Başka hizmet ya da ürün için yeni fiş açın."
      );
  };

  const addLine = (receipt: ReceiptRow, line: NewLine, beside: Row = {}) => {
    freeOfPackage(receipt);
    const { description, exemptionCode, price, vatRate, item } = itemOf(line);
    return insertLine(
      receipt,
      {
        item,
        description,
        quantity: line.quantity as Qty4,
        unitCode: "C62",
        unitPrice: price as never,
        vatRate: vatRate as never,
        exemptionCode,
      },
      {
        line_kind: line.kind,
        attribute_code:
          line.attribute === null ? "" : lists.codeOf(line.attribute),
        performer_staff_id: line.performer,
        seller_staff_id: line.seller,
        ...beside,
      }
    );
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
    if (
      line.coverage === "package" &&
      (quantity !== undefined ||
        unitPrice !== undefined ||
        discountRate !== undefined)
    )
      throw salonError(
        "WRONG_STATUS",
        "Paketten karşılanan satırın tutarı değişmez; önce paketten çıkarın."
      );
    if (
      quantity !== undefined ||
      unitPrice !== undefined ||
      discountRate !== undefined
    )
      freeOfPackage(receipt);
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

  const setPerson: Receipts["setPerson"] = (
    receipt,
    id,
    { performer, seller }
  ) => {
    if (receipt.kind === "refund")
      throw salonError("WRONG_STATUS", "Kişi, satışın fişinde değiştirilir.");
    const line = needLine(receipt, id);
    const change = {
      ...(performer === undefined ? {} : { performer_staff_id: performer }),
      ...(seller === undefined ? {} : { seller_staff_id: seller }),
    };
    lines.update(line.id, line.version, change);
    // What was given back of it is off the same person's work.
    for (const refund of refundsOf(receipt.id)) {
      const sources = new Map(
        documentOf(refund).lines.map((each) => [each.id, each.sourceLineId])
      );
      for (const back of linesOf(refund.id))
        if (
          sources.get(back.document_line_id as never) === line.document_line_id
        )
          lines.update(back.id, back.version, change);
    }
    hooks.events.emit({ type: "salon.line.person", lineId: line.id });
    if (receipt.client_id !== null) refreshStats(world, receipt.client_id);
  };

  const cover = (
    receipt: ReceiptRow,
    id: string,
    packageLine: string | null
  ): void => {
    const line = needLine(receipt, id);
    if (line.line_kind !== "service")
      throw salonError("WRONG_STATUS", "Yalnız hizmet paketten karşılanır.");
    const document = documentOf(receipt);
    const drawn = document.lines.find(
      (each) => each.id === line.document_line_id
    ) as DocumentLine;
    if (packageLine !== null && drawn.quantity !== 10_000)
      throw salonError(
        "WRONG_STATUS",
        "Bir satır bir seanstır; adedi 1 yapıp yeniden deneyin."
      );
    if (line.session_use_id !== null) packages.giveBack(line.session_use_id);
    let useId: string | null = null;
    let price = 0;
    if (packageLine === null)
      ({ price } = itemOf({
        kind: "service",
        item: line.source_id as string,
        attribute: lists.find("attribute", line.attribute_code)?.id ?? null,
      }));
    else {
      const isUsable =
        receipt.client_id !== null &&
        packages
          .usable(
            receipt.client_id,
            line.source_id as string,
            line.attribute_code
          )
          .some((each) => each.id === packageLine);
      if (!isUsable)
        throw salonError(
          "WRONG_STATUS",
          "Bu paketin bu hizmet için kullanılabilir seansı yok."
        );
      useId = packages.use(packageLine, {
        step: line.appointment_step_id,
        receiptLine: line.id,
      });
    }
    documents.updateDraft(document.id, document.version, {
      lines: document.lines.map((each) =>
        each.id === drawn.id
          ? {
              ...lineInput(each),
              unitPrice: price as never,
              discountRates: [],
            }
          : lineInput(each)
      ),
    });
    lines.update(line.id, line.version, {
      coverage: useId === null ? "paid" : "package",
      session_use_id: useId,
    });
  };

  const removeLine = (receipt: ReceiptRow, id: string): void => {
    freeOfPackage(receipt);
    if (needLine(receipt, id).coverage === "package") cover(receipt, id, null);
    const line = needLine(receipt, id);
    const document = documentOf(receipt);
    documents.updateDraft(document.id, document.version, {
      lines: document.lines
        .filter((each) => each.id !== line.document_line_id)
        .map(lineInput),
    });
    lines.remove(line.id, line.version);
  };

  /** The receipt's own discount: an amount off its total or a share of it; null takes it back. */
  const discount = (receipt: ReceiptRow, given: Discount | null): void => {
    freeOfPackage(receipt);
    const document = documentOf(receipt);
    if (
      given !== null &&
      "amount" in given &&
      given.amount > document.totals.payable + document.totals.documentDiscount
    )
      throw salonError(
        "INVALID",
        "İskonto fiş tutarından büyük olamaz.",
        "discount"
      );
    documents.updateDraft(document.id, document.version, {
      documentDiscount: given as CommercialDocument["documentDiscountInput"],
    });
  };

  const openNew = (
    client: string | null,
    walkInName: string,
    beside: Row = {}
  ): ReceiptRow =>
    need(
      receipts.insert({ ...opened(client, walkInName), ...beside })[
        "id"
      ] as string
    );

  /** The event an appointment is booked for, with its one price and the day's appointments. */
  const eventOf = (
    appointmentId: string
  ): { id: string; price: number; visits: string[] } | null => {
    const event = data.db
      .prepare(
        `SELECT e.id AS id, e.package_amount AS price, g.id AS "group"
         FROM salon_appointment a JOIN salon_booking_group g ON g.id = a.group_id AND g.kind = 'event_day'
         JOIN salon_event_file e ON e.id = g.origin_id WHERE a.id = ?`
      )
      .get(appointmentId) as
      { id: string; price: number; group: string } | undefined;
    if (event === undefined) return null;
    const visits = data.db
      .prepare(
        `SELECT id FROM salon_appointment WHERE group_id = ? AND deleted_at IS NULL
         AND status NOT IN ('cancelled', 'postponed', 'no_show') ORDER BY created_at, id`
      )
      .all(event.group) as { id: string }[];
    return { ...event, visits: visits.map(({ id }) => id) };
  };

  /**
   * What an appointment's services cost: the cards' prices, or their set's one price. The people
   * of an event have one receipt, at the price agreed for the day.
   */
  const openFor = (appointmentId: string): string => {
    const row = appointments.need(appointmentId);
    const event = eventOf(appointmentId);
    const [known] = receipts.list({
      where: `${event === null ? "appointment_id" : "event_file_id"} = ? AND kind = 'sale'`,
      params: [event?.id ?? appointmentId],
    });
    if (known !== undefined) return known["id"] as string;
    const visits = event?.visits ?? [appointmentId];
    if (visits.some((id) => appointments.need(id).status !== "completed"))
      throw salonError(
        "WRONG_STATUS",
        event === null
          ? "Önce randevuyu tamamlayın."
          : "Önce organizasyonun bütün randevularını tamamlayın."
      );
    const receipt = openNew(row.client_id, row.walk_in_name, {
      appointment_id: event === null ? appointmentId : null,
      event_file_id: event?.id ?? null,
    });
    const items = visits.flatMap((visit) => {
      const steps = appointments.stepsOf(visit);
      return appointments.itemsOf(visit).map((item) => ({
        ...item,
        step: (
          steps.find(
            (step) =>
              step.service_id === item.service &&
              step.attribute_code === item.attribute
          ) as { id: string }
        ).id,
      }));
    });
    const added = items.map(({ service, attribute, staff, step }) => {
      const line = addLine(
        need(receipt.id),
        {
          kind: "service",
          item: service,
          attribute: lists.find("attribute", attribute)?.id ?? null,
          quantity: 10_000,
          performer: staff,
          seller: null,
        },
        { appointment_step_id: step }
      );
      return { line, use: packages.useOf("appointment_step_id", step) };
    });
    const set = event ?? appointments.setOf(appointmentId);
    const document = documentOf(receipt);
    const paid = new Map(
      linesOf(receipt.id).map((line) => [line.id, line.document_line_id])
    );
    const covered = new Set(
      added.flatMap(({ line, use }) =>
        use === null ? [] : [paid.get(line) as string]
      )
    );
    const shares = !set?.price
      ? null
      : allocate(
          set.price as Kurus,
          document.lines.some((line) => line.lineTotal > 0)
            ? document.lines.map((line) => line.lineTotal)
            : document.lines.map(() => 1),
          "largestShare"
        );
    if (shares !== null || covered.size > 0)
      documents.updateDraft(document.id, document.version, {
        lines: document.lines.map((line, index) => ({
          ...lineInput(line),
          ...(covered.has(line.id)
            ? { unitPrice: 0 as never }
            : shares === null
              ? {}
              : { unitPrice: ((shares[index] as number) * 100) as never }),
        })),
      });
    for (const { line, use } of added)
      if (use !== null)
        lines.update(line, needLine(receipt, line).version, {
          coverage: "package",
          session_use_id: use.id,
        });
    return receipt.id;
  };

  const useSession = (
    packageLine: string,
    performer: string | null
  ): string => {
    const row = data.db
      .prepare(
        `SELECT k.client_id AS client, l.service_id AS service, l.attribute_code AS attribute
         FROM salon_package_line l JOIN salon_package k ON k.id = l.package_id
         WHERE l.id = ? AND l.deleted_at IS NULL`
      )
      .get(packageLine) as
      { client: string; service: string; attribute: string } | undefined;
    if (row === undefined) throw salonError("NOT_FOUND", "Paket bulunamadı.");
    const open = (
      receipts.list({
        where: "client_id = ? AND status = 'open' AND appointment_id IS NULL",
        params: [row.client],
        orderBy: "created_at, id",
      }) as unknown as ReceiptRow[]
    ).find((each) => packageOf(each.id) === null);
    const receipt = open ?? openNew(row.client, "");
    const line = addLine(receipt, {
      kind: "service",
      item: row.service,
      attribute: lists.find("attribute", row.attribute)?.id ?? null,
      quantity: 10_000,
      performer,
      seller: null,
    });
    cover(receipt, line, packageLine);
    // One made for the session alone has nothing to be paid: it is closed with it.
    if (open === undefined)
      pay(need(receipt.id), {
        payments: [],
        deposits: [],
        tips: [],
        dueOn: null,
        discountReason: null,
      });
    return receipt.id;
  };

  const undoSession = (useId: string): void => {
    const own = data.db
      .prepare(
        `SELECT l.id AS line, l.receipt_id AS receipt FROM salon_receipt_line l
         JOIN salon_receipt r ON r.id = l.receipt_id AND r.kind = 'sale' AND r.deleted_at IS NULL
         WHERE l.session_use_id = ? AND l.appointment_step_id IS NULL AND l.deleted_at IS NULL`
      )
      .get(useId) as { line: string; receipt: string } | undefined;
    if (own === undefined)
      throw salonError(
        "WRONG_STATUS",
        "Bu seans randevudan düştü; randevunun sayfasından durumunu geri alın."
      );
    const receipt = need(own.receipt);
    if (receipt.status === "closed") {
      refund(
        receipt,
        [{ line: own.line, quantity: 10_000 }],
        "as_paid",
        "Seans geri alındı"
      );
      return;
    }
    removeLine(receipt, own.line);
  };

  const removeDraft = ({ id, version }: CommercialDocument): void =>
    documents.removeDraft(id, version);
  const restoreDraft = (receiptId: string): void => {
    const { document_id: documentId } = need(receiptId);
    const { version } = data.db
      .prepare("SELECT version FROM commercialdocument_document WHERE id = ?")
      .get(documentId) as { version: number };
    services.cards.renew(documents.restoreDraft(documentId, version));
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
  /** The receipt an invoice or a return was made from, a cancelled one's too. */
  const ofInvoice = (documentId: string): ReceiptRow => {
    const [cancelled] = cancelledInvoices.list({
      where: "document_id = ?",
      params: [documentId],
    });
    return cancelled === undefined
      ? (receipts.list({
          where: "invoice_document_id = ?",
          params: [documentId],
        })[0] as unknown as ReceiptRow)
      : need(cancelled["receipt_id"] as string);
  };
  /** A cancelled invoice leaves its receipt free for another, and is still found by it. */
  const cancelInvoice = (documentId: string): void => {
    const { id, version } = ofInvoice(documentId);
    cancelledInvoices.insert({ document_id: documentId, receipt_id: id });
    receipts.update(id, version, { invoice_document_id: null });
  };
  const cancelledInvoicesOf = (receiptId: string): number =>
    cancelledInvoices.count({
      where: "receipt_id = ?",
      params: [receiptId],
    });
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

  const isInParts = (movementId: string): boolean =>
    data.db
      .prepare(
        "SELECT 1 FROM party_item_due WHERE movement_id = ? AND deleted_at IS NULL AND parts IS NOT NULL"
      )
      .get(movementId) !== undefined;

  /**
   * Sets a closed sale's one debt again: its unpaid part less what its refunds took off it. A
   * change is written on its own day, so the days before keep what was owed; the debt counts from
   * the sale's day all along. So does one that is first owed on a later day: of a receipt whose
   * payment was taken back.
   */
  const postDebt = (receiptId: string, dueOn?: string | null): void => {
    const receipt = need(receiptId);
    const accountId = accountOf(receipt);
    if (accountId === null) return;
    const { date, number } = documentOf(receipt);
    const today = clock.today();
    const forgiven = refundsOf(receiptId).reduce(
      (sum, refund) => sum + refund.credit_amount,
      0
    );
    const packageId = packageOf(receiptId);
    const debt = {
      accountId,
      sourceType: SALON_RECORD_TYPES.receipt,
      sourceId: receiptId,
      amount: (receipt.credit_amount - forgiven) as Kurus,
      reference: number as string,
    };
    const current = ledger.findSourceDebt(debt);
    const isNew = debt.amount > 0 && current === null;
    // A package's debt is due in its instalments, until the user gives it a day.
    const dueParts =
      packageId !== null && (current === null || isInParts(current.id))
        ? packages.partsOf(packageId, debt.amount)
        : null;
    if (!isNew || date === today) {
      ledger.setSourceDebt({
        ...debt,
        date,
        reversedOn: today,
        ...(dueParts === null
          ? dueOn === undefined
            ? {}
            : { dueOn }
          : { dueParts }),
      });
      return;
    }
    const { id: movementId } = ledger.post({
      ...debt,
      kind: "charge",
      side: "debit",
      date: today,
      countsFrom: date,
    });
    if (dueParts !== null) ledger.setDue({ movementId, parts: dueParts });
    ledger.settle(accountId);
  };

  const writeInstalments: Receipts["writeInstalments"] = () => {
    for (const { movement, amount, dueOn, packageId, plan } of data.db
      .prepare(
        `SELECT m.id AS movement, m.amount AS amount, d.due_on AS dueOn, k.id AS packageId,
           k.billingschedule_plan_id AS plan
         FROM salon_package k CROSS JOIN party_movement m
           ON m.source_type = '${SALON_RECORD_TYPES.receipt}' AND m.source_id = k.sale_receipt_id
         CROSS JOIN party_open_item o ON o.movement_id = m.id AND o.side = 'debit'
         CROSS JOIN party_item_due d ON d.movement_id = m.id AND d.deleted_at IS NULL AND d.parts IS NULL
         WHERE k.status = 'active' AND k.deleted_at IS NULL
           AND k.billingschedule_plan_id IS NOT NULL`
      )
      .all() as {
      movement: MovementId;
      amount: number;
      dueOn: string;
      packageId: string;
      plan: string;
    }[]) {
      const { next } = billingSchedule.getPlanStanding(plan as never, {
        asOf: clock.today(),
      });
      const parts = packages.partsOf(packageId, amount);
      if (parts !== null && next?.effectiveDueDate === dueOn)
        ledger.setDue({ movementId: movement, parts });
    }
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
      accept: services.answered(),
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

  /** Something was taken off by hand: why may be said, and is never demanded. */
  const isDiscounted = ({ lines: rows, totals }: CommercialDocument): boolean =>
    totals.documentDiscount > 0 || rows.some((line) => line.lineDiscount > 0);

  const pay = (receipt: ReceiptRow, paying: Paying): void => {
    const draft = documentOf(receipt);
    if (draft.lines.length === 0)
      throw salonError("INVALID", "Fişe önce hizmet ya da ürün ekleyin.");
    const accountId = accountOf(receipt);
    const { payable } = draft.totals;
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
          "Bu kapora kullanılmış ya da başka birinin.",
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
        "Kayıtlı biri seçilmeden borç bırakılamaz; kişiyi seçin ya da tamamını alın.",
        "payments"
      );

    // The sale is of the day it closes, whenever its receipt was opened: a report never gets a sale on a day gone by.
    const noted = documents.updateDraft(draft.id, draft.version, {
      ...now(),
      ...(paying.discountReason === null
        ? {}
        : { note: `İskonto nedeni: ${paying.discountReason}` }),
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
    const packageId = packageOf(receipt.id);
    if (packageId !== null) packages.layOut(packageId, credit);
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
    if (receipt.client_id !== null) refreshStats(world, receipt.client_id);
    hooks.events.emit({ type: "salon.receipt.closed", receiptId: receipt.id });
    // What the client is given is kept as it is now, printed today or years later.
    outputs.render({ output: "receipt", record: receipt.id });
  };

  // --- Giving back -----------------------------------------------------------------------------
  /** The money a sale came in with that is not given back yet, by the ways it was paid. */
  const heldOf = (receiptId: string): Map<PayMethod, number> => {
    const held = new Map<PayMethod, number>();
    const add = (method: string | null, amount: number): void => {
      const way = method as PayMethod;
      held.set(way, (held.get(way) ?? 0) + amount);
    };
    for (const { amount, method } of paymentsOf(receiptId))
      add(method, Math.abs(amount));
    for (const deposit of depositsOf(receiptId))
      add(
        treasury.getMovement(deposit["treasury_movement_id"] as never).method,
        deposit["amount"] as number
      );
    for (const { id } of refundsOf(receiptId))
      for (const { amount, method } of paymentsOf(id))
        add(method, -Math.abs(amount));
    return held;
  };
  /** Money given back the ways it came in, cash first; what no way holds is cash. */
  const asPaid = (receiptId: string, money: number): readonly Payment[] => {
    const held = heldOf(receiptId);
    let left = money;
    const parts = new Map<PayMethod, number>();
    for (const method of PAY_METHODS) {
      const amount = Math.min(left, Math.max(0, held.get(method) ?? 0));
      left -= amount;
      parts.set(method, amount);
    }
    parts.set("cash", (parts.get("cash") as number) + left);
    return [...parts].flatMap(([method, amount]) =>
      amount === 0 ? [] : [{ method, amount }]
    );
  };
  const draftRefund = (
    receipt: ReceiptRow,
    wanted: RefundLines,
    reason: string
  ): CommercialDocument => {
    if (receipt.kind === "refund")
      throw salonError("WRONG_STATUS", "İade fişi iade edilmez.");
    return documents.convert([receipt.document_id], REFUND_SLIP, {
      date: clock.today(),
      note: reason === "" ? null : reason,
      lines: wanted.map(({ line, quantity }) => ({
        line: needLine(receipt, line).document_line_id,
        quantity: quantity as Qty4,
      })),
    });
  };
  // The refund first takes off what is still owed for the sale, then money goes back.
  const totalsOf = (receipt: ReceiptRow, amount: number): RefundTotals => {
    const forgiven = Math.min(amount, debtOf(receipt).open);
    const money = amount - forgiven;
    return { amount, forgiven, money, payments: asPaid(receipt.id, money) };
  };
  const refundTotals: Receipts["refundTotals"] = (receipt, wanted) => {
    if (wanted.length === 0) return totalsOf(receipt, 0);
    // The document's own sums, of a draft that is thrown away.
    const undone = new Error("undone");
    let amount = 0;
    try {
      data.transaction(() => {
        amount = draftRefund(receipt, wanted, "").totals.payable;
        throw undone;
      });
    } catch (cause) {
      if (cause !== undone) throw cause;
    }
    return totalsOf(receipt, amount);
  };

  const refund = (
    receipt: ReceiptRow,
    wanted: RefundLines,
    givingBack: GivingBack,
    reason: string,
    ofPackage = false
  ): string => {
    if (!ofPackage && packageOf(receipt.id) !== null)
      throw salonError(
        "WRONG_STATUS",
        "Paket satışı paketin sayfasından iade edilir."
      );
    const own = new Map(linesOf(receipt.id).map((line) => [line.id, line]));
    const draft = draftRefund(receipt, wanted, reason);
    const document = documents.finalize(draft.id, draft.version, {
      number: numbers.next("salon.refund", { prefix: "IA", width: 6 }).text,
    });
    const { forgiven, money, payments } = totalsOf(
      receipt,
      document.totals.payable
    );
    const accountId = accountOf(receipt);
    if (givingBack === "kept" && accountId === null)
      throw salonError(
        "INVALID",
        "Fişte kayıtlı biri seçili değil; parayı geri verin.",
        "payments"
      );
    const given =
      typeof givingBack !== "string"
        ? givingBack
        : givingBack === "as_paid" || givingBack === "kept" || money === 0
          ? payments
          : [{ method: givingBack, amount: money }];
    if (total(given) !== money)
      throw salonError(
        "INVALID",
        `Geri verilecek para ${formatMoney(money as Kurus)}; yazılanların toplamı bu olmalı.`,
        "payments"
      );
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
        attribute_code: sold.attribute_code,
        appointment_step_id: sold.appointment_step_id,
        session_use_id: sold.session_use_id,
        material_cost: 0,
      });
      if (sold.session_use_id !== null) packages.giveBack(sold.session_use_id);
    }
    if (forgiven > 0) postDebt(receipt.id);
    const source = { type: SALON_RECORD_TYPES.receipt, id: refundId };
    const reference = document.number as string;
    if (givingBack !== "kept")
      for (const { amount, method } of given)
        receive("refund", method, amount, source, {
          partyName: document.party?.name as string,
          reference,
        });
    else if (money > 0) {
      ledger.post({
        accountId: accountId as AccountId,
        kind: "return",
        side: "credit",
        amount: money as Kurus,
        date: clock.today(),
        sourceType: source.type,
        sourceId: source.id,
        reference,
      });
      ledger.settle(accountId as AccountId);
    }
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
        "Kayıtlı biri seçilmemiş fişin ödemesi tek başına geri alınmaz; fişi iade edin."
      );
    const back = treasury.takeBack(movement.id, { reason });
    receipts.update(receipt.id, receipt.version, {
      credit_amount: receipt.credit_amount + movement.amount,
    });
    postDebt(receipt.id);
    return back;
  };

  // --- The packages' own receipts ---------------------------------------------------------------
  hooks.events.on("salon.package.sold", ({ packageId }) => {
    const row = packages.need(packageId);
    const receipt = openNew(row.client_id, "");
    packages.soldOn(packageId, receipt.id);
    for (const line of packages.linesOf(packageId)) {
      const { exemptionCode, vatRate } = itemOf({
        kind: "service",
        item: line.service,
        attribute: null,
      });
      insertLine(
        need(receipt.id),
        {
          item: { type: SALON_RECORD_TYPES.packageLine, id: line.id },
          description: `${row.name}: ${line.name}`,
          quantity: (line.sessions * 10_000) as Qty4,
          unitCode: "C62",
          unitPrice: sessionPrice(line.amount, line.sessions) as never,
          vatRate: vatRate as never,
          exemptionCode,
        },
        {
          line_kind: "package_sale",
          seller_staff_id: row.seller_staff_id,
        }
      );
    }
  });
  hooks.events.on("salon.package.cancelled", ({ packageId }) => {
    const receiptId = packages.receiptOf(packageId);
    if (receiptId === null) return;
    const receipt = need(receiptId);
    if (receipt.status === "closed")
      throw salonError(
        "WRONG_STATUS",
        "Fişi kapanmış paketin satışı iptal edilmez; iade edin."
      );
    const document = documentOf(receipt);
    receipts.remove(receipt.id, receipt.version);
    removeDraft(document);
  });
  const packageLines: Receipts["packageLines"] = (receipt, given) => {
    const sold = new Map(
      linesOf(receipt.id).map((line) => [line.source_id, line.id])
    );
    return given.map(({ packageLine, sessions }) => ({
      line: sold.get(packageLine) as string,
      quantity: sessions * 10_000,
    }));
  };
  hooks.events.on(
    "salon.package.refunded",
    ({ packageId, lines: given, givingBack, reason }) => {
      const receiptId = packages.receiptOf(packageId);
      if (receiptId === null)
        throw salonError(
          "WRONG_STATUS",
          "Bu paket programdan önce satılmış, fişi yok; satışını iptal edin."
        );
      const receipt = need(receiptId);
      if (receipt.status === "open")
        throw salonError(
          "WRONG_STATUS",
          "Paketin fişi açık; önce ödemesini alın ya da satışı iptal edin."
        );
      refund(receipt, packageLines(receipt, given), givingBack, reason, true);
    }
  );

  return {
    writeInstalments,
    accountOf,
    addLine,
    cancelInvoice,
    cancelledInvoicesOf,
    cover,
    debtOf,
    deposits,
    depositsOf,
    discount,
    documentOf,
    packageOf,
    openFor,
    undoSession,
    useSession,
    linesOf,
    movementsOf,
    need,
    needClosed,
    needOpen,
    ofInvoice,
    opened,
    isDiscounted,
    pay,
    paymentsOf,
    receive,
    receipts,
    packageLines,
    refund,
    refundTotals,
    refundsOf,
    refundType: REFUND_SLIP,
    setPerson,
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

export type { GivingBack, LineRow, PayMethod, ReceiptRow, Receipts };
export { createReceipts, givingBack, givingBackOf, PAY_METHODS };
