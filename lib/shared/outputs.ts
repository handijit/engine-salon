/** Each output's name, on screen and as a file, by the code a page asks for it with. */
const OUTPUT_NAMES: Readonly<Record<string, string>> = Object.freeze({
  receipt: "Fiş",
  payment: "Makbuz",
  invoice: "Fatura",
  "account-statement": "Hesap dökümü",
  "cash-close": "Gün sonu tutanağı",
});

export { OUTPUT_NAMES };
