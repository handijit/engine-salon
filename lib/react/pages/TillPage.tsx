import { formatDay, todayIso } from "@handijitcom/app-kit";
import {
  ListPage,
  Reference,
  useNavigation,
  WriteButton,
} from "@handijitcom/app-kit/react";
import {
  ListCount,
  ProgramRecordDialog,
  useEngine,
  useLoad,
  useMoreList,
} from "@handijitcom/app-kit/program-react";
import { invoiceColumns } from "@handijitcom/domain-commercial-document/react";
import type { SalesInvoiceRow } from "@handijitcom/domain-commercial-document/react";
import {
  DataTable,
  formatMoney,
  StatusBadge,
  UISize,
  UIVariant,
} from "@handijitcom/ui";
import type { DataTableColumn } from "@handijitcom/ui";
import type { ReactElement } from "react";
import { useState } from "react";

import {
  closedColumns,
  discountCell,
  discountSaid,
  moneyText,
  nameLink,
  owedText,
  saveCell,
  useCanWrite,
} from "../cells";
import { press, searched, receiptBadge, useOpen } from "../kit";
import type { Page, ReceiptListRow } from "../kit";
import type { Route, TillTab } from "../routes";
import { useSalon } from "../context";
import { whenText } from "../visit";

type InvoiceRow = SalesInvoiceRow & { readonly client: string };

/** A visit that is done and waits for its receipt (`billing.pending`). */
type Waiting = {
  readonly source: { readonly type: string; readonly id: string };
  readonly client: string | null;
  readonly name: string;
  readonly text: string;
  readonly since: string;
};

/** The columns of a list of receipts; a client's own visits leave their name out. */
const useReceiptColumns = (
  isOfClient = false
): DataTableColumn<ReceiptListRow>[] => {
  const { term } = useEngine();
  const navigation = useNavigation<Route>();
  const open = useOpen();
  return closedColumns<ReceiptListRow>("final", [
    {
      key: "discount",
      label: "İskonto",
      isMoney: true,
      // One that is paid keeps what it was paid by.
      edit: discountCell<ReceiptListRow>({
        canEdit: (row) => canWrite && row.status === "open",
        value: ({ discount_amount: amount, discount_rate: rate }) =>
          rate !== null ? { rate } : amount !== null ? { amount } : null,
        onSave: (row, discount) =>
          saveCell(async () => {
            await call("billing.receipt.discount", {
              receipt: row.id,
              discount,
            });
            onChanged();
          }),
      }),
      render: (row) => discountSaid(row.discount, row),
    },
    {
      key: "date",
      label: "Tarih",
      render: (row) => `${formatDay(row.date)} ${row.time}`,
    },
    ...(isOfClient
      ? []
      : [
          {
            key: "client",
            label: term("client"),
            isAlwaysVisible: true,
            render: (row: ReceiptListRow) => (
              <Reference
                text={row.client_name}
                onOpen={open("client", row.client)}
              />
            ),
          },
        ]),
    {
      key: "status",
      label: "Durum",
      render: (row) => {
        const { label, tone } = receiptBadge(row.status);
        return <StatusBadge tone={tone}>{label}</StatusBadge>;
      },
    },
    {
      key: "total",
      label: "Tutar",
      isMoney: true,
      render: (row) => formatMoney(row.total),
    },
    {
      key: "open",
      label: "Kalan borç",
      isMoney: true,
      // Nothing is owed yet on one that is still being written.
      render: (row) =>
        row.status === "open" ? "–" : formatMoney(row.open_debt),
    },
  ]);
};

/** "Yeni fiş": for a client on the books, or a name alone; it opens on its page. */
const NewReceipt = ({
  client,
  onClose,
}: {
  readonly client?: string;
  readonly onClose: () => void;
}): ReactElement => {
  const navigation = useNavigation<Route>();
  return (
    <ProgramRecordDialog
      record="receipt"
      fields={["client", "walk_in_name"]}
      title="Yeni fiş"
      submitLabel="Fişi aç"
      {...(client === undefined ? {} : { initial: { client } })}
      onClose={onClose}
      onSaved={(row) => {
        onClose();
        navigation.navigate({ view: "receipt", id: String(row.id) });
      }}
    />
  );
};

/** Kasa: what waits to be paid, the day's receipts, the invoices and the way to the day end. */
const TillPage = ({
  tab = "pending",
}: {
  readonly tab?: TillTab;
}): ReactElement => {
  const { call, term } = useEngine();
  const navigation = useNavigation<Route>();
  const { revision } = useSalon();
  const open = useOpen();
  const [search, setSearch] = useState("");
  const [isAdding, setAdding] = useState(false);
  const receiptColumns = useReceiptColumns();
  const today = todayIso();
  const receipts = (
    filters: Readonly<Record<string, unknown>>
  ): Promise<Page<unknown>> =>
    call("billing.receipt:list", { filters, limit: 1 });
  const counts = useLoad(async () => {
    const [pending, day, invoices] = await Promise.all([
      receipts({ status: ["open"] }),
      receipts({ date: { from: today, to: today } }),
      call<Page<unknown>>("billing.invoice:list", { limit: 1 }),
    ]);
    return {
      pending: pending.total,
      today: day.total,
      invoices: invoices.total,
    };
  }, []);
  const list = useMoreList<ReceiptListRow>(
    tab === "invoices" ? null : "billing.receipt:list",
    {
      filters:
        tab === "pending"
          ? { status: ["open"] }
          : // A search looks at every day: an old receipt is found here too.
            search === ""
            ? { date: { from: today, to: today } }
            : {},
      ...searched(search),
    },
    [revision]
  );
  // The visits that are done and have no receipt yet.
  const done = useLoad(
    () => call<readonly Waiting[]>("billing.pending"),
    [revision]
  );
  const wanted = search.toLocaleLowerCase("tr-TR");
  const waiting =
    tab === "pending"
      ? (done.data ?? []).filter(({ name }) =>
          name.toLocaleLowerCase("tr-TR").includes(wanted)
        )
      : [];
  const toTill = (row: Waiting): Promise<void> =>
    press(async () => {
      const { id } = await call<{ id: string }>("billing.receipt.open", {
        appointment: row.source.id,
      });
      navigation.navigate({ view: "receipt", id });
    });
  const invoices = useMoreList<InvoiceRow>(
    tab === "invoices" ? "billing.invoice:list" : null,
    searched(search)
  );
  const current = tab === "invoices" ? invoices : list;
  const newReceipt = {
    label: `Yeni ${term("receipt").toLocaleLowerCase("tr-TR")}`,
    onClick: () => setAdding(true),
  };
  return (
    <>
      <ListPage
        title="Kasa"
        primaryAction={newReceipt}
        tabs={{
          items: [
            {
              id: "pending",
              label: "Bekleyen fişler",
              count:
                counts.data === null || done.data === null
                  ? null
                  : counts.data.pending + done.data.length,
            },
            {
              id: "today",
              label: "Bugünkü fişler",
              count: counts.data?.today ?? null,
            },
            {
              id: "invoices",
              label: "Faturalar",
              count: counts.data?.invoices ?? null,
            },
            { id: "day-end", label: "Gün sonu" },
          ],
          activeId: tab,
          onChange: (id) => {
            setSearch("");
            if (id === "day-end") navigation.navigate({ view: "day-end" });
            else navigation.replace({ view: "till", tab: id as TillTab });
          },
        }}
        search={{
          value: search,
          onChange: setSearch,
          placeholder:
            tab === "today"
              ? "Fiş no ya da ad (bütün günler)"
              : tab === "invoices"
                ? "Fatura no ya da ad"
                : "Fiş no ya da ad",
        }}
        moreActions={[
          {
            id: "day-ends",
            label: "Geçmiş gün sonları",
            onSelect: () => navigation.navigate({ view: "day-ends" }),
          },
        ]}
        footer={{
          count: <ListCount list={current} />,
        }}
        isLoading={current.isLoading && current.data === null}
        error={current.error}
        onRetry={current.reload}
        isEmpty={current.data?.rows.length === 0 && waiting.length === 0}
        isFiltered={search !== ""}
        onClearFilter={() => setSearch("")}
        empty={
          tab === "invoices"
            ? {
                title: "Henüz fatura yok.",
                description: "Fatura, ödemesi alınmış fişten kesilir.",
              }
            : {
                title:
                  tab === "pending"
                    ? "Bekleyen fiş yok."
                    : "Bugün henüz fiş yok.",
                description: "Yeni fiş açıp hizmetleri ve ürünleri ekleyin.",
                action: newReceipt,
              }
        }
        testId="till"
      >
        {tab === "invoices" ? (
          <DataTable<InvoiceRow>
            label="Faturalar"
            rows={invoices.data?.rows ?? []}
            getRowKey={(row) => row.id}
            onRowActivate={(row) =>
              navigation.navigate({ view: "invoice", id: row.id })
            }
            columns={invoiceTable(open)}
          />
        ) : (
          <div className="salon-stack">
            {waiting.length > 0 && (
              <DataTable<Waiting>
                label="Biten randevular"
                rows={waiting}
                getRowKey={(row) => row.source.id}
                onRowActivate={(row) =>
                  navigation.navigate({
                    view: "appointment",
                    id: row.source.id,
                  })
                }
                columns={closedColumns<Waiting>("log", [
                  {
                    key: "since",
                    label: "Biten randevu",
                    isAlwaysVisible: true,
                    render: (row) => whenText(row.since),
                  },
                  {
                    key: "client",
                    label: term("client"),
                    isAlwaysVisible: true,
                    render: (row) => (
                      <Reference
                        text={row.name}
                        onOpen={open("client", row.client)}
                      />
                    ),
                  },
                  {
                    key: "text",
                    label: term("service"),
                    render: (row) => row.text,
                  },
                  {
                    key: "actions",
                    srLabel: "İşlemler",
                    isAlwaysVisible: true,
                    render: (row) => (
                      <WriteButton
                        type="button"
                        variant={UIVariant.SECONDARY}
                        size={UISize.XSMALL}
                        onClick={(event) => {
                          event.stopPropagation();
                          return toTill(row);
                        }}
                      >
                        Fişini aç
                      </WriteButton>
                    ),
                  },
                ])}
              />
            )}
            {(list.data?.rows.length !== 0 || waiting.length === 0) && (
              <DataTable<ReceiptListRow>
                label="Fişler"
                rows={list.data?.rows ?? []}
                getRowKey={(row) => row.id}
                onRowActivate={(row) =>
                  navigation.navigate({ view: "receipt", id: row.id })
                }
                columns={receiptColumns}
              />
            )}
          </div>
        )}
      </ListPage>
      {isAdding && <NewReceipt onClose={() => setAdding(false)} />}
    </>
  );
};

/** The package's columns; the client's link is the client's page, not the ledger account's. */
const invoiceTable = (
  open: ReturnType<typeof useOpen>
): DataTableColumn<InvoiceRow>[] =>
  closedColumns("final", invoiceColumns<InvoiceRow>()).map((column) => ({
    ...column,
    // The list comes in its own order; no heading sorts it.
    isSortable: false,
    ...(column.key === "party_name"
      ? {
          render: (row: InvoiceRow) => (
            <Reference
              text={row.party_name}
              onOpen={open("client", row.client)}
            />
          ),
        }
      : {}),
  }));

export { NewReceipt, TillPage, useReceiptColumns };
