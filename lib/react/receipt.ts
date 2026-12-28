import type { Discount } from "@handijitcom/engine-salon";
import type { UntaxedLines } from "@handijitcom/domain-commercial-document";

import type { Payment } from "./dialogs/payment";
import type { AccountNow, ReceiptListRow } from "./kit";

/** A line of a receipt as its page draws it. */
type ReceiptLine = {
  readonly id: string;
  readonly kind: string;
  readonly name: string;
  /** qty4. */
  readonly quantity: number;
  /** qty4 that may still be given back. */
  readonly left: number;
  /** price4, VAT included. */
  readonly unitPrice: number;
  /** pct2. */
  readonly discountRate: number;
  readonly total: number;
  readonly coverage: "paid" | "package";
  /** The client's package this service could be taken from. */
  readonly usable: {
    readonly id: string;
    readonly packageName: string;
    readonly left: number;
  } | null;
  readonly performer: string | null;
  readonly performerName: string | null;
  readonly seller: string | null;
  readonly sellerName: string | null;
};

type Deposit = {
  readonly id: string;
  readonly amount: number;
  readonly status: string;
  readonly receipt: string | null;
  readonly movement: string;
  readonly date: string;
};

/** `billing.receipt.detail`. */
type ReceiptDetail = {
  readonly receipt: ReceiptListRow;
  /** The package it sells; with instalments, what was agreed to be paid now. */
  readonly package: {
    readonly id: string;
    readonly name: string;
    readonly downPayment: number | null;
    readonly firstDue: string | null;
  } | null;
  /** Why it was discounted or given back. */
  readonly reason: string | null;
  readonly lines: readonly ReceiptLine[];
  readonly totals: {
    readonly gross: number;
    readonly discount: number;
    /** As it was said: an amount, or a share that follows the lines. */
    readonly discountInput: Discount | null;
    readonly vat: number;
    /** pct2 and kuruş, one of each rate. */
    readonly vatRates: readonly {
      readonly rate: number;
      readonly amount: number;
    }[];
    readonly payable: number;
  };
  readonly payments: readonly Payment[];
  readonly tips: readonly {
    readonly id: string;
    readonly amount: number;
    readonly staff: string | null;
    readonly staffName: string | null;
  }[];
  readonly deposits: readonly Deposit[];
  readonly heldDeposits: readonly Deposit[];
  readonly account: AccountNow | null;
  readonly dueOn: string | null;
  readonly isDiscounted: boolean;
  readonly refundOf: { readonly id: string; readonly number: string } | null;
  readonly refunds: readonly {
    readonly id: string;
    readonly number: string;
    readonly total: number;
  }[];
  readonly invoice: {
    readonly id: string;
    readonly number: string | null;
    readonly isDraft: boolean;
  } | null;
  /** What its invoice would have without VAT. */
  readonly untaxed: UntaxedLines;
  /** One was issued and cancelled: the next asks who it is for. */
  readonly hasCancelledInvoice: boolean;
};

const QTY = 10_000;
/** A quantity as it is read: "2", "1,5". */
const quantityText = (quantity: number): string =>
  (quantity / QTY).toLocaleString("tr-TR", { maximumFractionDigits: 4 });

export type { Deposit, ReceiptDetail, ReceiptLine };
export { QTY, quantityText };
