import { formatDay, todayIso } from "@handijitcom/app-kit";
import {
  ContentCard,
  RecordPage,
  Reference,
  TableCard,
  useNavigation,
  WriteFormDialog,
} from "@handijitcom/app-kit/react";
import type { RecordAction } from "@handijitcom/app-kit/react";
import {
  ProgramRecordDialog,
  readAll,
  ReasonDialog,
  useEngine,
  useFormSave,
  useLoad,
  useProgramRecordCells,
} from "@handijitcom/app-kit/program-react";
import { CONSULTATION_RESULTS } from "@handijitcom/engine-salon";
import {
  DataTable,
  Field,
  FormGrid,
  FormGridItem,
  formatMoney,
  formatPhone,
  Input,
  ReadOnlyValue,
  Select,
  StatusBadge,
  toast,
} from "@handijitcom/ui";
import type { StatusTone } from "@handijitcom/ui";
import type { ReactElement } from "react";
import { useState } from "react";

import { nameLink } from "../cells";
import { useSalon } from "../context";
import { Message } from "../dialogs/message";
import { press, useOpen, useValues, useBusy } from "../kit";

import type { Route } from "../routes";
import { leadBadge } from "./FollowupsPage";

type Lead = {
  readonly id: string;
  readonly version: number;
  readonly name: string;
  readonly phone: string;
  readonly source_channel: string | null;
  readonly campaign: string | null;
  readonly interests: readonly string[];
  readonly staff: string | null;
  readonly note: string | null;
  readonly stage: string;
  readonly client: string | null;
  readonly arrived_on: string;
  readonly return_on: string | null;
  readonly lost_reason: string | null;
};
type Consultation = {
  readonly id: string;
  readonly version: number;
  readonly consulted_on: string;
  readonly quote: number | null;
  readonly objection: string | null;
  readonly note: string | null;
  readonly return_on: string | null;
  readonly result: string;
};

const TONES: Readonly<Record<string, StatusTone>> = {
  pending: "warning",
  thinking: "warning",
  no_answer: "neutral",
  declined: "neutral",
  package_sold: "success",
};
const FIELDS = [
  "name",
  "phone",
  "source_channel",
  "campaign",
  "interests",
  "staff",
  "note",
] as const;
/** Ön görüşme: what was advised and said; whose it is comes with the page. */
const CONSULTATION_FIELDS = [
  "consulted_on",
  "staff",
  "recommended",
  "quote",
  "objection",
  "note",
  "result",
  "return_on",
] as const;

type Dialog =
  | "edit"
  | "consult"
  | "lose"
  | "reopen"
  | "message"
  | { readonly consultation: Consultation };

/** Başvuru: who asked, what was talked about, and the way to a package or an appointment. */
const LeadPage = ({ id }: { readonly id: string }): ReactElement => {
  const { call, term } = useEngine();
  const { program, book, revision } = useSalon();
  const navigation = useNavigation<Route>();
  const open = useOpen();
  const channels = useValues("core.source-channel");
  const objections = useValues("core.objection");
  const { isBusy, during } = useBusy();
  const [dialog, setDialog] = useState<Dialog | null>(null);
  const load = useLoad(async () => {
    const [lead, talks, services] = await Promise.all([
      call<Lead>("leads.lead:get", id),
      readAll<Consultation>(call, "leads.consultation:list", {
        filters: { lead: [id] },
      }),
      readAll<{ id: string; name: string }>(call, "catalog.service:list"),
    ]);
    return { lead, talks, services };
  }, [id, revision]);
  const cells = useProgramRecordCells<Consultation>("consultation", {
    onChanged: load.reload,
  });
  const lead = load.data?.lead ?? null;
  const talks = load.data?.talks ?? [];
  const labelOf = (
    list: readonly { readonly id: string; readonly label: string }[],
    value: string | null
  ): string | null => list.find((each) => each.id === value)?.label ?? null;
  const interests = (lead?.interests ?? []).map(
    (each) =>
      load.data?.services.find((service) => service.id === each)?.name ?? ""
  );
  const close = (): void => setDialog(null);
  const changed = (): void => {
    close();
    load.reload();
  };
  const isOpen = lead !== null && !["won", "lost"].includes(lead.stage);
  /** Sells or books for the client of the application; one is made of it when there is none. */
  const asClient = (then: (client: string) => void): Promise<void> =>
    press(async () => {
      const { client } = await during(() =>
        call<{ client: string }>("leads.lead.client", { lead: id })
      );
      load.reload();
      then(client);
    });
  const sell = {
    label: `${term("package")} sat`,
    isWrite: true,
    isLoading: isBusy,
    onClick: () =>
      asClient((client) =>
        navigation.navigate({ view: "package-sell", client })
      ),
  };
  const consult = {
    label: "Ön görüşme yaz",
    isWrite: true,
    onClick: () => setDialog("consult"),
  };
  const nextStep = !isOpen
    ? null
    : talks.length > 0 && program.shows("packages")
      ? sell
      : consult;
  const actions: RecordAction[] =
    lead === null
      ? []
      : [
          ...(isOpen && nextStep !== consult
            ? [
                {
                  id: "consult",
                  label: consult.label,
                  isWrite: true,
                  onSelect: consult.onClick,
                },
              ]
            : []),
          ...(isOpen && nextStep !== sell && program.shows("packages")
            ? [
                {
                  id: "sell",
                  label: sell.label,
                  isWrite: true,
                  onSelect: sell.onClick,
                },
              ]
            : []),
          ...(isOpen
            ? [
                {
                  id: "book",
                  label: "Randevu ver",
                  isWrite: true,
                  onSelect: () =>
                    asClient((client) =>
                      book({ client: { id: client, name: lead.name } })
                    ),
                },
              ]
            : []),
          {
            id: "message",
            label: "Mesaj yaz",
            onSelect: () => setDialog("message"),
          },
          {
            id: "edit",
            label: "Düzenle",
            isWrite: true,
            onSelect: () => setDialog("edit"),
          },
          ...(isOpen
            ? [
                {
                  id: "lose",
                  label: "Kaybedildi",
                  isWrite: true,
                  onSelect: () => setDialog("lose"),
                },
              ]
            : lead.stage === "lost"
              ? [
                  {
                    id: "reopen",
                    label: "Yeniden aç",
                    isWrite: true,
                    onSelect: () => setDialog("reopen"),
                  },
                ]
              : []),
        ];
  return (
    <>
      <RecordPage
        title={lead?.name ?? term("lead")}
        {...(lead === null
          ? {}
          : {
              status: leadBadge(lead.stage),
              meta: `${formatPhone(lead.phone)} · ${formatDay(lead.arrived_on)} tarihinde başvurdu`,
            })}
        back={{
          label: "Takip",
          onClick: () =>
            navigation.navigate({ view: "followups", tab: "leads" }),
        }}
        {...(nextStep === null ? {} : { nextStep })}
        actions={actions}
        isLoading={load.isLoading && lead === null}
        error={load.error}
        onRetry={load.reload}
        testId="lead"
        tabs={[
          {
            id: "lead",
            label: term("lead"),
            frame: "cards",
            content:
              lead === null ? null : (
                <>
                  <ContentCard title="Bilgiler">
                    <FormGrid>
                      <FormGridItem span={4}>
                        <ReadOnlyValue
                          label="Nereden geldi"
                          value={
                            [
                              labelOf(channels, lead.source_channel),
                              lead.campaign,
                            ]
                              .filter(Boolean)
                              .join(" · ") || null
                          }
                        />
                      </FormGridItem>
                      <FormGridItem span={4}>
                        <ReadOnlyValue
                          label="İlgilendiği hizmetler"
                          value={interests.join(", ") || null}
                        />
                      </FormGridItem>
                      {lead.client !== null && (
                        <FormGridItem span={4}>
                          <ReadOnlyValue
                            label={term("client")}
                            value={
                              <Reference
                                text={lead.name}
                                onOpen={open("client", lead.client)}
                              />
                            }
                          />
                        </FormGridItem>
                      )}
                      {lead.lost_reason !== null && (
                        <FormGridItem span={12}>
                          <ReadOnlyValue
                            label="Kaybetme nedeni"
                            value={lead.lost_reason}
                          />
                        </FormGridItem>
                      )}
                      <FormGridItem span={12}>
                        <ReadOnlyValue label="Not" value={lead.note} />
                      </FormGridItem>
                    </FormGrid>
                  </ContentCard>
                  <TableCard title={term("consultation.plural")}>
                    <DataTable<Consultation>
                      label={term("consultation.plural")}
                      rows={[...talks]}
                      getRowKey={(row) => row.id}
                      emptyMessage="Henüz görüşme yazılmadı."
                      onRowActivate={(row) => setDialog({ consultation: row })}
                      columns={[
                        {
                          key: "day",
                          label: "Tarih",
                          isAlwaysVisible: true,
                          readOnly: "page",
                          render: (row) =>
                            nameLink(formatDay(row.consulted_on), () =>
                              setDialog({ consultation: row })
                            ),
                        },
                        {
                          key: "objection",
                          label: "Çekincesi",
                          ...cells("objection"),
                          render: (row) =>
                            labelOf(objections, row.objection) ?? "–",
                        },
                        {
                          key: "return",
                          label: "Dönüş günü",
                          ...cells("return_on"),
                          render: (row) =>
                            row.return_on === null
                              ? "–"
                              : formatDay(row.return_on),
                        },
                        {
                          key: "result",
                          label: "Sonuç",
                          ...cells("result"),
                          render: (row) => (
                            <StatusBadge tone={TONES[row.result] ?? "neutral"}>
                              {CONSULTATION_RESULTS.find(
                                ({ value }) => value === row.result
                              )?.label ?? ""}
                            </StatusBadge>
                          ),
                        },
                        {
                          key: "quote",
                          label: "Verilen fiyat",
                          isMoney: true,
                          ...cells("quote"),
                          render: (row) =>
                            row.quote === null ? "" : formatMoney(row.quote),
                        },
                      ]}
                    />
                  </TableCard>
                </>
              ),
          },
        ]}
      />
      {lead === null || dialog === null ? null : dialog === "edit" ? (
        <ProgramRecordDialog
          record="lead"
          row={lead}
          fields={FIELDS}
          title={lead.name}
          onClose={close}
          onSaved={changed}
        />
      ) : dialog === "consult" ? (
        <ProgramRecordDialog
          record="consultation"
          fields={CONSULTATION_FIELDS}
          initial={{
            lead: id,
            consulted_on: todayIso(),
            recommended: lead.interests,
          }}
          title={`${term("consultation")} · ${lead.name}`}
          onClose={close}
          onSaved={changed}
        />
      ) : dialog === "message" ? (
        <Message
          to={{
            name: lead.name,
            phone: lead.phone,
            asks: [
              {
                kind: "invite",
                values: { hizmet: interests[0] ?? "ön görüşme" },
              },
            ],
          }}
          onClose={close}
        />
      ) : dialog === "reopen" ? (
        <ReasonDialog
          title="Başvuruyu yeniden aç"
          submitLabel="Yeniden aç"
          onClose={close}
          onSubmit={async (reason) => {
            await call("leads.reopen", { lead: id, reason });
            changed();
          }}
        />
      ) : dialog === "lose" ? (
        <LoseDialog lead={lead} onClose={close} onDone={changed} />
      ) : (
        <ProgramRecordDialog
          record="consultation"
          row={dialog.consultation}
          fields={CONSULTATION_FIELDS}
          title={`${term("consultation")} · ${lead.name}`}
          onClose={close}
          onSaved={changed}
        />
      )}
    </>
  );
};

/** Kaybedildi: why it came to nothing. */
const LoseDialog = ({
  lead,
  onClose,
  onDone,
}: {
  readonly lead: Lead;
  readonly onClose: () => void;
  readonly onDone: () => void;
}): ReactElement => {
  const { call } = useEngine();
  const reasons = useValues("core.lost-reason");
  const [reason, setReason] = useState<string | null>(null);
  const [note, setNote] = useState("");
  const save = useFormSave(["reason"]);
  return (
    <WriteFormDialog
      isOpen
      onClose={onClose}
      title={`Kaybedildi · ${lead.name}`}
      submitLabel="Kaydet"
      isSubmitting={save.isSaving}
      isDirty={reason !== null || note !== ""}
      error={save.error}
      onSubmit={async () => {
        const isDone = await save.run(() =>
          call("leads.markLost", { lead: lead.id, reason: reason ?? "", note })
        );
        if (!isDone) return;
        toast.success("Başvuru kapandı.");
        onDone();
      }}
      size="compact"
      testId="lose-dialog"
    >
      <FormGrid>
        <FormGridItem span={12}>
          <Field label="Neden" isRequired error={save.fieldError("reason")}>
            {({ id }) => (
              <Select<string>
                id={id}
                label="Neden"
                placeholder="Seçin"
                options={reasons.map((each) => ({
                  value: each.id,
                  label: each.label,
                }))}
                value={reason}
                onChange={setReason}
              />
            )}
          </Field>
        </FormGridItem>
        <FormGridItem span={12}>
          <Field label="Not">
            {(props) => (
              <Input
                {...props}
                value={note}
                onChange={(event) => setNote(event.target.value)}
              />
            )}
          </Field>
        </FormGridItem>
      </FormGrid>
    </WriteFormDialog>
  );
};

export { LeadPage };
