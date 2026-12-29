import { formatDay, todayIso } from "@handijitcom/app-kit";
import {
  ListPage,
  Reference,
  RulesPanel,
  useNavigation,
  useTabState,
  WriteButton,
  WriteFormDialog,
} from "@handijitcom/app-kit/react";
import {
  ListCount,
  ProgramRecordDialog,
  useEngine,
  useFormSave,
  useLoad,
  useMoreList,
  useProgramRecordCells,
} from "@handijitcom/app-kit/program-react";
import { FOLLOWUP_STATUS_TONES } from "@handijitcom/domain-reminder";
import type { FollowupResult } from "@handijitcom/domain-reminder";
import { FollowupResultDialog } from "@handijitcom/domain-reminder/react";
import {
  FOLLOWUP_KINDS,
  FOLLOWUP_STATUSES,
  LEAD_STAGES,
  MANUAL_FOLLOWUP,
} from "@handijitcom/engine-salon";
import type { FollowupStatusId } from "@handijitcom/engine-salon";
import {
  Button,
  DataTable,
  DateField,
  Field,
  FormGrid,
  FormGridItem,
  formatPhone,
  Input,
  Select,
  StatusBadge,
  toast,
  UISize,
  UIVariant,
} from "@handijitcom/ui";
import type { StatusTone } from "@handijitcom/ui";
import { dateCell } from "@handijitcom/ui/table-cells";
import type { ReactElement, ReactNode } from "react";
import { useState } from "react";

import { nameLink, saveCell, useCanWrite } from "../cells";
import { useSalon } from "../context";
import { Message } from "../dialogs/message";
import type { MessageTo } from "../dialogs/message";
import { press, ClientField, useOpen } from "../kit";
import type { Named, Page } from "../kit";
import { ValueList } from "../lists";
import type { FollowupsTab, Route } from "../routes";
import { FollowupRules } from "../rules/followups";

/** Somebody to call (`followups.list`). */
type FollowupRow = {
  readonly id: string;
  readonly version: number;
  readonly kind: string;
  readonly kindLabel: string;
  readonly status: FollowupStatusId;
  readonly client: string | null;
  readonly lead: string | null;
  readonly name: string;
  readonly phone: string | null;
  readonly detail: string;
  readonly nextOn: string;
  readonly attempts: number;
  readonly note: string;
  readonly isLate: boolean;
  readonly booking: {
    readonly service: string | null;
    readonly serviceName: string | null;
    readonly attribute: string | null;
    readonly region: string | null;
    readonly staff: string | null;
    readonly startsAt: string | null;
  };
};
type Followups = Page<FollowupRow> & {
  readonly counts: Readonly<Record<string, number>>;
};
type LeadRow = {
  readonly id: string;
  readonly name: string;
  readonly phone: string;
  readonly stage: string;
  /** The services asked about. */
  readonly wants: string;
  readonly arrived_on: string;
  readonly return_on: string | null;
};
type View = "due" | "later" | "done";
type Dialog =
  | { readonly kind: "result"; readonly row: FollowupRow }
  | { readonly kind: "postpone"; readonly row: FollowupRow }
  | { readonly kind: "add" }
  | { readonly kind: "lead" }
  | null;

const VIEWS: Readonly<Record<string, View>> = {
  due: "due",
  later: "later",
  done: "done",
};
const LEADS = "leads";
const EVERY = "all";
const OPEN_STAGES = ["new", "consulted", "waiting"];

const LEAD_TONES: Readonly<Record<string, StatusTone>> = {
  new: "info",
  consulted: "info",
  waiting: "warning",
  won: "success",
  lost: "neutral",
};
const leadBadge = (stage: string): { label: string; tone: StatusTone } => ({
  label: LEAD_STAGES.find(({ value }) => value === stage)?.label ?? "",
  tone: LEAD_TONES[stage] ?? "neutral",
});

/** Takip's small lists and its rules. */
const PANELS: Readonly<Partial<Record<FollowupsTab, ReactNode>>> = {
  objections: <ValueList record="objection" term="objection" />,
  "lost-reasons": <ValueList record="lost_reason" term="lostReason" />,
  rules: (
    <RulesPanel
      sections={[
        {
          id: "followups",
          label: "Takip kuralları",
          description: "Kimin ne zaman aranacaklara düşeceği.",
          content: <FollowupRules />,
        },
      ]}
    />
  ),
};

/** The applications still waited for. */
const OPEN = { filters: { stage: OPEN_STAGES } };

/** Takip: whom to call today and why, those put off, what came of the calls, and who asked. */
const FollowupsPage = ({
  tab = "due",
}: {
  readonly tab?: FollowupsTab;
}): ReactElement => {
  const { call, print, term } = useEngine();
  const { program, book, revision } = useSalon();
  const navigation = useNavigation<Route>();
  const open = useOpen();
  const [search, setSearch] = useTabState("search", "");
  const [kind, setKind] = useTabState<string>("kind", EVERY);
  const [dialog, setDialog] = useState<Dialog>(null);
  const [message, setMessage] = useState<MessageTo | null>(null);
  const hasLeads = program.isModuleOn("leads");
  const hasCalendar = program.isModuleOn("calendar");
  const canWrite = useCanWrite();
  const isLeads = tab === LEADS;
  const view = VIEWS[tab] ?? "due";
  const panel = PANELS[tab];

  const kindsAsked = kind === EVERY ? [] : [kind];
  const read = (which: View): Promise<Followups> =>
    call("followups.list", { view: which, kinds: kindsAsked, limit: 1 });
  const counts = useLoad(
    () =>
      Promise.all([
        read("due"),
        read("later"),
        read("done"),
        hasLeads
          ? call<Page<unknown>>("leads.lead:list", { ...OPEN, limit: 1 })
          : Promise.resolve(null),
      ]),
    [kind, revision]
  );
  const calls = useMoreList<FollowupRow>(
    isLeads || panel !== undefined ? null : "followups.list",
    { view, kinds: kindsAsked, search },
    [revision]
  );
  const asked = useMoreList<LeadRow>(
    isLeads ? "leads.lead:list" : null,
    // A search looks among the closed ones too.
    search === "" ? OPEN : { search },
    [revision]
  );
  const current = isLeads ? asked : calls;
  const close = (): void => setDialog(null);
  const changed = (): void => {
    close();
    calls.reload();
    counts.reload();
  };
  const leadCells = useProgramRecordCells<LeadRow>("lead", {
    onChanged: asked.reload,
  });
  const openLead = ({ id }: LeadRow): void =>
    navigation.navigate({ view: "lead", id });
  const bookFor = (row: FollowupRow): void => {
    const { booking } = row;
    book({
      client: row.client === null ? null : { id: row.client, name: row.name },
      followup: row.id,
      ...(booking.service === null
        ? {}
        : {
            items: [
              {
                service: booking.service,
                name: booking.serviceName ?? "",
                attribute: booking.attribute,
                region: booking.region,
                staff: null,
                minutes: null,
              },
            ],
          }),
      ...(booking.staff === null ? {} : { staff: booking.staff }),
      ...(booking.startsAt === null ? {} : { startsAt: booking.startsAt }),
    });
  };
  const [due, later, done, openLeads] = counts.data ?? [];
  const kinds = [
    ...FOLLOWUP_KINDS.filter(({ id }) => program.followups[id] !== undefined),
    MANUAL_FOLLOWUP,
  ];
  const newLead = {
    label: `Yeni ${term("lead").toLocaleLowerCase("tr-TR")}`,
    onClick: () => setDialog({ kind: "lead" }),
  };
  const add = {
    label: "Yeni takip",
    onClick: () => setDialog({ kind: "add" }),
  };
  return (
    <>
      <ListPage
        title="Takip"
        {...(panel === undefined
          ? { primaryAction: isLeads ? newLead : add }
          : { panel })}
        {...(isLeads || panel !== undefined
          ? {}
          : {
              actions: (
                <Select<string>
                  id="followup-kind"
                  label="Neden aranacak"
                  options={[
                    { value: EVERY, label: "Bütün nedenler" },
                    ...kinds.map(({ id, label }) => ({
                      value: id,
                      label:
                        due?.counts[id] === undefined
                          ? label
                          : `${label} (${String(due.counts[id])})`,
                    })),
                  ]}
                  value={kind}
                  onChange={setKind}
                />
              ),
            })}
        tabs={{
          items: [
            { id: "due", label: "Aranacaklar", count: due?.total ?? null },
            {
              id: "later",
              label: "Sonra aranacaklar",
              count: later?.total ?? null,
            },
            { id: "done", label: "Sonuçlananlar", count: done?.total ?? null },
            ...(hasLeads
              ? [
                  {
                    id: LEADS,
                    label: term("lead.plural"),
                    count: openLeads?.total ?? null,
                  },
                  { id: "objections", label: term("objection.plural") },
                  { id: "lost-reasons", label: term("lostReason.plural") },
                ]
              : []),
            { id: "rules", label: "Kurallar" },
          ],
          activeId: tab,
          onChange: (id) => {
            setSearch("");
            navigation.replace({ view: "followups", tab: id as FollowupsTab });
          },
        }}
        search={{
          value: search,
          onChange: setSearch,
          placeholder: "Ad ya da telefon",
        }}
        moreActions={
          isLeads || panel !== undefined
            ? []
            : [
                {
                  id: "print",
                  label: "Arama listesini yazdır",
                  onSelect: () => print({ output: "call-list", record: kind }),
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
        isFiltered={search !== "" || (!isLeads && kind !== EVERY)}
        onClearFilter={() => {
          setSearch("");
          setKind(EVERY);
        }}
        empty={
          isLeads
            ? {
                title: "Bekleyen başvuru yok.",
                description:
                  "Soran ama henüz gelmeyenleri yazın; Excel listeniz varsa Ayarlar › İçe ve dışa aktarma'dan alın.",
                action: newLead,
              }
            : view === "due"
              ? {
                  title: "Bugün aranacak kimse yok.",
                  description:
                    "Aralığı uzayan, paketi biten ya da kararını bekleyen kişiler buraya kendiliğinden gelir.",
                  action: add,
                }
              : view === "later"
                ? { title: "Sonraya bırakılan kimse yok." }
                : { title: "Henüz sonuçlanan arama yok." }
        }
        testId="followups"
      >
        {isLeads ? (
          <DataTable<LeadRow>
            label={term("lead.plural")}
            rows={asked.data?.rows ?? []}
            getRowKey={(row) => row.id}
            onRowActivate={openLead}
            columns={[
              {
                key: "name",
                label: "Ad",
                isAlwaysVisible: true,
                readOnly: "page",
                render: (row) => nameLink(row.name, () => openLead(row)),
              },
              {
                key: "wants",
                label: "Ne istiyor",
                readOnly: "computed",
                render: (row) => row.wants,
              },
              {
                key: "stage",
                label: "Durum",
                readOnly: "computed",
                render: (row) => {
                  const { label, tone } = leadBadge(row.stage);
                  return <StatusBadge tone={tone}>{label}</StatusBadge>;
                },
              },
              {
                key: "return",
                label: "Dönüş günü",
                readOnly: "computed",
                render: (row) =>
                  row.return_on === null ? "" : formatDay(row.return_on),
              },
              {
                key: "phone",
                label: "Telefon",
                ...leadCells("phone"),
                render: (row) => formatPhone(row.phone),
              },
              {
                key: "arrived",
                label: "Geliş",
                readOnly: "computed",
                render: (row) => formatDay(row.arrived_on),
              },
            ]}
          />
        ) : (
          <DataTable<FollowupRow>
            label="Takip listesi"
            rows={calls.data?.rows ?? []}
            getRowKey={(row) => row.id}
            onRowActivate={(row) =>
              row.client === null
                ? navigation.navigate({
                    view: "lead",
                    id: row.lead as string,
                  })
                : navigation.navigate({ view: "client", id: row.client })
            }
            columns={[
              {
                key: "name",
                label: term("client"),
                isAlwaysVisible: true,
                render: (row) => (
                  <Reference
                    text={row.name}
                    onOpen={
                      row.client === null
                        ? open("lead", row.lead)
                        : open("client", row.client)
                    }
                  />
                ),
              },
              {
                key: "why",
                label: "Neden",
                readOnly: "computed",
                isAlwaysVisible: true,
                render: (row) => `${row.kindLabel} · ${row.detail}`,
              },
              {
                key: "day",
                label: view === "done" ? "Son arama" : "Aranacağı gün",
                ...(view === "done"
                  ? { readOnly: "log" as const }
                  : {
                      edit: dateCell<FollowupRow>({
                        canEdit: () => canWrite,
                        value: (row) => row.nextOn,
                        onSave: (row, until) =>
                          saveCell(async () => {
                            await call("followups.postpone", {
                              id: row.id,
                              version: row.version,
                              until: until ?? "",
                            });
                            changed();
                          }),
                      }),
                    }),
                render: (row) => formatDay(row.nextOn),
              },
              {
                key: "status",
                label: "Durum",
                readOnly: "computed",
                render: (row) => (
                  <StatusBadge tone={FOLLOWUP_STATUS_TONES[row.status]}>
                    {FOLLOWUP_STATUSES[row.status]}
                  </StatusBadge>
                ),
              },
              ...(view === "done"
                ? [
                    {
                      key: "note",
                      label: "Not",
                      isWrapped: true,
                      readOnly: "log" as const,
                      render: (row: FollowupRow) => row.note || "",
                    },
                  ]
                : []),
              {
                key: "actions",
                srLabel: "İşlemler",
                isPrintHidden: true,
                render: (row) =>
                  view === "done" ? (
                    row.status === "booked" ? null : (
                      <WriteButton
                        type="button"
                        variant={UIVariant.GHOST}
                        size={UISize.XSMALL}
                        onClick={(event) => {
                          event.stopPropagation();
                          return press(async () => {
                            await call("followups.reopen", {
                              id: row.id,
                              version: row.version,
                            });
                            toast.success(`${row.name} yeniden listede.`);
                            changed();
                          });
                        }}
                      >
                        Yeniden aç
                      </WriteButton>
                    )
                  ) : (
                    <span className="salon-actions salon-actions--row">
                      {hasCalendar && row.client !== null && (
                        <WriteButton
                          type="button"
                          variant={UIVariant.SECONDARY}
                          size={UISize.XSMALL}
                          onClick={(event) => {
                            event.stopPropagation();
                            bookFor(row);
                          }}
                        >
                          Randevu ver
                        </WriteButton>
                      )}
                      <WriteButton
                        type="button"
                        variant={UIVariant.SECONDARY}
                        size={UISize.XSMALL}
                        onClick={(event) => {
                          event.stopPropagation();
                          setDialog({ kind: "result", row });
                        }}
                      >
                        Sonuç yaz
                      </WriteButton>
                      <Button
                        type="button"
                        variant={UIVariant.GHOST}
                        size={UISize.XSMALL}
                        onClick={(event) => {
                          event.stopPropagation();
                          setMessage({
                            name: row.name,
                            phone: row.phone,
                            asks: [
                              {
                                kind: "invite",
                                values: {
                                  hizmet: row.booking.serviceName ?? "randevu",
                                },
                              },
                            ],
                          });
                        }}
                      >
                        Mesaj yaz
                      </Button>
                      <WriteButton
                        type="button"
                        variant={UIVariant.GHOST}
                        size={UISize.XSMALL}
                        onClick={(event) => {
                          event.stopPropagation();
                          setDialog({ kind: "postpone", row });
                        }}
                      >
                        Ertele
                      </WriteButton>
                    </span>
                  ),
              },
            ]}
          />
        )}
      </ListPage>
      {dialog === null ? null : dialog.kind === "add" ? (
        <AddFollowup onClose={close} onAdded={changed} />
      ) : dialog.kind === "lead" ? (
        <ProgramRecordDialog
          record="lead"
          title={newLead.label}
          onClose={close}
          onSaved={(row) => {
            close();
            navigation.navigate({ view: "lead", id: String(row.id) });
          }}
        />
      ) : dialog.kind === "postpone" ? (
        <PostponeDialog row={dialog.row} onClose={close} onDone={changed} />
      ) : (
        <FollowupResultDialog
          key={dialog.row.id}
          isOpen
          onClose={close}
          name={dialog.row.name}
          outcomes={["reached", "unreachable", "declined"]}
          onSave={async ({ outcome, note, nextOn }: FollowupResult) => {
            await call("followups.result", {
              id: dialog.row.id,
              version: dialog.row.version,
              outcome,
              note: note ?? "",
              nextOn: nextOn ?? null,
            });
            toast.success(`${dialog.row.name} için sonuç yazıldı.`);
            changed();
          }}
          testId="followup-result"
        />
      )}
      {message !== null && (
        <Message to={message} onClose={() => setMessage(null)} />
      )}
    </>
  );
};

/** Ertele: another day to call. */
const PostponeDialog = ({
  row,
  onClose,
  onDone,
}: {
  readonly row: FollowupRow;
  readonly onClose: () => void;
  readonly onDone: () => void;
}): ReactElement => {
  const { call } = useEngine();
  const [until, setUntil] = useState("");
  const save = useFormSave(["until"]);
  return (
    <WriteFormDialog
      isOpen
      onClose={onClose}
      title={`Ertele · ${row.name}`}
      submitLabel="Ertele"
      isSubmitting={save.isSaving}
      error={save.error}
      onSubmit={async () => {
        const isDone = await save.run(() =>
          call("followups.postpone", {
            id: row.id,
            version: row.version,
            until,
          })
        );
        if (isDone) onDone();
      }}
      size="compact"
      testId="postpone-dialog"
    >
      <Field label="Aranacağı gün" isRequired error={save.fieldError("until")}>
        {(props) => (
          <DateField
            {...props}
            min={todayIso()}
            value={until}
            onChange={(event) => setUntil(event.target.value)}
          />
        )}
      </Field>
    </WriteFormDialog>
  );
};

/** Yeni takip: somebody to call for a reason of your own. */
const AddFollowup = ({
  client: first = null,
  onClose,
  onAdded,
}: {
  readonly client?: Named | null;
  readonly onClose: () => void;
  readonly onAdded: () => void;
}): ReactElement => {
  const { call, term } = useEngine();
  const [client, setClient] = useState<Named | null>(first);
  const [dueOn, setDueOn] = useState(todayIso());
  const [detail, setDetail] = useState("");
  const save = useFormSave(["client", "dueOn", "detail"]);
  return (
    <WriteFormDialog
      isOpen
      onClose={onClose}
      title="Yeni takip"
      submitLabel="Kaydet"
      isSubmitting={save.isSaving}
      isDirty={detail !== ""}
      error={save.error}
      onSubmit={async () => {
        const isDone = await save.run(() =>
          call("followups.add", { client: client?.id ?? "", dueOn, detail })
        );
        if (!isDone) return;
        toast.success("Takip listesine eklendi.");
        onAdded();
      }}
      size="compact"
      testId="followup-add"
    >
      <FormGrid>
        <FormGridItem span={12}>
          <ClientField
            label={term("client")}
            value={client}
            onChange={setClient}
            error={save.fieldError("client")}
            isRequired
          />
        </FormGridItem>
        <FormGridItem span={12}>
          <Field
            label="Neden aranacak"
            isRequired
            error={save.fieldError("detail")}
          >
            {(props) => (
              <Input
                {...props}
                value={detail}
                onChange={(event) => setDetail(event.target.value)}
              />
            )}
          </Field>
        </FormGridItem>
        <FormGridItem span={12}>
          <Field
            label="Aranacağı gün"
            isRequired
            error={save.fieldError("dueOn")}
          >
            {(props) => (
              <DateField
                {...props}
                min={todayIso()}
                value={dueOn}
                onChange={(event) => setDueOn(event.target.value)}
              />
            )}
          </Field>
        </FormGridItem>
      </FormGrid>
    </WriteFormDialog>
  );
};

export { AddFollowup, FollowupsPage, leadBadge };
