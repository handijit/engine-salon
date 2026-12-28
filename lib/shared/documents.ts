import {
  defineDocumentType,
  SALES_INVOICE_TYPES,
} from "@handijitcom/domain-commercial-document";
import type { DocumentTypeDefinition } from "@handijitcom/domain-commercial-document";

/** The receipt of a sale: it posts nothing, its unpaid part is the client's debt (`salon.receipt`). */
const SALE_SLIP = "salon_sale";
/** The receipt that gives a sale back, with its lines under the sale's. */
const REFUND_SLIP = "salon_refund";

const SLIP = {
  account: "none",
  taxDocument: false,
  numberedBy: "owner",
} as const;

/**
 * The slips' types. A refund and an invoice are made from the sale line by line, so what is left
 * of a line and its share of the discounts are domain-commercial-document's.
 */
const SLIP_TYPES: readonly DocumentTypeDefinition[] = Object.freeze([
  defineDocumentType({
    ...SLIP,
    id: SALE_SLIP,
    label: "Fiş",
    role: "receipt",
    convertsTo: [REFUND_SLIP, SALES_INVOICE_TYPES[0]],
  }),
  defineDocumentType({
    ...SLIP,
    id: REFUND_SLIP,
    label: "İade fişi",
    role: "return",
  }),
]);

/** The engine's record types, as other packages' rows name them. */
const SALON_RECORD_TYPES = Object.freeze({
  client: "salon.client",
  charge: "salon.charge",
  receipt: "salon.receipt",
  deposit: "salon.deposit",
  tip: "salon.tip",
  appointment: "salon.appointment",
  step: "salon.appointment_step",
  card: "salon.card",
  package: "salon.package",
  packageLine: "salon.package_line",
  receiptLine: "salon.receipt_line",
  signing: "salon.signing",
  lead: "salon.lead",
  consultation: "salon.consultation",
  eventFile: "salon.event_file",
  postponement: "salon.postponement",
  recommendation: "salon.product_recommendation",
  rent: "salon.rent_charge",
  /** A person's part of a receipt line, and of the money that came in for it in a period. */
  split: "salon.commission_split",
  collected: "salon.collected",
  staff: "employee.staff",
  service: "salon.service",
  product: "product.product",
} as const);

export { REFUND_SLIP, SALE_SLIP, SALON_RECORD_TYPES, SLIP_TYPES };
