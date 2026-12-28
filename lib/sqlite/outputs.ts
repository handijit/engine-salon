import { formatDay } from "@handijitcom/app-kit";
import { toDecimalText } from "@handijitcom/decimal";
import type { Kurus } from "@handijitcom/decimal";
import type { TemplateDefinition } from "@handijitcom/doc-template";
import {
  commercialDocumentLiveData,
  commercialDocumentPrintData,
  commercialDocumentTemplates,
} from "@handijitcom/domain-commercial-document";
import type { CommercialDocument } from "@handijitcom/domain-commercial-document";
import {
  ACCOUNT_LINE_PARTIAL,
  accountLine,
  accountStatementData,
  accountStatementFile,
  accountStatementTemplate,
} from "@handijitcom/domain-party";
import type { AccountLine } from "@handijitcom/domain-party";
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
import { discountName } from "@handijitcom/engine-salon";
  SALON_RECORD_TYPES,
} from "@handijitcom/engine-salon";

import type { ClientAccount } from "./account";
import type { Receipts } from "./receipts";
import type { SalonWorld } from "./world";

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

  /**
   * A document's account line ("Önceki borcunuz + Bu belge − Ödenen = Toplam borcunuz"): the
   * ledger holds only what was left of the document, the paper says the whole.
   */
  const lineOf = (
    accountId: string,
    whole: number,
    left: number
  ): AccountLine => {
    const { balance } = account.state(accountId);
    const paid = whole - left;
    const row = { documentId: "own", credit: 0 as Kurus };
    return accountLine(
      {
        currency: "TRY",
        closing: balance as Kurus,
        rows: [
          { ...row, debit: whole as Kurus, balance: (balance + paid) as Kurus },
          {
            documentId: "paid",
            debit: 0 as Kurus,
            credit: paid as Kurus,
            balance: balance as Kurus,
          },
        ] as never,
      },
      { document: whole as Kurus, own: ["own"] }
    );
  };

  // --- The slip --------------------------------------------------------------------------------
  const slip = saleSlipTemplate({
    texts: mergePosTexts({
      print: {
        customer: program.term("client"),
        returnOf: `İade edilen ${program.term("receipt").toLocaleLowerCase("tr")}`,
      },
    }),
    beforeFooter: ACCOUNT_LINE_PARTIAL,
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
    const performers = new Map(
      receipts
        .linesOf(receiptId)
        .map((line) => [
          line.document_line_id,
          staffName(line.performer_staff_id),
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
    const accountId = receipts.accountOf(receipt);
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
        const performer = performers.get(line.id) as string;
        return {
          name:
            performer === ""
              ? line.description
              : `${line.description} · ${performer}`,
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
        ...(deposit > 0 ? [{ label: "Kapora", amount: deposit }] : []),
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
      account:
        accountId === null || isRefund || receipt.status === "open"
          ? null
          : lineOf(accountId, payable, receipt.credit_amount),
    };
  };
  outputs.register({
    code: "receipt",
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

  const templates = treasuryTemplates();
  outputs.register({
    code: "payment",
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
        { company }
      );
    },
    frozen: () => true,
    live: (movementId) =>
      receiptLiveData(treasury.receiptData(movementId as never)),
  });
  outputs.register({
    code: "cash-close",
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
    frozen: (sessionId) =>
      treasury.sessionSummary(sessionId as never).session.status === "closed",
  });

  // --- The invoice and the account -------------------------------------------------------------
  outputs.register({
    code: "invoice",
    layouts: {
      A4: commercialDocumentTemplates(undefined, {
        beforeFooter: ACCOUNT_LINE_PARTIAL,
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
      return {
        ...commercialDocumentPrintData(document, { company }),
        account:
          receipt.kind === "refund"
            ? null
            : lineOf(
                document.accountId as string,
                document.totals.payable,
                Math.min(receipts.debtOf(receipt).open, document.totals.payable)
              ),
      };
    },
    frozen: (documentId) =>
      (documents.get(documentId) as CommercialDocument).finalizedAt !== null,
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
  outputs.register({
    code: "account-statement",
    layouts: {
      A4: accountStatementTemplate({ partyLabel: program.term("client") }),
    },
    data: (clientId, company, params) => ({
      company,
      document: { title: OUTPUT_NAMES["account-statement"] },
      ...accountStatementData(statementOf(clientId, params)),
    }),
    excel: (clientId, params) =>
      accountStatementFile(statementOf(clientId, params)),
  });
};

export { registerOutputs };
