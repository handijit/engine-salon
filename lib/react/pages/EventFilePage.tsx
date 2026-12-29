import { formatDay } from "@handijitcom/app-kit";
import {
  ContentCard,
  LeaveQuestion,
  RecordPage,
  Reference,
  TableCard,
  useNavigation,
  useTabTitle,
  WriteButton,
} from "@handijitcom/app-kit/react";
import type { RecordAction } from "@handijitcom/app-kit/react";
import {
  ProgramRecordDialog,
  ReasonDialog,
  useEngine,
  useLoad,
} from "@handijitcom/app-kit/program-react";
import type { AppointmentStatus } from "@handijitcom/engine-salon";
import {
  DataTable,
  FormGrid,
  FormGridItem,
  formatMoney,
  ReadOnlyValue,
  StatusBadge,
  toast,
  UISize,
  UIVariant,
} from "@handijitcom/ui";
import {
  dateCell,
  searchCell,
  selectCell,
  textCell,
  useDraftRows,
} from "@handijitcom/ui/table-cells";
import type { ReactElement } from "react";
import { useState } from "react";

import {
  closedColumns,
  NOBODY,
  peopleOptions,
  saveCell,
  useCanWrite,
} from "../cells";
import { useSalon } from "../context";
import { DepositDialog } from "../dialogs/deposit";
import { press, searched, useBusy, useOpen, useStaff, useValues } from "../kit";
import type { Named, Page } from "../kit";
import type { Route } from "../routes";
import { timeOf, visitBadge } from "../visit";
import { eventBadge } from "./PackagesPage";

type Step = {
  readonly id: string;
  readonly version: number;
  readonly title: string;
  readonly dueOn: string;
  readonly isDone: boolean;
  readonly isLate: boolean;
};
type Person = {
  readonly id: string;
  readonly name: string;
  readonly role: string | null;
  readonly service: string | null;
  readonly serviceName: string | null;
  readonly staff: string | null;
  readonly staffName: string | null;
  readonly startsAt: string | null;
  readonly appointment: {
    readonly id: string;
    readonly status: AppointmentStatus;
    readonly service: string;
    readonly staff: string | null;
  } | null;
};
/** A person as the file keeps them (`event_file.people`). */
type EventPerson = EventDetail["event"]["people"][number];
const BLANK: Person = {
  id: "",
  name: "",
  role: null,
  service: null,
  serviceName: null,
  staff: null,
  staffName: null,
  startsAt: null,
  appointment: null,
};
/** What was asked for a person; beside it what stands in the calendar, when it is another. */
const asPlanned = (
  asked: string | null,
  booked: string | null | undefined
): string =>
  asked === null
    ? (booked ?? "–")
    : booked == null || booked === asked
      ? asked
      : `${asked} (takvimde ${booked})`;
type EventDetail = {
  readonly event: {
    readonly id: string;
    readonly version: number;
    readonly client: string;
    readonly client_name: string;
    readonly event_kind: string;
    readonly event_on: string;
    readonly event_time: string | null;
    readonly venue: string | null;
    readonly trial_on: string | null;
    readonly amount: number;
    readonly deposit: number | null;
    readonly remaining_due_on: string | null;
    readonly people: readonly {
      readonly name: string;
      readonly role: string | null;
      readonly service: string | null;
      readonly staff: string | null;
      readonly time: string | null;
    }[];
    readonly note: string | null;
    readonly status: string;
    readonly paid: number;
    readonly remaining: number;
  };
  readonly steps: readonly Step[];
  readonly people: readonly Person[];
};

const DAY_FIELDS = [
  "event_kind",
  "event_on",
  "event_time",
  "venue",
  "trial_on",
  "note",
] as const;
const MONEY_FIELDS = ["amount", "deposit", "remaining_due_on"] as const;

type Dialog = "day" | "money" | "deposit" | "cancel" | "override";

/** Gelin dosyası: the day, the people, the money and what is left to prepare. */
const EventFilePage = ({ id }: { readonly id: string }): ReactElement => {
  const { call, print, term, lower } = useEngine();
  const { revision } = useSalon();
  const navigation = useNavigation<Route>();
  const open = useOpen();
  const kinds = useValues("core.event-kind");
  const { isBusy, during } = useBusy();
  const [dialog, setDialog] = useState<Dialog | null>(null);
  const load = useLoad(
    () => call<EventDetail>("leads.event.detail", { event: id }),
    [id, revision]
  );
  const detail = load.data;
  const event = detail?.event ?? null;
  const people = detail?.people ?? [];
  const close = (): void => setDialog(null);
  const changed = (): void => {
    close();
    load.reload();
  };
  const isLive = event?.status === "open";
  const canWrite = useCanWrite() && isLive;
  const staff = useStaff();
  const [wanted, setWanted] = useState("");
  const services = useLoad(
    () =>
      call<Page<Named>>("catalog.service:list", {
        ...searched(wanted),
        limit: 20,
      }),
    [wanted]
  );
  /** The people are the file's own rows: they are saved with it, over the version seen here. */
  const writePeople = (
    change: (people: readonly EventPerson[]) => readonly EventPerson[]
  ): Promise<string | null> =>
    saveCell(async () => {
      if (event === null) return;
      await call("leads.event:save", {
        id,
        version: event.version,
        people: change(event.people),
      });
      load.reload();
    });
  // The two lists are in one order: a person's row is the file's own at the same place.
  const writePerson = (
    { id: person }: Person,
    change: Partial<EventPerson>
  ): Promise<string | null> => {
    const at = people.findIndex((each) => each.id === person);
    return writePeople((all) =>
      all.map((each, index) => (index === at ? { ...each, ...change } : each))
    );
  };
  const drafts = useDraftRows<Person>({
    blank: () => BLANK,
    missing: ({ name }) => (name === "" ? "Kişinin adını yazın." : null),
    onSave: ({ name, role, service, staff: who, startsAt }) =>
      writePeople((all) => [
        ...all,
        { name, role, service, staff: who, time: startsAt && timeOf(startsAt) },
      ]),
  });
  const planned = people.filter(({ appointment }) => appointment !== null);
  const isPlannable = (event?.people ?? []).some(
    ({ service, time }) => service !== null && time !== null
  );
  const isAllDone =
    planned.length > 0 &&
    planned.every(({ appointment }) => appointment?.status === "completed");
  const plan = async (override: string | null): Promise<void> => {
    await call("leads.event.plan", { event: id, override });
    toast.success("Gün, takvime yazıldı.");
    changed();
  };
  const planStep = {
    label: planned.length === 0 ? "Takvime yaz" : "Takvimi güncelle",
    isWrite: true,
    isLoading: isBusy,
    onClick: () =>
      press(async () => {
        try {
          await during(() => plan(null));
        } catch (cause) {
          // Something stands in the way: a reason written goes past it.
          setDialog("override");
          throw cause;
        }
      }),
  };
  const deposit = {
    label: "Kapora al",
    isWrite: true,
    onClick: () => setDialog("deposit"),
  };
  const toTill = {
    label: "Ödemeyi al",
    isWrite: true,
    isLoading: isBusy,
    onClick: () =>
      press(async () => {
        const { id: receipt } = await during(() =>
          call<{ id: string }>("billing.receipt.open", {
            appointment: planned[0]?.appointment?.id,
          })
        );
        navigation.navigate({ view: "receipt", id: receipt, isPaying: true });
      }),
  };
  const addPeople = {
    label: "Kişi ekle",
    isWrite: true,
    onClick: drafts.add,
  };
  const nextStep =
    event === null || !isLive
      ? null
      : isAllDone
        ? toTill
        : event.paid === 0 && (event.deposit ?? 0) > 0
          ? deposit
          : event.people.length === 0
            ? addPeople
            : isPlannable && planned.length === 0
              ? planStep
              : planned.length === 0
                ? addPeople
                : null;
  const actions: RecordAction[] =
    event === null
      ? []
      : [
          {
            id: "print",
            label: "Planı yazdır",
            onSelect: () => print({ output: "event-plan", record: id }),
          },
          {
            id: "print-contract",
            label: "Sözleşmeyi yazdır",
            onSelect: () => print({ output: "event-contract", record: id }),
          },
          ...(isLive
            ? [
                {
                  id: "day",
                  label: "Günü düzenle",
                  isWrite: true,
                  onSelect: () => setDialog("day"),
                },
                {
                  id: "money",
                  label: "Tutarı düzenle",
                  isWrite: true,
                  onSelect: () => setDialog("money"),
                },
                ...(nextStep === deposit
                  ? []
                  : [
                      {
                        id: "deposit",
                        label: deposit.label,
                        isWrite: true,
                        onSelect: deposit.onClick,
                      },
                    ]),
                ...(isPlannable && nextStep !== planStep && !isAllDone
                  ? [
                      {
                        id: "plan",
                        label: planStep.label,
                        isWrite: true,
                        onSelect: planStep.onClick,
                      },
                    ]
                  : []),
                {
                  id: "cancel",
                  label: "Dosyayı iptal et",
                  isDanger: true,
                  onSelect: () => setDialog("cancel"),
                },
              ]
            : []),
        ];
  useTabTitle(
    event === null ? null : `${term("eventFile")} · ${event.client_name}`
  );
  return (
    <>
      <RecordPage
        title={event === null ? term("eventFile") : event.client_name}
        {...(event === null
          ? {}
          : {
              status: eventBadge(event.status),
              meta: [
                kinds.find((each) => each.id === event.event_kind)?.label,
                `${formatDay(event.event_on)}${event.event_time === null ? "" : ` ${event.event_time}`}`,
                event.venue,
              ]
                .filter(Boolean)
                .join(" · "),
            })}
        back={{
          label: term("eventFile.plural"),
          onClick: () =>
            navigation.navigate({ view: "packages", tab: "events" }),
        }}
        {...(nextStep === null ? {} : { nextStep })}
        actions={actions}
        isLoading={load.isLoading && detail === null}
        error={load.error}
        onRetry={load.reload}
        testId="event-file"
        tabs={[
          {
            id: "file",
            label: term("eventFile"),
            frame: "cards",
            content:
              detail === null || event === null ? null : (
                <>
                  <ContentCard title="Bilgiler">
                    <FormGrid>
                      <FormGridItem span={4}>
                        <ReadOnlyValue
                          label={term("client")}
                          value={
                            <Reference
                              text={event.client_name}
                              onOpen={open("client", event.client)}
                            />
                          }
                        />
                      </FormGridItem>
                      <FormGridItem span={4}>
                        <ReadOnlyValue
                          label="Prova günü"
                          value={
                            event.trial_on === null
                              ? null
                              : formatDay(event.trial_on)
                          }
                        />
                      </FormGridItem>
                      <FormGridItem span={4}>
                        <ReadOnlyValue
                          label="Kalanın ödeme günü"
                          value={
                            event.remaining_due_on === null
                              ? null
                              : formatDay(event.remaining_due_on)
                          }
                        />
                      </FormGridItem>
                      <FormGridItem span={4}>
                        <ReadOnlyValue
                          label="Anlaşılan tutar"
                          value={formatMoney(event.amount)}
                        />
                      </FormGridItem>
                      <FormGridItem span={4}>
                        <ReadOnlyValue
                          label="Alınan"
                          value={formatMoney(event.paid)}
                        />
                      </FormGridItem>
                      <FormGridItem span={4}>
                        <ReadOnlyValue
                          label="Kalan"
                          value={formatMoney(event.remaining)}
                        />
                      </FormGridItem>
                      <FormGridItem span={12}>
                        <ReadOnlyValue label="Not" value={event.note} />
                      </FormGridItem>
                    </FormGrid>
                  </ContentCard>
                  <TableCard title="Hazırlık">
                    <DataTable<Step>
                      label="Hazırlık"
                      rows={[...detail.steps]}
                      getRowKey={(step) => step.id}
                      columns={closedColumns<Step>("computed", [
                        {
                          key: "title",
                          label: "İş",
                          isAlwaysVisible: true,
                          render: (step) => step.title,
                        },
                        {
                          key: "due",
                          label: "Günü",
                          render: (step) => formatDay(step.dueOn),
                        },
                        {
                          key: "state",
                          label: "Durum",
                          render: (step) =>
                            step.isDone ? (
                              <StatusBadge tone="success">Tamam</StatusBadge>
                            ) : step.isLate ? (
                              <StatusBadge tone="danger">Gecikti</StatusBadge>
                            ) : (
                              <StatusBadge tone="warning">
                                Yaklaşıyor
                              </StatusBadge>
                            ),
                        },
                        ...(isLive
                          ? [
                              {
                                key: "actions",
                                srLabel: "İşlemler",
                                isPrintHidden: true,
                                render: (step: Step) => (
                                  <WriteButton
                                    type="button"
                                    variant={
                                      step.isDone
                                        ? UIVariant.GHOST
                                        : UIVariant.SECONDARY
                                    }
                                    size={UISize.XSMALL}
                                    onClick={() =>
                                      press(async () => {
                                        await call("leads.event.step", {
                                          step: step.id,
                                          version: step.version,
                                          isDone: !step.isDone,
                                        });
                                        load.reload();
                                      })
                                    }
                                  >
                                    {step.isDone ? "Yeniden aç" : "Tamam"}
                                  </WriteButton>
                                ),
                              },
                            ]
                          : []),
                      ])}
                    />
                  </TableCard>
                  <TableCard
                    title="Kişiler"
                    {...(isLive
                      ? {
                          toolbar: (
                            <WriteButton
                              type="button"
                              variant={UIVariant.SECONDARY}
                              onClick={drafts.add}
                            >
                              Kişi ekle
                            </WriteButton>
                          ),
                        }
                      : {})}
                  >
                    <LeaveQuestion isDirty={drafts.hasUnsaved} />
                    <DataTable<Person>
                      label="Kişiler"
                      rows={[...people]}
                      draftRows={drafts}
                      getRowKey={(person) => person.id}
                      emptyMessage="Kimlerin hazırlanacağını, hizmetini ve saatini yazın."
                      onRowActivate={(person) => {
                        if (person.appointment !== null)
                          navigation.navigate({
                            view: "appointment",
                            id: person.appointment.id,
                          });
                      }}
                      columns={[
                        {
                          key: "name",
                          label: "Ad",
                          isAlwaysVisible: true,
                          edit: textCell<Person>({
                            canEdit: () => canWrite,
                            placeholder: "Adını yazın",
                            value: (person) => person.name,
                            set: (person, name) => ({ ...person, name }),
                            onSave: (person, name) =>
                              name === ""
                                ? "Kişinin adını yazın."
                                : writePerson(person, { name }),
                          }),
                          render: (person) => person.name,
                        },
                        {
                          key: "role",
                          label: "Kim",
                          edit: textCell<Person>({
                            canEdit: () => canWrite,
                            placeholder: "Gelin, anne …",
                            value: (person) => person.role ?? "",
                            set: (person, role) => ({
                              ...person,
                              role: role || null,
                            }),
                            onSave: (person, role) =>
                              writePerson(person, { role: role || null }),
                          }),
                          render: (person) => person.role ?? "",
                        },
                        {
                          key: "time",
                          label: "Saat",
                          edit: dateCell<Person>({
                            type: "time",
                            canEdit: () => canWrite,
                            value: (person) =>
                              person.startsAt && timeOf(person.startsAt),
                            // A new row has no day yet; only its hour is read.
                            set: (person, time) => ({
                              ...person,
                              startsAt: time && `${event.event_on}T${time}`,
                            }),
                            onSave: (person, time) =>
                              writePerson(person, { time }),
                          }),
                          render: (person) =>
                            person.startsAt === null
                              ? ""
                              : timeOf(person.startsAt),
                        },
                        {
                          key: "service",
                          label: term("service"),
                          edit: searchCell<Person>({
                            canEdit: () => canWrite,
                            options: (services.data?.rows ?? []).map((row) => ({
                              value: row.id,
                              label: row.name,
                            })),
                            onSearch: setWanted,
                            isLoading: services.isLoading,
                            isClearable: true,
                            labels: {
                              placeholder: "Seçin",
                              searchPlaceholder: "Ad",
                              emptyMessage: "Bulunamadı.",
                              clearLabel: "Seçimi kaldır",
                            },
                            value: (person) => person.service,
                            valueLabel: (person) => person.serviceName ?? "",
                            set: (person, service, option) => ({
                              ...person,
                              service,
                              serviceName: option?.label ?? null,
                            }),
                            onSave: (person, service) =>
                              writePerson(person, { service }),
                          }),
                          render: (person) =>
                            asPlanned(
                              person.serviceName,
                              person.appointment?.service
                            ),
                        },
                        {
                          key: "staff",
                          label: term("staff"),
                          edit: selectCell<Person, string>({
                            canEdit: () => canWrite,
                            options: peopleOptions(staff),
                            value: (person) => person.staff ?? NOBODY,
                            set: (person, who) => ({
                              ...person,
                              staff: who || null,
                              staffName:
                                staff.find((each) => each.id === who)?.name ??
                                null,
                            }),
                            onSave: (person, who) =>
                              writePerson(person, { staff: who || null }),
                          }),
                          render: (person) =>
                            asPlanned(
                              person.staffName,
                              person.appointment?.staff
                            ),
                        },
                        {
                          key: "state",
                          label: "Durum",
                          readOnly: "computed",
                          render: (person) => {
                            if (person.appointment === null)
                              return (
                                <StatusBadge tone="neutral">
                                  Takvimde değil
                                </StatusBadge>
                              );
                            const { label, tone } = visitBadge(
                              person.appointment.status
                            );
                            return (
                              <StatusBadge tone={tone}>{label}</StatusBadge>
                            );
                          },
                        },
                        ...(isLive
                          ? [
                              {
                                key: "actions",
                                srLabel: "İşlemler",
                                isPrintHidden: true,
                                render: (person: Person) => (
                                  <WriteButton
                                    type="button"
                                    variant={UIVariant.GHOST}
                                    size={UISize.XSMALL}
                                    onClick={(press) => {
                                      press.stopPropagation();
                                      const at = people.indexOf(person);
                                      return writePeople((all) =>
                                        all.filter(
                                          (_each, index) => index !== at
                                        )
                                      ).then((problem) => {
                                        if (problem !== null)
                                          toast.error(problem);
                                      });
                                    }}
                                  >
                                    Çıkar
                                  </WriteButton>
                                ),
                              },
                            ]
                          : []),
                      ]}
                    />
                  </TableCard>
                </>
              ),
          },
        ]}
      />
      {event === null || dialog === null ? null : dialog === "deposit" ? (
        <DepositDialog
          client={{ id: event.client, name: event.client_name }}
          event={id}
          suggested={event.deposit}
          onClose={close}
          onTaken={changed}
        />
      ) : dialog === "cancel" ? (
        <ReasonDialog
          title="Dosyayı iptal et"
          description={`Takvimdeki randevuları da iptal olur; alınan kapora ${lower("client")} hesabında durur.`}
          submitLabel="Dosyayı iptal et"
          onClose={close}
          onSubmit={async (reason) => {
            await call("leads.event.cancel", { event: id, reason });
            toast.success("Dosya iptal edildi.");
            changed();
          }}
        />
      ) : dialog === "override" ? (
        <ReasonDialog
          title="Yine de takvime yaz"
          description="Seçilen saatlerde başka iş ya da kapalı saat var. Nedenini yazarsanız yine de yazılır."
          submitLabel="Yine de yaz"
          onClose={close}
          onSubmit={plan}
        />
      ) : (
        <ProgramRecordDialog
          record="event_file"
          row={event}
          fields={dialog === "day" ? DAY_FIELDS : MONEY_FIELDS}
          title={event.client_name}
          onClose={close}
          onSaved={changed}
        />
      )}
    </>
  );
};

export { EventFilePage };
