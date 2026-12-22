import { formatDay } from "@handijitcom/app-kit";
import {
  ContentCard,
  RecordPage,
  Reference,
  TableCard,
  useNavigation,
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
import type { ReactElement } from "react";
import { useState } from "react";

import { useSalon } from "../context";
import { DepositDialog } from "../dialogs/deposit";
import { act, useOpen, useValues, useBusy } from "../kit";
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
  readonly startsAt: string | null;
  readonly appointment: {
    readonly id: string;
    readonly status: AppointmentStatus;
    readonly service: string;
    readonly staff: string | null;
  } | null;
};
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

type Dialog = "day" | "money" | "people" | "deposit" | "cancel" | "override";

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
      void act(async () => {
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
    label: "Kasaya gönder",
    isWrite: true,
    isLoading: isBusy,
    onClick: () =>
      void act(async () => {
        const { id: receipt } = await during(() =>
          call<{ id: string }>("billing.receipt.open", {
            appointment: planned[0]?.appointment?.id,
          })
        );
        navigation.navigate({ view: "receipt", id: receipt });
      }),
  };
  const addPeople = {
    label: "Kişileri yaz",
    isWrite: true,
    onClick: () => setDialog("people"),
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
            onSelect: () => void print({ output: "event-plan", record: id }),
          },
          {
            id: "print-contract",
            label: "Sözleşmeyi yazdır",
            onSelect: () =>
              void print({ output: "event-contract", record: id }),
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
                {
                  id: "people",
                  label: "Kişileri düzenle",
                  isWrite: true,
                  onSelect: () => setDialog("people"),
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
                      columns={[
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
                                      void act(async () => {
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
                      ]}
                    />
                  </TableCard>
                  <TableCard title="Kişiler">
                    <DataTable<Person>
                      label="Kişiler"
                      rows={[...people]}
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
                          render: (person) => person.name,
                        },
                        {
                          key: "time",
                          label: "Saat",
                          render: (person) =>
                            person.startsAt === null
                              ? "–"
                              : timeOf(person.startsAt),
                        },
                        {
                          key: "service",
                          label: term("service"),
                          render: (person) =>
                            person.appointment?.service ?? "–",
                        },
                        {
                          key: "staff",
                          label: term("staff"),
                          render: (person) => person.appointment?.staff ?? "–",
                        },
                        {
                          key: "state",
                          label: "Durum",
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
          fields={
            dialog === "day"
              ? DAY_FIELDS
              : dialog === "money"
                ? MONEY_FIELDS
                : ["people"]
          }
          title={event.client_name}
          onClose={close}
          onSaved={changed}
        />
      )}
    </>
  );
};

export { EventFilePage };
