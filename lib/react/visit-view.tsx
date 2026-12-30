import {
  ContentCard,
  Reference,
  TableCard,
  useNavigation,
  WriteButton,
} from "@handijitcom/app-kit/react";
import type { RecordAction, RecordNextStep } from "@handijitcom/app-kit/react";
import {
  ProgramRecordDialog,
  ReasonDialog,
  sayError,
  useEngine,
  useLoad,
} from "@handijitcom/app-kit/program-react";
import type { Load } from "@handijitcom/app-kit/program-react";
import { ProgramRefusalError } from "@handijitcom/app-kit";
import {
  Alert,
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
import type { StatusTone } from "@handijitcom/ui";
import type { ReactElement } from "react";
import { useState } from "react";

import { closedColumns } from "./cells";
import { VisitCards } from "./cards";
import { useSalon } from "./context";
import { DepositDialog } from "./dialogs/deposit";
import { Message, visitAsks } from "./dialogs/message";
import { TransitionDialog } from "./dialogs/transition";
import type { Change } from "./dialogs/transition";
import { press, useBusy } from "./kit";
import type { Route } from "./routes";
import { timeOf } from "./visit";
import type { VisitDetail, VisitStep } from "./visit";

/** A form a visit's services ask for, with the signature that answers it. */
type AskedForm = {
  readonly form: string;
  readonly name: string;
  readonly kind: string;
  readonly service: string;
  readonly serviceName: string;
  readonly isRequired: boolean;
  readonly signing: string | null;
};
type Visit = VisitDetail & {
  readonly forms: readonly AskedForm[];
  /** When it was read: a timer over by then is said to be. */
  readonly readAt: number;
};

type Dialog =
  | { readonly kind: Change | "note" | "deposit" | "message" }
  /** A step forward something stands against: a reason goes past it. */
  | {
      readonly kind: "override";
      readonly why: string;
      readonly run: (reason: string) => Promise<unknown>;
    };

const STEP_STATES: Readonly<
  Record<
    VisitStep["status"],
    { readonly label: string; readonly tone: StatusTone }
  >
> = {
  planned: { label: "Sırada", tone: "neutral" },
  started: { label: "Sürüyor", tone: "info" },
  done: { label: "Bitti", tone: "success" },
};

type VisitView = {
  readonly load: Load<Visit>;
  readonly visit: Visit | null;
  readonly nextStep: RecordNextStep | null;
  readonly actions: readonly RecordAction[];
  readonly body: ReactElement | null;
  readonly dialogs: ReactElement | null;
};

/**
 * A visit on its page and in the calendar's drawer: Geldi, then Ödemeyi al, which completes it and
 * opens its receipt at once; Başlat, for who times the work, is among the other actions. The
 * steps with their timers, the forms to sign and the cards to write.
 */
const useVisit = (
  id: string,
  onChanged: () => void = () => undefined,
  /** Before another page is opened: a look over a kept page must not wait there for the return. */
  onLeave: () => void = () => undefined
): VisitView => {
  const { call, print } = useEngine();
  const { book } = useSalon();
  const navigation = useNavigation<Route>();
  const [dialog, setDialog] = useState<Dialog | null>(null);
  const [round, setRound] = useState(0);
  const { isBusy, during } = useBusy();
  const load = useLoad(async () => {
    const [detail, forms] = await Promise.all([
      call<VisitDetail>("calendar.appointment.detail", { appointment: id }),
      call<readonly AskedForm[]>("documents.required", { appointment: id }),
    ]);
    return { ...detail, forms, readAt: Date.now() };
  }, [id, round]);
  const visit = load.data;
  const close = (): void => setDialog(null);
  const goTo = (route: Route): void => {
    onLeave();
    navigation.navigate(route);
  };
  const changed = (): void => {
    close();
    setRound((value) => value + 1);
    onChanged();
  };
  /** Moves the visit on; what stands against it asks for a reason. */
  const forward = async (
    run: (override: string | null) => Promise<unknown>
  ): Promise<void> => {
    try {
      await during(() => run(null));
      changed();
    } catch (cause) {
      if (
        cause instanceof ProgramRefusalError &&
        (cause.code === "BLOCKED" || cause.code === "CONFLICT")
      )
        setDialog({ kind: "override", why: cause.message, run });
      else toast.error(sayError(cause));
    }
  };
  const step =
    (transition: string) =>
    (override: string | null = null): Promise<unknown> =>
      call("calendar.appointment.transition", {
        appointment: id,
        transition,
        override,
      });
  const takePayment = async (override: string | null): Promise<void> => {
    const receipt = await call<{ id: string }>("billing.receipt.open", {
      appointment: id,
      override,
    });
    goTo({ view: "receipt", id: receipt.id, isPaying: true });
  };
  const base = {
    dialogs: null,
    nextStep: null,
    actions: [],
    body: null,
  };
  if (visit === null) return { load, visit, ...base };
  const { appointment } = visit;
  const { status } = appointment;
  const client =
    appointment.client === null
      ? null
      : { id: appointment.client, name: appointment.client_name };
  const startsAt = `${appointment.date}T${appointment.time}`;
  const write = (
    label: string,
    onClick: () => void | Promise<void>
  ): RecordNextStep => ({
    label,
    isWrite: true,
    isLoading: isBusy,
    onClick,
  });
  // An alert that must be read is marked so before the visit starts.
  const unread = visit.missing.filter(({ kind }) => kind === "alert");
  const read = (): Promise<void> =>
    press(async () => {
      await during(async () => {
        for (const { id: alert } of unread)
          await call("party.alert.ack", { alert, appointment: id });
      });
      changed();
    });
  const sign = ({ form, service }: AskedForm): void =>
    goTo({
      view: "visit-sign",
      form,
      client: appointment.client as string,
      appointment: id,
      service,
    });
  const paying = write("Ödemeyi al", () => forward(takePayment));
  // A consent is signed before the work, not found missing when it is paid.
  const unsigned = visit.forms.find(
    ({ isRequired, signing }) => isRequired && signing === null
  );
  const toSign =
    unsigned === undefined || appointment.client === null
      ? null
      : write("Formu imzalat", () => sign(unsigned));
  // The people of an event have one receipt, opened when the last of them is done.
  const finishing = visit.awaitsOthers
    ? write("Tamamla", () => forward(step("complete")))
    : paying;
  const nextStep: RecordNextStep =
    status === "planned" || status === "confirmed"
      ? write("Geldi", () => forward(step("arrive")))
      : status === "arrived"
        ? unread.length > 0
          ? write("Uyarıyı okudum", read)
          : (toSign ?? finishing)
        : status === "in_service"
          ? finishing
          : status === "completed" || status === "invoiced"
            ? visit.receipt !== null && visit.isPaid
              ? {
                  label: "Fişini aç",
                  onClick: () =>
                    goTo({
                      view: "receipt",
                      id: visit.receipt as string,
                    }),
                }
              : visit.awaitsOthers
                ? {
                    ...paying,
                    isDisabled: true,
                    disabledReason:
                      "Önce organizasyonun bütün randevularını tamamlayın.",
                  }
                : paying
            : write("Yeniden randevu ver", () =>
                book({ client, items: visit.items, onBooked: changed })
              );
  const isOpen =
    status === "planned" || status === "confirmed" || status === "arrived";
  const change = (kind: Change, label: string): RecordAction => ({
    id: kind,
    label,
    isWrite: true,
    onSelect: () => setDialog({ kind }),
  });
  const actions: RecordAction[] = [
    ...(isOpen
      ? [
          {
            id: "change",
            label: "Günü ve hizmeti değiştir",
            isWrite: true,
            onSelect: () => book({ visit, onBooked: changed }),
          },
        ]
      : []),
    ...(status === "planned" ? [change("confirm", "Teyit edildi")] : []),
    ...(isOpen
      ? [
          {
            id: "message",
            label: "Mesaj yaz",
            onSelect: () => setDialog({ kind: "message" }),
          },
        ]
      : []),
    ...(isOpen && client !== null
      ? [
          {
            id: "deposit",
            label: "Kapora al",
            isWrite: true,
            onSelect: () => setDialog({ kind: "deposit" }),
          },
        ]
      : []),
    ...(status === "arrived" && unread.length === 0
      ? [
          {
            id: "start",
            label: "Başlat",
            isWrite: true,
            onSelect: () => forward(step("start")),
          },
          // Without the form: its reason is asked, and kept.
          ...(toSign === null
            ? []
            : [
                {
                  id: "finish",
                  label: finishing.label,
                  isWrite: true,
                  onSelect: finishing.onClick,
                },
              ]),
        ]
      : []),
    {
      id: "note",
      label: "Not yaz",
      isWrite: true,
      onSelect: () => setDialog({ kind: "note" }),
    },
    ...(visit.receipt === null && status !== "planned" && status !== "invoiced"
      ? [
          {
            id: "undo",
            label: "Durumu geri al",
            isWrite: true,
            onSelect: () => forward(step("undo")),
          },
        ]
      : []),
    ...(status === "planned" || status === "confirmed"
      ? [
          {
            id: "no-show",
            label: "Gelmedi",
            isWrite: true,
            onSelect: () => forward(step("no_show")),
          },
        ]
      : []),
    ...(isOpen
      ? [
          change("postpone", "Ertele"),
          { ...change("cancel", "İptal et"), isDanger: true },
        ]
      : []),
    ...(visit.hasInfoNote
      ? [
          {
            id: "info-note",
            label: "Bilgi notunu yazdır",
            onSelect: () => print({ output: "info-note", record: id }),
          },
        ]
      : []),
  ];
  return {
    load,
    visit,
    nextStep,
    actions,
    body: (
      <VisitBody
        visit={visit}
        round={round}
        onOpen={goTo}
        onStep={(target, isStart) =>
          forward((override) =>
            isStart
              ? call("calendar.step.start", { step: target, override })
              : call("calendar.step.finish", { step: target })
          )
        }
        onChanged={changed}
      />
    ),
    dialogs:
      dialog === null ? null : dialog.kind === "override" ? (
        <ReasonDialog
          title="Yine de devam et"
          description={dialog.why}
          submitLabel="Yine de devam et"
          onClose={close}
          onSubmit={async (reason) => {
            await dialog.run(reason);
            changed();
          }}
        />
      ) : dialog.kind === "note" ? (
        <ProgramRecordDialog
          record="appointment"
          row={appointment}
          fields={["source_channel", "note"]}
          title={`Randevu · ${appointment.client_name}`}
          onClose={close}
          onSaved={changed}
        />
      ) : dialog.kind === "message" ? (
        <Message
          to={{
            name: appointment.client_name,
            phone: visit.phone,
            asks: visitAsks({ startsAt, services: appointment.services }),
            remind: id,
          }}
          onClose={close}
        />
      ) : dialog.kind === "deposit" ? (
        client === null ? null : (
          <DepositDialog
            client={client}
            appointment={id}
            onClose={close}
            onTaken={changed}
          />
        )
      ) : (
        <TransitionDialog
          appointment={id}
          deposit={visit?.deposit ?? 0}
          change={dialog.kind}
          onClose={close}
          onDone={changed}
        />
      ),
  };
};

const VisitBody = ({
  visit,
  round,
  onOpen,
  onStep,
  onChanged,
}: {
  readonly visit: Visit;
  readonly round: number;
  readonly onOpen: (route: Route) => void;
  readonly onStep: (step: string, isStart: boolean) => Promise<void>;
  readonly onChanged: () => void;
}): ReactElement => {
  const { term } = useEngine();
  const client = visit.appointment.client;
  const { appointment, steps, forms, badges } = visit;
  const isRunning =
    appointment.status === "arrived" || appointment.status === "in_service";
  const isGivenUp = ["cancelled", "postponed", "no_show"].includes(
    appointment.status
  );
  const facts = [
    ...(visit.closeReason === null
      ? []
      : [{ label: "Neden", value: visit.closeReason }]),
    ...(visit.overrideReason === null
      ? []
      : [{ label: "Yine de verilme nedeni", value: visit.overrideReason }]),
    ...(visit.deposit === 0
      ? []
      : [{ label: "Kapora", value: formatMoney(visit.deposit) }]),
    ...(appointment.note === null
      ? []
      : [{ label: "Not", value: appointment.note }]),
  ];
  return (
    <>
      {badges
        .filter(({ kind }) => kind === "alert")
        .map(({ text }) => (
          <Alert key={text} tone="danger">
            {text}
          </Alert>
        ))}
      {visit.needsDeposit && visit.deposit === 0 && (
        <Alert tone="warning">
          {`Bu ${term("client").toLocaleLowerCase("tr-TR")} için kapora istenmesi gerekiyor.`}
        </Alert>
      )}
      <TableCard title="Adımlar">
        <DataTable<VisitStep>
          label="Adımlar"
          rows={[...steps]}
          getRowKey={(row) => row.id}
          columns={closedColumns<VisitStep>("page", [
            {
              key: "time",
              label: "Saat",
              isAlwaysVisible: true,
              render: (row) => `${timeOf(row.startsAt)}–${timeOf(row.endsAt)}`,
            },
            {
              key: "what",
              label: term("service"),
              isAlwaysVisible: true,
              render: (row) =>
                [
                  row.attribute === null
                    ? row.serviceName
                    : `${row.serviceName}, ${row.attribute}`,
                  ...(row.stepName === row.serviceName ? [] : [row.stepName]),
                ].join(" · "),
            },
            {
              key: "who",
              label: "Kim, nerede",
              render: (row) =>
                row.resources.map(({ name }) => name).join(", ") || "–",
            },
            {
              key: "state",
              label: "Durum",
              render: (row) => {
                const isDue =
                  row.timerDueAt !== null &&
                  Date.parse(row.timerDueAt) <= visit.readAt;
                const { label, tone } = isDue
                  ? ({ label: "Süresi doldu", tone: "danger" } as const)
                  : row.status === "planned" && isGivenUp
                    ? ({ label: "Yapılmadı", tone: "neutral" } as const)
                    : STEP_STATES[row.status];
                return <StatusBadge tone={tone}>{label}</StatusBadge>;
              },
            },
            ...(isRunning
              ? [
                  {
                    key: "actions",
                    srLabel: "İşlemler",
                    isPrintHidden: true,
                    render: (row: VisitStep) =>
                      row.status === "done" ? null : (
                        <WriteButton
                          type="button"
                          variant={UIVariant.SECONDARY}
                          size={UISize.XSMALL}
                          onClick={() =>
                            onStep(row.id, row.status === "planned")
                          }
                        >
                          {row.status === "planned" ? "Adımı başlat" : "Bitir"}
                        </WriteButton>
                      ),
                  },
                ]
              : []),
          ])}
        />
      </TableCard>
      {forms.length > 0 && (
        <TableCard title="Formlar">
          <DataTable<AskedForm>
            label="Formlar"
            rows={[...forms]}
            getRowKey={(row) => `${row.form}/${row.service}`}
            columns={closedColumns<AskedForm>("computed", [
              {
                key: "name",
                label: "Form",
                isAlwaysVisible: true,
                render: (row) =>
                  row.kind === "info_consent"
                    ? `${row.name} (${row.serviceName})`
                    : row.name,
              },
              {
                key: "state",
                label: "Durum",
                render: (row) =>
                  row.signing !== null ? (
                    <StatusBadge tone="success">İmzalandı</StatusBadge>
                  ) : row.isRequired ? (
                    <StatusBadge tone="danger">Eksik</StatusBadge>
                  ) : (
                    <StatusBadge tone="neutral">İmzalanmadı</StatusBadge>
                  ),
              },
              {
                key: "actions",
                srLabel: "İşlemler",
                isPrintHidden: true,
                render: (row) =>
                  row.signing === null && appointment.client !== null ? (
                    <WriteButton
                      type="button"
                      variant={UIVariant.SECONDARY}
                      size={UISize.XSMALL}
                      onClick={() =>
                        onOpen({
                          view: "visit-sign",
                          form: row.form,
                          client: appointment.client as string,
                          appointment: appointment.id,
                          service: row.service,
                        })
                      }
                    >
                      İmzalat
                    </WriteButton>
                  ) : null,
              },
            ])}
          />
        </TableCard>
      )}
      {appointment.client !== null && (
        <VisitCards
          appointment={appointment.id}
          client={appointment.client}
          staff={steps.find(({ staff }) => staff !== null)?.staff ?? null}
          round={round}
          onChanged={onChanged}
        />
      )}
      {(facts.length > 0 || appointment.client !== null) && (
        <ContentCard title="Bilgiler">
          <FormGrid>
            {client !== null && (
              <FormGridItem span={4}>
                <ReadOnlyValue
                  label={term("client")}
                  value={
                    <Reference
                      text={appointment.client_name}
                      onOpen={() => onOpen({ view: "client", id: client })}
                    />
                  }
                />
              </FormGridItem>
            )}
            {badges
              .filter(({ kind }) => kind === "sessions")
              .map(({ text }) => (
                <FormGridItem key={text} span={4}>
                  <ReadOnlyValue label={term("package")} value={text} />
                </FormGridItem>
              ))}
            {facts.map((fact) => (
              <FormGridItem key={fact.label} span={4}>
                <ReadOnlyValue {...fact} />
              </FormGridItem>
            ))}
          </FormGrid>
        </ContentCard>
      )}
    </>
  );
};

export type { Visit, VisitView };
export { useVisit };
