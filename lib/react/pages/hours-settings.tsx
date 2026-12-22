import { formatDay, todayIso } from "@handijitcom/app-kit";
import {
  PatternState,
  TableCard,
  WriteButton,
  WriteFormDialog,
} from "@handijitcom/app-kit/react";
import {
  sayError,
  useEngine,
  useLoad,
} from "@handijitcom/app-kit/program-react";
import type { SettingsSectionState } from "@handijitcom/app-kit/program-react";
import {
  Checkbox,
  DataTable,
  DateField,
  Field,
  FormGrid,
  FormGridItem,
  Input,
  toast,
  UISize,
  UIVariant,
} from "@handijitcom/ui";
import type { ReactElement } from "react";
import { useState } from "react";

import { act, useSave } from "../kit";

type DayHours = {
  readonly day: string;
  readonly start: string;
  readonly end: string;
};
type ClosedDay = {
  readonly id: string;
  readonly version: number;
  readonly date: string;
  readonly name: string;
  readonly start: string | null;
  readonly end: string | null;
};
/** `calendar.hours.get`. */
type Hours = {
  readonly hours: readonly DayHours[];
  readonly closedDays: readonly ClosedDay[];
};

const DAYS = [
  "Pazartesi",
  "Salı",
  "Çarşamba",
  "Perşembe",
  "Cuma",
  "Cumartesi",
  "Pazar",
].map((label, index) => ({ day: String(index + 1), label }));
const PARTS = [
  { part: "start", label: "Açılış" },
  { part: "end", label: "Kapanış" },
] as const;
const USUAL = { start: "09:00", end: "19:00" };

/** Çalışma saatleri: the week the calendar is drawn by, and the days the salon is closed. */
const useHoursSettings = (): SettingsSectionState => {
  const { call } = useEngine();
  const load = useLoad(() => call<Hours>("calendar.hours.get"), []);
  const [typed, setTyped] = useState<readonly DayHours[] | null>(null);
  const [isSaving, setSaving] = useState(false);
  const [isAdding, setAdding] = useState(false);
  const hours = typed ?? load.data?.hours ?? [];
  const change = (
    day: string,
    next: Pick<DayHours, "start" | "end"> | null
  ): void =>
    setTyped([
      ...hours.filter((row) => row.day !== day),
      ...(next === null ? [] : [{ day, start: next.start, end: next.end }]),
    ]);
  const onSave = async (): Promise<void> => {
    setSaving(true);
    try {
      await call("calendar.hours.save", {
        hours: [...hours].sort((a, b) => a.day.localeCompare(b.day)),
      });
      setTyped(null);
      load.reload();
      toast.success("Çalışma saatleri kaydedildi.");
    } catch (cause) {
      toast.error(sayError(cause));
    } finally {
      setSaving(false);
    }
  };
  return {
    isDirty: typed !== null,
    isSaving,
    onSave,
    content: (
      <PatternState
        isLoading={load.data === null}
        error={load.error}
        onRetry={load.reload}
      >
        <FormGrid>
          <FormGridItem span={12}>
            <DataTable<(typeof DAYS)[number]>
              label="Çalışma saatleri"
              rows={DAYS}
              getRowKey={({ day }) => day}
              columns={[
                {
                  key: "day",
                  label: "Açık günler",
                  isAlwaysVisible: true,
                  render: ({ day, label }) => (
                    <Checkbox
                      label={label}
                      checked={hours.some((row) => row.day === day)}
                      onChange={(event) =>
                        change(day, event.target.checked ? USUAL : null)
                      }
                    />
                  ),
                },
                ...PARTS.map(({ part, label: heading }) => ({
                  key: part,
                  label: heading,
                  isAlwaysVisible: true,
                  render: ({ day, label }: (typeof DAYS)[number]) => {
                    const own = hours.find((row) => row.day === day);
                    return own === undefined ? (
                      "Kapalı"
                    ) : (
                      <Input
                        type="time"
                        aria-label={`${label}, ${heading}`}
                        value={own[part]}
                        onChange={(event) =>
                          change(day, { ...own, [part]: event.target.value })
                        }
                      />
                    );
                  },
                })),
              ]}
            />
          </FormGridItem>
          <FormGridItem span={12}>
            <TableCard
              title="Kapalı günler"
              toolbar={
                <WriteButton
                  type="button"
                  variant={UIVariant.SECONDARY}
                  size={UISize.SMALL}
                  onClick={() => setAdding(true)}
                >
                  Kapalı gün ekle
                </WriteButton>
              }
            >
              <DataTable<ClosedDay>
                label="Kapalı günler"
                rows={[...(load.data?.closedDays ?? [])]}
                getRowKey={(row) => row.id}
                emptyMessage="Yazılmış kapalı gün yok; bayramları buraya ekleyin."
                columns={[
                  {
                    key: "date",
                    label: "Gün",
                    isAlwaysVisible: true,
                    render: (row) => formatDay(row.date),
                  },
                  { key: "name", label: "Neden", render: (row) => row.name },
                  {
                    key: "hours",
                    label: "Açık olduğu saat",
                    render: (row) =>
                      row.start === null || row.end === null
                        ? "Bütün gün kapalı"
                        : `${row.start}–${row.end}`,
                  },
                  {
                    key: "actions",
                    srLabel: "İşlemler",
                    render: (row) => (
                      <WriteButton
                        type="button"
                        variant={UIVariant.GHOST}
                        size={UISize.XSMALL}
                        onClick={() =>
                          void act(async () => {
                            await call("calendar.closedDays.remove", {
                              id: row.id,
                              version: row.version,
                            });
                            load.reload();
                          })
                        }
                      >
                        Kaldır
                      </WriteButton>
                    ),
                  },
                ]}
              />
            </TableCard>
          </FormGridItem>
        </FormGrid>
        {isAdding && (
          <ClosedDayDialog
            onClose={() => setAdding(false)}
            onSaved={() => {
              setAdding(false);
              load.reload();
            }}
          />
        )}
      </PatternState>
    ),
  };
};

/** Kapalı gün: the whole day, or the only hours the salon is open on it. */
const ClosedDayDialog = ({
  onClose,
  onSaved,
}: {
  readonly onClose: () => void;
  readonly onSaved: () => void;
}): ReactElement => {
  const { call } = useEngine();
  const [date, setDate] = useState("");
  const [name, setName] = useState("");
  const [start, setStart] = useState("");
  const [end, setEnd] = useState("");
  const save = useSave(["date", "name", "start", "end"]);
  return (
    <WriteFormDialog
      isOpen
      onClose={onClose}
      title="Kapalı gün ekle"
      submitLabel="Kaydet"
      isSubmitting={save.isSaving}
      isDirty={name !== "" || date !== ""}
      error={save.error}
      onSubmit={async () => {
        const isDone = await save.run(() =>
          call("calendar.closedDays.save", {
            date,
            name,
            start: start === "" ? null : start,
            end: end === "" ? null : end,
          })
        );
        if (isDone) onSaved();
      }}
      size="compact"
      testId="closed-day"
    >
      <FormGrid>
        <FormGridItem span={12}>
          <Field label="Gün" isRequired error={save.fieldError("date")}>
            {(props) => (
              <DateField
                {...props}
                min={todayIso()}
                value={date}
                onChange={(event) => setDate(event.target.value)}
              />
            )}
          </Field>
        </FormGridItem>
        <FormGridItem span={12}>
          <Field
            label="Neden"
            isRequired
            hint="Ramazan Bayramı, tadilat…"
            error={save.fieldError("name")}
          >
            {(props) => (
              <Input
                {...props}
                value={name}
                onChange={(event) => setName(event.target.value)}
              />
            )}
          </Field>
        </FormGridItem>
        <FormGridItem span={6}>
          <Field
            label="Açılış"
            hint="Yarım günse yazın."
            error={save.fieldError("start")}
          >
            {(props) => (
              <Input
                {...props}
                type="time"
                value={start}
                onChange={(event) => setStart(event.target.value)}
              />
            )}
          </Field>
        </FormGridItem>
        <FormGridItem span={6}>
          <Field label="Kapanış" error={save.fieldError("end")}>
            {(props) => (
              <Input
                {...props}
                type="time"
                value={end}
                onChange={(event) => setEnd(event.target.value)}
              />
            )}
          </Field>
        </FormGridItem>
      </FormGrid>
    </WriteFormDialog>
  );
};

export { useHoursSettings };
