import type { DocumentChoiceRules } from "@handijitcom/doc-template";

/** A paper of the salon's own: the note to the client has no place on it. */
const INTERNAL: DocumentChoiceRules = { note: "never" };
/** What a client signs: nothing is added to its words, and the firm is named with its phone. */
const SIGNED: DocumentChoiceRules = { phone: "always", note: "never" };

/**
 * What each printout does with the company's document choices (Ayarlar, ORTAK section 15). Unsaid,
 * the logo, the phone and the note are the company's to choose, and the rest is always printed: the
 * signature boxes of a contract, a consent, a payment's receipt and a day's closing and the VAT of an
 * invoice are never offered.
 */
const DOCUMENT_RULES: Readonly<Record<string, DocumentChoiceRules>> = {
  consent: SIGNED,
  "package-contract": SIGNED,
  "event-contract": SIGNED,
  // "Bizi arayınız": the note is given for its phone.
  "info-note": { phone: "always" },
  "cash-close": INTERNAL,
  "color-card": INTERNAL,
  "event-plan": INTERNAL,
  "day-schedule": INTERNAL,
  "staff-statement": INTERNAL,
  "commission-statement": INTERNAL,
  "call-list": INTERNAL,
  report: INTERNAL,
};

export { DOCUMENT_RULES };
