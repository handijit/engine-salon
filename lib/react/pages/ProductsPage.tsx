import { formatDay } from "@handijitcom/app-kit";
import {
  LeaveQuestion,
  ListPage,
  Reference,
  useNavigation,
  WriteFormDialog,
} from "@handijitcom/app-kit/react";
import {
  ProgramRecordDialog,
  useEngine,
  useFormSave,
  useLoad,
} from "@handijitcom/app-kit/program-react";
import { omit, STOCK_KINDS } from "@handijitcom/engine-salon";
import {
  DataTable,
  formatMoney,
  ScaledInput,
  Select,
  StatusBadge,
  toast,
  TotalsList,
} from "@handijitcom/ui";
import type { ReactElement } from "react";
import { useState } from "react";

import { useSalon } from "../context";
import { everyRow } from "../every-row";
import { countText, LIST_LIMIT, useOpen } from "../kit";
import type { Page } from "../kit";
import { CARD_FIELDS } from "../product";
import type { ProductRow } from "../product";
import { quantityText } from "../receipt";
import type { ProductsTab, Route } from "../routes";

type UsedRow = {
  readonly id: string;
  readonly date: string;
  readonly product: string;
  readonly productId: string;
  /** qty4 of the product's unit. */
  readonly quantity: number;
  readonly amount: number;
  readonly service: string | null;
  readonly client: string | null;
};
type ToOrder = {
  readonly id: string;
  readonly name: string;
  readonly unit: string | null;
  readonly onHand: number;
  readonly critical: number;
  readonly missing: number;
};
type GoodsRow = {
  readonly id: string;
  readonly date: string;
  readonly note: string;
  readonly lines: number;
  readonly isBack: boolean;
  readonly value: number;
};
type Counted = {
  readonly counted: number;
  readonly differences: readonly {
    readonly product: string;
    readonly name: string;
    readonly difference: number;
  }[];
};

const EVERY = "all";
/** A choice of the list: what is sold, what the salon uses, or all of it. */
const KINDS: Readonly<Record<string, readonly string[] | undefined>> = {
  all: undefined,
  sold: ["retail", "both"],
  used: ["cabin", "both"],
};
/** The tabs whose rows a search narrows. */
const SEARCHED: readonly ProductsTab[] = ["products", "used", "count"];

/** Ürün ve stok: the products with what is left, what the work used, the goods in and the count. */
const ProductsPage = ({
  tab = "products",
}: {
  readonly tab?: ProductsTab;
}): ReactElement => {
  const { call, term, lower } = useEngine();
  const { program } = useSalon();
  const navigation = useNavigation<Route>();
  const open = useOpen();
  const [search, setSearch] = useState("");
  const [kind, setKind] = useState<string>(EVERY);
  const [isAdding, setAdding] = useState(false);
  const [counted, setCounted] = useState<Readonly<Record<string, number>>>({});
  const [isSaving, setSaving] = useState(false);
  const hasStock = program.isModuleOn("stock");

  const products = (
    limit: number,
    text = "",
    kinds: readonly string[] | undefined = undefined
  ): Promise<Page<ProductRow>> =>
    call("catalog.product:list", {
      limit,
      ...(kinds === undefined ? {} : { filters: { "stock-kind": kinds } }),
      ...(text === "" ? {} : { search: text }),
    });
  const counts = useLoad(
    () =>
      Promise.all([
        products(1),
        ...(hasStock
          ? [
              call<Page<unknown>>("stock.used", { limit: 1 }),
              call<readonly unknown[]>("stock.toOrder"),
              call<Page<unknown>>("stock.receive.list", { limit: 1 }),
            ]
          : []),
      ]),
    []
  );
  const list = useLoad(
    () =>
      tab === "products" || tab === "count"
        ? products(LIST_LIMIT, search, KINDS[kind])
        : Promise.resolve(null),
    [tab, search, kind]
  );
  const used = useLoad(
    () =>
      tab === "used"
        ? call<Page<UsedRow>>("stock.used", { search, limit: LIST_LIMIT })
        : Promise.resolve(null),
    [tab, search]
  );
  const toOrder = useLoad(async (): Promise<Page<ToOrder> | null> => {
    if (tab !== "to-order") return null;
    const rows = await call<readonly ToOrder[]>("stock.toOrder");
    return { rows, total: rows.length };
  }, [tab]);
  const goods = useLoad(
    () =>
      tab === "goods"
        ? everyRow((page) => call<Page<GoodsRow>>("stock.receive.list", page))
        : Promise.resolve(null),
    [tab]
  );
  const current =
    tab === "used"
      ? used
      : tab === "to-order"
        ? toOrder
        : tab === "goods"
          ? goods
          : list;
  const newOne = {
    label: `Yeni ${lower("product")}`,
    onClick: () => setAdding(true),
  };
  const receive = {
    label: "Mal kabul yap",
    onClick: () => navigation.navigate({ view: "goods" }),
  };
  const save = {
    label: "Sayımı kaydet",
    onClick: () => {
      if (Object.keys(counted).length === 0)
        toast.info("Önce saydığınız ürünlerin miktarını yazın.");
      else setSaving(true);
    },
  };
  const [all, usedCount, orderCount, goodsCount] = counts.data ?? [];
  const totalOf = (
    each: Page<unknown> | readonly unknown[] | undefined
  ): number | null =>
    each === undefined
      ? null
      : Array.isArray(each)
        ? each.length
        : (each as Page<unknown>).total;
  const nameCell = (id: string, name: string): ReactElement => (
    <Reference text={name} onOpen={open("product", id)} />
  );
  const EMPTY: Readonly<
    Record<
      ProductsTab,
      { title: string; description?: string; action?: typeof newOne }
    >
  > = {
    products: {
      title: `Henüz ${lower("product")} yok.`,
      description:
        "Sattığınız ve salonda kullandığınız ürünleri ekleyin; Excel listeniz varsa Ayarlar › İçe ve dışa aktarma'dan alın.",
      action: newOne,
    },
    used: {
      title: "Henüz sarf yok.",
      description:
        "Hizmet tamamlanınca reçetesindeki ürünler buraya kendiliğinden yazılır.",
    },
    "to-order": {
      title: "Sipariş edilecek ürün yok.",
      description: "Stoğu kritik seviyesinin altına inen ürünler burada durur.",
    },
    goods: {
      title: "Henüz mal kabul yok.",
      description: "Gelen ürünleri miktarı ve alış fiyatıyla yazın.",
      action: receive,
    },
    count: { title: `Sayılacak ${lower("product")} yok.`, action: newOne },
  };
  return (
    <>
      <LeaveQuestion isDirty={Object.keys(counted).length > 0} />
      <ListPage
        title="Ürün ve stok"
        primaryAction={
          tab === "count" ? save : tab === "products" ? newOne : receive
        }
        {...(tab === "products" || tab === "count"
          ? {
              actions: (
                <Select<string>
                  id="product-kind"
                  label="Kullanım"
                  options={[
                    { value: EVERY, label: "Bütün ürünler" },
                    { value: "sold", label: "Satılanlar" },
                    { value: "used", label: "Salonda kullanılanlar" },
                  ]}
                  value={kind}
                  onChange={setKind}
                />
              ),
            }
          : {})}
        tabs={{
          items: [
            {
              id: "products",
              label: term("product.plural"),
              count: totalOf(all),
            },
            ...(hasStock
              ? [
                  {
                    id: "used",
                    label: "Kabin sarfı",
                    count: totalOf(usedCount),
                  },
                  {
                    id: "to-order",
                    label: "Sipariş edilecekler",
                    count: totalOf(orderCount),
                  },
                  {
                    id: "goods",
                    label: "Mal kabul",
                    count: totalOf(goodsCount),
                  },
                  { id: "count", label: "Sayım" },
                ]
              : []),
          ],
          activeId: tab,
          onChange: (id) => {
            setSearch("");
            navigation.replace({ view: "products", tab: id as ProductsTab });
          },
        }}
        search={{
          value: SEARCHED.includes(tab) ? search : "",
          onChange: (text) => {
            setSearch(text);
            // The other lists are short: a search there looks among the products.
            if (!SEARCHED.includes(tab))
              navigation.replace({ view: "products", tab: "products" });
          },
          placeholder:
            tab === "used" ? "Ürün ya da kişi adı" : "Ad ya da barkod",
        }}
        footer={{
          count: countText(
            current.data,
            tab === "used"
              ? "sarf"
              : tab === "goods"
                ? "mal kabul"
                : lower("product")
          ),
        }}
        isLoading={current.isLoading && current.data === null}
        error={current.error}
        onRetry={current.reload}
        isEmpty={current.data?.rows.length === 0}
        isFiltered={
          SEARCHED.includes(tab) &&
          (search !== "" || (tab !== "used" && kind !== EVERY))
        }
        onClearFilter={() => {
          setSearch("");
          setKind(EVERY);
        }}
        empty={EMPTY[tab]}
        testId="products"
      >
        {tab === "used" ? (
          <DataTable<UsedRow>
            label="Kabin sarfı"
            rows={used.data?.rows ?? []}
            getRowKey={(row) => row.id}
            columns={[
              {
                key: "date",
                label: "Tarih",
                render: (row) => formatDay(row.date),
              },
              {
                key: "product",
                label: term("product"),
                isAlwaysVisible: true,
                render: (row) => nameCell(row.productId, row.product),
              },
              {
                key: "service",
                label: term("service"),
                render: (row) => row.service ?? "–",
              },
              {
                key: "client",
                label: term("client"),
                render: (row) => row.client ?? "–",
              },
              {
                key: "quantity",
                label: "Miktar",
                isNumeric: true,
                render: (row) => `${quantityText(row.quantity)} adet`,
              },
              {
                key: "amount",
                label: "Maliyet",
                isMoney: true,
                render: (row) => formatMoney(row.amount),
              },
            ]}
          />
        ) : tab === "to-order" ? (
          <DataTable<ToOrder>
            label="Sipariş edilecekler"
            rows={toOrder.data?.rows ?? []}
            getRowKey={(row) => row.id}
            onRowActivate={(row) =>
              navigation.navigate({ view: "product", id: row.id })
            }
            columns={[
              {
                key: "name",
                label: term("product"),
                isAlwaysVisible: true,
                render: (row) => row.name,
              },
              {
                key: "held",
                label: "Stokta",
                isNumeric: true,
                render: (row) => quantityText(row.onHand),
              },
              {
                key: "critical",
                label: "Kritik seviye",
                isNumeric: true,
                render: (row) => quantityText(row.critical),
              },
              {
                key: "missing",
                label: "En az alınacak",
                isNumeric: true,
                render: (row) => quantityText(row.missing),
              },
            ]}
          />
        ) : tab === "goods" ? (
          <DataTable<GoodsRow>
            label="Mal kabul"
            rows={goods.data?.rows ?? []}
            getRowKey={(row) => row.id}
            onRowActivate={(row) =>
              navigation.navigate({ view: "goods", id: row.id })
            }
            columns={[
              {
                key: "date",
                label: "Tarih",
                isAlwaysVisible: true,
                render: (row) => formatDay(row.date),
              },
              {
                key: "lines",
                label: term("product"),
                isNumeric: true,
                render: (row) => `${String(row.lines)} çeşit`,
              },
              { key: "note", label: "Not", render: (row) => row.note || "–" },
              {
                key: "state",
                label: "Durum",
                render: (row) =>
                  row.isBack ? (
                    <StatusBadge tone="neutral">Geri alındı</StatusBadge>
                  ) : (
                    <StatusBadge tone="success">Stoğa girdi</StatusBadge>
                  ),
              },
              {
                key: "value",
                label: "Alış tutarı (KDV dahil)",
                isMoney: true,
                render: (row) => formatMoney(row.value),
              },
            ]}
          />
        ) : tab === "count" ? (
          <DataTable<ProductRow>
            label="Sayım"
            rows={list.data?.rows ?? []}
            getRowKey={(row) => row.id}
            columns={[
              {
                key: "name",
                label: term("product"),
                isAlwaysVisible: true,
                render: (row) => row.name,
              },
              {
                key: "barcode",
                label: "Barkod",
                render: (row) => row.barcode ?? "–",
              },
              {
                key: "held",
                label: "Stokta",
                isNumeric: true,
                render: (row) => quantityText(row.on_hand ?? 0),
              },
              {
                key: "counted",
                label: "Sayılan",
                isAlwaysVisible: true,
                isNumeric: true,
                render: (row) => (
                  <ScaledInput
                    id={`count-${row.id}`}
                    aria-label={`${row.name}, sayılan`}
                    scaleDigits={4}
                    value={counted[row.id] ?? null}
                    onChange={(value) =>
                      setCounted((all) =>
                        value === null
                          ? omit(all, row.id)
                          : { ...all, [row.id]: value }
                      )
                    }
                  />
                ),
              },
              {
                key: "difference",
                label: "Fark",
                isNumeric: true,
                render: (row) => {
                  const value = counted[row.id];
                  return value === undefined
                    ? "–"
                    : quantityText(value - (row.on_hand ?? 0));
                },
              },
            ]}
          />
        ) : (
          <DataTable<ProductRow>
            label={term("product.plural")}
            rows={list.data?.rows ?? []}
            getRowKey={(row) => row.id}
            onRowActivate={(row) =>
              navigation.navigate({ view: "product", id: row.id })
            }
            columns={[
              {
                key: "name",
                label: "Ad",
                isAlwaysVisible: true,
                render: (row) => row.name,
              },
              {
                key: "brand",
                label: "Marka",
                render: (row) => row.brand ?? "–",
              },
              {
                key: "kind",
                label: "Kullanım",
                render: (row) =>
                  STOCK_KINDS.find(({ value }) => value === row.stock_kind)
                    ?.label ?? "–",
              },
              {
                key: "held",
                label: "Stokta",
                isNumeric: true,
                render: (row) => quantityText(row.on_hand ?? 0),
              },
              {
                key: "state",
                label: "Durum",
                render: (row) =>
                  !row.active ? (
                    <StatusBadge tone="neutral">Kullanılmıyor</StatusBadge>
                  ) : row.below_critical ? (
                    <StatusBadge tone="warning">Azaldı</StatusBadge>
                  ) : (
                    <StatusBadge tone="success">Kullanımda</StatusBadge>
                  ),
              },
              {
                key: "price",
                label: "Fiyat",
                isMoney: true,
                render: (row) =>
                  row.sale_price === null
                    ? ""
                    : formatMoney(Math.round(row.sale_price / 100)),
              },
            ]}
          />
        )}
      </ListPage>
      {isAdding && (
        <ProgramRecordDialog
          record="product"
          fields={hasStock ? [...CARD_FIELDS, "opening"] : CARD_FIELDS}
          title={newOne.label}
          onClose={() => setAdding(false)}
          onSaved={(row) =>
            navigation.navigate({ view: "product", id: String(row.id) })
          }
        />
      )}
      {isSaving && (
        <SaveCount
          counted={counted}
          onClose={() => setSaving(false)}
          onSaved={() => {
            setSaving(false);
            setCounted({});
            list.reload();
            counts.reload();
          }}
        />
      )}
    </>
  );
};

/** What the count will change, said before it is written. */
const SaveCount = ({
  counted,
  onClose,
  onSaved,
}: {
  readonly counted: Readonly<Record<string, number>>;
  readonly onClose: () => void;
  readonly onSaved: () => void;
}): ReactElement => {
  const { call } = useEngine();
  const save = useFormSave();
  const lines = Object.entries(counted);
  return (
    <WriteFormDialog
      isOpen
      onClose={onClose}
      title="Sayımı kaydet"
      description="Stoktan farklı sayılan ürünlerin stoğu sayılan miktara getirilir; saymadıklarınız değişmez."
      submitLabel="Sayımı kaydet"
      isSubmitting={save.isSaving}
      error={save.error}
      onSubmit={async () => {
        await save.run(async () => {
          const { differences } = await call<Counted>("stock.count", {
            lines: lines.map(([product, value]) => ({
              product,
              counted: value,
            })),
          });
          toast.success(
            differences.length === 0
              ? "Sayım kaydedildi; fark yok."
              : `Sayım kaydedildi; ${String(differences.length)} ürünün stoğu düzeltildi.`
          );
          onSaved();
        });
      }}
      size="compact"
      testId="count-dialog"
    >
      <TotalsList
        items={[{ term: "Sayılan ürün", description: String(lines.length) }]}
      />
    </WriteFormDialog>
  );
};

export { ProductsPage };
