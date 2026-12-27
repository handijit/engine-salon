import { formatDay } from "@handijitcom/app-kit";
import {
  Comparison,
  ContentCard,
  TableCard,
  WriteButton,
} from "@handijitcom/app-kit/react";
import {
  ProgramRecordDialog,
  readAll,
  useEngine,
  useLoad,
} from "@handijitcom/app-kit/program-react";
import {
  ChipGroup,
  DataTable,
  toast,
  UISize,
  UIVariant,
} from "@handijitcom/ui";
import type { ReactElement } from "react";
import { useState } from "react";

import { closedColumns } from "./cells";
import { CardDialog } from "./dialogs/card";
import type { CardAsk } from "./dialogs/card";
import { press } from "./kit";

/** A written card as its reader sees it (`cards.recent`). */
type CardView = {
  readonly id: string;
  readonly version: number;
  readonly on: string;
  readonly template: string;
  readonly name: string;
  readonly region: string | null;
  readonly staff: string | null;
  readonly summary: string;
  readonly reason: string;
  readonly isOld: boolean;
  readonly materials: readonly { readonly text: string }[];
  readonly answers: readonly {
    readonly label: string;
    readonly value: string;
  }[];
};
type CardKind = { readonly id: string; readonly name: string };

/** How many cards stand side by side. */
const SIDES = 3;

/** The last cards side by side: what changed from one to the next is marked. */
const CardSides = ({
  cards,
}: {
  readonly cards: readonly CardView[];
}): ReactElement => {
  const sides = cards.slice(0, SIDES);
  const labels = [
    ...new Set(
      sides.flatMap(({ answers }) => answers.map(({ label }) => label))
    ),
  ];
  const hasMaterials = sides.some(({ materials }) => materials.length > 0);
  const hasSummaryOnly = sides.some(({ isOld }) => isOld);
  return (
    <Comparison
      label="Son kayıtlar yan yana"
      fields={[
        ...(hasMaterials ? [{ key: "malzeme", label: "Malzeme" }] : []),
        ...labels.map((label) => ({ key: `a:${label}`, label })),
        ...(hasSummaryOnly ? [{ key: "ozet", label: "Özet" }] : []),
      ]}
      sides={sides.map((card) => ({
        id: card.id,
        title: formatDay(card.on),
        ...(card.staff === null ? {} : { subtitle: card.staff }),
        values: {
          malzeme: card.materials.map(({ text }) => text).join(", ") || "–",
          ozet: card.isOld ? card.summary : "–",
          ...Object.fromEntries(
            labels.map((label) => [
              `a:${label}`,
              card.answers.find((answer) => answer.label === label)?.value ??
                "–",
            ])
          ),
        },
      }))}
    />
  );
};

/** Kartlar: a kind of card at a time, the last three side by side and every one under them. */
const ClientCards = ({ client }: { readonly client: string }): ReactElement => {
  const { call, print, term, lower } = useEngine();
  const [chosen, setChosen] = useState<string | null>(null);
  const [writing, setWriting] = useState<CardAsk | null>(null);
  const [isAddingOld, setAddingOld] = useState(false);
  const kinds = useLoad(
    () => readAll<CardKind>(call, "cards.template:list"),
    []
  );
  const cards = useLoad(
    () => call<readonly CardView[]>("cards.recent", { client, limit: 1000 }),
    [client]
  );
  const all = kinds.data ?? [];
  // Until the client's cards are read it is not known which kind is theirs.
  const template =
    chosen ??
    (cards.data === null
      ? null
      : (cards.data[0]?.template ?? all[0]?.id ?? null));
  const rows = (cards.data ?? []).filter((card) => card.template === template);
  const kind = all.find(({ id }) => id === template);
  return (
    <>
      {all.length > 1 && (
        <ContentCard>
          <ChipGroup<string>
            label={term("card.plural")}
            options={all.map(({ id, name }) => ({
              value: id,
              label: name,
              count: (cards.data ?? []).filter((card) => card.template === id)
                .length,
            }))}
            value={template}
            onChange={(next) => {
              if (next !== null) setChosen(next);
            }}
          />
        </ContentCard>
      )}
      {rows.length > 1 && (
        <ContentCard title="Son kayıtlar yan yana">
          <CardSides cards={rows} />
        </ContentCard>
      )}
      <TableCard
        title={kind?.name ?? term("card.plural")}
        {...(template === null
          ? {}
          : {
              toolbar: (
                <>
                  <WriteButton
                    type="button"
                    variant={UIVariant.GHOST}
                    onClick={() => setAddingOld(true)}
                  >
                    Eski kaydı ekle
                  </WriteButton>
                  <WriteButton
                    type="button"
                    variant={UIVariant.SECONDARY}
                    onClick={() =>
                      setWriting({
                        client,
                        template,
                        attribute: null,
                        appointment: null,
                        staff: null,
                      })
                    }
                  >
                    Yenisini yaz
                  </WriteButton>
                </>
              ),
            })}
      >
        <DataTable<CardView>
          label={kind?.name ?? term("card.plural")}
          rows={rows}
          getRowKey={(row) => row.id}
          isLoading={[cards, kinds].some(
            ({ data, isLoading }) => isLoading && data === null
          )}
          error={cards.error ?? kinds.error}
          emptyMessage={
            all.length === 0
              ? `Önce ${term("client.plural")} › Kartlar'dan bir ${lower("card")} hazırlayın.`
              : "Henüz yazılmadı."
          }
          onRowActivate={(row) => {
            if (row.isOld)
              toast.info("Eski kayıt yalnız özetiyle durur; yenisini yazın.");
            else setWriting({ card: row.id });
          }}
          columns={closedColumns<CardView>("page", [
            {
              key: "on",
              label: "Tarih",
              isAlwaysVisible: true,
              render: (row) => formatDay(row.on),
            },
            {
              key: "region",
              label: term("attribute"),
              render: (row) => row.region ?? "–",
            },
            {
              key: "staff",
              label: term("staff"),
              render: (row) => row.staff ?? "–",
            },
            {
              key: "summary",
              label: "Özet",
              render: (row) =>
                row.reason === ""
                  ? row.summary
                  : `${row.summary} (değişti: ${row.reason})`,
            },
            {
              key: "actions",
              srLabel: "İşlemler",
              isPrintHidden: true,
              render: (row) => (
                <WriteButton
                  isWrite={false}
                  type="button"
                  variant={UIVariant.SECONDARY}
                  size={UISize.XSMALL}
                  onClick={(event) => {
                    event.stopPropagation();
                    return print({ output: "color-card", record: row.id });
                  }}
                >
                  Yazdır
                </WriteButton>
              ),
            },
          ])}
        />
      </TableCard>
      {writing !== null && (
        <CardDialog
          ask={writing}
          onClose={() => setWriting(null)}
          onSaved={() => {
            setWriting(null);
            cards.reload();
          }}
        />
      )}
      {isAddingOld && template !== null && (
        <ProgramRecordDialog
          record="card"
          fields={["card_on", "staff", "summary"]}
          initial={{ client, template }}
          title={`Eski kayıt · ${kind?.name ?? ""}`}
          onClose={() => setAddingOld(false)}
          onSaved={() => {
            setAddingOld(false);
            cards.reload();
          }}
        />
      )}
    </>
  );
};

type AskedCard = {
  readonly template: string;
  readonly name: string;
  readonly attribute: string | null;
  readonly region: string | null;
  readonly isRequired: boolean;
  readonly card: string | null;
};

/** A visit's cards: each written with one press from the last one, or opened to change it. */
const VisitCards = ({
  appointment,
  client,
  staff,
  round,
  onChanged,
}: {
  readonly appointment: string;
  readonly client: string;
  /** Who does the service: the card is theirs. */
  readonly staff: string | null;
  readonly round: number;
  readonly onChanged: () => void;
}): ReactElement | null => {
  const { call, term } = useEngine();
  const [writing, setWriting] = useState<CardAsk | null>(null);
  const load = useLoad(async () => {
    const asked = await call<readonly AskedCard[]>("cards.ofAppointment", {
      appointment,
    });
    return Promise.all(
      asked.map(async (card) => ({
        ...card,
        recent: await call<readonly CardView[]>("cards.recent", {
          client,
          template: card.template,
          attribute: card.attribute,
          limit: SIDES,
        }),
      }))
    );
  }, [appointment, client, round]);
  const cards = load.data ?? [];
  if (cards.length === 0) return null;
  const inputOf = (card: AskedCard) => ({
    client,
    template: card.template,
    attribute: card.attribute,
    appointment,
    staff,
  });
  return (
    <>
      {cards.map((card) => (
        <ContentCard
          key={`${card.template}/${card.attribute ?? ""}`}
          title={
            card.region === null ? card.name : `${card.name} · ${card.region}`
          }
          actions={
            card.card !== null ? (
              <WriteButton
                type="button"
                variant={UIVariant.SECONDARY}
                size={UISize.SMALL}
                onClick={() => setWriting({ card: card.card as string })}
              >
                Düzelt
              </WriteButton>
            ) : (
              <>
                {card.recent.some(({ isOld }) => !isOld) && (
                  <WriteButton
                    type="button"
                    variant={UIVariant.SECONDARY}
                    size={UISize.SMALL}
                    reads={[load]}
                    onClick={() =>
                      press(async () => {
                        await call("cards.card.copyLast", inputOf(card));
                        toast.success("Son kaydın aynısı yazıldı.");
                        onChanged();
                      })
                    }
                  >
                    Aynısını kullan
                  </WriteButton>
                )}
                <WriteButton
                  type="button"
                  variant={UIVariant.SECONDARY}
                  size={UISize.SMALL}
                  reads={[load]}
                  onClick={() => setWriting(inputOf(card))}
                >
                  Yaz
                </WriteButton>
              </>
            )
          }
        >
          {card.recent.length === 0 ? (
            <p className="salon-note">
              {`Bu ${term("client").toLocaleLowerCase("tr-TR")} için daha önce yazılmadı.`}
            </p>
          ) : (
            <CardSides cards={card.recent} />
          )}
        </ContentCard>
      ))}
      {writing !== null && (
        <CardDialog
          ask={writing}
          onClose={() => setWriting(null)}
          onSaved={() => {
            setWriting(null);
            onChanged();
          }}
        />
      )}
    </>
  );
};

export { ClientCards, VisitCards };
