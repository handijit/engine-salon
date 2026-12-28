import {
  formatKurus,
  formatPct,
  parseKurus,
  parsePct,
} from "@handijitcom/app-kit";

// app-kit 8.32 has the same by the same names; this file goes away with it.

/** What is taken off a whole document, as it was said: an amount stays, a share follows the lines. */
type Discount = { readonly amount: number } | { readonly rate: number };

/** What a person types as a discount: "250" is an amount, "%10" a share, blank none. */
const parseDiscount = (
  text: string
): { value: Discount | null } | { error: string } => {
  if (text.trim() === "") return { value: null };
  const isShare = text.includes("%");
  const value = isShare ? parsePct(text) : parseKurus(text);
  if (value === null) return { error: "Tutar (250) ya da yüzde (%10) yazın." };
  if (value < 0) return { error: "İskonto eksi olamaz." };
  if (isShare && value > 100_00)
    return { error: "İskonto %100'den büyük olamaz." };
  if (value === 0) return { value: null };
  return { value: isShare ? { rate: value } : { amount: value } };
};

/** A discount as its cell writes it: "250,00", "%10"; "" for none. */
const discountText = (discount: Discount | null): string => {
  if (discount === null) return "";
  return "rate" in discount
    ? formatPct(discount.rate as never)
    : formatKurus(discount.amount as never);
};

/** The name of a discount's line on a paper: "İskonto", "İskonto (%10)" for a share. */
const discountName = (discount: Discount | null): string =>
  discount !== null && "rate" in discount
    ? `İskonto (${discountText(discount)})`
    : "İskonto";

export type { Discount };
export { discountName, discountText, parseDiscount };
