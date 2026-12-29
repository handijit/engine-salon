import { formatDay, formatPct, todayIso } from "@handijitcom/app-kit";
import {
  ContentCard,
  CustomerSideCard,
  RecordPage,
  Reference,
  TableCard,
  useNavigation,
  useShellNavigate,
  useReadOnly,
  WriteButton,
} from "@handijitcom/app-kit/react";
import type { RecordAction, RecordNextStep } from "@handijitcom/app-kit/react";
import {
  sayError,
  useEngine,
  useLoad,
} from "@handijitcom/app-kit/program-react";
import { DEPOSIT_STATUSES } from "@handijitcom/engine-salon";
import {
  Combobox,
  ConfirmDialog,
  DataTable,
  FormGrid,
  FormGridItem,
  formatMoney,
  ReadOnlyValue,
  StatusBadge,
  toast,
  TotalsList,
  UISize,
  UIVariant,
} from "@handijitcom/ui";
import type { DataTableColumn } from "@handijitcom/ui";
import { moneyCell, numberCell, selectCell } from "@handijitcom/ui/table-cells";
import type { ReactElement } from "react";
import { useEffect, useState } from "react";

import {
  closedColumns,
  nameLink,
  NOBODY,
  peopleOptions,
  PRICE,
  saveCell,
  useCanWrite,
} from "../cells";
import { ReceiptWhoDialog } from "../dialogs/receipt-who";
import { CollectFor } from "../dialogs/collect";
import { InvoiceDialog } from "../dialogs/invoice";
import { discountName } from "@handijitcom/app-kit";
import { DiscountDialog, LineDialog } from "../dialogs/line";
import { PayDialog } from "../dialogs/pay";
import { PaymentDialog } from "../dialogs/payment";
import type { Payment } from "../dialogs/payment";
import { RefundDialog } from "../dialogs/refund";
import {
  act as tryAct,
  METHOD_LABELS,
  receiptBadge,
  useBusy,
  useOpen,
  useStaff,
  vatItems,
} from "../kit";
import { quantityText } from "../receipt";
import type { ReceiptDetail, ReceiptLine } from "../receipt";
import type { Route } from "../routes";

/** What the search box of a receipt finds (`billing.items.find`). */
type FoundItem = {
  readonly kind: "service" | "product";
  readonly item: string;
  readonly name: string;
  /** price4. */
  readonly price: number | null;
  readonly regions: readonly {
    readonly id: string;
    readonly label: string;
    readonly price: number;
  }[];
};
type Choice = {
  readonly value: string;
  readonly label: string;
  readonly line: {
    readonly kind: string;
    readonly item: string;
    readonly attribute: string | null;
  };
};

const priceText = (price: number | null): string =>
  price === null ? "" : ` · ${formatMoney(Math.round(price / 100))}`;

/** A service of regions is one choice per region: its price is the region's. */
const choicesOf = (found: readonly FoundItem[]): Choice[] =>
  found.flatMap(({ kind, item, name, price, regions }): Choice[] =>
    regions.length === 0
      ? [
          {
            value: item,
            label: `${name}${priceText(price)}`,
            line: { kind, item, attribute: null },
          },
        ]
      : regions.map((region) => ({
          value: `${item}/${region.id}`,
          label: `${name}, ${region.label}${priceText(region.price)}`,
          line: { kind, item, attribute: region.id },
        }))
  );

/** "Hizmet ya da ürün ekle": found by name or barcode, on the receipt with one choice. */
const AddLine = ({
  receipt,
  performer,
  onAdded,
}: {
  readonly receipt: string;
  /** Who did the line before: most often the same person. */
  readonly performer: string | null;
  readonly onAdded: () => void;
}): ReactElement => {
  const { call } = useEngine();
  const isReadOnly = useReadOnly() !== null;
  const [search, setSearch] = useState("");
  const found = useLoad(
    () => call<readonly FoundItem[]>("billing.items.find", { search }),
    [search]
  );
  const choices = choicesOf(found.data ?? []);
  const add = async (value: string | null): Promise<void> => {
    const choice = choices.find((each) => each.value === value);
    if (choice === undefined) return;
    try {
      await call("billing.receipt.addLine", {
        receipt,
        ...choice.line,
        ...(choice.line.kind === "service" ? { performer } : {}),
      });
      setSearch("");
      onAdded();
    } catch (cause) {
      toast.error(sayError(cause));
    }
  };
  return (
    <div className="salon-add-line">
      <Combobox<string>
        label="Hizmet ya da ürün ekle"
        options={choices.map(({ value, label }) => ({ value, label }))}
        value={null}
        onChange={(value) => void add(value)}
        onSearch={setSearch}
        isLoading={found.isLoading}
        isClearable={false}
        isDisabled={isReadOnly}
        labels={{
          placeholder: "Hizmet ya da ürün ekle",
          searchPlaceholder: "Ad ya da barkod",
          emptyMessage: "Bulunamadı.",
        }}
        testId="add-line"
      />
    </div>
  );
};

type Dialog =
  | {
      readonly kind:
        | "pay"
        | "discount"
        | "refund"
        | "collect"
        | "who"
        | "invoice"
        | "remove"
        | "unpaid-package";
    }
  | { readonly kind: "line"; readonly line: ReceiptLine }
  | { readonly kind: "payment"; readonly movement: string };

type LineCell = Pick<DataTableColumn<ReceiptLine>, "edit" | "readOnly">;

/** The cells of an open receipt's lines; those of a closed one are only read. */
const useLineCells = (
  receipt: string,
  isEditable: boolean,
  isSale: boolean,
  onSaved: () => void
): Readonly<Record<"discount" | "person" | "price" | "quantity", LineCell>> => {
  const { call } = useEngine();
  const people = useStaff();
  const canWrite = useCanWrite();
  const closed: LineCell = { readOnly: "final" };
  const save = (
    line: ReceiptLine,
    change: Readonly<Record<string, number | string | null>>
  ): Promise<string | null> =>
    saveCell(async () => {
      await call("billing.receipt.updateLine", {
        receipt,
        line: line.id,
        ...change,
      });
      onSaved();
    });
  // What a package covers has no amount of its own to change.
  const canEdit = (line: ReceiptLine): boolean =>
    canWrite && line.coverage !== "package";
  // Closed, what was sold and paid stays; who did it is still put right.
  const person: LineCell = {
    edit: selectCell<ReceiptLine, string>({
      canEdit: () => canWrite,
      options: peopleOptions(people),
      // A service has who did it, a product who sold it.
      value: ({ kind, performer, seller }) =>
        (kind === "service" ? performer : seller) ?? NOBODY,
      onSave: (line, person) =>
        save(line, {
          [line.kind === "service" ? "performer" : "seller"]: person || null,
        }),
    }),
  };
  if (!isEditable)
    return {
      discount: closed,
      person: isSale ? person : closed,
      price: closed,
      quantity: closed,
    };
  return {
    person,
    quantity: {
      edit: numberCell<ReceiptLine>({
        canEdit,
        scaleDigits: 4,
        value: ({ quantity }) => quantity,
        onSave: (line, quantity) => save(line, { quantity: quantity ?? 0 }),
      }),
    },
    price: {
      edit: moneyCell<ReceiptLine>({
        canEdit,
        minorDigits: 2,
        min: 0,
        value: ({ unitPrice }) => Math.round(unitPrice / PRICE),
        onSave: (line, price) =>
          price === null
            ? "Fiyatı yazın."
            : save(line, { unitPrice: price * PRICE }),
      }),
    },
    discount: {
      edit: numberCell<ReceiptLine>({
        canEdit,
        scaleDigits: 2,
        min: 0,
        max: 10_000,
        prefix: "%",
        value: ({ discountRate }) => discountRate,
        onSave: (line, discountRate) =>
          save(line, { discountRate: discountRate ?? 0 }),
      }),
    },
  };
};

/** Fiş: what was done and sold, how it was paid, what is left; then its refund and invoice. */
const ReceiptPage = ({
  id,
  isPaying = false,
  contractOf,
}: {
  readonly id: string;
  readonly isPaying?: boolean;
  readonly contractOf?: string;
}): ReactElement => {
  const { call, print, term, lower } = useEngine();
  const navigation = useNavigation<Route>();
  const openInShell = useShellNavigate<Route>();
  const open = useOpen();
  const [dialog, setDialog] = useState<Dialog | null>(
    isPaying ? { kind: "pay" } : null
  );
  const load = useLoad(
    () => call<ReceiptDetail>("billing.receipt.detail", { receipt: id }),
    [id]
  );
  // Its window is open: the route forgets it, so the same button opens it again.
  useEffect(() => {
    if (isPaying)
      navigation.replace({
        view: "receipt",
        id,
        ...(contractOf === undefined ? {} : { contractOf }),
      });
  }, [contractOf, id, isPaying, navigation]);
  const detail = load.data;
  const receipt = detail?.receipt ?? null;
  const isOpen = receipt?.status === "open";
  const isSale = receipt?.kind === "sale";
  // A package's own receipt is changed on the package.
  const isEditable = isOpen && detail?.package === null;
  const badge = receipt === null ? null : receiptBadge(receipt.status);
  const client =
    receipt === null || receipt.client === null
      ? null
      : { id: receipt.client, name: receipt.client_name };
  const close = (): void => setDialog(null);
  const changed = (): void => {
    close();
    load.reload();
  };

  const { isBusy, during } = useBusy();
  const act = async (work: () => Promise<void>): Promise<void> => {
    if (!(await tryAct(work))) load.reload();
  };
  /** Fatura kes: prepared and issued at once; what stops it is shown on the draft's page. */
  const invoice = (
    recipient: string | null = null,
    exemption: string | null = null
  ): Promise<void> =>
    act(() =>
      during(async () => {
        const made = await call<{ id: string; version: number }>(
          isSale ? "billing.invoice.draft" : "billing.invoice.return",
          { receipt: id, ...(recipient === null ? {} : { client: recipient }) }
        );
        await call("billing.invoice.issue", {
          invoice: made.id,
          version: made.version,
          exemption,
        }).then(
          () => toast.success("Fatura kesildi."),
          (cause: unknown) => toast.error(sayError(cause))
        );
        close();
        navigation.navigate({ view: "invoice", id: made.id });
      })
    );
  /**
   * After one was cancelled the next asks who it is for: the first went to the wrong person. What
   * has no VAT and does not say why is asked before anything is prepared.
   */
  const nextInvoice = (): void | Promise<void> =>
    isSale &&
    detail !== null &&
    (detail.hasCancelledInvoice || detail.untaxed.unsaid > 0)
      ? setDialog({ kind: "invoice" })
      : invoice();
  /** Pays a service with a session of the client's package, or with money again. */
  const cover = (
    line: ReceiptLine,
    packageLine: string | null
  ): Promise<void> =>
    act(async () => {
      await call("billing.receipt.cover", {
        receipt: id,
        line: line.id,
        packageLine,
      });
      load.reload();
      toast.success(
        packageLine === null
          ? `${line.name} parayla alınacak.`
          : `${line.name} paketten düşüldü.`
      );
    });
  const removeLine = (line: ReceiptLine): Promise<void> =>
    act(async () => {
      await call("billing.receipt.removeLine", { receipt: id, line: line.id });
      load.reload();
      toast.success(`${line.name} fişten çıkarıldı.`);
    });

  const lineCells = useLineCells(id, isEditable, isSale, load.reload);

  const nextStep = (): RecordNextStep | null => {
    if (detail === null || receipt === null) return null;
    if (isOpen)
      return {
        label: "Ödemeyi al",
        isWrite: true,
        onClick: () => setDialog({ kind: "pay" }),
        ...(detail.lines.length > 0
          ? {}
          : {
              isDisabled: true,
              disabledReason: "Fişe önce hizmet ya da ürün ekleyin.",
            }),
      };
    if (receipt.open_debt > 0 && client !== null)
      return {
        label: "Tahsil et",
        isWrite: true,
        onClick: () => setDialog({ kind: "collect" }),
      };
    return detail.invoice === null && client !== null && receipt.total > 0
      ? {
          label: isSale ? "Fatura kes" : "İade faturası kes",
          isWrite: true,
          isLoading: isBusy,
          onClick: nextInvoice,
        }
      : null;
  };
  const step = nextStep();
  const actions: RecordAction[] =
    detail === null || receipt === null
      ? []
      : isOpen && detail.package !== null
        ? []
        : isOpen
          ? [
              {
                id: "discount",
                label: "İskonto uygula",
                isWrite: true,
                onSelect: () => setDialog({ kind: "discount" }),
              },
              {
                id: "who",
                label: `${term("client")} bilgisini değiştir`,
                isWrite: true,
                onSelect: () => setDialog({ kind: "who" }),
              },
              {
                id: "remove",
                label: "Fişi sil",
                isDanger: true,
                onSelect: () => setDialog({ kind: "remove" }),
              },
            ]
          : [
              {
                id: "print",
                label: "Yazdır",
                onSelect: () => print({ output: "receipt", record: id }),
              },
              ...(detail.invoice === null
                ? receipt.open_debt > 0 && client !== null
                  ? [
                      {
                        id: "invoice",
                        label: "Fatura kes",
                        isWrite: true,
                        onSelect: nextInvoice,
                      },
                    ]
                  : []
                : [
                    {
                      id: "open-invoice",
                      label: "Faturayı aç",
                      onSelect: () =>
                        navigation.navigate({
                          view: "invoice",
                          id: (detail.invoice as { id: string }).id,
                        }),
                    },
                  ]),
              ...(isSale &&
              detail.invoice === null &&
              client !== null &&
              receipt.total > 0
                ? [
                    {
                      id: "invoice-other",
                      label: "Başka kişiye fatura kes",
                      isWrite: true,
                      onSelect: () => setDialog({ kind: "invoice" }),
                    },
                  ]
                : []),
              ...(detail.package !== null
                ? [
                    {
                      id: "package",
                      label: "İade için paketi aç",
                      onSelect: () =>
                        navigation.navigate({
                          view: "package",
                          id: (detail.package as { id: string }).id,
                        }),
                    },
                  ]
                : isSale && detail.lines.some((line) => line.left > 0)
                  ? [
                      {
                        id: "refund",
                        label: "Fişi iade et",
                        isWrite: true,
                        onSelect: () => setDialog({ kind: "refund" }),
                      },
                    ]
                  : []),
            ];

  return (
    <>
      <RecordPage
        title={
          receipt === null
            ? term("receipt")
            : `${receipt.number === "" ? "Açık fiş" : receipt.number} · ${receipt.client_name}`
        }
        reference={
          receipt === null
            ? ""
            : receipt.number === ""
              ? "Açık fiş"
              : receipt.number
        }
        {...(badge === null ? {} : { status: badge })}
        {...(receipt === null
          ? {}
          : {
              meta: `${formatDay(receipt.date)} ${receipt.time} · ${formatMoney(receipt.total)}`,
            })}
        back={{
          label: "Kasa",
          onClick: () => navigation.navigate({ view: "till" }),
        }}
        {...(step === null ? {} : { nextStep: step })}
        actions={actions}
        isLoading={load.isLoading && detail === null}
        error={load.error}
        onRetry={load.reload}
        testId="receipt"
        {...(client === null || detail === null || detail.account === null
          ? {}
          : {
              side: (
                <CustomerSideCard
                  name={client.name}
                  onOpen={() =>
                    navigation.navigate({ view: "client", id: client.id })
                  }
                  balance={{ ...detail.account, today: todayIso() }}
                />
              ),
            })}
        tabs={[
          {
            id: "lines",
            label: term("receipt"),
            frame: "cards",
            content:
              detail === null || receipt === null ? null : (
                <>
                  <TableCard
                    title={isSale ? "Hizmetler ve ürünler" : "İade edilenler"}
                    {...(isEditable
                      ? {
                          toolbar: (
                            <AddLine
                              receipt={id}
                              performer={
                                detail.lines.findLast(
                                  (line) => line.performer !== null
                                )?.performer ?? null
                              }
                              onAdded={load.reload}
                            />
                          ),
                        }
                      : {})}
                    totals={<Totals detail={detail} />}
                  >
                    <DataTable<ReceiptLine>
                      label="Fişin satırları"
                      rows={detail.lines}
                      getRowKey={(line) => line.id}
                      emptyMessage="Fişte henüz satır yok; yukarıdan hizmet ya da ürün ekleyin."
                      {...(isEditable
                        ? {
                            onRowActivate: (line: ReceiptLine) =>
                              setDialog({ kind: "line", line }),
                          }
                        : {})}
                      columns={[
                        {
                          key: "name",
                          label: "Hizmet ya da ürün",
                          isAlwaysVisible: true,
                          readOnly: "page",
                          render: (line) => {
                            const name = isEditable
                              ? nameLink(line.name, () =>
                                  setDialog({ kind: "line", line })
                                )
                              : line.name;
                            return line.coverage === "package" ? (
                              <>
                                {name}{" "}
                                <StatusBadge tone="success">
                                  Paketten
                                </StatusBadge>
                              </>
                            ) : (
                              name
                            );
                          },
                        },
                        {
                          key: "performer",
                          label: "Yapan",
                          ...lineCells.person,
                          // A cell that is written in has no link in it.
                          render: (line) =>
                            isEditable || isSale ? (
                              (line.performerName ?? line.sellerName)
                            ) : (
                              <Reference
                                text={line.performerName ?? line.sellerName}
                                onOpen={open(
                                  "employee",
                                  line.performer ?? line.seller
                                )}
                              />
                            ),
                        },
                        {
                          key: "quantity",
                          label: "Adet",
                          isNumeric: true,
                          ...lineCells.quantity,
                          render: (line) => quantityText(line.quantity),
                        },
                        {
                          key: "price",
                          label: "Fiyat",
                          isMoney: true,
                          ...lineCells.price,
                          render: (line) =>
                            formatMoney(Math.round(line.unitPrice / PRICE)),
                        },
                        ...(isEditable ||
                        detail.lines.some((line) => line.discountRate > 0)
                          ? [
                              {
                                key: "discount",
                                label: "İskonto",
                                isNumeric: true,
                                ...lineCells.discount,
                                render: (line: ReceiptLine) =>
                                  line.discountRate === 0
                                    ? ""
                                    : formatPct(line.discountRate as never),
                              },
                            ]
                          : []),
                        {
                          key: "total",
                          label: "Tutar",
                          isMoney: true,
                          readOnly: "computed",
                          render: (line) => formatMoney(line.total),
                        },
                        ...(isEditable
                          ? [
                              {
                                key: "actions",
                                srLabel: "İşlemler",
                                isPrintHidden: true,
                                render: (line: ReceiptLine) => (
                                  <span className="salon-actions salon-actions--row">
                                    {(line.usable !== null ||
                                      line.coverage === "package") && (
                                      <WriteButton
                                        type="button"
                                        variant={UIVariant.SECONDARY}
                                        size={UISize.XSMALL}
                                        onClick={(event) => {
                                          event.stopPropagation();
                                          return cover(
                                            line,
                                            line.usable?.id ?? null
                                          );
                                        }}
                                      >
                                        {line.usable === null
                                          ? "Parayla al"
                                          : `Paketten düş (${String(line.usable.left)} seans)`}
                                      </WriteButton>
                                    )}
                                    <WriteButton
                                      type="button"
                                      variant={UIVariant.GHOST}
                                      size={UISize.XSMALL}
                                      onClick={(event) => {
                                        event.stopPropagation();
                                        return removeLine(line);
                                      }}
                                    >
                                      Çıkar
                                    </WriteButton>
                                  </span>
                                ),
                              },
                            ]
                          : []),
                      ]}
                    />
                  </TableCard>
                  {!isOpen && (
                    <Payments
                      detail={detail}
                      onOpen={(movement) =>
                        setDialog({ kind: "payment", movement })
                      }
                    />
                  )}
                  <Links detail={detail} />
                </>
              ),
          },
        ]}
      />
      {detail === null || dialog === null ? null : dialog.kind === "pay" ? (
        isOpen &&
        detail.lines.length > 0 && (
          <PayDialog
            detail={detail}
            onClose={() =>
              detail.package === null
                ? close()
                : setDialog({ kind: "unpaid-package" })
            }
            onPaid={() => {
              changed();
              // Printed once it is known what was paid.
              if (contractOf !== undefined)
                void print({ output: "package-contract", record: contractOf });
              toast.success("Fiş kapandı.", {
                action: {
                  label: "Fişi yazdır",
                  onClick: () => void print({ output: "receipt", record: id }),
                },
              });
            }}
          />
        )
      ) : dialog.kind === "unpaid-package" ? (
        <ConfirmDialog
          isOpen
          title="Paketin parası alınmadı"
          description={`${formatMoney(detail.totals.payable)} ${lower("client")} borcuna yazılsın mı? Satıştan vazgeçtiyseniz paketin sayfasından iptal edin.`}
          confirmLabel="Borcuna yaz"
          cancelLabel="Ödemeye dön"
          onClose={() => setDialog({ kind: "pay" })}
          onConfirm={async () => {
            await act(async () => {
              await call("billing.receipt.pay", { receipt: id, payments: [] });
              changed();
              toast.success("Paketin tutarı borca yazıldı.");
              if (contractOf !== undefined)
                await print({
                  output: "package-contract",
                  record: contractOf,
                });
            });
          }}
        />
      ) : dialog.kind === "line" ? (
        <LineDialog
          receipt={id}
          line={dialog.line}
          onClose={close}
          onSaved={changed}
        />
      ) : dialog.kind === "discount" ? (
        <DiscountDialog
          receipt={id}
          discount={detail.totals.discountInput}
          onClose={close}
          onSaved={changed}
        />
      ) : dialog.kind === "refund" ? (
        <RefundDialog
          detail={detail}
          onClose={close}
          onRefunded={(refund) => {
            close();
            toast.success("İade yapıldı.");
            navigation.navigate({ view: "receipt", id: refund });
          }}
        />
      ) : dialog.kind === "collect" && client !== null ? (
        <CollectFor
          client={client}
          suggested={detail.receipt.open_debt}
          onClose={close}
          onCollected={changed}
        />
      ) : dialog.kind === "invoice" && client !== null ? (
        <InvoiceDialog
          client={client}
          untaxed={detail.untaxed}
          isSubmitting={isBusy}
          onClose={close}
          onChosen={(recipient, exemption) =>
            void invoice(recipient, exemption)
          }
        />
      ) : dialog.kind === "payment" ? (
        <PaymentDialog
          movement={dialog.movement}
          onClose={close}
          onChanged={changed}
        />
      ) : dialog.kind === "who" ? (
        <ReceiptWhoDialog
          receipt={{
            id: detail.receipt.id,
            version: detail.receipt.version,
          }}
          who={{ client, name: detail.receipt.walk_in_name ?? "" }}
          onClose={close}
          onSaved={changed}
        />
      ) : (
        <ConfirmDialog
          isOpen
          variant="destructive"
          title="Fiş silinsin mi?"
          description="Ödemesi alınmamış fiş listeden kalkar."
          confirmLabel="Fişi sil"
          onClose={close}
          onConfirm={() =>
            act(async () => {
              const { version } = detail.receipt;
              const gone = await call<{ version: number }>(
                "billing.receipt:remove",
                { id, version }
              );
              navigation.replace({ view: "till" });
              toast.success("Fiş silindi.", {
                action: {
                  label: "Geri al",
                  onClick: () =>
                    void act(async () => {
                      await call("billing.receipt:restore", {
                        id,
                        version: gone.version,
                      });
                      openInShell({ view: "receipt", id });
                    }),
                },
              });
            })
          }
        />
      )}
    </>
  );
};

/** The receipt's money, from the lines down to what is owed. */
const Totals = ({
  detail: { receipt, totals },
}: {
  readonly detail: ReceiptDetail;
}): ReactElement => {
  return (
    <TotalsList
      items={[
        ...(totals.discount === 0
          ? []
          : [
              {
                term: "Ara toplam",
                description: formatMoney(totals.payable + totals.discount),
              },
              {
                term: discountName(totals.discountInput),
                description: `-${formatMoney(totals.discount)}`,
              },
            ]),
        ...(totals.vatRates.length === 0
          ? [{ term: "İçindeki KDV", description: formatMoney(totals.vat) }]
          : vatItems(totals.vatRates)),
        {
          term: "Toplam (KDV dahil)",
          description: formatMoney(totals.payable),
          isTotal: true,
        },
        ...(receipt.open_debt > 0
          ? [
              {
                term: "Kalan borç",
                description: formatMoney(receipt.open_debt),
                isTotal: true,
              },
            ]
          : []),
      ]}
    />
  );
};

/** How a closed receipt was paid: the money, the deposits set off and the tips. */
const Payments = ({
  detail,
  onOpen,
}: {
  readonly detail: ReceiptDetail;
  readonly onOpen: (movement: string) => void;
}): ReactElement => {
  type Row = {
    readonly id: string;
    readonly what: string;
    readonly amount: number;
    readonly day: string;
    readonly state: ReactElement | null;
    readonly movement: string | null;
  };
  const whatOf = (payment: Payment): string =>
    `${payment.kind === "refund" ? "Para iadesi" : payment.kind === "tip" ? "Bahşiş" : "Ödeme"} · ${METHOD_LABELS[payment.method ?? ""] ?? ""}`;
  const rows: Row[] = [
    ...detail.payments.map((payment) => ({
      id: payment.id,
      what: whatOf(payment),
      amount: payment.amount,
      day: formatDay(payment.date),
      state: payment.isTakenBack ? (
        <StatusBadge tone="neutral">Geri alındı</StatusBadge>
      ) : null,
      movement: payment.id,
    })),
    ...detail.deposits.map((deposit) => ({
      id: deposit.id,
      what: "Kapora",
      amount: deposit.amount,
      day: formatDay(deposit.date),
      state: (
        <StatusBadge tone="success">
          {DEPOSIT_STATUSES[deposit.status] ?? ""}
        </StatusBadge>
      ),
      movement: null,
    })),
  ];
  return (
    <TableCard title="Ödemeler">
      <DataTable<Row>
        label="Ödemeler"
        rows={rows}
        getRowKey={(row) => row.id}
        emptyMessage={
          detail.totals.payable === 0
            ? "Bu fişte ödenecek tutar yok."
            : "Bu fişte para alınmadı; tamamı veresiye."
        }
        onRowActivate={(row) => {
          if (row.movement !== null) onOpen(row.movement);
        }}
        columns={closedColumns<Row>("log", [
          {
            key: "what",
            label: "Ödeme",
            isAlwaysVisible: true,
            render: (row) => row.what,
          },
          { key: "day", label: "Tarih", render: (row) => row.day },
          { key: "state", label: "Durum", render: (row) => row.state ?? "" },
          {
            key: "amount",
            label: "Tutar",
            isMoney: true,
            render: (row) => formatMoney(row.amount),
          },
        ])}
      />
    </TableCard>
  );
};

/** What belongs to the receipt: its due day, its reason, tips' owners, refunds and invoice. */
const Links = ({
  detail,
}: {
  readonly detail: ReceiptDetail;
}): ReactElement | null => {
  const open = useOpen();
  const facts = [
    ...(detail.package === null
      ? []
      : [
          {
            label: "Satılan paket",
            value: detail.package.name,
            onOpen: open("package", detail.package.id),
          },
        ]),
    ...(detail.dueOn === null
      ? []
      : [{ label: "Ödeme tarihi", value: formatDay(detail.dueOn) }]),
    ...(detail.reason === null ? [] : [{ label: "Not", value: detail.reason }]),
    ...detail.tips.map((tip) => ({
      label: "Bahşiş",
      value: `${formatMoney(tip.amount)} · ${tip.staffName ?? "Ortak havuz"}`,
    })),
    ...(detail.refundOf === null
      ? []
      : [
          {
            label: "İade edilen fiş",
            value: detail.refundOf.number,
            onOpen: open("receipt", detail.refundOf.id),
          },
        ]),
    ...detail.refunds.map((refund) => ({
      label: "İade fişi",
      value: `${refund.number} · ${formatMoney(refund.total)}`,
      onOpen: open("receipt", refund.id),
    })),
    ...(detail.invoice === null
      ? []
      : [
          {
            label: "Fatura",
            value: detail.invoice.number ?? "Taslak",
            onOpen: open("invoice", detail.invoice.id),
          },
        ]),
  ] as readonly { label: string; value: string; onOpen?: () => void }[];
  return facts.length === 0 ? null : (
    <ContentCard title="Bilgiler">
      <FormGrid>
        {facts.map((fact) => (
          <FormGridItem key={`${fact.label}${fact.value}`} span={4}>
            <ReadOnlyValue {...fact} />
          </FormGridItem>
        ))}
      </FormGrid>
    </ContentCard>
  );
};

export { ReceiptPage };
