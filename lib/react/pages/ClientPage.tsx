import { EVERY_DAY, formatDay, todayIso } from "@handijitcom/app-kit";
import type { Period } from "@handijitcom/app-kit";
import {
  AccountState,
  ContentCard,
  RecordPage,
  Reference,
  StatementTable,
  TableCard,
  useAcceptQuestion,
  useAccountStatus,
  useNavigation,
  useShellNavigate,
  useTabState,
  WriteButton,
  WriteFormDialog,
} from "@handijitcom/app-kit/react";
import type { StatementRow } from "@handijitcom/app-kit/react";
import {
  ListCount,
  ProgramRecordDialog,
  ReasonDialog,
  useEngine,
  useFormSave,
  useLoad,
  useMoreList,
} from "@handijitcom/app-kit/program-react";
import {
  CLIENT,
  CLIENT_STATUSES,
  DEPOSIT_STATUSES,
} from "@handijitcom/engine-salon";
import type { AppointmentStatus } from "@handijitcom/engine-salon";
import {
  Alert,
  ConfirmDialog,
  DataTable,
  Field,
  FormGrid,
  FormGridItem,
  formatMoney,
  formatPhone,
  ReadOnlyValue,
  Select,
  StatusBadge,
  toast,
  UISize,
  UIVariant,
} from "@handijitcom/ui";
import { dateCell } from "@handijitcom/ui/table-cells";
import type { StatusTone } from "@handijitcom/ui";
import type { ReactElement } from "react";
import { useState } from "react";

import { closedColumns, saveCell, useCanWrite, moneyText } from "../cells";
import { ClientCards } from "../cards";
import { MergeDialog, useMergeBack } from "../dialogs/client";
import { CollectFor } from "../dialogs/collect";
import { DepositDialog } from "../dialogs/deposit";
import { HandDebtDialog } from "../dialogs/hand-debt";
import { PaymentDialog } from "../dialogs/payment";
import { ProductField } from "../dialogs/product-field";
import { ClientForms, ClientPhotos } from "../documents";
import { act, press, useOpen, useStaff, useValues } from "../kit";
import type { AccountNow, ClientRow, Named, ReceiptListRow } from "../kit";
import type { PackageRow } from "../package";
import type { Deposit } from "../receipt";
import type { Route } from "../routes";
import { useSalon } from "../context";
import { visitBadge, whenText } from "../visit";
import { AddFollowup } from "./FollowupsPage";
import { usePackageColumns } from "./PackagesPage";
import { useReceiptColumns } from "./TillPage";

type AlertRow = {
  readonly id: string;
  readonly kind: string;
  readonly body: string;
  readonly requiresAck: boolean;
  readonly openedOn: string;
};
type Debt = {
  readonly movement: string;
  readonly receipt: string | null;
  readonly label: string;
  /** What its receipt was cut for, and what it came to. */
  readonly work: string;
  readonly total: number;
  readonly date: string;
  readonly open: number;
  readonly dueOn: string | null;
  readonly isOverdue: boolean;
};
/** `party.client.summary`. */
type Summary = {
  readonly client: ClientRow & {
    readonly preferred_staff: string | null;
    readonly preferred_channel: string | null;
    readonly skin_type: string | null;
    readonly tax_number: string | null;
  };
  readonly preferredStaff: string | null;
  readonly account: AccountNow;
  readonly alerts: readonly AlertRow[];
  /** What the later modules know of the client; none of theirs without the module. */
  readonly visits?: readonly ComingVisit[];
  readonly noShows?: number;
  readonly needsDeposit?: boolean;
  readonly advised?: readonly Advised[];
};
type ComingVisit = {
  readonly id: string;
  readonly startsAt: string;
  readonly status: AppointmentStatus;
  readonly services: string;
  readonly staff: string | null;
};
/** A product the salon told the client to use at home. */
type Advised = {
  readonly id: string;
  readonly name: string;
  readonly product: string;
  readonly on: string;
  readonly status: "open" | "sold";
  readonly renewOn: string | null;
  readonly staff: string | null;
};
type StatementLine = Omit<StatementRow, "document"> & {
  readonly document: string;
  readonly documentId: string;
  /** Its number alone; "" for one without a number. */
  readonly no: string;
};

const CARD_FIELDS = [
  "name",
  "phone",
  "email",
  "gender",
  "birth_date",
  "source_channel",
  "preferred_staff",
  "skin_type",
  "client_status",
  "deposit_required",
  "opening_balance",
  "warning_note",
] as const;
/** What an invoice's e-document needs of the client, in its own dialog. */
const INVOICE_FIELDS = [
  "e_invoice",
  "tax_number",
  "tax_office",
  "address",
  "district",
  "city",
] as const;

const DEPOSIT_TONES: Readonly<Record<string, StatusTone>> = {
  requested: "warning",
  held: "info",
  applied: "success",
  refunded: "neutral",
  forfeited: "neutral",
};

type Dialog =
  | {
      readonly kind:
        | "edit"
        | "invoice"
        | "collect"
        | "deposit"
        | "merge"
        | "alert"
        | "advise"
        | "followup"
        | "remove";
    }
  | { readonly kind: "close-alert"; readonly alert: AlertRow }
  | { readonly kind: "forfeit" | "return-deposit"; readonly deposit: Deposit }
  | { readonly kind: "payment"; readonly movement: string }
  /** Borç yaz; with its id, one opened from the statement. */
  | { readonly kind: "charge"; readonly debt?: string };

/** Müşteri: the card, the visits and the account; what must be known stands on top. */
const ClientPage = ({
  id,
  tab = "summary",
}: {
  readonly id: string;
  readonly tab?: string;
}): ReactElement => {
  const { call, term, lower } = useEngine();
  const ask = useAcceptQuestion();
  const navigation = useNavigation<Route>();
  const openInShell = useShellNavigate<Route>();
  const { book, program, revision, slots } = useSalon();
  const has = program.isModuleOn;
  const [dialog, setDialog] = useState<Dialog | null>(null);
  // What the tabs read again after an act.
  const [round, setRound] = useState(0);
  const load = useLoad(
    () => call<Summary>("party.client.summary", { client: id }),
    [id, round, revision]
  );
  const summary = load.data;
  const client = summary?.client ?? null;
  const balance = {
    balance: summary?.account.balance ?? 0,
    dueDate: summary?.account.dueDate ?? null,
    overdueAmount: summary?.account.overdueAmount ?? 0,
    today: todayIso(),
  };
  const status = useAccountStatus(balance);
  const named: Named = { id, name: client?.name ?? "" };
  const close = (): void => setDialog(null);
  const changed = (): void => {
    close();
    setRound((value) => value + 1);
  };
  const mergeBack = useMergeBack(
    id,
    `${String(round)}:${String(revision)}`,
    changed
  );
  const newReceipt = {
    label: "Yeni fiş",
    onClick: () =>
      act(async () => {
        const made = await call<{ id: string }>("billing.receipt:save", {
          client: id,
        });
        navigation.navigate({ view: "receipt", id: made.id });
      }).then(() => undefined),
  };
  const owes = balance.balance > 0;
  const collect = {
    label: "Tahsil et",
    onClick: () => setDialog({ kind: "collect" }),
  };
  const booking = {
    label: "Randevu ver",
    onClick: () => book({ client: named }),
  };
  // The account's own step on its tab; elsewhere the next visit.
  const [first, ...others] =
    owes && tab === "account"
      ? [collect, ...(has("calendar") ? [booking] : []), newReceipt]
      : [
          ...(has("calendar") ? [booking] : []),
          ...(owes ? [collect] : []),
          newReceipt,
        ];
  return (
    <>
      <RecordPage
        title={client?.name ?? term("client")}
        {...(client === null
          ? {}
          : {
              status,
              meta: [
                client.client_no,
                client.phone === null ? null : formatPhone(client.phone),
                client.last_visit === null
                  ? "Henüz gelmedi"
                  : `Son ziyaret ${formatDay(client.last_visit)}`,
              ]
                .filter(Boolean)
                .join(" · "),
            })}
        back={{
          label: term("client.plural"),
          onClick: () => navigation.navigate({ view: "clients" }),
        }}
        nextStep={{ ...(first as typeof newReceipt), isWrite: true }}
        actions={[
          ...others.map(({ label, onClick }) => ({
            id: label,
            label,
            isWrite: true,
            onSelect: onClick,
          })),
          ...(program.shows("packages")
            ? [
                {
                  id: "sell",
                  label: `${term("package")} sat`,
                  isWrite: true,
                  onSelect: () =>
                    navigation.navigate({ view: "package-sell", client: id }),
                },
              ]
            : []),
          {
            id: "edit",
            label: "Düzenle",
            isWrite: true,
            onSelect: () => setDialog({ kind: "edit" }),
          },
          {
            id: "alert",
            label: "Uyarı ekle",
            isWrite: true,
            onSelect: () => setDialog({ kind: "alert" }),
          },
          {
            id: "deposit",
            label: "Kapora al",
            isWrite: true,
            onSelect: () => setDialog({ kind: "deposit" }),
          },
          ...(has("followups")
            ? [
                {
                  id: "followup",
                  label: "Yeni takip",
                  isWrite: true,
                  onSelect: () => setDialog({ kind: "followup" }),
                },
              ]
            : []),
          ...(has("stock")
            ? [
                {
                  id: "advise",
                  label: "Ürün öner",
                  isWrite: true,
                  onSelect: () => setDialog({ kind: "advise" }),
                },
              ]
            : []),
          {
            id: "charge",
            label: "Borç yaz",
            isWrite: true,
            onSelect: () => setDialog({ kind: "charge" }),
          },
          {
            id: "invoice",
            label: "Fatura bilgileri",
            isWrite: true,
            onSelect: () => setDialog({ kind: "invoice" }),
          },
          {
            id: "merge",
            label: "Aynı kişiyi birleştir",
            isWrite: true,
            onSelect: () => setDialog({ kind: "merge" }),
          },
          ...mergeBack.actions,
          {
            id: "remove",
            label: `${term("client.acc").charAt(0).toLocaleUpperCase("tr-TR")}${term("client.acc").slice(1)} sil`,
            isWrite: true,
            isDanger: true,
            onSelect: () => setDialog({ kind: "remove" }),
          },
        ]}
        activeTabId={tab}
        onTabChange={(next) =>
          navigation.replace({ view: "client", id, tab: next })
        }
        isLoading={load.isLoading && summary === null}
        error={load.error}
        onRetry={load.reload}
        testId="client"
        tabs={[
          {
            id: "summary",
            label: "Özet",
            frame: "cards",
            content:
              summary === null ? null : (
                <SummaryTab
                  summary={summary}
                  balance={balance}
                  onCloseAlert={(alert) =>
                    setDialog({ kind: "close-alert", alert })
                  }
                  onChanged={changed}
                />
              ),
          },
          {
            id: "visits",
            label: term("visit.plural"),
            frame: "cards",
            content: <VisitsTab key={round} client={id} />,
          },
          ...(has("cards")
            ? [
                {
                  id: "cards",
                  label: term("card.plural"),
                  frame: "cards" as const,
                  content: <ClientCards client={id} />,
                },
              ]
            : []),
          ...(has("attachments")
            ? [
                {
                  id: "photos",
                  label: "Fotoğraflar",
                  frame: "cards" as const,
                  content: <ClientPhotos client={id} />,
                },
              ]
            : []),
          ...(has("documents")
            ? [
                {
                  id: "forms",
                  label: "Formlar",
                  frame: "cards" as const,
                  content: <ClientForms client={id} />,
                },
              ]
            : []),
          ...(program.shows("packages")
            ? [
                {
                  id: "packages",
                  label: term("package.plural"),
                  frame: "cards" as const,
                  content: <PackagesTab client={id} />,
                },
              ]
            : []),
          ...(slots.clientTabs ?? []).map(({ render, ...slot }) => ({
            ...slot,
            frame: "cards" as const,
            content: render(id),
          })),
          {
            id: "account",
            label: "Hesap",
            frame: "cards",
            content: (
              <AccountTab
                key={round}
                client={id}
                onCharge={(debt) => setDialog({ kind: "charge", debt })}
                onPayment={(movement) =>
                  setDialog({ kind: "payment", movement })
                }
                onDue={load.reload}
                onForfeit={(deposit) => setDialog({ kind: "forfeit", deposit })}
                onReturn={(deposit) =>
                  setDialog({ kind: "return-deposit", deposit })
                }
              />
            ),
          },
        ]}
      />
      {mergeBack.dialog}
      {client === null || dialog === null ? null : dialog.kind === "edit" ? (
        <ProgramRecordDialog
          record="client"
          row={client}
          // Only a business whose devices are matched with it asks for the skin's type.
          fields={
            program.shows("skinTypes")
              ? CARD_FIELDS
              : CARD_FIELDS.filter((field) => field !== "skin_type")
          }
          title={client.name}
          onClose={close}
          onSaved={changed}
        />
      ) : dialog.kind === "invoice" ? (
        <ProgramRecordDialog
          record="client"
          row={client}
          fields={INVOICE_FIELDS}
          title={`Fatura bilgileri · ${client.name}`}
          onClose={close}
          onSaved={changed}
        />
      ) : dialog.kind === "collect" ? (
        <CollectFor
          client={named}
          suggested={balance.balance}
          onClose={close}
          onCollected={changed}
        />
      ) : dialog.kind === "deposit" ? (
        <DepositDialog client={named} onClose={close} onTaken={changed} />
      ) : dialog.kind === "merge" ? (
        <MergeDialog
          keep={named}
          phone={client.phone}
          onClose={close}
          onMerged={changed}
        />
      ) : dialog.kind === "alert" ? (
        <ProgramRecordDialog
          record="client_alert"
          fields={["alert_kind", "body", "requires_ack"]}
          initial={{ client: id }}
          title={`Uyarı ekle · ${client.name}`}
          onClose={close}
          onSaved={changed}
        />
      ) : dialog.kind === "advise" ? (
        <AdviseDialog client={named} onClose={close} onSaved={changed} />
      ) : dialog.kind === "followup" ? (
        <AddFollowup client={named} onClose={close} onAdded={changed} />
      ) : dialog.kind === "charge" ? (
        <HandDebtDialog
          owner={{ client: id }}
          name={client.name}
          debt={dialog.debt}
          onClose={close}
          onDone={changed}
        />
      ) : dialog.kind === "payment" ? (
        <PaymentDialog
          movement={dialog.movement}
          onClose={close}
          onChanged={changed}
        />
      ) : dialog.kind === "close-alert" ? (
        <ReasonDialog
          title="Uyarıyı kapat"
          description={dialog.alert.body}
          submitLabel="Uyarıyı kapat"
          onClose={close}
          onSubmit={async (reason) => {
            await call("party.alert.close", {
              alert: dialog.alert.id,
              reason,
            });
            toast.success("Uyarı kapatıldı.");
            changed();
          }}
        />
      ) : dialog.kind === "return-deposit" ? (
        <ConfirmDialog
          isOpen
          title={`${formatMoney(dialog.deposit.amount)} kapora geri verilsin mi?`}
          description="Para bugün, alındığı kasadan çıkar."
          confirmLabel="Geri ver"
          onClose={close}
          onConfirm={async () => {
            await act(async () => {
              const given = await ask((yes) =>
                call<object>("billing.collect.reverse", {
                  movement: dialog.deposit.movement,
                  reason: "Kapora geri verildi",
                  ...yes,
                })
              );
              if (given === null) return;
              toast.success("Kapora geri verildi.");
              changed();
            });
          }}
        />
      ) : dialog.kind === "forfeit" ? (
        <ReasonDialog
          title="Kaporayı yak"
          description={`${formatMoney(dialog.deposit.amount)} kapora salonda kalır; ${lower("client")} artık kullanamaz.`}
          submitLabel="Kaporayı yak"
          onClose={close}
          onSubmit={async (reason) => {
            await call("billing.deposit.forfeit", {
              deposit: dialog.deposit.id,
              reason,
            });
            toast.success("Kapora yandı.");
            changed();
          }}
        />
      ) : (
        <ConfirmDialog
          isOpen
          variant="destructive"
          title={`${client.name} silinsin mi?`}
          description="Listeden kalkar; fişleri ve hesap hareketleri kayıtlarda durur."
          confirmLabel="Sil"
          onClose={close}
          onConfirm={async () => {
            await act(async () => {
              const gone = await call<{ version: number }>(
                "party.client:remove",
                { id, version: client.version }
              );
              navigation.replace({ view: "clients" });
              toast.success(`${client.name} silindi.`, {
                action: {
                  label: "Geri al",
                  onClick: () =>
                    void act(async () => {
                      await call("party.client:restore", {
                        id,
                        version: gone.version,
                      });
                      openInShell({ view: "client", id });
                    }),
                },
              });
            });
          }}
        />
      )}
    </>
  );
};

const CHANNEL = CLIENT.fields["preferred_channel"];
/** The way of contact a client prefers, in words. */
const channelLabel = (channel: string | null): string | null => {
  const found =
    CHANNEL?.kind === "choice"
      ? CHANNEL.options.find(({ value }) => value === channel)
      : undefined;
  return typeof found?.label === "string" ? found.label : null;
};

/** Özet: the open alerts, what is owed and the card. */
const SummaryTab = ({
  summary: {
    client,
    alerts,
    preferredStaff,
    visits = [],
    noShows = 0,
    needsDeposit = false,
    advised = [],
  },
  balance,
  onCloseAlert,
  onChanged,
}: {
  readonly summary: Summary;
  readonly balance: Parameters<typeof AccountState>[0]["balance"];
  readonly onCloseAlert: (alert: AlertRow) => void;
  readonly onChanged: () => void;
}): ReactElement => {
  const { call, lower, term } = useEngine();
  const navigation = useNavigation<Route>();
  const open = useOpen();
  const { program } = useSalon();
  const skinTypes = useValues("core.eligibility-tag");
  const statusLabel = CLIENT_STATUSES.find(
    ({ value }) => value === client.client_status
  )?.label;
  return (
    <>
      {client.warning_note !== null && (
        <Alert tone="warning" title="Uyarı notu">
          {client.warning_note}
        </Alert>
      )}
      {alerts.map((alert) => (
        <Alert
          key={alert.id}
          tone="danger"
          title={`${alert.kind} · ${formatDay(alert.openedOn)}`}
          action={
            <WriteButton
              type="button"
              variant={UIVariant.SECONDARY}
              size={UISize.XSMALL}
              onClick={() => onCloseAlert(alert)}
            >
              Kapat
            </WriteButton>
          }
        >
          {alert.body}
        </Alert>
      ))}
      {needsDeposit && (
        <Alert tone="warning">
          {`Bu ${lower("client")} için kapora isteyin${noShows > 0 ? `; ${String(noShows)} kez gelmedi` : ""}.`}
        </Alert>
      )}
      <ContentCard title="Güncel borç" testId="client-balance">
        <AccountState balance={balance} />
      </ContentCard>
      {visits.length > 0 && (
        <TableCard title="Gelecek randevular">
          <DataTable<ComingVisit>
            label="Gelecek randevular"
            rows={[...visits]}
            getRowKey={(row) => row.id}
            onRowActivate={(row) =>
              navigation.navigate({ view: "appointment", id: row.id })
            }
            columns={closedColumns<ComingVisit>("page", [
              {
                key: "when",
                label: "Gün ve saat",
                isAlwaysVisible: true,
                render: (row) => whenText(row.startsAt),
              },
              {
                key: "what",
                label: term("service"),
                isAlwaysVisible: true,
                render: (row) => row.services,
              },
              {
                key: "staff",
                label: term("staff"),
                render: (row) => row.staff ?? "",
              },
              {
                key: "status",
                label: "Durum",
                render: (row) => {
                  const { label, tone } = visitBadge(row.status);
                  return <StatusBadge tone={tone}>{label}</StatusBadge>;
                },
              },
            ])}
          />
        </TableCard>
      )}
      {advised.length > 0 && (
        <TableCard title="Önerilen ürünler">
          <DataTable<Advised>
            label="Önerilen ürünler"
            rows={[...advised]}
            getRowKey={(row) => row.id}
            onRowActivate={(row) =>
              navigation.navigate({ view: "product", id: row.product })
            }
            columns={closedColumns<Advised>("log", [
              {
                key: "name",
                label: term("product"),
                isAlwaysVisible: true,
                render: (row) => row.name,
              },
              {
                key: "on",
                label: "Önerildiği gün",
                render: (row) => formatDay(row.on),
              },
              {
                key: "state",
                label: "Durum",
                render: (row) =>
                  row.status === "open"
                    ? "Almadı"
                    : row.renewOn === null
                      ? "Aldı"
                      : `Aldı, ${formatDay(row.renewOn)} yenilenir`,
              },
              {
                key: "actions",
                srLabel: "İşlemler",
                isPrintHidden: true,
                render: (row) => (
                  <WriteButton
                    type="button"
                    variant={UIVariant.GHOST}
                    size={UISize.XSMALL}
                    onClick={(event) => {
                      event.stopPropagation();
                      return press(async () => {
                        await call("stock.recommend.dismiss", {
                          recommendation: row.id,
                        });
                        onChanged();
                      });
                    }}
                  >
                    Kaldır
                  </WriteButton>
                ),
              },
            ])}
          />
        </TableCard>
      )}
      <ContentCard title="Bilgiler">
        <FormGrid>
          <FormGridItem span={4}>
            <ReadOnlyValue
              label="Telefon"
              value={client.phone === null ? null : formatPhone(client.phone)}
            />
          </FormGridItem>
          <FormGridItem span={4}>
            <ReadOnlyValue label="E-posta" value={client.email} />
          </FormGridItem>
          <FormGridItem span={4}>
            <ReadOnlyValue
              label="Doğum tarihi"
              value={
                client.birth_date === null ? null : formatDay(client.birth_date)
              }
            />
          </FormGridItem>
          <FormGridItem span={4}>
            <ReadOnlyValue label="Durum" value={statusLabel ?? null} />
          </FormGridItem>
          <FormGridItem span={4}>
            <ReadOnlyValue
              label="Tercih ettiği çalışan"
              value={
                preferredStaff === null ? null : (
                  <Reference
                    text={preferredStaff}
                    onOpen={open("employee", client.preferred_staff)}
                  />
                )
              }
            />
          </FormGridItem>
          {/* No form asks for it any more; what an older card says is still read. */}
          {client.preferred_channel !== null && (
            <FormGridItem span={4}>
              <ReadOnlyValue
                label="İletişim tercihi"
                value={channelLabel(client.preferred_channel)}
              />
            </FormGridItem>
          )}
          {program.shows("skinTypes") && (
            <FormGridItem span={4}>
              <ReadOnlyValue
                label={term("eligibilityTag")}
                value={
                  skinTypes.find(({ id }) => id === client.skin_type)?.label ??
                  null
                }
              />
            </FormGridItem>
          )}
          <FormGridItem span={4}>
            <ReadOnlyValue
              label="Ziyaret"
              value={String(client.visit_count ?? 0)}
            />
          </FormGridItem>
        </FormGrid>
      </ContentCard>
    </>
  );
};

/** Ürün öner: what the client should use at home. */
const AdviseDialog = ({
  client,
  onClose,
  onSaved,
}: {
  readonly client: Named;
  readonly onClose: () => void;
  readonly onSaved: () => void;
}): ReactElement => {
  const { call, term } = useEngine();
  const people = useStaff();
  const [product, setProduct] = useState<Named | null>(null);
  const [staff, setStaff] = useState("");
  const save = useFormSave(["product"]);
  return (
    <WriteFormDialog
      isOpen
      onClose={onClose}
      title={`Ürün öner · ${client.name}`}
      submitLabel="Kaydet"
      isSubmitting={save.isSaving}
      error={save.error}
      onSubmit={async () => {
        const isDone = await save.run(() =>
          call("stock.recommend", {
            client: client.id,
            product: product?.id ?? "",
            staff: staff === "" ? null : staff,
          })
        );
        if (!isDone) return;
        toast.success(
          "Öneri yazıldı; alınca yenileme günü kendiliğinden hesaplanır."
        );
        onSaved();
      }}
      size="compact"
      testId="advise-dialog"
    >
      <FormGrid>
        <FormGridItem span={12}>
          <ProductField
            value={product}
            onChange={setProduct}
            error={save.fieldError("product")}
          />
        </FormGridItem>
        <FormGridItem span={12}>
          <Field label="Öneren">
            {({ id }) => (
              <Select<string>
                id={id}
                label={term("staff")}
                options={[
                  { value: "", label: "Seçilmedi" },
                  ...people.map((each) => ({
                    value: each.id,
                    label: each.name,
                  })),
                ]}
                value={staff}
                onChange={setStaff}
              />
            )}
          </Field>
        </FormGridItem>
      </FormGrid>
    </WriteFormDialog>
  );
};

/** Paketler: what the client bought, those still used first. */
const PackagesTab = ({ client }: { readonly client: string }): ReactElement => {
  const { term, lower } = useEngine();
  const navigation = useNavigation<Route>();
  const { revision } = useSalon();
  const columns = usePackageColumns(true);
  const list = useMoreList<PackageRow>(
    "packages.package:list",
    { filters: { client: [client] } },
    [revision]
  );
  return (
    <TableCard
      title={term("package.plural")}
      toolbar={
        <WriteButton
          type="button"
          variant={UIVariant.SECONDARY}
          size={UISize.SMALL}
          onClick={() => navigation.navigate({ view: "package-sell", client })}
        >
          {`${term("package")} sat`}
        </WriteButton>
      }
      footer={<ListCount list={list} />}
    >
      <DataTable<PackageRow>
        label={term("package.plural")}
        rows={list.data?.rows ?? []}
        getRowKey={(row) => row.id}
        isLoading={list.isLoading}
        error={list.error}
        emptyMessage={`Henüz ${lower("package")} almadı.`}
        onRowActivate={(row) =>
          navigation.navigate({ view: "package", id: row.id })
        }
        columns={columns}
      />
    </TableCard>
  );
};

/** `calendar.visits`: a day the client had something done on. */
type VisitDay = {
  readonly id: string;
  readonly services: string;
  readonly staff: string;
  readonly appointment: string | null;
  readonly total: number;
  readonly receipts: readonly {
    readonly id: string;
    readonly number: string;
  }[];
};

/** Ziyaretler: the days the card's count counts, then every receipt with the refunds and the open. */
const VisitsTab = ({ client }: { readonly client: string }): ReactElement => {
  const { call, term } = useEngine();
  const navigation = useNavigation<Route>();
  const open = useOpen();
  const visits = useLoad(
    () => call<readonly VisitDay[]>("calendar.visits", { client }),
    [client]
  );
  const receipts = useMoreList<ReceiptListRow>("billing.receipt:list", {
    filters: { client: [client] },
  });
  const columns = useReceiptColumns(receipts.reload, true);
  return (
    <>
      <TableCard title={term("visit.plural")}>
        <DataTable<VisitDay>
          label={term("visit.plural")}
          rows={visits.data ?? []}
          getRowKey={(row) => row.id}
          isLoading={visits.isLoading}
          error={visits.error}
          emptyMessage="Henüz ziyareti yok."
          columns={closedColumns<VisitDay>("log", [
            {
              key: "day",
              label: "Tarih",
              isAlwaysVisible: true,
              render: (row) => (
                <Reference
                  text={formatDay(row.id)}
                  onOpen={
                    row.appointment === null
                      ? open("receipt", row.receipts[0]?.id ?? null)
                      : open("appointment", row.appointment)
                  }
                />
              ),
            },
            {
              // A long text takes a second line: the amounts after it stay in sight at 1280 pixels.
              key: "services",
              isWrapped: true,
              label: "Yapılanlar",
              // A visit without a service is a sale at the till.
              render: (row) => row.services || "Yalnız satış",
            },
            {
              key: "staff",
              label: term("staff"),
              render: (row) => row.staff || "",
            },
            {
              key: "total",
              label: "Tutar",
              isMoney: true,
              render: (row) => moneyText(row.total),
            },
            {
              key: "receipt",
              label: "Fiş",
              render: (row) =>
                row.receipts.length === 0
                  ? "Açılmadı"
                  : row.receipts
                      .map(({ number }) => number || "Açık fiş")
                      .join(", "),
            },
          ])}
        />
      </TableCard>
      <TableCard title="Fişler" footer={<ListCount list={receipts} />}>
        <DataTable<ReceiptListRow>
          label="Fişler"
          rows={receipts.data?.rows ?? []}
          getRowKey={(row) => row.id}
          isLoading={receipts.isLoading}
          error={receipts.error}
          emptyMessage="Henüz fişi yok."
          onRowActivate={(row) =>
            navigation.navigate({ view: "receipt", id: row.id })
          }
          columns={columns}
        />
      </TableCard>
    </>
  );
};

/** Hesap: the open debts with their days, the deposits and every movement with its document. */
const AccountTab = ({
  client,
  onCharge,
  onPayment,
  onDue,
  onForfeit,
  onReturn,
}: {
  readonly client: string;
  /** A debt written by hand is opened, to be corrected or deleted. */
  readonly onCharge: (debt: string) => void;
  readonly onPayment: (movement: string) => void;
  /** The day of a debt changed: what is late may read otherwise. */
  readonly onDue: () => void;
  readonly onForfeit: (deposit: Deposit) => void;
  readonly onReturn: (deposit: Deposit) => void;
}): ReactElement => {
  const { call, print, excel } = useEngine();
  const open = useOpen();
  const [range, setRange] = useTabState<Period>("period", EVERY_DAY);
  const period = {
    ...(range.from === null ? {} : { from: range.from }),
    ...(range.to === null ? {} : { to: range.to }),
  };
  const state = useLoad(
    () => call<{ debts: readonly Debt[] }>("party.account.state", { client }),
    [client]
  );
  const deposits = useLoad(
    () => call<readonly Deposit[]>("billing.deposit.list", { client }),
    [client]
  );
  const statement = useLoad(
    () =>
      call<{ opening: number; rows: readonly StatementLine[] }>(
        "party.account.statement",
        {
          client,
          ...period,
        }
      ),
    [client, range.from, range.to]
  );
  /** A row opens its document: the receipt, the invoice, the payment. */
  const openerOf = (line: StatementLine): (() => void) | undefined =>
    line.document === "receipt" || line.document === "invoice"
      ? open(line.document, line.documentId)
      : line.document === "collection"
        ? () => onPayment(line.documentId)
        : line.document === "charge"
          ? () => onCharge(line.documentId)
          : undefined;
  const statementItem = {
    output: "account-statement",
    record: client,
    params: period,
  };
  const debts = state.data?.debts ?? [];
  const canWrite = useCanWrite();
  const saveDue = (
    { movement }: Debt,
    dueOn: string | null
  ): Promise<string | null> =>
    saveCell(async () => {
      await call("party.account.due", { client, movement, dueOn });
      state.reload();
      statement.reload();
      onDue();
    });
  const taken = deposits.data ?? [];
  return (
    <>
      {debts.length > 0 && (
        <TableCard title="Açık borçlar">
          <DataTable<Debt>
            label="Açık borçlar"
            rows={debts}
            getRowKey={(row) => row.movement}
            columns={[
              {
                key: "label",
                label: "Belge",
                readOnly: "final",
                isAlwaysVisible: true,
                render: (row) => (
                  <Reference
                    text={row.label}
                    onOpen={open("receipt", row.receipt)}
                  />
                ),
              },
              ...(debts.some(({ work }) => work !== "")
                ? [
                    {
                      // A long text takes a second line: the amounts after it stay in sight at 1280 pixels.
                      key: "work",
                      isWrapped: true,
                      label: "Yapılanlar",
                      readOnly: "final" as const,
                      render: (row: Debt) => row.work,
                    },
                  ]
                : []),
              {
                key: "total",
                label: "Tutar",
                isMoney: true,
                readOnly: "final",
                render: (row) => formatMoney(row.total),
              },
              ...(debts.some(({ open: left, total }) => total > left)
                ? [
                    {
                      key: "paid",
                      label: "Ödenen",
                      isMoney: true,
                      readOnly: "computed" as const,
                      render: ({ open: left, total }: Debt) =>
                        total > left ? formatMoney(total - left) : "",
                    },
                  ]
                : []),
              {
                key: "open",
                label: "Kalan",
                isMoney: true,
                readOnly: "computed",
                render: (row) => <strong>{formatMoney(row.open)}</strong>,
              },
              {
                key: "date",
                label: "Tarih",
                readOnly: "final",
                render: (row) => formatDay(row.date),
              },
              {
                key: "due",
                label: "Ödeme tarihi",
                edit: dateCell<Debt>({
                  canEdit: () => canWrite,
                  min: todayIso(),
                  placeholder: "Tarih yazın",
                  value: (row) => row.dueOn,
                  onSave: saveDue,
                }),
                render: (row) =>
                  row.dueOn === null ? (
                    ""
                  ) : row.isOverdue ? (
                    <StatusBadge tone="danger">
                      {formatDay(row.dueOn)}
                    </StatusBadge>
                  ) : (
                    formatDay(row.dueOn)
                  ),
              },
            ]}
          />
        </TableCard>
      )}
      {taken.length > 0 && (
        <TableCard title="Kaporalar">
          <DataTable<Deposit>
            label="Kaporalar"
            rows={taken}
            getRowKey={(row) => row.id}
            onRowActivate={(row) => onPayment(row.movement)}
            columns={closedColumns<Deposit>("log", [
              {
                key: "date",
                label: "Tarih",
                isAlwaysVisible: true,
                render: (row) => formatDay(row.date),
              },
              {
                key: "amount",
                label: "Tutar",
                isMoney: true,
                render: (row) => formatMoney(row.amount),
              },
              {
                key: "status",
                label: "Durum",
                render: (row) => (
                  <StatusBadge tone={DEPOSIT_TONES[row.status] ?? "neutral"}>
                    {DEPOSIT_STATUSES[row.status] ?? ""}
                  </StatusBadge>
                ),
              },
              {
                key: "actions",
                srLabel: "İşlemler",
                isPrintHidden: true,
                render: (row) =>
                  row.status === "held" ? (
                    <span className="salon-actions salon-actions--row">
                      <WriteButton
                        type="button"
                        variant={UIVariant.SECONDARY}
                        size={UISize.XSMALL}
                        onClick={(event) => {
                          event.stopPropagation();
                          onReturn(row);
                        }}
                      >
                        Geri ver
                      </WriteButton>
                      <WriteButton
                        type="button"
                        variant={UIVariant.GHOST}
                        size={UISize.XSMALL}
                        onClick={(event) => {
                          event.stopPropagation();
                          onForfeit(row);
                        }}
                      >
                        Kaporayı yak
                      </WriteButton>
                    </span>
                  ) : null,
              },
            ])}
          />
        </TableCard>
      )}
      <StatementTable
        rows={(statement.data?.rows ?? []).map((line) => {
          const onOpen = openerOf(line);
          return {
            ...line,
            document: {
              label: line.no,
              ...(onOpen === undefined ? {} : { onOpen }),
            },
          };
        })}
        opening={statement.data?.opening ?? 0}
        range={range}
        onRangeChange={setRange}
        onPrint={() => print(statementItem)}
        onExport={() => excel(statementItem)}
        isLoading={statement.isLoading && statement.data === null}
        error={statement.error}
        onRetry={statement.reload}
        emptyText={
          range.from === null && range.to === null
            ? "Henüz hareket yok."
            : "Bu tarihler arasında hareket yok."
        }
      />
    </>
  );
};

export { ClientPage };
