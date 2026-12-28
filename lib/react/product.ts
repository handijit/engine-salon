import type { ProductVat } from "@handijitcom/domain-product";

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
  readonly purchase_price: number | null;
  /** The rate it takes, its card's or the company's (domain-product). */
  readonly vat: {
    readonly sale: ProductVat;
    readonly purchase: ProductVat;
  };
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
  "exemption",
] as const;
/** Hardly ever asked: closed at the end of a card's form. */
const MORE_FIELDS = ["vat_rate", "exemption"] as const;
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
export { CARD_FIELDS, MORE_FIELDS, USE_FIELDS };
