import { formatDay, todayIso } from "@handijitcom/app-kit";
import {
  LeaveQuestion,
  ContentCard,
  Page as Screen,
  RecordPage,
  Reference,
  TableCard,
  useNavigation,
  WriteButton,
} from "@handijitcom/app-kit/react";
import {
  useEngine,
  useFormSave,
  useLoad,
} from "@handijitcom/app-kit/program-react";
import {
  Alert,
  Button,
  Combobox,
  ConfirmDialog,
  DataTable,
  DateField,
  Field,
  FormGrid,
  FormGridItem,
  formatMoney,
  Input,
  MoneyInput,
  ScaledInput,
  toast,
  UISize,
  UIVariant,
} from "@handijitcom/ui";
import type { ReactElement } from "react";
import { useEffect, useState } from "react";

import { act, useOpen } from "../kit";
import type { Page } from "../kit";
import type { ProductRow } from "../product";
import { QTY, quantityText } from "../receipt";
import type { Route } from "../routes";

type GoodsLine = {
  readonly product: string;
  readonly name: string;
  readonly quantity: number;
  /** price4, with its VAT. */
  readonly unitPrice: number;
};
type Goods = {
  readonly id: string;
  readonly date: string;
  readonly note: string;
  readonly isBack: boolean;
  readonly lines: readonly GoodsLine[];
};
type NewLine = {
  readonly product: string;
  readonly name: string;
  readonly quantity: number | null;
  /** Kuruş with VAT, as the supplier's receipt says it. */
  readonly price: number | null;
};

/** price4 of a kuruş. */
const PRICE = 100;

/** Mal kabul: the goods of a delivery, written or looked at. */
const GoodsPage = ({ id }: { readonly id?: string }): ReactElement =>
  id === undefined ? <ReceiveGoods /> : <GoodsDetail key={id} id={id} />;

const GoodsDetail = ({ id }: { readonly id: string }): ReactElement => {
  const { call, term } = useEngine();
  const navigation = useNavigation<Route>();
  const open = useOpen();
  const [isReversing, setReversing] = useState(false);
  const load = useLoad(
    () => call<Goods>("stock.receive.detail", { goods: id }),
    [id]
  );
  const goods = load.data;
  return (
    <>
      <RecordPage
        title={
          goods === null ? "Mal kabul" : `Mal kabul ${formatDay(goods.date)}`
        }
        {...(goods === null
          ? {}
          : {
              status: goods.isBack
                ? ({ label: "Geri alındı", tone: "neutral" } as const)
                : ({ label: "Stoğa girdi", tone: "success" } as const),
              ...(goods.note === "" ? {} : { meta: goods.note }),
            })}
        back={{
          label: "Mal kabul",
          onClick: () =>
            navigation.navigate({ view: "products", tab: "goods" }),
        }}
        actions={
          goods === null || goods.isBack
            ? []
            : [
                {
                  id: "reverse",
                  label: "Mal kabulü geri al",
                  isDanger: true,
                  onSelect: () => setReversing(true),
                },
              ]
        }
        isLoading={load.isLoading && goods === null}
        error={load.error}
        onRetry={load.reload}
        testId="goods"
        tabs={[
          {
            id: "goods",
            label: "Mal kabul",
            frame: "cards",
            content: (
              <TableCard title="Gelen ürünler">
                <DataTable<GoodsLine>
                  label="Gelen ürünler"
                  rows={[...(goods?.lines ?? [])]}
                  getRowKey={(line) => line.product}
                  columns={[
                    {
                      key: "name",
                      label: term("product"),
                      isAlwaysVisible: true,
                      render: (line) => (
                        <Reference
                          text={line.name}
                          onOpen={open("product", line.product)}
                        />
                      ),
                    },
                    {
                      key: "quantity",
                      label: "Adet",
                      isNumeric: true,
                      render: (line) => quantityText(line.quantity),
                    },
                    {
                      key: "price",
                      label: "Alış fiyatı (KDV dahil)",
                      isMoney: true,
                      render: (line) =>
                        line.unitPrice === 0
                          ? "–"
                          : formatMoney(Math.round(line.unitPrice / PRICE)),
                    },
                  ]}
                />
              </TableCard>
            ),
          },
        ]}
      />
      {isReversing && (
        <ConfirmDialog
          isOpen
          variant="destructive"
          title="Mal kabul geri alınsın mı?"
          description="Gelen ürünler stoktan düşülür; kaydı listede durur."
          confirmLabel="Geri al"
          onClose={() => setReversing(false)}
          onConfirm={async () => {
            if (await act(() => call("stock.receive.reverse", { goods: id }))) {
              toast.success("Mal kabul geri alındı.");
              setReversing(false);
              load.reload();
            }
          }}
        />
      )}
    </>
  );
};

/** Mal kabul yap: what came, how many and for how much, with the supplier's own prices. */
const ReceiveGoods = (): ReactElement => {
  const { call, term, lower } = useEngine();
  const navigation = useNavigation<Route>();
  const [search, setSearch] = useState("");
  const [date, setDate] = useState(todayIso());
  const [note, setNote] = useState("");
  const [lines, setLines] = useState<readonly NewLine[]>([]);
  const save = useFormSave(["date"]);
  const found = useLoad(
    () =>
      call<Page<ProductRow & { readonly purchase_price: number | null }>>(
        "catalog.product:list",
        {
          filters: { active: true },
          limit: 20,
          ...(search === "" ? {} : { search }),
        }
      ),
    [search]
  );
  /** Written: its page opens once the draft here is let go, so that nothing is asked. */
  const [written, setWritten] = useState<string | null>(null);
  useEffect(() => {
    if (written !== null) navigation.navigate({ view: "goods", id: written });
  }, [written, navigation]);
  const back = (): void =>
    navigation.navigate({ view: "products", tab: "goods" });
  const change = (product: string, patch: Partial<NewLine>): void =>
    setLines((all) =>
      all.map((line) =>
        line.product === product ? { ...line, ...patch } : line
      )
    );
  const add = (id: string | null): void => {
    const row = found.data?.rows.find((each) => each.id === id);
    if (row === undefined) return;
    setSearch("");
    const known = lines.find(({ product }) => product === row.id);
    // The same barcode read again is one more of it.
    if (known === undefined)
      setLines([
        ...lines,
        {
          product: row.id,
          name: row.name,
          quantity: QTY,
          price:
            row.purchase_price === null
              ? null
              : Math.round(row.purchase_price / PRICE),
        },
      ]);
    else change(row.id, { quantity: (known.quantity ?? 0) + QTY });
  };
  const total = lines.reduce(
    (sum, { quantity, price }) =>
      sum + Math.round(((quantity ?? 0) * (price ?? 0)) / QTY),
    0
  );
  return (
    <Screen
      title="Mal kabul yap"
      actions={
        <span className="salon-actions">
          <Button type="button" variant={UIVariant.SECONDARY} onClick={back}>
            Vazgeç
          </Button>
          <WriteButton
            type="button"
            variant={UIVariant.PRIMARY}
            isLoading={save.isSaving}
            onClick={() => {
              if (lines.length === 0) {
                toast.info(`Önce gelen ${lower("product.acc")} ekleyin.`);
                return;
              }
              void save
                .run(async () => {
                  const { id } = await call<{ id: string }>("stock.receive", {
                    date,
                    note,
                    lines: lines.map(({ product, quantity, price }) => ({
                      product,
                      quantity: quantity ?? 0,
                      unitPrice: price === null ? null : price * PRICE,
                    })),
                  });
                  toast.success("Ürünler stoğa girdi.");
                  setWritten(id);
                })
                .catch(() => undefined);
            }}
          >
            Stoğa al
          </WriteButton>
        </span>
      }
      layout="scroll"
      testId="receive-goods"
    >
      <LeaveQuestion
        isDirty={written === null && (lines.length > 0 || note !== "")}
      />
      {save.error !== null && <Alert tone="danger">{save.error}</Alert>}
      <ContentCard title="Bilgiler">
        <FormGrid>
          <FormGridItem span={4}>
            <Field label="Tarih" isRequired error={save.fieldError("date")}>
              {(props) => (
                <DateField
                  {...props}
                  max={todayIso()}
                  value={date}
                  onChange={(event) => setDate(event.target.value)}
                />
              )}
            </Field>
          </FormGridItem>
          <FormGridItem span={6}>
            <Field label="Not" hint="Kimden geldiği, irsaliye no">
              {(props) => (
                <Input
                  {...props}
                  value={note}
                  onChange={(event) => setNote(event.target.value)}
                />
              )}
            </Field>
          </FormGridItem>
        </FormGrid>
      </ContentCard>
      <TableCard
        title="Gelen ürünler"
        toolbar={
          <div className="salon-add-line">
            <Combobox<string>
              label={`${term("product")} ekle`}
              options={(found.data?.rows ?? []).map((row) => ({
                value: row.id,
                label: row.name,
              }))}
              value={null}
              onChange={add}
              onSearch={setSearch}
              isLoading={found.isLoading}
              isClearable={false}
              labels={{
                placeholder: `${term("product")} ekle`,
                searchPlaceholder: "Ad ya da barkod",
                emptyMessage: "Bulunamadı.",
              }}
              testId="add-goods"
            />
          </div>
        }
        footer={`Toplam (KDV dahil): ${formatMoney(total)}`}
      >
        <DataTable<NewLine>
          label="Gelen ürünler"
          rows={[...lines]}
          getRowKey={(line) => line.product}
          emptyMessage="Barkodu okutun ya da ürünün adını yazıp seçin."
          columns={[
            {
              key: "name",
              label: term("product"),
              isAlwaysVisible: true,
              render: (line) => line.name,
            },
            {
              key: "quantity",
              label: "Adet",
              isNumeric: true,
              isAlwaysVisible: true,
              render: (line) => (
                <ScaledInput
                  id={`quantity-${line.product}`}
                  aria-label={`${line.name}, adet`}
                  scaleDigits={4}
                  value={line.quantity}
                  onChange={(quantity) => change(line.product, { quantity })}
                />
              ),
            },
            {
              key: "price",
              label: "Alış fiyatı (KDV dahil)",
              isNumeric: true,
              isAlwaysVisible: true,
              render: (line) => (
                <MoneyInput
                  id={`price-${line.product}`}
                  aria-label={`${line.name}, alış fiyatı`}
                  minorDigits={2}
                  currency="TL"
                  value={line.price}
                  onChange={(price) => change(line.product, { price })}
                />
              ),
            },
            {
              key: "actions",
              srLabel: "İşlemler",
              render: (line) => (
                <Button
                  type="button"
                  variant={UIVariant.GHOST}
                  size={UISize.XSMALL}
                  onClick={() =>
                    setLines(
                      lines.filter(({ product }) => product !== line.product)
                    )
                  }
                >
                  Çıkar
                </Button>
              ),
            },
          ]}
        />
      </TableCard>
    </Screen>
  );
};

export { GoodsPage };
