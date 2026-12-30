import { formatDay } from "@handijitcom/app-kit";
import { toDecimalText } from "@handijitcom/decimal";
import type { TemplateDefinition } from "@handijitcom/doc-template";
import {
  commercialDocumentLiveData,
  commercialDocumentPaper,
  commercialDocumentPrintData,
  commercialDocumentTemplates,
} from "@handijitcom/domain-commercial-document";
import type { CommercialDocument } from "@handijitcom/domain-commercial-document";
import {
  accountStatementData,
  accountStatementFile,
  accountStatementTemplate,
} from "@handijitcom/domain-party";
import { mergePosTexts, saleSlipTemplate } from "@handijitcom/domain-pos";
import type { SaleSlipData } from "@handijitcom/domain-pos";
import {
  receiptLiveData,
  receiptPrintData,
  sessionPrintData,
  TREASURY_TEXTS,
  treasuryTemplates,
} from "@handijitcom/domain-treasury";
import {
  CLIENT,
  OUTPUT_NAMES,
  OWN_MONEY,
  SALON_RECORD_TYPES,
} from "@handijitcom/engine-salon";

import { discountName } from "@handijitcom/app-kit";
import { workText } from "@handijitcom/engine-kit/sqlite";
import type { ClientAccount } from "./account";
import type { Receipts } from "./receipts";
import { daysOf } from "./file-names";
import type { SalonWorld } from "./world";

type Party = NonNullable<CommercialDocument["party"]>;
/** What a deposit is by law (metinler/ortak.md section 3): said on its receipt. */
const DEPOSIT_SENTENCE =
  "Bu tutar bağlanma parasıdır ve toplam bedelden düşülür. Cayma parası değildir. Bu makbuz fatura yerine geçmez.";

/** The engine's printed outputs (engine document section 6.2): the data; the look is the packages'. */
const registerOutputs = (
  world: SalonWorld,
  { account, receipts }: { account: ClientAccount; receipts: Receipts }
): void => {
  const { clock, data, outputs, program, services } = world;
  const { documents, treasury } = services;

  // --- The slip --------------------------------------------------------------------------------
  const slip = saleSlipTemplate({
    texts: mergePosTexts({
      print: {
        customer: program.term("client"),
        returnOf: `İade edilen ${program.term("receipt").toLocaleLowerCase("tr")}`,
      },
    }),
  });
  const slipOn = (paper: TemplateDefinition["paper"]): TemplateDefinition => ({
    ...slip,
    key: `salon.receipt-${String(paper).toLowerCase()}`,
    name: program.term("receipt"),
    paper,
  });
  const staffName = (staffId: string | null): string =>
    staffId === null ? "" : services.staffName(staffId);
  const slipData = (receiptId: string): Omit<SaleSlipData, "company"> => {
    const receipt = receipts.need(receiptId);
    const document = receipts.documentOf(receipt);
    const { payable, documentDiscount } = document.totals;
    const isRefund = receipt.kind === "refund";
    const own = new Map(
      receipts.linesOf(receiptId).map((line) => [
        line.document_line_id,
        {
          performer: staffName(line.performer_staff_id),
          isFromPackage: line.coverage === "package",
        },
      ])
    );
    const paid = receipts.paymentsOf(receiptId).map(({ method, amount }) => ({
      label: TREASURY_TEXTS.methods[method as "cash"],
      amount: Math.abs(amount),
    }));
    const deposit =
      payable -
      receipt.credit_amount -
      paid.reduce((sum, row) => sum + row.amount, 0);
    return {
      document: {
        title: isRefund ? "İade fişi" : program.term("receipt"),
        subtitle: document.number ?? "Taslak",
      },
      stamp: "",
      number: document.number ?? "",
      completedAt: document.finalizedAt ?? document.updatedAt,
      staff: "",
      customer: document.party?.name as string,
      returnOf:
        receipt.refund_of_id === null
          ? ""
          : (receipts.documentOf(receipts.need(receipt.refund_of_id))
              .number as string),
      lines: document.lines.map((line) => {
        const { isFromPackage, performer } = own.get(line.id) as {
          performer: string;
          isFromPackage: boolean;
        };
        return {
          // A session of a package has no price here: the paper says why.
          name: [line.description, performer, isFromPackage ? "paketinden" : ""]
            .filter(Boolean)
            .join(" · "),
          quantity: line.quantity,
          decimals: 4,
          unit: "",
          unitPrice: line.unitPrice,
          amount: line.grossAmount,
          discount: 0 - line.lineDiscount,
        };
      }),
      subtotal: payable + documentDiscount,
      discounts:
        documentDiscount === 0
          ? []
          : [
              {
                label: discountName(document.documentDiscountInput),
                amount: 0 - documentDiscount,
              },
            ],
      total: payable,
      vatRows: document.taxes
        .filter((tax) => tax.type === "kdv" && tax.amount !== 0)
        .map((tax) => ({
          label: `KDV %${toDecimalText(tax.rate as never, 2).replace(".", ",")}`,
          vat: tax.amount,
        })),
      outsideVatBase: 0,
      payments: [
        ...paid,
        ...(deposit > 0
          ? [
              {
                label: isRefund ? "Hesabına yazılan" : "Kapora",
                amount: deposit,
              },
            ]
          : []),
        ...(receipt.credit_amount > 0
          ? [
              {
                label: isRefund ? "Borcundan düşülen" : "Veresiye",
                amount: receipt.credit_amount,
                dueOn: receipts.debtOf(receipt).dueOn ?? "",
              },
            ]
          : []),
      ].map((row) => ({
        dueOn: "",
        ...row,
        currency: "TRY",
        isForeign: false,
        amountBase: row.amount,
      })),
      change: 0,
      account: null,
    };
  };
  outputs.register({
    code: "receipt",
    fileName: (receiptId) => {
      const receipt = receipts.need(receiptId);
      const { number, party } = receipts.documentOf(receipt);
      return {
        // Every receipt and invoice names somebody: a client or who came in.
        of: (party as Party).name,
        document:
          receipt.kind === "refund" ? "İade fişi" : program.term("receipt"),
        detail: number,
      };
    },
    layouts: { "receipt-80": slipOn("receipt-80"), A5: slipOn("A5") },
    title: (receiptId) => {
      const receipt = receipts.need(receiptId);
      const { number } = receipts.documentOf(receipt);
      return [
        receipt.kind === "refund" ? "İade fişi" : program.term("receipt"),
        number,
      ]
        .filter(Boolean)
        .join(" ");
    },
    data: (receiptId, company) => ({ company, ...slipData(receiptId) }),
    frozen: (receiptId) => receipts.need(receiptId).status === "closed",
  });

  // --- Money -----------------------------------------------------------------------------------
  /** What a deposit was taken for: the visit or the event, by its day (they carry no number). */
  const reasonOf = (movementId: string): string | null => {
    const row = data.db
      .prepare(
        `SELECT s.starts_at AS visit, e.event_on AS event FROM salon_deposit d
         LEFT JOIN salon_appointment a ON d.target_type = '${SALON_RECORD_TYPES.appointment}' AND a.id = d.target_id
         LEFT JOIN scheduling_appointment s ON s.id = a.scheduling_appointment_id
         LEFT JOIN salon_event_file e ON d.target_type = '${SALON_RECORD_TYPES.eventFile}' AND e.id = d.target_id
         WHERE d.treasury_movement_id = ?`
      )
      .get(movementId) as Record<"visit" | "event", string | null>;
    if (row.visit !== null)
      return `${formatDay(row.visit.slice(0, 10))} ${row.visit.slice(11, 16)} randevusu için alınmıştır.`;
    if (row.event !== null)
      return `${formatDay(row.event)} günkü organizasyon için alınmıştır.`;
    return null;
  };

  /** Who paid, how they are reached, and the work a payment of a receipt was for. */
  const paidFor = (
    movementId: string
  ): { partyPhone: string | null; purpose: string } => {
    const { names, phone } = data.db
      .prepare(
        `SELECT c.phone_e164 AS phone, (SELECT json_group_array(l.description) FROM salon_receipt r
            CROSS JOIN commercialdocument_line l ON l.document_id = r.document_id AND l.deleted_at IS NULL
            WHERE m.source_type = '${SALON_RECORD_TYPES.receipt}' AND r.id = m.source_id) AS names
          FROM treasury_movement m LEFT JOIN party_account a ON a.id = m.party_account_id
          LEFT JOIN party_contact c ON c.id = a.contact_id WHERE m.id = ?`
      )
      .get(movementId) as { names: string; phone: string | null };
    return { partyPhone: phone, purpose: workText(names) };
  };
  const templates = treasuryTemplates();
  outputs.register({
    code: "payment",
    fileName: (movementId) => {
      const { number, partyName } = treasury.receiptData(movementId as never);
      return {
        of: partyName,
        document: OUTPUT_NAMES["payment"] as string,
        detail: number,
      };
    },
    layouts: {
      "receipt-80": templates.receiptRoll,
      "A5-landscape": templates.receipt,
    },
    title: (movementId) =>
      `${OUTPUT_NAMES["payment"] as string} ${treasury.receiptData(movementId as never).number}`,
    data: (movementId, company) => {
      const row = treasury.receiptData(movementId as never);
      return receiptPrintData(
        row.movementKind === "down_payment"
          ? {
              ...row,
              description: [
                row.description,
                reasonOf(movementId),
                DEPOSIT_SENTENCE,
              ]
                .filter(Boolean)
                .join(" "),
            }
          : row,
        { company, ...paidFor(movementId) }
      );
    },
    frozen: () => true,
    live: (movementId) =>
      receiptLiveData(treasury.receiptData(movementId as never)),
  });
  /** The day the paper says: the one the till was counted on. */
  const dayOf = (sessionId: string): string => {
    const { session } = treasury.sessionSummary(sessionId as never);
    return session.closingDate ?? session.openingDate;
  };
  outputs.register({
    code: "cash-close",
    fileName: (sessionId) => ({
      document: OUTPUT_NAMES["cash-close"] as string,
      detail: dayOf(sessionId),
    }),
    title: (sessionId) =>
      `${OUTPUT_NAMES["cash-close"] as string} ${formatDay(dayOf(sessionId))}`,
    layouts: { A4: templates.closing, "receipt-80": templates.closingRoll },
    data: (sessionId, company) =>
      sessionPrintData(treasury.sessionSummary(sessionId as never), {
        company,
        kinds: [
          {
            id: "tip",
            label: "Bahşiş",
            sign: "in",
            manual: true,
            internal: false,
          },
          {
            id: "tip_return",
            label: "Bahşiş iadesi",
            sign: "out",
            manual: true,
            internal: false,
          },
        ],
      }),
    frozen: (sessionId) => {
      const { closedAt } = treasury.sessionSummary(sessionId as never).session;
      if (closedAt === null) return false;
      // Closed again after it was opened again: the count of then has a paper of its own.
      const isLater =
        data.db
          .prepare(
            `SELECT 1 FROM doctemplate_print WHERE output = 'cash-close'
               AND record_id = ? AND document = '' AND created_at < ?`
          )
          .get(sessionId, closedAt) !== undefined;
      return isLater ? closedAt : true;
    },
  });

  // --- The invoice and the account -------------------------------------------------------------
  outputs.register({
    code: "invoice",
    fileName: (documentId) => {
      const { number, party, type } = documents.get(
        documentId
      ) as CommercialDocument;
      return {
        // Every receipt and invoice names somebody: a client or who came in.
        of: (party as Party).name,
        document:
          type === "sales_invoice" ? program.term("invoice") : "İade faturası",
        detail: number,
      };
    },
    layouts: {
      A4: commercialDocumentTemplates(undefined, {
        beforeFooter: OWN_MONEY,
      }).invoice,
    },
    title: (documentId) => {
      const { number, type } = documents.get(documentId) as CommercialDocument;
      return [
        type === "sales_invoice" ? program.term("invoice") : "İade faturası",
        number,
      ]
        .filter(Boolean)
        .join(" ");
    },
    data: (documentId, company) => {
      const document = documents.get(documentId) as CommercialDocument;
      const receipt = receipts.ofInvoice(documentId);
      const left = Math.min(
        receipts.debtOf(receipt).open,
        document.totals.payable
      );
      return {
        ...commercialDocumentPrintData(document, { company }),
        money:
          receipt.kind === "refund"
            ? null
            : { paid: document.totals.payable - left, left },
      };
    },
    frozen: (documentId) =>
      commercialDocumentPaper(documents.get(documentId) as CommercialDocument),
    live: (documentId) =>
      commercialDocumentLiveData(
        documents.get(documentId) as CommercialDocument
      ),
  });
  const statementOf = (
    clientId: string,
    { from, to }: Readonly<Record<string, unknown>>
  ) => {
    const client = world.record(CLIENT.id).get(clientId) as Readonly<
      Record<string, unknown>
    >;
    return {
      statement: account.statement(client["account_id"] as string, {
        ...(typeof from === "string" ? { from } : {}),
        ...(typeof to === "string" ? { to } : {}),
      }),
      customer: {
        name: client["name"] as string,
        phone: client["phone"] as string | null,
      },
      today: clock.today(),
    };
  };
  const nameOf = (clientId: string): string =>
    (world.record(CLIENT.id).get(clientId) as Readonly<Record<string, string>>)[
      "name"
    ] as string;
  outputs.register({
    code: "account-statement",
    fileName: (clientId, params) => ({
      of: nameOf(clientId),
      document: OUTPUT_NAMES["account-statement"] as string,
      detail: daysOf(params, clock.today()),
    }),
    title: (clientId) =>
      `${OUTPUT_NAMES["account-statement"] as string} · ${nameOf(clientId)}`,
    layouts: {
      A4: accountStatementTemplate({ partyLabel: program.term("client") }),
    },
    data: (clientId, company, params) => ({
      company,
      document: { title: OUTPUT_NAMES["account-statement"] },
      ...accountStatementData(statementOf(clientId, params)),
    }),
    // Named after the client as the paper is, so the tables alone are given.
    excel: (clientId, params) => {
      const { tables } = accountStatementFile(statementOf(clientId, params));
      return { tables };
    },
  });
};

export { registerOutputs };
