import { useSettingsForm } from "@handijitcom/app-kit/program-react";
import type { SettingsSectionState } from "@handijitcom/app-kit/program-react";
import { WriteButton } from "@handijitcom/app-kit/react";
import {
  Alert,
  DataTable,
  Field,
  FormGrid,
  FormGridItem,
  Input,
  PercentInput,
  ScaledInput,
  UISize,
  UIVariant,
} from "@handijitcom/ui";
import type { ReactNode } from "react";

import { NumberField } from "../number-field";

/** A number of a setting: its key, its words and between what it stands. */
type NumberSetting = {
  readonly key: string;
  readonly label: string;
  readonly hint: string;
  readonly min: number;
  readonly max: number;
  readonly refusal: string;
  readonly isPercent?: boolean;
};

const DISCOUNT: readonly NumberSetting[] = [
  {
    key: "billing.discountLimitPct",
    label: "Nedensiz indirim sınırı",
    hint: "Fişte bundan fazla indirim yapılınca nedeni sorulur.",
    min: 0,
    max: 10_000,
    refusal: "0 ile 100 arasında bir oran yazın.",
    isPercent: true,
  },
];
const DEPOSIT: readonly NumberSetting[] = [
  {
    key: "calendar.depositNoShowLimit",
    label: "Kaç kez gelmeyenden kapora istensin",
    hint: "Bu sayıya gelen kişiye randevu verilirken kapora uyarısı çıkar.",
    min: 1,
    max: 100,
    refusal: "1 ile 100 arasında bir sayı yazın.",
  },
];
const PACKAGES: readonly NumberSetting[] = [
  {
    key: "calendar.cancelHours",
    label: "İptal kaç saat önceden bildirilsin",
    hint: "Paket sözleşmesinde yazar.",
    min: 0,
    max: 720,
    refusal: "0 ile 720 arasında bir sayı yazın.",
  },
  {
    key: "packages.refundDays",
    label: "İade kaç günde ödensin",
    hint: "Paket sözleşmesinde yazar.",
    min: 1,
    max: 14,
    refusal: "1 ile 14 arasında bir sayı yazın.",
  },
  {
    key: "packages.lateRatePct",
    label: "Aylık gecikme faizi",
    hint: "Taksitli sözleşmede yazar; 0 ise faiz istenmez.",
    min: 0,
    max: 10_000,
    refusal: "0 ile 100 arasında bir oran yazın.",
    isPercent: true,
  },
];

/** A section of numbers; what else stands in it is under them. */
const useNumberSettings = (
  numbers: readonly NumberSetting[],
  more: ReactNode = null
): SettingsSectionState => {
  const settings = useSettingsForm<Readonly<Record<string, number | null>>>({
    keys: numbers.map(({ key }) => key),
    read: (values) =>
      Object.fromEntries(
        numbers.map(({ key }) => [key, (values[key] ?? null) as number | null])
      ),
    write: (form) => form,
    check: (form) =>
      Object.fromEntries(
        numbers.flatMap(({ key, min, max, refusal }) => {
          const value = form[key] ?? null;
          return value === null || value < min || value > max
            ? [[key, refusal]]
            : [];
        })
      ),
  });
  const { form, errors } = settings;
  const change =
    (key: string) =>
    (value: number | null): void =>
      settings.setForm({ ...form, [key]: value });
  return {
    isDirty: settings.isDirty,
    isSaving: settings.isSaving,
    onSave: settings.save,
    content: (
      <FormGrid>
        {numbers.map(({ key, label, hint, isPercent }) => (
          <FormGridItem key={key} span={6}>
            {isPercent === true ? (
              <Field label={label} hint={hint} error={errors[key]}>
                {(props) => (
                  <PercentInput
                    {...props}
                    value={form?.[key] ?? null}
                    onChange={change(key)}
                  />
                )}
              </Field>
            ) : (
              <NumberField
                label={label}
                hint={hint}
                value={form?.[key] ?? null}
                onChange={change(key)}
                error={errors[key]}
              />
            )}
          </FormGridItem>
        ))}
        {more !== null && <FormGridItem span={12}>{more}</FormGridItem>}
      </FormGrid>
    ),
  };
};

/** Where the photos a client allowed are shown: the permission form names it. */
const usePublishPlace = (more: ReactNode): SettingsSectionState => {
  const KEY = "documents.publishPlace";
  const settings = useSettingsForm<{ readonly place: string }>({
    keys: [KEY],
    read: (values) => ({ place: (values[KEY] ?? "") as string }),
    write: ({ place }) => ({ [KEY]: place.trim() }),
  });
  return {
    isDirty: settings.isDirty,
    isSaving: settings.isSaving,
    onSave: settings.save,
    content: (
      <FormGrid>
        <FormGridItem span={12}>{more}</FormGridItem>
        <FormGridItem span={12}>
          <Field
            label="Fotoğrafların paylaşıldığı yer"
            hint="Fotoğraf izni formunda yazar: Instagram hesabınız, salonun vitrini."
          >
            {(props) => (
              <Input
                {...props}
                value={settings.form?.place ?? ""}
                onChange={(event) =>
                  settings.setForm({ place: event.target.value })
                }
              />
            )}
          </Field>
        </FormGridItem>
      </FormGrid>
    ),
  };
};

type EventStep = { readonly title: string; readonly days: number | null };

/** What is done before an event, and how many days before it: a new file starts with them. */
const useEventSteps = (): SettingsSectionState => {
  const KEY = "leads.eventSteps";
  const settings = useSettingsForm<readonly EventStep[]>({
    keys: [KEY],
    read: (values) => (values[KEY] ?? []) as readonly EventStep[],
    write: (steps) => ({
      [KEY]: [...steps].sort((a, b) => (b.days as number) - (a.days as number)),
    }),
    check: (steps) =>
      Object.fromEntries(
        steps.flatMap(({ title, days }, index) => [
          ...(title.trim() === ""
            ? [[`title${String(index)}`, "Adımı yazın."]]
            : []),
          ...(days === null || days > 730
            ? [[`days${String(index)}`, "0 ile 730 arasında yazın."]]
            : []),
        ])
      ),
  });
  const steps = settings.form ?? [];
  const change = (index: number, next: Partial<EventStep>): void =>
    settings.setForm(
      steps.map((step, at) => (at === index ? { ...step, ...next } : step))
    );
  return {
    isDirty: settings.isDirty,
    isSaving: settings.isSaving,
    onSave: settings.save,
    content: (
      <FormGrid>
        <FormGridItem span={12}>
          <DataTable<{ readonly step: EventStep; readonly index: number }>
            label="Adımlar"
            rows={steps.map((step, index) => ({ step, index }))}
            getRowKey={({ index }) => String(index)}
            emptyMessage="Adım yazılmadı; yeni dosya boş açılır."
            columns={[
              {
                key: "title",
                label: "Adım",
                isAlwaysVisible: true,
                render: ({ step, index }) => (
                  <Input
                    aria-label={`${String(index + 1)}. adım`}
                    value={step.title}
                    maxLength={120}
                    aria-invalid={`title${String(index)}` in settings.errors}
                    onChange={(event) =>
                      change(index, { title: event.target.value })
                    }
                  />
                ),
              },
              {
                key: "days",
                label: "Kaç gün önce",
                isAlwaysVisible: true,
                render: ({ step, index }) => (
                  <ScaledInput
                    aria-label={`${String(index + 1)}. adım kaç gün önce`}
                    scaleDigits={0}
                    value={step.days}
                    aria-invalid={`days${String(index)}` in settings.errors}
                    onChange={(days) => change(index, { days })}
                  />
                ),
              },
              {
                key: "actions",
                srLabel: "İşlemler",
                isAlwaysVisible: true,
                render: ({ index }) => (
                  <WriteButton
                    type="button"
                    variant={UIVariant.GHOST}
                    size={UISize.XSMALL}
                    onClick={() =>
                      settings.setForm(
                        steps.filter((_step, at) => at !== index)
                      )
                    }
                  >
                    Kaldır
                  </WriteButton>
                ),
              },
            ]}
          />
        </FormGridItem>
        {Object.keys(settings.errors).length > 0 && (
          <FormGridItem span={12}>
            <Alert tone="danger">
              Her adımın adını ve 0 ile 730 arasında gününü yazın.
            </Alert>
          </FormGridItem>
        )}
        <FormGridItem span={12}>
          <WriteButton
            type="button"
            variant={UIVariant.SECONDARY}
            onClick={() =>
              settings.setForm([...steps, { title: "", days: null }])
            }
          >
            Adım ekle
          </WriteButton>
        </FormGridItem>
      </FormGrid>
    ),
  };
};

export {
  DEPOSIT,
  DISCOUNT,
  PACKAGES,
  useEventSteps,
  useNumberSettings,
  usePublishPlace,
};
