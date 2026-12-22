import { formatDay } from "@handijitcom/app-kit";
import {
  DebtorsTable,
  formatBalance,
  ListPage,
  useNavigation,
} from "@handijitcom/app-kit/react";
import type { DebtorRow } from "@handijitcom/app-kit/react";
import { useEngine, useLoad } from "@handijitcom/app-kit/program-react";
import { DataTable, formatPhone, StatusBadge } from "@handijitcom/ui";
import type { ReactElement } from "react";
import { useState } from "react";

import { NewClientDialog } from "../dialogs/client";
import { countText, LIST_LIMIT } from "../kit";
import type { ClientRow, Page } from "../kit";
import type { ClientsTab, Route } from "../routes";

type Debtor = Omit<DebtorRow, "account"> & { readonly client: string };

/** Müşteriler: everyone who came, and those who owe. */
const ClientsPage = ({
  tab = "clients",
}: {
  readonly tab?: ClientsTab;
}): ReactElement => {
  const { call, term, lower } = useEngine();
  const navigation = useNavigation<Route>();
  const [search, setSearch] = useState("");
  const [isAdding, setAdding] = useState(false);
  const counts = useLoad(async () => {
    const [clients, debtors] = await Promise.all([
      call<Page<unknown>>("party.client:list", { limit: 1 }),
      call<Page<unknown>>("party.account.debtors", { limit: 1 }),
    ]);
    return { clients: clients.total, debtors: debtors.total };
  }, []);
  const query = {
    limit: LIST_LIMIT,
    ...(search === "" ? {} : { search }),
  };
  const clients = useLoad(
    () =>
      tab === "clients"
        ? call<Page<ClientRow>>("party.client:list", query)
        : Promise.resolve(null),
    [tab, search]
  );
  const debtors = useLoad(
    () =>
      tab === "debtors"
        ? call<Page<Debtor>>("party.account.debtors", query)
        : Promise.resolve(null),
    [tab, search]
  );
  const current = tab === "clients" ? clients : debtors;
  const newClient = {
    label: `Yeni ${lower("client")}`,
    onClick: () => setAdding(true),
  };
  return (
    <>
      <ListPage
        title={term("client.plural")}
        primaryAction={newClient}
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
        footer={{ count: countText(current.data, lower("client")) }}
        isLoading={current.isLoading && current.data === null}
        error={current.error}
        onRetry={current.reload}
        isEmpty={current.data?.rows.length === 0}
        isFiltered={search !== ""}
        onClearFilter={() => setSearch("")}
        empty={
          tab === "clients"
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
        {tab === "clients" ? (
          <DataTable<ClientRow>
            label={term("client.plural")}
            rows={clients.data?.rows ?? []}
            getRowKey={(row) => row.id}
            onRowActivate={(row) =>
              navigation.navigate({ view: "client", id: row.id })
            }
            columns={[
              {
                key: "name",
                label: "Ad",
                isAlwaysVisible: true,
                render: (row) => row.name,
              },
              {
                key: "phone",
                label: "Telefon",
                render: (row) =>
                  row.phone === null ? "–" : formatPhone(row.phone),
              },
              {
                key: "last",
                label: "Son ziyaret",
                render: (row) =>
                  row.last_visit === null ? "–" : formatDay(row.last_visit),
              },
              {
                key: "visits",
                label: "Ziyaret",
                isNumeric: true,
                render: (row) => row.visit_count ?? 0,
              },
              {
                key: "status",
                label: "Durum",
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
                key: "balance",
                label: "Hesap",
                isNumeric: true,
                render: (row) => formatBalance(row.balance ?? 0),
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
