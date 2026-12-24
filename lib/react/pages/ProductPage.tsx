import {
  ProgramRecordDialog,
  useEngine,
  useLoad,
  usePrintouts,
} from "@handijitcom/app-kit/program-react";
import { useNavigation } from "@handijitcom/app-kit/react";
import type { StockItemView } from "@handijitcom/domain-stock";
import { StockItemPage } from "@handijitcom/domain-stock/react";
import type { StockItemApi } from "@handijitcom/domain-stock/react";
import { STOCK_KINDS } from "@handijitcom/engine-salon";
import { FormGridItem, ReadOnlyValue } from "@handijitcom/ui";
import type { ReactElement } from "react";
import { useMemo, useState } from "react";

import { useCardHints } from "../kit";
import { CARD_FIELDS, MORE_FIELDS, USE_FIELDS } from "../product";
import type { ProductRow } from "../product";
import type { Route } from "../routes";

/** What wrote a movement of the stock. */
type Source = {
  readonly label: string;
  readonly type: string;
  readonly id: string;
};

const GOODS = "salon.goods";

/** Ürün: domain-stock's page of a product, with the salon's own card. */
const ProductPage = ({ id }: { readonly id: string }): ReactElement => {
  const { call } = useEngine();
  const hints = useCardHints();
  const { show } = usePrintouts();
  const navigation = useNavigation<Route>();
  const [revision, setRevision] = useState(0);
  const [dialog, setDialog] = useState<"card" | "use" | null>(null);
  const card = useLoad(
    () => call<ProductRow>("catalog.product:get", id),
    [id, revision]
  );
  const api = useMemo(
    (): StockItemApi<Source> => ({
      view: (input) => call("stock.item.view", input),
      movements: (query) => call("stock.item.movements", query),
      enter: (input) => call("stock.item.enter", input),
      settings: (input) => call("stock.item.settings", input),
      itemLabel: (input) => call("stock.item.itemLabel", input),
      shelfLabel: (input) => call("stock.item.shelfLabel", input),
    }),
    [call]
  );
  const product = card.data;
  return (
    <>
      <StockItemPage<Source, StockItemView>
        product={id as never}
        api={api}
        back={{
          label: "Ürün ve stok",
          onClick: () => navigation.navigate({ view: "products" }),
        }}
        revision={revision}
        summary={() =>
          product === null ? null : (
            <FormGridItem span={4}>
              <ReadOnlyValue
                label="Kullanım"
                value={
                  STOCK_KINDS.find(({ value }) => value === product.stock_kind)
                    ?.label ?? null
                }
              />
            </FormGridItem>
          )
        }
        actions={() => [
          {
            id: "use",
            label: "Kullanım ve öneri",
            onSelect: () => setDialog("use"),
          },
        ]}
        onEdit={() => setDialog("card")}
        onShowLabel={show}
        onOpenDocument={(source) => {
          if (source.type === GOODS)
            navigation.navigate({ view: "goods", id: source.id });
        }}
        testId="product"
      />
      {product !== null && dialog !== null && (
        <ProgramRecordDialog
          record="product"
          row={product}
          fields={dialog === "card" ? CARD_FIELDS : USE_FIELDS}
          more={MORE_FIELDS}
          hints={hints}
          title={product.name}
          onClose={() => setDialog(null)}
          onSaved={() => {
            setDialog(null);
            setRevision((value) => value + 1);
          }}
        />
      )}
    </>
  );
};

export { ProductPage };
