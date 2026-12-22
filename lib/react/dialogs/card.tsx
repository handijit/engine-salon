import {
  sayError,
  useEngine,
  useLoad,
} from "@handijitcom/app-kit/program-react";
import type {
  Answer,
  Field as FormField,
} from "@handijitcom/domain-dynamic-form";
import { FormFillDialog } from "@handijitcom/domain-dynamic-form/react";
import {
  Button,
  Combobox,
  Field,
  Input,
  ScaledInput,
  toast,
  UISize,
  UIVariant,
} from "@handijitcom/ui";
import type { ReactElement } from "react";
import { useEffect, useState } from "react";

import { LIST_LIMIT } from "../kit";
import type { Page } from "../kit";

/** Which card is written: a new one of a client's service, or one that is changed. */
type CardAsk =
  | {
      readonly client: string;
      readonly template: string;
      readonly attribute: string | null;
      readonly appointment: string | null;
      readonly staff: string | null;
    }
  | { readonly card: string };

type Material = { readonly product: string; readonly qty: number | null };
type Template = {
  readonly id: string;
  readonly name: string;
  readonly has_materials: boolean;
  readonly reason_on_change: boolean;
};
/** `cards.card.start`. */
type Opened = {
  readonly template: Template;
  readonly fields: readonly FormField[];
  readonly answers: Readonly<Record<string, unknown>>;
  readonly materials: readonly {
    readonly product: string;
    readonly qty: number;
  }[];
  readonly last?: string | null;
  readonly card?: {
    readonly id: string;
    readonly client_id: string;
    readonly template_id: string;
    readonly appointment_id: string | null;
    readonly staff_id: string | null;
    readonly attribute: string | null;
  };
};
type ProductChoice = { readonly id: string; readonly name: string };

/** The kept answers as the form reads them. */
const asAnswers = (
  fields: readonly FormField[],
  answers: Readonly<Record<string, unknown>>
): Record<string, Answer> =>
  Object.fromEntries(
    fields.flatMap(({ code, kind }) =>
      Object.hasOwn(answers, code)
        ? [
            [
              code,
              {
                fieldCode: code,
                kind,
                value: answers[code],
                normal: null,
                note: "",
              } as Answer,
            ],
          ]
        : []
    )
  );

/** The materials of a card: a product and how much of it, a line each. */
const Materials = ({
  value,
  onChange,
}: {
  readonly value: readonly Material[];
  readonly onChange: (materials: readonly Material[]) => void;
}): ReactElement => {
  const { call } = useEngine();
  const [search, setSearch] = useState("");
  const products = useLoad(
    () =>
      call<Page<ProductChoice>>("catalog.product:list", {
        filters: { active: true },
        limit: LIST_LIMIT,
      }),
    []
  );
  const rows = products.data?.rows ?? [];
  const nameOf = (id: string): string =>
    rows.find((row) => row.id === id)?.name ?? "";
  const words = search.trim().toLocaleLowerCase("tr-TR");
  return (
    <Field label="Malzeme" hint="Yazılan miktar stoktan düşer.">
      {({ id, ...aria }) => (
        <>
          <Combobox<string>
            {...aria}
            id={id}
            label="Malzeme"
            options={rows
              .filter(
                (row) =>
                  !value.some(({ product }) => product === row.id) &&
                  row.name.toLocaleLowerCase("tr-TR").includes(words)
              )
              .map((row) => ({ value: row.id, label: row.name }))}
            value={null}
            onChange={(product) => {
              if (product === null) return;
              setSearch("");
              onChange([...value, { product, qty: null }]);
            }}
            onSearch={setSearch}
            isClearable={false}
            labels={{
              placeholder: "Malzeme ekle",
              searchPlaceholder: "Ad",
              emptyMessage: "Bulunamadı.",
            }}
          />
          {value.length > 0 && (
            <ul className="salon-picked">
              {value.map(({ product, qty }) => (
                <li key={product}>
                  <span>{nameOf(product)}</span>
                  <ScaledInput
                    aria-label={`${nameOf(product)} miktarı`}
                    scaleDigits={4}
                    value={qty}
                    onChange={(next) =>
                      onChange(
                        value.map((each) =>
                          each.product === product
                            ? { product, qty: next }
                            : each
                        )
                      )
                    }
                  />
                  <Button
                    type="button"
                    variant={UIVariant.GHOST}
                    size={UISize.XSMALL}
                    onClick={() =>
                      onChange(value.filter((each) => each.product !== product))
                    }
                  >
                    Çıkar
                  </Button>
                </li>
              ))}
            </ul>
          )}
        </>
      )}
    </Field>
  );
};

/** A card being written: it opens with the last one's answers and materials. */
const CardForm = ({
  ask,
  opened: { template, fields, answers, materials: before, last, card },
  onClose,
  onSaved,
}: {
  readonly ask: CardAsk;
  readonly opened: Opened;
  readonly onClose: () => void;
  readonly onSaved: () => void;
}): ReactElement => {
  const { call } = useEngine();
  const [materials, setMaterials] = useState<readonly Material[]>(before);
  const [reason, setReason] = useState("");
  return (
    <FormFillDialog
      title={template.name}
      fields={fields}
      answers={asAnswers(fields, answers)}
      onClose={onClose}
      onSave={async (values) => {
        await call("cards.card.write", {
          ...("card" in ask
            ? {
                card: ask.card,
                client: card?.client_id,
                template: card?.template_id,
                appointment: card?.appointment_id,
                attribute: card?.attribute,
                staff: card?.staff_id,
              }
            : ask),
          answers: values,
          materials: materials.map(({ product, qty }) => ({
            product,
            qty: qty ?? 0,
          })),
          reason,
        });
        toast.success(`${template.name} kaydedildi.`);
        onSaved();
      }}
      sayError={sayError}
      testId="card-dialog"
    >
      {() => (
        <>
          {template.has_materials && (
            <Materials value={materials} onChange={setMaterials} />
          )}
          {template.reason_on_change && last != null && (
            <Field
              label="Değişiklik nedeni"
              hint="Son ayardan farklıysa yazın."
            >
              {(props) => (
                <Input
                  {...props}
                  value={reason}
                  onChange={(event) => setReason(event.target.value)}
                />
              )}
            </Field>
          )}
        </>
      )}
    </FormFillDialog>
  );
};

/** Renk kartı, seans notu, lazer ayarı…: what was done, in the fields the salon chose. */
const CardDialog = (props: {
  readonly ask: CardAsk;
  readonly onClose: () => void;
  readonly onSaved: () => void;
}): ReactElement | null => {
  const { call } = useEngine();
  const { ask, onClose } = props;
  const opened = useLoad(
    () =>
      call<Opened>(
        "cards.card.start",
        "card" in ask
          ? { card: ask.card }
          : {
              client: ask.client,
              template: ask.template,
              attribute: ask.attribute,
            }
      ),
    []
  );
  useEffect(() => {
    if (opened.error === null) return;
    toast.error(opened.error);
    onClose();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once per failure
  }, [opened.error]);
  return opened.data === null ? null : (
    <CardForm {...props} opened={opened.data} />
  );
};

export type { CardAsk };
export { CardDialog };
