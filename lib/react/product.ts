/** A product as the lists draw it (`catalog.product:list`). */
type ProductRow = {
  readonly id: string;
  readonly version: number;
  readonly name: string;
  readonly brand: string | null;
  readonly barcode: string | null;
  readonly stock_kind: string;
  readonly unit: string | null;
  /** price4, VAT included. */
  readonly sale_price: number | null;
  /** pct2. */
  readonly vat_rate: number;
  /** qty4. */
  readonly on_hand: number | null;
  readonly below_critical: boolean;
  readonly active: boolean;
};

const CARD_FIELDS = [
  "name",
  "barcode",
  "brand",
  "stock_kind",
  "sale_price",
  "purchase_price",
  "vat_rate",
] as const;
/** How it is used: written when the salon uses it at work or advises it. */
const USE_FIELDS = [
  "unit",
  "content_qty",
  "usage_days",
  "recommendable",
  "critical",
  "active",
] as const;

export type { ProductRow };
export { CARD_FIELDS, USE_FIELDS };
