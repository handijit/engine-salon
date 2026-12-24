import type { Kurus, Pct2, Price4, Qty4 } from "@handijitcom/decimal";
import { calculateCommercialDocument } from "@handijitcom/domain-commercial-document";
import type {
  CalculationInput,
  VatCorrection,
} from "@handijitcom/domain-commercial-document";

/** A product of a delivery with what the supplier's paper says of it. */
type GoodsLineInput = {
  readonly product: string;
  readonly name?: string;
  /** qty4. */
  readonly quantity: number;
  /** price4, with its VAT. */
  readonly unitPrice: number;
  /** pct2. */
  readonly vatRate: number;
};

/** A delivery as the document its VAT is worked out on: the prices have their VAT in them. */
const goodsPaper = (
  date: string,
  lines: readonly GoodsLineInput[],
  vatCorrections: readonly VatCorrection[] = []
): CalculationInput => ({
  date,
  pricesIncludeVat: true,
  lines: lines.map(({ product, name = "", quantity, unitPrice, vatRate }) => ({
    item: { type: "product", id: product },
    description: name,
    quantity: quantity as Qty4,
    unitPrice: unitPrice as Price4,
    vatRate: vatRate as Pct2,
  })),
  vatCorrections,
});

/** What the delivery comes to, its VAT by rate and each line's own VAT. */
const goodsSums = (
  paper: CalculationInput
): {
  readonly total: Kurus;
  readonly vat: Kurus;
  readonly vatRates: readonly {
    readonly rate: number;
    readonly amount: Kurus;
  }[];
  readonly lines: readonly { readonly base: Kurus; readonly vat: Kurus }[];
} => {
  const { result } = calculateCommercialDocument(paper);
  return {
    total: result.grandTotal,
    vat: result.vatTotal,
    vatRates: result.taxes.flatMap(({ type, rate, amount }) =>
      type === "kdv" && rate !== null ? [{ rate, amount }] : []
    ),
    lines: result.lines.map(({ base, vat }) => ({ base, vat })),
  };
};

export type { GoodsLineInput };
export { goodsPaper, goodsSums };
