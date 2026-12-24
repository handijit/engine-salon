import {
  useEngine,
  useLoad,
  useSettingsForm,
} from "@handijitcom/app-kit/program-react";
import type { SettingsSectionState } from "@handijitcom/app-kit/program-react";
import {
  LeaveQuestion,
  PatternState,
  TableCard,
  WriteButton,
} from "@handijitcom/app-kit/react";
import { SETTINGS_CHANNELS } from "@handijitcom/engine-kit";
import {
  DataTable,
  Field,
  FormGrid,
  FormGridItem,
  Input,
  PercentInput,
  toast,
  UISize,
  UIVariant,
} from "@handijitcom/ui";
import {
  numberCell,
  textCell,
  useDraftRows,
} from "@handijitcom/ui/table-cells";
import type { ReactElement } from "react";

import { saveCell, useCanWrite } from "../cells";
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

/** A section of numbers. */
const useNumberSettings = (
  numbers: readonly NumberSetting[]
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
      </FormGrid>
    ),
  };
};

/** Where the photos a client allowed are shown: the permission form names it. */
const usePublishPlace = (): SettingsSectionState => {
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
type StepRow = EventStep & { readonly index: number };
const STEPS = "leads.eventSteps";
/** The latest an event's step stands before its day. */
const FARTHEST = 730;

/** What is done before an event, and how many days before it: a new file starts with them. */
const EventSteps = (): ReactElement => {
  const { call } = useEngine();
  const canWrite = useCanWrite();
  const load = useLoad(async () => {
    const found = await call<
      Readonly<
        Record<
          string,
          { readonly value: unknown; readonly version?: number | null }
        >
      >
    >(SETTINGS_CHANNELS.get, { keys: [STEPS] });
    return {
      steps: (found[STEPS]?.value ?? []) as readonly EventStep[],
      version: found[STEPS]?.version ?? null,
    };
  }, []);
  const steps = load.data?.steps ?? [];
  /** The farthest from the day first, as a file lists them. */
  const write = (next: readonly EventStep[]): Promise<string | null> =>
    saveCell(async () => {
      const version = load.data?.version ?? null;
      await call(SETTINGS_CHANNELS.save, {
        key: STEPS,
        value: next
          .map(({ title, days }) => ({ title, days }))
          .sort((a, b) => (b.days ?? 0) - (a.days ?? 0)),
        ...(version === null ? {} : { version }),
      });
      load.reload();
    });
  const change = (
    index: number,
    next: Partial<EventStep>
  ): Promise<string | null> =>
    write(
      steps.map((step, at) => (at === index ? { ...step, ...next } : step))
    );
  const drafts = useDraftRows<StepRow>({
    blank: () => ({ index: -1, title: "", days: null }),
    missing: ({ title, days }) =>
      title === ""
        ? "Adımı yazın."
        : days === null
          ? "Günden kaç gün önce olduğunu yazın."
          : null,
    onSave: (step) => write([...steps, step]),
  });
  return (
    <TableCard
      toolbar={
        <WriteButton
          type="button"
          variant={UIVariant.SECONDARY}
          onClick={drafts.add}
        >
          Adım ekle
        </WriteButton>
      }
    >
      <LeaveQuestion isDirty={drafts.hasUnsaved} />
      <PatternState
        isLoading={load.data === null}
        error={load.error}
        onRetry={load.reload}
      >
        <DataTable<StepRow>
          label="Adımlar"
          rows={steps.map((step, index) => ({ ...step, index }))}
          getRowKey={({ index }) => String(index)}
          draftRows={drafts}
          emptyMessage="Adım yazılmadı; yeni dosya boş açılır."
          columns={[
            {
              key: "title",
              label: "Adım",
              isAlwaysVisible: true,
              edit: textCell<StepRow>({
                canEdit: () => canWrite,
                maxLength: 120,
                placeholder: "Adımı yazın",
                value: ({ title }) => title,
                set: (step, title) => ({ ...step, title }),
                onSave: ({ index }, title) =>
                  title === "" ? "Adımı yazın." : change(index, { title }),
              }),
              render: ({ title }) => title,
            },
            {
              key: "days",
              label: "Kaç gün önce",
              isNumeric: true,
              isAlwaysVisible: true,
              edit: numberCell<StepRow>({
                canEdit: () => canWrite,
                min: 0,
                max: FARTHEST,
                placeholder: "Gün",
                value: ({ days }) => days,
                set: (step, days) => ({ ...step, days }),
                onSave: ({ index }, days) =>
                  days === null
                    ? `0 ile ${String(FARTHEST)} arasında yazın.`
                    : change(index, { days }),
              }),
              render: ({ days }) => days,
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
                    void write(steps.filter((_step, at) => at !== index)).then(
                      (problem) => {
                        if (problem !== null) toast.error(problem);
                      }
                    )
                  }
                >
                  Kaldır
                </WriteButton>
              ),
            },
          ]}
        />
      </PatternState>
    </TableCard>
  );
};

export {
  DEPOSIT,
  DISCOUNT,
  EventSteps,
  PACKAGES,
  useNumberSettings,
  usePublishPlace,
};
