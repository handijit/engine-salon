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
  /** Why it was discounted or given back. */
  readonly reason: string | null;
  readonly lines: readonly ReceiptLine[];
  readonly totals: {
    readonly gross: number;
    readonly discount: number;
    readonly vat: number;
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
  readonly needsDiscountReason: boolean;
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
};

const QTY = 10_000;
/** A quantity as it is read: "2", "1,5". */
const quantityText = (quantity: number): string =>
  (quantity / QTY).toLocaleString("tr-TR", { maximumFractionDigits: 4 });

export type { Deposit, ReceiptDetail, ReceiptLine };
export { QTY, quantityText };
