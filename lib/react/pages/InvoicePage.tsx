import { useNavigation } from "@handijitcom/app-kit/react";
import { useEngine } from "@handijitcom/app-kit/program-react";
import type {
  EArchivePortalSheet,
  SalesInvoiceCheck,
} from "@handijitcom/domain-commercial-document";
import { SalesInvoicePage } from "@handijitcom/domain-commercial-document/react";
import type { SalesInvoiceRow } from "@handijitcom/domain-commercial-document/react";
import { ConfirmDialog, toast } from "@handijitcom/ui";
import type { ReactElement } from "react";
import { useState } from "react";

import { CollectFor } from "../dialogs/collect";
import { act, press } from "../kit";
import type { Route } from "../routes";

type Invoice = SalesInvoiceRow & {
  readonly version: number;
  readonly client: string;
  readonly receipt: string;
  readonly receipt_number: string;
  /** Whose the receipt is: another may be on the invoice. */
  readonly client_name: string;
};

/** Fatura: made from a receipt, so what is owed for it is the receipt's debt. */
const InvoicePage = ({ id }: { readonly id: string }): ReactElement => {
  const { call, print, saveFile, term } = useEngine();
  const navigation = useNavigation<Route>();
  // An act of the program's own (cancelled) draws the page anew.
  const [round, setRound] = useState(0);
  const [cancelling, setCancelling] = useState<Invoice | null>(null);
  return (
    <>
      <SalesInvoicePage<Invoice>
        key={round}
        id={id}
        onBack={() => navigation.navigate({ view: "till", tab: "invoices" })}
        port={{
          get: async (invoice) => {
            const [row, more] = await Promise.all([
              call<Invoice>("billing.invoice:get", invoice),
              call<Pick<Invoice, "client_name" | "related" | "receipt_number">>(
                "billing.invoice.detail",
                { invoice }
              ),
            ]);
            return {
              ...row,
              related: more.related ?? [],
              receipt_number: more.receipt_number,
              client_name: more.client_name,
            };
          },
          issue: ({ version }, exemption) =>
            call("billing.invoice.issue", { invoice: id, version, exemption }),
          exempt: ({ version }, exemption, lines) =>
            call("billing.invoice.exemption", {
              invoice: id,
              version,
              exemption,
              lines,
            }),
          print: (record) => print({ output: "invoice", record }),
          check: (invoice) =>
            call<SalesInvoiceCheck>("billing.invoice.eInvoice.check", {
              invoice,
            }),
          portal: (invoice) =>
            call<EArchivePortalSheet>("billing.invoice.eArchive.portal", {
              invoice,
            }),
          // Main asks where, writes GİB's file and says its name itself.
          saveFile: async (invoice) => {
            await saveFile({
              channel: "billing.invoice.eInvoice",
              input: { invoice },
            });
            return { fileName: null };
          },
          recordEDocument: (invoice, { number, uuid }) =>
            call("billing.invoice.eDocument", {
              invoice,
              number: number ?? "",
              uuid: uuid ?? "",
            }),
        }}
        origin={(invoice) => ({
          label: term("receipt"),
          value: invoice.receipt_number,
          onOpen: () =>
            navigation.navigate({ view: "receipt", id: invoice.receipt }),
        })}
        onOpenInvoice={(invoice) =>
          navigation.navigate({ view: "invoice", id: invoice })
        }
        renderCollect={({ invoice, onClose, onDone }) => (
          <CollectFor
            client={{ id: invoice.client, name: invoice.client_name }}
            suggested={invoice.open_amount ?? 0}
            onClose={onClose}
            onCollected={onDone}
          />
        )}
        actions={(invoice) =>
          invoice.status === "draft"
            ? [
                {
                  id: "remove",
                  label: "Taslağı sil",
                  isDanger: true,
                  onSelect: () =>
                    press(async () => {
                      await call("billing.invoice:remove", {
                        id,
                        version: invoice.version,
                      });
                      toast.success(
                        "Fatura taslağı silindi; fişten yeniden kesilebilir."
                      );
                      navigation.replace({
                        view: "receipt",
                        id: invoice.receipt,
                      });
                    }),
                },
              ]
            : invoice.status === "cancelled"
              ? []
              : [
                  {
                    id: "cancel",
                    label: "Faturayı iptal et",
                    isWrite: true,
                    isDanger: true,
                    onSelect: () => setCancelling(invoice),
                  },
                ]
        }
      />
      {cancelling !== null && (
        <ConfirmDialog
          isOpen
          variant="destructive"
          title="Fatura iptal edilsin mi?"
          description={`${cancelling.number ?? ""} listede "İptal" yazısıyla kalır. ${term("receipt")}, ödeme ve prim değişmez; fatura doğru kişiye yeniden kesilebilir.${
            cancelling.e_document_number
              ? ` ${cancelling.e_document_number} numaralı e-belge burada iptal edilmez, kesildiği yerde ayrıca iptal edin.`
              : ""
          }`}
          confirmLabel="Faturayı iptal et"
          onClose={() => setCancelling(null)}
          onConfirm={async () => {
            if (
              await act(() => call("billing.invoice.cancel", { invoice: id }))
            )
              toast.success("Fatura iptal edildi.");
            setCancelling(null);
            setRound((value) => value + 1);
          }}
        />
      )}
    </>
  );
};

export { InvoicePage };
