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
  useSettingsForm,
} from "@handijitcom/app-kit/program-react";
import { SettingsPage, useNavigation } from "@handijitcom/app-kit/react";
import {
  ALL_RECORDS,
  isImported,
  RESOURCE_KINDS,
  MESSAGE_TEXTS,
} from "@handijitcom/engine-salon";
import {
  Field,
  FormGrid,
  FormGridItem,
  PercentInput,
  formatMoney,
} from "@handijitcom/ui";
import type { DataTableColumn } from "@handijitcom/ui";
import type { FC, ReactElement } from "react";

import type { Route, SettingsSection } from "../routes";
import { ServiceSettings } from "./service-settings";

type SettingsScreenProps = {
  readonly bridge: ProgramBridge;
  readonly section?: SettingsSection;
};

/** The salon's sample carries real-looking names: nothing marks them in the lists. */
const SAMPLE_TEXTS = {
  some: (rows: number): string => `${String(rows)} örnek kayıt var.`,
};

const HAS_IMPORT = ALL_RECORDS.some(isImported);

type NamedRow = {
  readonly id: string;
  readonly name: string;
  readonly active?: boolean;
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

/** Kasa: how much may be taken off a receipt before its reason is asked. */
const useTillSettings = (): {
  content: ReactElement;
  onSave: () => Promise<void>;
  isDirty: boolean;
  isSaving: boolean;
} => {
  const settings = useSettingsForm<{ readonly limit: number | null }>({
    keys: ["billing.discountLimitPct"],
    read: (values) => ({ limit: values["billing.discountLimitPct"] as number }),
    write: ({ limit }) => ({ "billing.discountLimitPct": limit }),
    check: ({ limit }): Record<string, string> =>
      limit === null || limit > 10_000
        ? { limit: "0 ile 100 arasında bir oran yazın." }
        : {},
  });
  const { form } = settings;
  return {
    isDirty: settings.isDirty,
    isSaving: settings.isSaving,
    onSave: settings.save,
    content: (
      <Field
        label="Nedensiz indirim sınırı"
        hint="Fişte bundan fazla indirim yapılınca nedeni sorulur."
        error={settings.errors["limit"]}
      >
        {(props) => (
          <PercentInput
            {...props}
            value={form?.limit ?? null}
            onChange={(limit) => settings.setForm({ limit })}
          />
        )}
      </Field>
    ),
  };
};

/** Ayarlar (TASARIM section 3): app-kit's sections, the engine's own above Yedekleme. */
const SettingsScreen: FC<SettingsScreenProps> = ({
  bridge,
  section = "company",
}) => {
  const navigation = useNavigation<Route>();
  const company = useCompanySettings();
  const messages = useMessageTextSettings({ texts: MESSAGE_TEXTS });
  const till = useTillSettings();
  const { term, lower } = useEngine();
  return (
    <SettingsPage<SettingsSection>
      sections={[
        { id: "company", label: "Firma", ...company },
        {
          id: "places",
          label: term("resource.plural"),
          content: (
            <RecordListSettings<
              NamedRow & { readonly kind: string; readonly capacity: number }
            >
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
                      RESOURCE_KINDS.find(({ value }) => value === row.kind)
                        ?.label.term ?? ""
                    ),
                },
                {
                  key: "capacity",
                  label: "Aynı anda",
                  isNumeric: true,
                  render: (row) => `${String(row.capacity)} kişi`,
                },
                used(),
              ]}
            />
          ),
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
        {
          id: "packages",
          label: "Paket şablonları",
          description: "Sattığınız paketler: içindeki seanslar ve fiyatı.",
          content: (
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
          ),
        },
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
            "Formlarda seçilen gruplar, geliş kanalları, görevler ve uyarı türleri.",
          content: (
            <FormGrid>
              <FormGridItem span={12}>
                <ValueList record="service_group" term="serviceGroup" />
              </FormGridItem>
              <FormGridItem span={12}>
                <ValueList record="source_channel" term="sourceChannel" />
              </FormGridItem>
              <FormGridItem span={12}>
                <ValueList record="staff_role" term="staffRole" />
              </FormGridItem>
              <FormGridItem span={12}>
                <ValueList record="alert_kind" term="alertKind" />
              </FormGridItem>
            </FormGrid>
          ),
        },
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
          content: <SampleSettings texts={SAMPLE_TEXTS} />,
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
