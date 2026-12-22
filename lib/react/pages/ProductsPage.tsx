import { ListPage } from "@handijitcom/app-kit/react";
import {
  ProgramRecordDialog,
  sayError,
  useEngine,
  useLoad,
} from "@handijitcom/app-kit/program-react";
import { STOCK_KINDS } from "@handijitcom/engine-salon";
import { DataTable, formatMoney, StatusBadge, toast } from "@handijitcom/ui";
import type { ReactElement } from "react";
import { useState } from "react";

import { countText, LIST_LIMIT } from "../kit";
import type { Page } from "../kit";

type ProductRow = {
  readonly id: string;
  readonly version: number;
  readonly name: string;
  readonly brand: string | null;
  readonly barcode: string | null;
  readonly stock_kind: string;
  /** price4, VAT included. */
  readonly sale_price: number | null;
  readonly active: boolean;
};

const FIELDS = [
  "name",
  "barcode",
  "brand",
  "stock_kind",
  "sale_price",
  "vat_rate",
  "purchase_price",
  "unit",
  "content_qty",
  "usage_days",
  "recommendable",
  "active",
] as const;
/** A new product's: the rest is written when it is needed. */
const NEW_FIELDS = FIELDS.slice(0, 7);

const TABS = [
  { id: "sold", label: "Satılanlar", kinds: ["retail", "both"] },
  { id: "used", label: "Salonda kullanılanlar", kinds: ["cabin", "both"] },
  { id: "all", label: "Tümü", kinds: undefined },
] as const;
type Tab = (typeof TABS)[number]["id"];

/** Ürün ve stok: what is sold and what the salon uses. */
const ProductsPage = (): ReactElement => {
  const { call, term, lower } = useEngine();
  const [tab, setTab] = useState<Tab>("sold");
  const [search, setSearch] = useState("");
  const [dialog, setDialog] = useState<{ row: ProductRow | null } | null>(null);
  const read = (
    id: Tab,
    limit: number,
    text = ""
  ): Promise<Page<ProductRow>> => {
    const kinds = TABS.find((each) => each.id === id)?.kinds;
    return call("catalog.product:list", {
      limit,
      ...(kinds === undefined ? {} : { filters: { "stock-kind": kinds } }),
      ...(text === "" ? {} : { search: text }),
    });
  };
  const counts = useLoad(
    () => Promise.all(TABS.map((each) => read(each.id, 1))),
    []
  );
  const list = useLoad(() => read(tab, LIST_LIMIT, search), [tab, search]);
  const open = async (row: ProductRow): Promise<void> => {
    try {
      setDialog({ row: await call<ProductRow>("catalog.product:get", row.id) });
    } catch (cause) {
      toast.error(sayError(cause));
    }
  };
  const newOne = {
    label: `Yeni ${lower("product")}`,
    onClick: () => setDialog({ row: null }),
  };
  return (
    <>
      <ListPage
        title="Ürün ve stok"
        primaryAction={newOne}
        tabs={{
          items: TABS.map(({ id, label }, index) => ({
            id,
            label,
            count: counts.data?.[index]?.total ?? null,
          })),
          activeId: tab,
          onChange: (id) => setTab(id as Tab),
        }}
        search={{
          value: search,
          onChange: setSearch,
          placeholder: "Ad ya da barkod",
        }}
        footer={{ count: countText(list.data, lower("product")) }}
        isLoading={list.isLoading && list.data === null}
        error={list.error}
        onRetry={list.reload}
        isEmpty={list.data?.rows.length === 0}
        isFiltered={search !== ""}
        onClearFilter={() => setSearch("")}
        empty={{
          title: `Henüz ${lower("product")} yok.`,
          description:
            "Sattığınız ve salonda kullandığınız ürünleri ekleyin; Excel listeniz varsa Ayarlar'dan alın.",
          action: newOne,
        }}
        testId="products"
      >
        <DataTable<ProductRow>
          label={term("product.plural")}
          rows={list.data?.rows ?? []}
          getRowKey={(row) => row.id}
          onRowActivate={(row) => void open(row)}
          columns={[
            {
              key: "name",
              label: "Ad",
              isAlwaysVisible: true,
              render: (row) => row.name,
            },
            { key: "brand", label: "Marka", render: (row) => row.brand ?? "–" },
            {
              key: "barcode",
              label: "Barkod",
              render: (row) => row.barcode ?? "–",
            },
            {
              key: "kind",
              label: "Kullanım",
              render: (row) =>
                STOCK_KINDS.find(({ value }) => value === row.stock_kind)
                  ?.label ?? "–",
            },
            {
              key: "active",
              label: "Durum",
              render: (row) =>
                row.active ? (
                  <StatusBadge tone="success">Kullanımda</StatusBadge>
                ) : (
                  <StatusBadge tone="neutral">Kullanılmıyor</StatusBadge>
                ),
            },
            {
              key: "price",
              label: "Fiyat",
              isMoney: true,
              render: (row) =>
                row.sale_price === null
                  ? "–"
                  : formatMoney(Math.round(row.sale_price / 100)),
            },
          ]}
        />
      </ListPage>
      {dialog !== null && (
        <ProgramRecordDialog
          record="product"
          row={dialog.row}
          fields={dialog.row === null ? NEW_FIELDS : FIELDS}
          title={dialog.row?.name ?? newOne.label}
          onClose={() => setDialog(null)}
          onSaved={() => {
            setDialog(null);
            list.reload();
            counts.reload();
          }}
        />
      )}
    </>
  );
};

export { ProductsPage };
