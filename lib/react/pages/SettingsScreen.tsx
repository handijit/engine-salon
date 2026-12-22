import type { ProgramBridge } from "@handijitcom/app-kit";
import {
  BackupSettings,
  ExportSettings,
  ImportSettings,
  LICENSE_SECTION,
  LicenseSettingsSection,
  RecordListSettings,
  SampleSettings,
  useCompanySettings,
  useEngine,
  useMessageTextSettings,
} from "@handijitcom/app-kit/program-react";
import {
  SettingsPage,
  useNavigation,
  WriteButton,
  WriteFormDialog,
} from "@handijitcom/app-kit/react";
import {
  ALL_RECORDS,
  CARD_KINDS,
  COMMISSION_KINDS,
  FORM_KINDS,
  isImported,
  RESOURCE_KINDS,
  MESSAGE_TEXTS,
} from "@handijitcom/engine-salon";
import type { SalonModule } from "@handijitcom/engine-salon";
import {
  FormGrid,
  FormGridItem,
  formatMoney,
  StatusBadge,
  UISize,
  UIVariant,
} from "@handijitcom/ui";
import type { DataTableColumn } from "@handijitcom/ui";
import type { FC, ReactElement } from "react";
import { useState } from "react";

import type { Route, SettingsSection } from "../routes";
import { useSalon } from "../context";
import { useSave } from "../kit";
import { NumberField } from "../number-field";
import { FollowupSettings } from "./followup-settings";
import { useHoursSettings } from "./hours-settings";
import { ServiceSettings } from "./service-settings";
import {
  DEPOSIT,
  DISCOUNT,
  PACKAGES,
  useEventSteps,
  useNumberSettings,
  usePublishPlace,
} from "./value-settings";

type SettingsScreenProps = {
  readonly bridge: ProgramBridge;
  readonly section?: SettingsSection;
};

/** From this share of its limit on a device is said to be near its maintenance. */
const COUNTER_WARNING = 0.9;

const HAS_IMPORT = ALL_RECORDS.some(isImported);

type NamedRow = {
  readonly id: string;
  readonly name: string;
  readonly active?: boolean;
};
type PlaceRow = NamedRow & {
  readonly kind: string;
  readonly capacity: number;
  readonly counter: number | null;
  readonly counter_limit: number | null;
};
type ValueRow = {
  readonly id: string;
  readonly label: string;
  readonly active: boolean;
};

const used = <
  Row extends { readonly active?: boolean },
>(): DataTableColumn<Row> => ({
  key: "active",
  label: "Kullanımda",
  render: (row) => (row.active === false ? "Hayır" : "Evet"),
});
const nameColumn: DataTableColumn<NamedRow> = {
  key: "name",
  label: "Ad",
  isAlwaysVisible: true,
  render: (row) => row.name,
};

/** A value list of the salon (service groups, roles): its words, changed in place. */
const ValueList = ({
  record,
  term: key,
}: {
  readonly record: string;
  readonly term: string;
}): ReactElement => {
  const { term, lower } = useEngine();
  return (
    <RecordListSettings<ValueRow>
      record={record}
      label={term(`${key}.plural`)}
      addLabel={`${term(key)} ekle`}
      emptyMessage={`Henüz ${lower(key)} yok.`}
      columns={[
        {
          key: "label",
          label: term(key),
          isAlwaysVisible: true,
          render: (row) => row.label,
        },
        used<ValueRow>(),
      ]}
    />
  );
};

/** The counter of a device as its own screen shows it. */
const CounterDialog = ({
  device,
  onClose,
  onSaved,
}: {
  readonly device: PlaceRow;
  readonly onClose: () => void;
  readonly onSaved: () => void;
}): ReactElement => {
  const { call } = useEngine();
  const [counter, setCounter] = useState<number | null>(device.counter);
  const save = useSave(["counter"]);
  return (
    <WriteFormDialog
      isOpen
      onClose={onClose}
      title={`Sayacı yaz · ${device.name}`}
      submitLabel="Kaydet"
      isSubmitting={save.isSaving}
      error={save.error}
      onSubmit={async () => {
        const isDone = await save.run(() =>
          call("resources.counter.post", {
            resource: device.id,
            counter: counter ?? -1,
          })
        );
        if (isDone) onSaved();
      }}
      size="compact"
      testId="counter-dialog"
    >
      <NumberField
        label="Cihazın gösterdiği sayı"
        hint="Başlık değiştiyse yeni başlığın sayısını yazın."
        value={counter}
        onChange={setCounter}
        isRequired
        error={save.fieldError("counter")}
      />
    </WriteFormDialog>
  );
};

/** Yerler ve cihazlar: the places, and each device's counter against its maintenance. */
const PlaceSettings = (): ReactElement => {
  const { term } = useEngine();
  const [device, setDevice] = useState<PlaceRow | null>(null);
  const [round, setRound] = useState(0);
  return (
    <>
      <RecordListSettings<PlaceRow>
        key={round}
        record="resource"
        label={term("resource.plural")}
        addLabel="Yer ya da cihaz ekle"
        emptyMessage="Henüz koltuk, oda ya da cihaz yok."
        columns={[
          nameColumn,
          {
            key: "kind",
            label: "Tür",
            render: (row) =>
              term(
                RESOURCE_KINDS.find(({ value }) => value === row.kind)?.label
                  .term ?? ""
              ),
          },
          {
            key: "capacity",
            label: "Aynı anda",
            isNumeric: true,
            render: (row) => `${String(row.capacity)} kişi`,
          },
          {
            key: "counter",
            label: "Sayaç",
            isNumeric: true,
            render: (row) =>
              row.counter === null ? (
                "–"
              ) : row.counter_limit !== null &&
                row.counter >= row.counter_limit * COUNTER_WARNING ? (
                <StatusBadge tone="warning">
                  {`${row.counter.toLocaleString("tr-TR")}, bakım yaklaştı`}
                </StatusBadge>
              ) : (
                row.counter.toLocaleString("tr-TR")
              ),
          },
          used(),
          {
            key: "actions",
            srLabel: "İşlemler",
            render: (row) =>
              row.kind !== "device" ? null : (
                <WriteButton
                  type="button"
                  variant={UIVariant.SECONDARY}
                  size={UISize.XSMALL}
                  onClick={(event) => {
                    event.stopPropagation();
                    setDevice(row);
                  }}
                >
                  Sayacı yaz
                </WriteButton>
              ),
          },
        ]}
      />
      {device !== null && (
        <CounterDialog
          device={device}
          onClose={() => setDevice(null)}
          onSaved={() => {
            setDevice(null);
            setRound((value) => value + 1);
          }}
        />
      )}
    </>
  );
};

/** Paket şablonları: what the salon sells ready. */
const PackageTemplates = (): ReactElement => (
  <RecordListSettings<
    NamedRow & { readonly sessions: number; readonly price: number }
  >
    record="package_template"
    fields={[
      "name",
      "lines",
      "price",
      "validity_days",
      "max_installments",
      "active",
    ]}
    label="Paket şablonları"
    addLabel="Paket şablonu ekle"
    emptyMessage="Henüz paket şablonu yok."
    columns={[
      nameColumn,
      {
        key: "sessions",
        label: "Seans",
        isNumeric: true,
        render: (row) => row.sessions,
      },
      {
        key: "price",
        label: "Fiyat",
        isMoney: true,
        render: (row) => formatMoney(row.price),
      },
    ]}
  />
);

/** Kartlar ve formlar: what is written after a service, and what is signed before it. */
const CardsAndForms = (): ReactElement => {
  const { program } = useSalon();
  return (
    <div className="salon-stack">
      {program.isModuleOn("cards") && (
        <RecordListSettings<NamedRow & { readonly kind: string }>
          record="card_template"
          label="Kartlar"
          addLabel="Kart ekle"
          emptyMessage="Henüz kart yok."
          columns={[
            nameColumn,
            {
              key: "kind",
              label: "Tür",
              render: (row) =>
                CARD_KINDS.find(({ value }) => value === row.kind)?.label ?? "",
            },
          ]}
        />
      )}
      {program.isModuleOn("documents") && (
        <RecordListSettings<NamedRow & { readonly kind: string }>
          record="form"
          fields={["name", "kind", "body", "fields", "services"]}
          label="Formlar"
          addLabel="Form ekle"
          emptyMessage="Henüz form yok."
          columns={[
            nameColumn,
            {
              key: "kind",
              label: "Tür",
              render: (row) =>
                FORM_KINDS.find(({ value }) => value === row.kind)?.label ?? "",
            },
          ]}
        />
      )}
    </div>
  );
};

/** What of a list is chosen where, by its module. */
const LISTS: readonly {
  readonly record: string;
  readonly term: string;
  readonly module: SalonModule;
}[] = [
  { record: "service_group", term: "serviceGroup", module: "catalog" },
  { record: "source_channel", term: "sourceChannel", module: "party" },
  { record: "staff_role", term: "staffRole", module: "staff" },
  { record: "alert_kind", term: "alertKind", module: "party" },
  { record: "eligibility_tag", term: "eligibilityTag", module: "resources" },
  { record: "cancel_reason", term: "cancelReason", module: "calendar" },
  { record: "postpone_reason", term: "postponeReason", module: "calendar" },
  { record: "photo_angle", term: "photoAngle", module: "attachments" },
  { record: "objection", term: "objection", module: "leads" },
  { record: "lost_reason", term: "lostReason", module: "leads" },
  { record: "event_kind", term: "eventKind", module: "leads" },
];

/** Ayarlar (TASARIM section 3): app-kit's sections, the engine's own above Yedekleme. */
const SettingsScreen: FC<SettingsScreenProps> = ({
  bridge,
  section = "company",
}) => {
  const navigation = useNavigation<Route>();
  const company = useCompanySettings();
  const messages = useMessageTextSettings({ texts: MESSAGE_TEXTS });
  const { term, lower } = useEngine();
  const { program } = useSalon();
  const has = program.isModuleOn;
  const till = useNumberSettings(
    has("calendar") ? [...DISCOUNT, ...DEPOSIT] : DISCOUNT
  );
  const packages = useNumberSettings(PACKAGES, <PackageTemplates />);
  const cards = usePublishPlace(<CardsAndForms />);
  const events = useEventSteps();
  const hours = useHoursSettings();
  return (
    <SettingsPage<SettingsSection>
      sections={[
        { id: "company", label: "Firma", ...company },
        ...(has("calendar")
          ? [
              {
                id: "hours" as const,
                label: "Çalışma saatleri",
                description: "Takvim ve uygun saatler bu saatlere göre çıkar.",
                ...hours,
              },
            ]
          : []),
        {
          id: "places",
          label: term("resource.plural"),
          content: <PlaceSettings />,
        },
        {
          id: "services",
          label: term("service.plural"),
          description: "Fiyatlar KDV dahildir; fişte ve faturada böyle geçer.",
          content: <ServiceSettings />,
        },
        {
          id: "sets",
          label: term("serviceSet.plural"),
          description: "Birlikte yapılan ve tek fiyatla satılan hizmetler.",
          content: (
            <RecordListSettings<
              NamedRow & { readonly duration: number; readonly total: number }
            >
              record="service_set"
              fields={["name", "steps", "transition_min", "price", "active"]}
              label={term("serviceSet.plural")}
              addLabel={`${term("serviceSet")} ekle`}
              emptyMessage={`Henüz ${lower("serviceSet")} yok.`}
              columns={[
                nameColumn,
                {
                  key: "duration",
                  label: "Süre",
                  isNumeric: true,
                  render: (row) => `${String(row.duration)} dk`,
                },
                {
                  key: "total",
                  label: "Fiyat",
                  isMoney: true,
                  render: (row) => formatMoney(row.total),
                },
              ]}
            />
          ),
        },
        {
          id: "regions",
          label: term("attribute.plural"),
          description: "Fiyatı ve süresi bölgeye göre değişen hizmetler için.",
          content: <ValueList record="attribute" term="attribute" />,
        },
        {
          id: "intervals",
          label: "Aralık kuralları",
          description: "Bir seanstan sonrakine kaç gün beklenir.",
          content: (
            <RecordListSettings<NamedRow & { readonly wait_days: number }>
              record="interval_rule"
              fields={[
                "name",
                "service",
                "attribute",
                "wait_days",
                "grace_days",
                "steps",
              ]}
              label="Aralık kuralları"
              addLabel="Aralık kuralı ekle"
              emptyMessage="Henüz aralık kuralı yok."
              columns={[
                nameColumn,
                {
                  key: "days",
                  label: "Aralık",
                  isNumeric: true,
                  render: (row) => `${String(row.wait_days)} gün`,
                },
              ]}
            />
          ),
        },
        ...(has("packages")
          ? [
              {
                id: "packages" as const,
                label: "Paket şablonları",
                description:
                  "Sattığınız paketler: içindeki seanslar, fiyatı ve sözleşmede yazanlar.",
                ...packages,
              },
            ]
          : []),
        {
          id: "skills",
          label: term("skill.plural"),
          description: "Hizmetin istediği, çalışanın bildiği işler.",
          content: (
            <RecordListSettings<NamedRow>
              record="skill"
              label={term("skill.plural")}
              addLabel={`${term("skill")} ekle`}
              emptyMessage={`Henüz ${lower("skill")} yok.`}
              columns={[nameColumn, used()]}
            />
          ),
        },
        {
          id: "lists",
          label: "Listeler",
          description:
            "Formlarda seçilen gruplar, geliş kanalları, görevler ve nedenler.",
          content: (
            <FormGrid>
              {LISTS.filter(({ module }) => has(module)).map((list) => (
                <FormGridItem key={list.record} span={12}>
                  <ValueList record={list.record} term={list.term} />
                </FormGridItem>
              ))}
            </FormGrid>
          ),
        },
        ...(has("commission")
          ? [
              {
                id: "commission" as const,
                label: "Prim kuralları",
                description:
                  "Bir işe birden çok kural uyarsa en dar kapsamlı olan sayılır.",
                content: (
                  <RecordListSettings<
                    NamedRow & {
                      readonly applies_to: string;
                      readonly method: string;
                      readonly rate: number | null;
                      readonly amount: number | null;
                    }
                  >
                    record="commission_rule"
                    label="Prim kuralları"
                    addLabel="Prim kuralı ekle"
                    emptyMessage="Henüz prim kuralı yok."
                    columns={[
                      nameColumn,
                      {
                        key: "applies",
                        label: "Neyden",
                        render: (row) =>
                          COMMISSION_KINDS.find(
                            ({ value }) => value === row.applies_to
                          )?.label ?? "",
                      },
                      {
                        key: "rate",
                        label: "Prim",
                        isNumeric: true,
                        render: (row) =>
                          row.method === "percent"
                            ? `%${((row.rate ?? 0) / 100).toLocaleString("tr-TR")}`
                            : formatMoney(row.amount ?? 0),
                      },
                      used(),
                    ]}
                  />
                ),
              },
            ]
          : []),
        ...(has("cards") || has("documents")
          ? [
              {
                id: "cards" as const,
                label: "Kartlar ve formlar",
                description:
                  "Hizmetten sonra yazılanlar ve öncesinde imzalatılanlar.",
                ...cards,
              },
            ]
          : []),
        ...(has("followups")
          ? [
              {
                id: "followups" as const,
                label: "Takip kuralları",
                description: "Kimin ne zaman aranacaklara düşeceği.",
                content: <FollowupSettings />,
              },
            ]
          : []),
        ...(has("leads")
          ? [
              {
                id: "events" as const,
                label: `${term("eventFile")} adımları`,
                description: "Yeni dosya bu adımlarla açılır.",
                ...events,
              },
            ]
          : []),
        { id: "till", label: "Kasa", ...till },
        ...(MESSAGE_TEXTS.length === 0
          ? []
          : [
              {
                id: "messages" as const,
                label: "Mesaj metinleri",
                ...messages,
              },
            ]),
        {
          id: "import",
          label: HAS_IMPORT ? "İçe ve dışa aktarma" : "Dışa aktarma",
          content: (
            <>
              {HAS_IMPORT && (
                <ImportSettings
                  onStart={() => navigation.navigate({ view: "import" })}
                />
              )}
              <ExportSettings />
            </>
          ),
        },
        {
          id: "sample",
          label: "Örnek veri",
          content: <SampleSettings />,
        },
        {
          id: "backup",
          label: "Yedekleme",
          content: <BackupSettings bridge={bridge} />,
        },
        {
          id: LICENSE_SECTION,
          label: "Lisans",
          content: <LicenseSettingsSection />,
        },
      ]}
      current={section}
      onSelect={(next) =>
        navigation.replace({ view: "settings", section: next })
      }
    />
  );
};

export { SettingsScreen };
