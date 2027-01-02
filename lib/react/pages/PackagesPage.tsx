import { formatDay } from "@handijitcom/app-kit";
import {
  ListPage,
  Reference,
  RulesPanel,
  useNavigation,
  useTabState,
  WriteButton,
} from "@handijitcom/app-kit/react";
import {
  ListCount,
  ProgramRecordDialog,
  useEngine,
  useLoad,
  useMoreList,
  useProgramRecordCells,
} from "@handijitcom/app-kit/program-react";
import { EVENT_STATUSES } from "@handijitcom/engine-salon";
import {
  DataTable,
  StatusBadge,
  UISize,
  UIVariant,
  formatPhone,
} from "@handijitcom/ui";
import type { DataTableColumn, StatusTone } from "@handijitcom/ui";
import type { ReactElement, ReactNode } from "react";
import { useState } from "react";

import { closedColumns, nameLink, moneyText, owedText } from "../cells";
import { CollectFor } from "../dialogs/collect";
import { Message } from "../dialogs/message";
import type { MessageTo } from "../dialogs/message";
import { searched, useOpen } from "../kit";
import type { Page } from "../kit";
import { INSTALLMENT_BADGES, isUsable, packageBadge } from "../package";
import type { DueInstallment, PackageRow } from "../package";
import type { PackagesTab, Route } from "../routes";
import { PackageTemplateList, ValueList } from "../lists";
import { EventSteps, PACKAGES, useNumberSettings } from "../rules/values";
import { useSalon } from "../context";

type EventRow = {
  readonly id: string;
  readonly event_on: string;
  readonly client: string;
  readonly client_name: string;
  readonly next_step: string | null;
  readonly next_step_on: string | null;
  readonly amount: number | null;
  readonly paid: number;
  readonly remaining: number;
  readonly venue: string | null;
  readonly phone: string | null;
  readonly status: string;
};

const STATUSES: Readonly<
  Record<"packages" | "frozen" | "finished", readonly string[]>
> = {
  packages: ["active", "ending", "expired"],
  frozen: ["frozen"],
  finished: ["finished", "refunded", "cancelled"],
};
const EVENT_TONES: Readonly<Record<string, StatusTone>> = {
  open: "info",
  done: "success",
  cancelled: "neutral",
};
const eventBadge = (status: string): { label: string; tone: StatusTone } => ({
  label: EVENT_STATUSES.find(({ value }) => value === status)?.label ?? "",
  tone: EVENT_TONES[status] ?? "neutral",
});

/** What "Kalan seans" says about a package. */
const sessionsLeft = (
  row: PackageRow & { readonly phone?: string | null },
  phone: string | null
): MessageTo => ({
  name: row.client_name,
  phone,
  asks: [
    {
      kind: "sessionsLeft",
      values: {
        paket: row.name,
        kalan: String(row.sessions),
        tarih: row.expires_on === null ? "süresiz" : formatDay(row.expires_on),
      },
    },
  ],
});

/** The columns of a list of packages; a client's own leave their name out. */
const usePackageColumns = (
  isOfClient = false
): DataTableColumn<PackageRow>[] => {
  const { term } = useEngine();
  const navigation = useNavigation<Route>();
  const open = useOpen();
  // Its sessions and its last day are what was sold; the day is moved with a reason, on its page.
  const name: DataTableColumn<PackageRow> = {
    // A long text takes a second line: the amounts after it stay in sight at 1280 pixels.
    key: "name",
    isWrapped: true,
    label: term("package"),
    isAlwaysVisible: true,
    readOnly: "page",
    render: (row) =>
      nameLink(row.name, () =>
        navigation.navigate({ view: "package", id: row.id })
      ),
  };
  return closedColumns<PackageRow>("final", [
    ...(isOfClient
      ? []
      : [
          {
            key: "client",
            isWrapped: true,
            label: term("client"),
            isAlwaysVisible: true,
            render: (row: PackageRow) => (
              <Reference
                text={row.client_name}
                onOpen={open("client", row.client)}
              />
            ),
          },
        ]),
    name,
    {
      key: "left",
      label: "Kalan seans",
      isNumeric: true,
      render: (row) =>
        row.total > 0
          ? `${String(row.sessions)} / ${String(row.total)}`
          : String(row.sessions),
    },
    {
      key: "amount",
      label: "Tutar",
      isMoney: true,
      render: (row) => moneyText(row.amount),
    },
    {
      key: "paid",
      label: "Ödenen",
      isMoney: true,
      render: (row) => moneyText(row.paid),
    },
    {
      key: "open",
      label: "Kalan borç",
      isMoney: true,
      render: (row) => owedText(row.open),
    },
    {
      key: "status",
      label: "Durum",
      render: (row) => {
        const { label, tone } = packageBadge(row.status);
        return <StatusBadge tone={tone}>{label}</StatusBadge>;
      },
    },
    {
      key: "sold",
      label: "Satış günü",
      render: (row) => formatDay(row.sold_on),
    },
    {
      key: "until",
      label: "Son kullanma",
      render: (row) =>
        row.expires_on === null ? "Süresiz" : formatDay(row.expires_on),
    },
    ...(isOfClient
      ? []
      : [
          {
            key: "phone",
            label: "Telefon",
            render: (row: PackageRow) =>
              row.phone === null ? "" : formatPhone(row.phone),
          },
        ]),
  ]);
};

/** Paketler › Kurallar: what the contract says, and what is done before an event. */
const PackageRules = (): ReactElement => {
  const { term } = useEngine();
  const { program } = useSalon();
  const contract = useNumberSettings(PACKAGES);
  return (
    <RulesPanel
      sections={[
        { id: "contract", label: "Sözleşme", ...contract },
        ...(program.isModuleOn("leads")
          ? [
              {
                id: "event-steps",
                label: `${term("eventFile")} adımları`,
                description: "Yeni dosya bu adımlarla açılır.",
                content: <EventSteps />,
              },
            ]
          : []),
      ]}
    />
  );
};

/** What the salon sells ready, the kinds of events and the rules. */
const PANELS: Readonly<Partial<Record<PackagesTab, ReactNode>>> = {
  templates: <PackageTemplateList />,
  "event-kinds": <ValueList record="event_kind" term="eventKind" />,
  rules: <PackageRules />,
};

/** The event files not done yet. */
const OPEN = { filters: { status: ["open"] } };

/** Paketler: those being used, the instalments to come, the frozen ones and the event files. */
const PackagesPage = ({
  tab = "packages",
}: {
  readonly tab?: PackagesTab;
}): ReactElement => {
  const { call, term, lower } = useEngine();
  const { program, revision } = useSalon();
  const navigation = useNavigation<Route>();
  const open = useOpen();
  const panel = PANELS[tab];
  const [search, setSearch] = useTabState("search", "");
  const [isAddingEvent, setAddingEvent] = useState(false);
  const [isAddingOld, setAddingOld] = useState(false);
  const [paying, setPaying] = useState<DueInstallment | null>(null);
  const [message, setMessage] = useState<MessageTo | null>(null);
  const packageColumns = usePackageColumns();
  const hasEvents = program.isModuleOn("leads");

  const packages = (status: readonly string[]): Promise<Page<unknown>> =>
    call("packages.package:list", { filters: { status }, limit: 1 });
  const counts = useLoad(
    () =>
      Promise.all([
        packages(STATUSES.packages),
        packages(STATUSES.frozen),
        packages(STATUSES.finished),
        call<Page<unknown>>("packages.installments.due", { limit: 1 }),
        hasEvents
          ? call<Page<unknown>>("leads.event:list", { ...OPEN, limit: 1 })
          : Promise.resolve(null),
      ]),
    [revision]
  );
  const status =
    tab === "packages" || tab === "frozen" || tab === "finished"
      ? STATUSES[tab]
      : null;
  const list = useMoreList<PackageRow>(
    status === null ? null : "packages.package:list",
    { filters: { status }, ...searched(search) },
    [revision]
  );
  const files = useMoreList<EventRow>(
    tab === "events" ? "leads.event:list" : null,
    { ...OPEN, ...searched(search) },
    [revision]
  );
  const eventCells = useProgramRecordCells<EventRow>("event_file", {
    onChanged: files.reload,
  });
  const due = useMoreList<DueInstallment>(
    tab === "installments" ? "packages.installments.due" : null,
    searched(search),
    [revision]
  );
  const current =
    tab === "events" ? files : tab === "installments" ? due : list;
  const sell = {
    label: `${term("package")} sat`,
    onClick: () => navigation.navigate({ view: "package-sell" }),
  };
  const newEvent = {
    label: `Yeni ${lower("eventFile")}`,
    onClick: () => setAddingEvent(true),
  };
  const write = async (row: PackageRow): Promise<void> => {
    const card = await call<{ phone: string | null }>(
      "party.client:get",
      row.client
    );
    setMessage(sessionsLeft(row, card.phone));
  };
  const [active, frozen, finished, dues, openEvents] = counts.data ?? [];
  const EMPTY: Readonly<
    Partial<Record<PackagesTab, { title: string; description?: string }>>
  > = {
    packages: {
      title: "Süren paket yok.",
      description:
        "Seans paketini Paket sat ile satın; hazır paketlerinizi Şablonlar sekmesinde tanımlarsınız.",
    },
    events: {
      title: `Süren ${lower("eventFile")} yok.`,
      description:
        "Günü, kişileri ve kaporasıyla bir dosya açın; hazırlıklar buradan izlenir.",
    },
    installments: {
      title: "Ödenmemiş taksit yok.",
      description: "Taksitli satılan paketlerin taksitleri burada sıralanır.",
    },
    frozen: { title: "Dondurulmuş paket yok." },
    finished: { title: "Biten paket yok." },
  };
  return (
    <>
      <ListPage
        title={term("package.plural")}
        {...(panel === undefined
          ? { primaryAction: tab === "events" ? newEvent : sell }
          : { panel })}
        tabs={{
          items: [
            {
              id: "packages",
              label: term("package.plural"),
              count: active?.total ?? null,
            },
            ...(hasEvents
              ? [
                  {
                    id: "events",
                    label: term("eventFile.plural"),
                    count: openEvents?.total ?? null,
                  },
                ]
              : []),
            {
              id: "installments",
              label: "Taksitler",
              count: dues?.total ?? null,
            },
            {
              id: "frozen",
              label: "Dondurulanlar",
              count: frozen?.total ?? null,
            },
            {
              id: "finished",
              label: "Bitenler",
              count: finished?.total ?? null,
            },
            { id: "templates", label: "Şablonlar" },
            ...(hasEvents
              ? [{ id: "event-kinds", label: term("eventKind.plural") }]
              : []),
            { id: "rules", label: "Kurallar" },
          ],
          activeId: tab,
          onChange: (id) => {
            setSearch("");
            navigation.replace({ view: "packages", tab: id as PackagesTab });
          },
        }}
        search={{
          value: search,
          onChange: setSearch,
          placeholder:
            tab === "events" || tab === "installments"
              ? "Ad"
              : "Ad ya da paket",
        }}
        moreActions={
          panel !== undefined
            ? []
            : [
                {
                  id: "old",
                  label: "Önceden satılmış paket ekle",
                  isWrite: true,
                  onSelect: () => setAddingOld(true),
                },
              ]
        }
        footer={{
          count: <ListCount list={current} />,
        }}
        isLoading={current.isLoading && current.data === null}
        error={current.error}
        onRetry={current.reload}
        isEmpty={current.data?.rows.length === 0}
        isFiltered={search !== ""}
        onClearFilter={() => setSearch("")}
        empty={{
          title: "",
          ...EMPTY[tab],
          ...(tab === "packages"
            ? { action: sell }
            : tab === "events"
              ? { action: newEvent }
              : {}),
        }}
        testId="packages"
      >
        {tab === "events" ? (
          <DataTable<EventRow>
            label={term("eventFile.plural")}
            rows={files.data?.rows ?? []}
            getRowKey={(row) => row.id}
            onRowActivate={(row) =>
              navigation.navigate({ view: "event-file", id: row.id })
            }
            columns={[
              {
                // A long text takes a second line: the amounts after it stay in sight at 1280 pixels.
                key: "client",
                isWrapped: true,
                label: term("client"),
                isAlwaysVisible: true,
                render: (row) => (
                  <Reference
                    text={row.client_name}
                    // The file's own name in the list; the client is a link on its page.
                    onOpen={() =>
                      navigation.navigate({ view: "event-file", id: row.id })
                    }
                  />
                ),
              },
              {
                key: "day",
                label: "Gün",
                isAlwaysVisible: true,
                ...eventCells("event_on"),
                render: (row) => formatDay(row.event_on),
              },
              {
                key: "next",
                isWrapped: true,
                label: "Sıradaki iş",
                readOnly: "computed",
                render: (row) =>
                  row.next_step === null
                    ? ""
                    : `${row.next_step}${row.next_step_on === null ? "" : ` · ${formatDay(row.next_step_on)}`}`,
              },
              {
                key: "amount",
                label: "Tutar",
                isMoney: true,
                readOnly: "computed",
                render: (row) => moneyText(row.amount),
              },
              {
                key: "paid",
                label: "Ödenen",
                isMoney: true,
                readOnly: "computed",
                render: (row) => moneyText(row.paid),
              },
              {
                key: "remaining",
                label: "Kalan",
                isMoney: true,
                readOnly: "computed",
                render: (row) => owedText(row.remaining),
              },
              {
                key: "status",
                label: "Durum",
                readOnly: "computed",
                render: (row) => {
                  const { label, tone } = eventBadge(row.status);
                  return <StatusBadge tone={tone}>{label}</StatusBadge>;
                },
              },
              {
                key: "venue",
                label: "Yer",
                readOnly: "computed",
                render: (row) => row.venue ?? "",
              },
              {
                key: "phone",
                label: "Telefon",
                readOnly: "computed",
                render: (row) =>
                  row.phone === null ? "" : formatPhone(row.phone),
              },
            ]}
          />
        ) : tab === "installments" ? (
          <DataTable<DueInstallment>
            label="Taksitler"
            rows={due.data?.rows ?? []}
            getRowKey={(row) => row.id}
            onRowActivate={(row) =>
              navigation.navigate({ view: "package", id: row.package })
            }
            columns={closedColumns<DueInstallment>("final", [
              {
                // A long text takes a second line: the amounts after it stay in sight at 1280 pixels.
                key: "client",
                isWrapped: true,
                label: term("client"),
                isAlwaysVisible: true,
                render: (row) => (
                  <Reference
                    text={row.clientName}
                    onOpen={open("client", row.client)}
                  />
                ),
              },
              {
                key: "package",
                isWrapped: true,
                label: term("package"),
                render: (row) =>
                  `${row.packageName} · ${String(row.seq)}. taksit`,
              },
              {
                key: "amount",
                label: "Taksit tutarı",
                isMoney: true,
                render: (row) => moneyText(row.amount),
              },
              {
                key: "paid",
                label: "Ödenen",
                isMoney: true,
                render: (row) => moneyText(row.amount - row.open),
              },
              {
                key: "open",
                label: "Kalan",
                isMoney: true,
                render: (row) => owedText(row.open),
              },
              {
                key: "due",
                label: "Ödeme tarihi",
                render: (row) => formatDay(row.dueOn),
              },
              {
                key: "status",
                label: "Durum",
                render: (row) => {
                  const { label, tone } = INSTALLMENT_BADGES[row.status];
                  return (
                    <StatusBadge tone={tone}>
                      {row.status === "late"
                        ? `${String(row.daysOverdue)} gün gecikti`
                        : label}
                    </StatusBadge>
                  );
                },
              },
              {
                key: "phone",
                label: "Telefon",
                render: (row) =>
                  row.phone === null ? "" : formatPhone(row.phone),
              },
              {
                key: "actions",
                srLabel: "İşlemler",
                isPrintHidden: true,
                render: (row) => (
                  <WriteButton
                    type="button"
                    variant={UIVariant.SECONDARY}
                    size={UISize.XSMALL}
                    onClick={(event) => {
                      event.stopPropagation();
                      setPaying(row);
                    }}
                  >
                    Tahsil et
                  </WriteButton>
                ),
              },
            ])}
          />
        ) : (
          <DataTable<PackageRow>
            label={term("package.plural")}
            rows={list.data?.rows ?? []}
            getRowKey={(row) => row.id}
            onRowActivate={(row) =>
              navigation.navigate({ view: "package", id: row.id })
            }
            columns={[
              ...packageColumns,
              ...(tab === "packages"
                ? [
                    {
                      key: "actions",
                      srLabel: "İşlemler",
                      isPrintHidden: true,
                      render: (row: PackageRow) =>
                        isUsable(row.status) ? (
                          <WriteButton
                            isWrite={false}
                            type="button"
                            variant={UIVariant.GHOST}
                            size={UISize.XSMALL}
                            onClick={(event) => {
                              event.stopPropagation();
                              return write(row);
                            }}
                          >
                            Mesaj yaz
                          </WriteButton>
                        ) : null,
                    },
                  ]
                : []),
            ]}
          />
        )}
      </ListPage>
      {isAddingEvent && (
        <EventDialog
          onClose={() => setAddingEvent(false)}
          onSaved={(id) => {
            setAddingEvent(false);
            navigation.navigate({ view: "event-file", id });
          }}
        />
      )}
      {isAddingOld && (
        <ProgramRecordDialog
          record="package"
          title="Önceden satılmış paket"
          onClose={() => setAddingOld(false)}
          onSaved={(row) => {
            setAddingOld(false);
            navigation.navigate({ view: "package", id: String(row.id) });
          }}
        />
      )}
      {paying !== null && (
        <CollectFor
          client={{ id: paying.client, name: paying.clientName }}
          suggested={paying.open}
          onClose={() => setPaying(null)}
          onCollected={() => {
            setPaying(null);
            due.reload();
            counts.reload();
          }}
        />
      )}
      {message !== null && (
        <Message to={message} onClose={() => setMessage(null)} />
      )}
    </>
  );
};

/** Yeni dosya: whose day, which day and what was agreed; the people are written on its page. */
const EventDialog = ({
  client,
  onClose,
  onSaved,
}: {
  readonly client?: string;
  readonly onClose: () => void;
  readonly onSaved: (id: string) => void;
}): ReactElement => {
  const { lower } = useEngine();
  return (
    <ProgramRecordDialog
      record="event_file"
      fields={[
        "client",
        "event_kind",
        "event_on",
        "event_time",
        "venue",
        "amount",
        "deposit",
      ]}
      title={`Yeni ${lower("eventFile")}`}
      {...(client === undefined ? {} : { initial: { client } })}
      onClose={onClose}
      onSaved={(row) => onSaved(String(row.id))}
    />
  );
};

export {
  eventBadge,
  EventDialog,
  PackagesPage,
  sessionsLeft,
  usePackageColumns,
};
