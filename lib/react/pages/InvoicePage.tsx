import { useNavigation } from "@handijitcom/app-kit/react";
import { sayError, useEngine } from "@handijitcom/app-kit/program-react";
import type {
  EArchivePortalSheet,
  SalesInvoiceCheck,
} from "@handijitcom/domain-commercial-document";
import { SalesInvoicePage } from "@handijitcom/domain-commercial-document/react";
import type { SalesInvoiceRow } from "@handijitcom/domain-commercial-document/react";
import { toast } from "@handijitcom/ui";
import type { ReactElement } from "react";
import { useState } from "react";

import { CollectFor } from "../dialogs/collect";
import { useBusy } from "../kit";
import type { Route } from "../routes";

type Invoice = SalesInvoiceRow & {
  readonly version: number;
  readonly client: string;
  readonly receipt: string;
  readonly receipt_number: string;
};

/** Fatura: made from a receipt, so what is owed for it is the receipt's debt. */
const InvoicePage = ({ id }: { readonly id: string }): ReactElement => {
  const { call, print, saveFile, term } = useEngine();
  const navigation = useNavigation<Route>();
  // An act of the program's own (issued) draws the page anew.
  const [round, setRound] = useState(0);
  const { isBusy, during } = useBusy();
  const act = async (work: () => Promise<void>): Promise<void> => {
    try {
      await work();
    } catch (cause) {
      toast.error(sayError(cause));
    }
  };
  return (
    <SalesInvoicePage<Invoice>
      key={round}
      id={id}
      onBack={() => navigation.navigate({ view: "till", tab: "invoices" })}
      port={{
        get: async (invoice) => {
          const [row, more] = await Promise.all([
            call<Invoice>("billing.invoice:get", invoice),
            call<Pick<Invoice, "related" | "receipt_number">>(
              "billing.invoice.detail",
              { invoice }
            ),
          ]);
          return {
            ...row,
            related: more.related ?? [],
            receipt_number: more.receipt_number,
          };
        },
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
          client={{ id: invoice.client, name: invoice.party_name ?? "" }}
          suggested={invoice.open_amount ?? 0}
          onClose={onClose}
          onCollected={onDone}
        />
      )}
      nextStep={(invoice) =>
        invoice.status === "draft"
          ? {
              label: "Faturayı kes",
              isWrite: true,
              isLoading: isBusy,
              onClick: () =>
                void act(() =>
                  during(async () => {
                    await call("billing.invoice.issue", {
                      invoice: id,
                      version: invoice.version,
                    });
                    toast.success("Fatura kesildi.");
                    setRound(round + 1);
                  })
                ),
            }
          : null
      }
      actions={(invoice) =>
        invoice.status === "draft"
          ? [
              {
                id: "remove",
                label: "Taslağı sil",
                isDanger: true,
                onSelect: () =>
                  void act(async () => {
                    await call("billing.invoice:remove", {
                      id,
                      version: invoice.version,
                    });
                    toast.success(
                      "Fatura taslağı silindi; fişten yeniden kesilebilir."
                    );
                    navigation.navigate({
                      view: "receipt",
                      id: invoice.receipt,
                    });
                  }),
              },
            ]
          : []
      }
    />
  );
};

export { InvoicePage };
