import { formatDay } from "@handijitcom/app-kit";
import {
  DebtorsTable,
  formatBalance,
  ListPage,
  RulesPanel,
  useNavigation,
  useTabState,
} from "@handijitcom/app-kit/react";
import type { DebtorRow } from "@handijitcom/app-kit/react";
import {
  ListCount,
  useEngine,
  useLoad,
  useMoreList,
  useProgramRecordCells,
} from "@handijitcom/app-kit/program-react";
import { DataTable, formatPhone, StatusBadge } from "@handijitcom/ui";
import type { ReactElement, ReactNode } from "react";
import { useState } from "react";

import type { SalonModule } from "@handijitcom/engine-salon";
import { nameLink, moneyText } from "../cells";
import { NewClientDialog } from "../dialogs/client";
import { useSalon } from "../context";
import { searched } from "../kit";
import type { ClientRow, Page } from "../kit";
import { CardTemplateList, FormTemplateList, ValueList } from "../lists";
import type { ClientsTab, Route } from "../routes";
import { usePublishPlace } from "../rules/values";
import { whenText } from "../visit";

type Debtor = Omit<DebtorRow, "account"> & { readonly client: string };

/** Müşteriler › Kurallar: where the photos the clients allowed are shown. */
const ClientRules = (): ReactElement => {
  const place = usePublishPlace();
  return (
    <RulesPanel
      sections={[{ id: "photos", label: "Fotoğraf izni", ...place }]}
    />
  );
};

/** The page's small lists and its rules, each with its module. */
const PANELS: readonly {
  readonly id: ClientsTab;
  readonly module: SalonModule;
  /** Its own name, or the engine's word. */
  readonly label?: string;
  readonly term?: string;
  readonly content: ReactNode;
}[] = [
  {
    id: "cards",
    module: "cards",
    label: "Kartlar",
    content: <CardTemplateList />,
  },
  {
    id: "forms",
    module: "documents",
    label: "Formlar",
    content: <FormTemplateList />,
  },
  {
    id: "alert-kinds",
    module: "party",
    term: "alertKind.plural",
    content: <ValueList record="alert_kind" term="alertKind" />,
  },
  {
    id: "source-channels",
    module: "party",
    term: "sourceChannel.plural",
    content: <ValueList record="source_channel" term="sourceChannel" />,
  },
  {
    id: "photo-angles",
    module: "attachments",
    term: "photoAngle.plural",
    content: <ValueList record="photo_angle" term="photoAngle" />,
  },
  {
    id: "rules",
    module: "documents",
    label: "Kurallar",
    content: <ClientRules />,
  },
];

/** Müşteriler: everyone who came, and those who owe. */
const ClientsPage = ({
  tab = "clients",
}: {
  readonly tab?: ClientsTab;
}): ReactElement => {
  const { call, term, lower } = useEngine();
  const navigation = useNavigation<Route>();
  const { program } = useSalon();
  const panels = PANELS.filter(({ module }) => program.isModuleOn(module));
  const panel = panels.find(({ id }) => id === tab);
  const [search, setSearch] = useTabState("search", "");
  const [isAdding, setAdding] = useState(false);
  const counts = useLoad(async () => {
    const [clients, debtors] = await Promise.all([
      call<Page<unknown>>("party.client:list", { limit: 1 }),
      call<Page<unknown>>("party.account.debtors", { limit: 1 }),
    ]);
    return { clients: clients.total, debtors: debtors.total };
  }, []);
  const clients = useMoreList<ClientRow>(
    tab === "clients" ? "party.client:list" : null,
    searched(search)
  );
  const debtors = useMoreList<Debtor>(
    tab === "debtors" ? "party.account.debtors" : null,
    searched(search)
  );
  const current = tab === "debtors" ? debtors : clients;
  const cells = useProgramRecordCells<ClientRow>("client", {
    onChanged: clients.reload,
  });
  const openClient = ({ id }: ClientRow): void =>
    navigation.navigate({ view: "client", id });
  const newClient = {
    label: `Yeni ${lower("client")}`,
    onClick: () => setAdding(true),
  };
  return (
    <>
      <ListPage
        title={term("client.plural")}
        {...(panel === undefined
          ? { primaryAction: newClient }
          : { panel: panel.content })}
        tabs={{
          items: [
            {
              id: "clients",
              label: term("client.plural"),
              count: counts.data?.clients ?? null,
            },
            {
              id: "debtors",
              label: "Borçlular",
              count: counts.data?.debtors ?? null,
            },
            ...panels.map(({ id, label, term: word = "" }) => ({
              id,
              label: label ?? term(word),
            })),
          ],
          activeId: tab,
          onChange: (id) => {
            setSearch("");
            navigation.replace({ view: "clients", tab: id as ClientsTab });
          },
        }}
        search={{
          value: search,
          onChange: setSearch,
          placeholder: `Ad, telefon ya da ${lower("client")} no`,
        }}
        footer={{ count: <ListCount list={current} /> }}
        isLoading={current.isLoading && current.data === null}
        error={current.error}
        onRetry={current.reload}
        isEmpty={current.data?.rows.length === 0}
        isFiltered={search !== ""}
        onClearFilter={() => setSearch("")}
        empty={
          tab !== "debtors"
            ? {
                title: `Henüz ${lower("client")} yok.`,
                description:
                  "Tek tek ekleyin ya da Ayarlar › İçe ve dışa aktarma'dan Excel listenizi alın.",
                action: newClient,
              }
            : {
                title: `Borçlu ${lower("client")} yok.`,
                description: "Veresiye kalan fişler burada listelenir.",
              }
        }
        testId="clients"
      >
        {tab !== "debtors" ? (
          <DataTable<ClientRow>
            label={term("client.plural")}
            rows={clients.data?.rows ?? []}
            getRowKey={(row) => row.id}
            onRowActivate={openClient}
            columns={[
              {
                // A long text takes a second line: the amounts after it stay in sight at 1280 pixels.
                key: "name",
                isWrapped: true,
                label: "Ad",
                isAlwaysVisible: true,
                readOnly: "page",
                render: (row) => nameLink(row.name, () => openClient(row)),
              },
              {
                key: "work",
                isWrapped: true,
                label: "Son yapılan",
                readOnly: "computed",
                render: (row) => row.last_work,
              },
              {
                key: "total",
                label: "Son tutar",
                isMoney: true,
                readOnly: "computed",
                render: (row) => moneyText(row.last_total),
              },
              {
                key: "balance",
                label: "Hesap",
                isNumeric: true,
                readOnly: "computed",
                render: (row) =>
                  (row.balance ?? 0) === 0 ? (
                    ""
                  ) : (
                    <strong>{formatBalance(row.balance ?? 0)}</strong>
                  ),
              },
              {
                key: "status",
                label: "Durum",
                ...cells("client_status"),
                render: (row) =>
                  row.client_status === "blocked" ? (
                    <StatusBadge tone="danger">Randevu verilmez</StatusBadge>
                  ) : row.client_status === "passive" ? (
                    <StatusBadge tone="neutral">Pasif</StatusBadge>
                  ) : (
                    <StatusBadge tone="info">Etkin</StatusBadge>
                  ),
              },
              {
                key: "last",
                label: "Son ziyaret",
                readOnly: "computed",
                render: (row) =>
                  row.last_visit === null ? "" : formatDay(row.last_visit),
              },
              {
                key: "next",
                label: "Sıradaki randevu",
                readOnly: "computed",
                render: (row) =>
                  row.next_visit === null ? "" : whenText(row.next_visit),
              },
              {
                key: "phone",
                label: "Telefon",
                ...cells("phone"),
                render: (row) =>
                  row.phone === null ? "" : formatPhone(row.phone),
              },
              {
                key: "visits",
                label: "Ziyaret",
                isNumeric: true,
                readOnly: "computed",
                render: (row) => row.visit_count ?? 0,
              },
            ]}
          />
        ) : (
          <DebtorsTable
            rows={(debtors.data?.rows ?? []).map((row) => ({
              ...row,
              account: row.client,
            }))}
            onOpen={(id) =>
              navigation.navigate({ view: "client", id, tab: "account" })
            }
          />
        )}
      </ListPage>
      {isAdding && <NewClientDialog onClose={() => setAdding(false)} />}
    </>
  );
};

export { ClientsPage };
