import { formatDay, todayIso } from "@handijitcom/app-kit";
import {
  ContentCard,
  ListPage,
  RecordPage,
  RulesPanel,
  TableCard,
  useDayRange,
  useNavigation,
  useShellNavigate,
  useTabState,
  WriteButton,
  WriteFormDialog,
} from "@handijitcom/app-kit/react";
import {
  ListCount,
  ProgramRecordDialog,
  readAll,
  useEngine,
  useFormSave,
  useLoad,
  useMoreList,
  useProgramRecordCells,
} from "@handijitcom/app-kit/program-react";
import { CommissionTab } from "@handijitcom/domain-commission/react";
import {
  StaffAccountTab,
  StaffAdjustDialog,
  StaffExpenseDialog,
  StaffPaymentDialog,
  StaffRentDialog,
  StaffSalariesCard,
  useStaffAccount,
} from "@handijitcom/domain-employee/react";
import { EARNING_MODELS, WEEKDAYS } from "@handijitcom/engine-salon";
import {
  ConfirmDialog,
  DataTable,
  DateField,
  Field,
  FormGrid,
  FormGridItem,
  formatMoney,
  formatPhone,
  Input,
  ReadOnlyValue,
  Select,
  toast,
  TotalsList,
  UISize,
  UIVariant,
} from "@handijitcom/ui";
import type { DataTableCellEdit } from "@handijitcom/ui";
import { dateCell, textCell } from "@handijitcom/ui/table-cells";
import type { ReactElement, ReactNode } from "react";
import { useState } from "react";

import { nameLink, saveCell, useCanWrite } from "../cells";
import { useSalon } from "../context";
import { act, press, searched, useStaff } from "../kit";
import type { Page } from "../kit";
import { CommissionRuleList, SkillList, ValueList } from "../lists";
import { Personnel } from "../personnel";
import type { Route, StaffTab } from "../routes";

/** A person who works here (`staff.employee`). */
type EmployeeRow = {
  readonly id: string;
  readonly version: number;
  readonly name: string;
  readonly phone: string | null;
  readonly primary_role: string;
  readonly skills: readonly string[];
  readonly devices: readonly string[];
  readonly hours: readonly {
    readonly day: string;
    readonly start: string;
    readonly end: string;
  }[];
  readonly earning_model: string;
  readonly rent_amount: number | null;
  readonly rent_period: string | null;
  readonly hired_on: string | null;
  readonly left_on: string | null;
  readonly certificate: string | null;
  readonly note: string | null;
  readonly active: boolean;
};
type Listed = { readonly id: string } & Readonly<Record<string, unknown>>;

const CARD_FIELDS = [
  "name",
  "phone",
  "primary_role",
  "roles",
  "gender",
  "certificate",
  "hired_on",
  "note",
] as const;
const WORK_FIELDS = ["hours", "skills", "devices"] as const;
const EARNING_FIELDS = ["earning_model", "rent_amount", "rent_period"] as const;

const labelOf = (
  options: readonly { readonly value: string; readonly label: string }[],
  value: string | null
): string | null => options.find((each) => each.value === value)?.label ?? null;

/** The names of a record's rows by their ids (the roles, skills and devices of a person). */
const useNames = (channel: string): ((id: string) => string) => {
  const { call } = useEngine();
  const list = useLoad(
    () => readAll<Listed>(call, `${channel}:list`),
    [channel]
  );
  return (id) => {
    const row = list.data?.find((each) => each.id === id);
    return String(row?.["label"] ?? row?.["name"] ?? "");
  };
};

/** What is left to a person this month, or what they owe. */
const remainingText = (remaining: number): string =>
  remaining < 0 ? `${formatMoney(-remaining)} borçlu` : formatMoney(remaining);

/** What a person may be and can do, and what they earn by. */
const PANELS: Readonly<Partial<Record<StaffTab, ReactNode>>> = {
  roles: <ValueList record="staff_role" term="staffRole" />,
  skills: <SkillList />,
  rules: (
    <RulesPanel
      sections={[
        {
          id: "commission",
          label: "Prim kuralları",
          description:
            "Bir işe birden çok kural uyarsa en dar kapsamlı olan sayılır.",
          content: <CommissionRuleList />,
        },
      ]}
    />
  ),
};

/** Personel: who works here with what they are owed, who left, and the prim periods. */
const StaffPage = ({
  tab = "people",
}: {
  readonly tab?: StaffTab;
}): ReactElement => {
  const { call, term, lower } = useEngine();
  const navigation = useNavigation<Route>();
  const [search, setSearch] = useTabState("search", "");
  const { program } = useSalon();
  const isActive = tab !== "left";
  const panel = PANELS[tab];
  const [isAdding, setAdding] = useState(false);
  const roleOf = useNames("core.staff-role");
  const read = (active: boolean): Promise<Page<EmployeeRow>> =>
    call("staff.employee:list", { filters: { active }, limit: 1 });
  const counts = useLoad(() => Promise.all([read(true), read(false)]), []);
  const list = useMoreList<EmployeeRow>("staff.employee:list", {
    filters: { active: isActive },
    ...searched(search),
  });
  const owed = useLoad(
    () =>
      call<{ rows: readonly { id: string; remaining: number }[] }>(
        "personnel.summary",
        {
          month: todayIso().slice(0, 7),
          status: isActive ? "active" : "left",
        }
      ),
    [isActive]
  );
  const cells = useProgramRecordCells<EmployeeRow>("employee", {
    onChanged: list.reload,
  });
  const openPerson = ({ id }: EmployeeRow): void =>
    navigation.navigate({ view: "employee", id });
  const newOne = {
    label: `Yeni ${lower("staff")}`,
    onClick: () => setAdding(true),
  };
  return (
    <>
      <ListPage
        title={term("staff.plural")}
        {...(panel === undefined ? { primaryAction: newOne } : { panel })}
        moreActions={
          program.isModuleOn("commission")
            ? [
                {
                  id: "compute",
                  label: "Ayın primini hesapla",
                  isWrite: true,
                  onSelect: () => navigation.navigate({ view: "commission" }),
                },
                {
                  id: "periods",
                  label: "Prim dönemleri",
                  onSelect: () =>
                    navigation.navigate({ view: "commission-periods" }),
                },
              ]
            : []
        }
        tabs={{
          items: [
            {
              id: "people",
              label: "Çalışanlar",
              count: counts.data?.[0].total ?? null,
            },
            {
              id: "left",
              label: "Ayrılanlar",
              count: counts.data?.[1].total ?? null,
            },
            { id: "roles", label: term("staffRole.plural") },
            { id: "skills", label: term("skill.plural") },
            ...(program.isModuleOn("commission")
              ? [{ id: "rules", label: "Kurallar" }]
              : []),
          ],
          activeId: tab,
          onChange: (id) =>
            navigation.replace({ view: "staff", tab: id as StaffTab }),
        }}
        search={{
          value: search,
          onChange: setSearch,
          placeholder: "Ad",
        }}
        footer={{ count: <ListCount list={list} /> }}
        isLoading={list.isLoading && list.data === null}
        error={list.error}
        onRetry={list.reload}
        isEmpty={list.data?.rows.length === 0}
        isFiltered={search !== ""}
        onClearFilter={() => setSearch("")}
        empty={
          isActive
            ? {
                title: `Henüz ${lower("staff")} yok.`,
                description:
                  "Fişte kimin yaptığını seçmek için çalışanlarınızı ekleyin.",
                action: newOne,
              }
            : { title: "Ayrılan yok." }
        }
        testId="staff"
      >
        <DataTable<EmployeeRow>
          label={term("staff.plural")}
          rows={list.data?.rows ?? []}
          getRowKey={(row) => row.id}
          onRowActivate={openPerson}
          columns={[
            {
              key: "name",
              label: "Ad",
              isAlwaysVisible: true,
              readOnly: "page",
              render: (row) => nameLink(row.name, () => openPerson(row)),
            },
            {
              key: "role",
              label: term("staffRole"),
              ...cells("primary_role"),
              render: (row) => roleOf(row.primary_role),
            },
            {
              key: "remaining",
              label: "Kalan alacağı",
              isNumeric: true,
              readOnly: "computed",
              render: (row) =>
                remainingText(
                  owed.data?.rows.find(({ id }) => id === row.id)?.remaining ??
                    0
                ),
            },
            {
              key: "phone",
              label: "Telefon",
              ...cells("phone"),
              render: (row) =>
                row.phone === null ? "" : formatPhone(row.phone),
            },
            {
              key: "earning",
              label: "Kazanç",
              ...cells("earning_model"),
              render: (row) => labelOf(EARNING_MODELS, row.earning_model),
            },
            {
              key: "hired",
              label: "İşe giriş",
              ...cells("hired_on"),
              render: (row) =>
                row.hired_on === null ? "" : formatDay(row.hired_on),
            },
          ]}
        />
      </ListPage>
      {isAdding && (
        <ProgramRecordDialog
          record="employee"
          fields={CARD_FIELDS}
          title={newOne.label}
          onClose={() => setAdding(false)}
          onSaved={(row) => {
            setAdding(false);
            navigation.navigate({ view: "employee", id: String(row.id) });
          }}
        />
      )}
    </>
  );
};

type Dialog =
  | "card"
  | "work"
  | "earning"
  | "leave"
  | "remove"
  | "pay"
  | "rent"
  | "expense"
  | "adjust"
  | "away";

/** A person's page: what they are owed, their prim, then their card and their days off. */
const EmployeePage = (props: {
  readonly id: string;
  readonly tab?: string;
}): ReactElement => (
  <Personnel>
    <Employee {...props} />
  </Personnel>
);

const Employee = ({
  id,
  tab = "account",
}: {
  readonly id: string;
  readonly tab?: string;
}): ReactElement => {
  const { call, print, term } = useEngine();
  const { program } = useSalon();
  const account = useStaffAccount(id);
  const [round, setRound] = useState(0);
  const navigation = useNavigation<Route>();
  const openInShell = useShellNavigate<Route>();
  const [dialog, setDialog] = useState<Dialog | null>(null);
  const roleOf = useNames("core.staff-role");
  const skillOf = useNames("staff.skill");
  const deviceOf = useNames("resources.resource");
  const load = useLoad(() => call<EmployeeRow>("staff.employee:get", id), [id]);
  const person = load.data;
  const close = (): void => setDialog(null);
  const changed = (): void => {
    close();
    load.reload();
    account.reload();
    setRound((value) => value + 1);
  };
  const paysRent = person?.rent_amount != null;
  const pay = {
    label: "Ödeme yap",
    isWrite: true,
    onClick: () => setDialog("pay"),
  };
  const takeRent = {
    label: "Kirayı tahsil et",
    isWrite: true,
    onClick: () => setDialog("rent"),
  };
  // Who only rents a chair is paid nothing: their rent is what is taken.
  const nextStep = person?.earning_model === "chair_rent" ? takeRent : pay;
  const comeBack = (): Promise<void> =>
    press(async () => {
      await call("staff.leave.undo", { staff: id });
      toast.success(`${person?.name ?? ""} yeniden çalışıyor.`);
      load.reload();
    });
  const edit = (kind: Dialog, label: string) => ({
    id: kind,
    label,
    isWrite: true,
    onSelect: () => setDialog(kind),
  });
  return (
    <>
      <RecordPage
        title={person?.name ?? term("staff")}
        {...(person === null
          ? {}
          : {
              status: person.active
                ? ({ label: "Çalışıyor", tone: "success" } as const)
                : ({ label: "Ayrıldı", tone: "neutral" } as const),
              meta: [
                roleOf(person.primary_role),
                person.phone === null ? null : formatPhone(person.phone),
                person.left_on === null
                  ? null
                  : `${formatDay(person.left_on)} tarihinde ayrıldı`,
              ]
                .filter(Boolean)
                .join(" · "),
            })}
        back={{
          label: term("staff.plural"),
          onClick: () => navigation.navigate({ view: "staff" }),
        }}
        {...(person === null ? {} : { nextStep })}
        activeTabId={tab}
        onTabChange={(next) =>
          navigation.replace({ view: "employee", id, tab: next })
        }
        actions={
          person === null
            ? []
            : [
                {
                  id: "print",
                  label: "Hesap dökümünü yazdır",
                  onSelect: () =>
                    print({
                      output: "staff-statement",
                      record: id,
                      params: { ...account.range },
                    }),
                },
                ...(paysRent && nextStep !== takeRent
                  ? [edit("rent", takeRent.label)]
                  : []),
                ...(nextStep === pay ? [] : [edit("pay", pay.label)]),
                edit("expense", "Masraf ekle"),
                edit("adjust", "Düzeltme yaz"),
                ...(program.isModuleOn("calendar")
                  ? [edit("away", "İzin yaz")]
                  : []),
                edit("card", "Düzenle"),
                edit("work", "Çalışma saatleri ve yetkinlikler"),
                edit("earning", "Kazanç modeli"),
                person.active
                  ? edit("leave", "İşten ayrıldı")
                  : {
                      id: "back",
                      label: "Yeniden çalışıyor",
                      isWrite: true,
                      onSelect: comeBack,
                    },
                {
                  id: "remove",
                  label: "Kaydı sil",
                  isDanger: true,
                  onSelect: () => setDialog("remove"),
                },
              ]
        }
        isLoading={load.isLoading && person === null}
        error={load.error}
        onRetry={load.reload}
        testId="employee"
        tabs={[
          {
            id: "account",
            label: "Hesap",
            frame: "cards",
            content: (
              <StaffAccountTab account={account} onChanged={load.reload} />
            ),
          },
          ...(program.isModuleOn("commission")
            ? [
                {
                  id: "commission",
                  label: "Prim",
                  frame: "cards" as const,
                  content: <CommissionTab staffId={id} />,
                },
              ]
            : []),
          {
            id: "card",
            label: "Bilgiler",
            frame: "cards",
            content:
              person === null ? null : (
                <>
                  <StaffSalariesCard account={account} />
                  <ContentCard title="Bilgiler">
                    <FormGrid>
                      <FormGridItem span={4}>
                        <ReadOnlyValue
                          label="İşe giriş"
                          value={
                            person.hired_on === null
                              ? null
                              : formatDay(person.hired_on)
                          }
                        />
                      </FormGridItem>
                      <FormGridItem span={4}>
                        <ReadOnlyValue
                          label="Kazanç"
                          value={labelOf(EARNING_MODELS, person.earning_model)}
                        />
                      </FormGridItem>
                      {person.rent_amount !== null && (
                        <FormGridItem span={4}>
                          <ReadOnlyValue
                            label="Koltuk kirası"
                            value={`${formatMoney(person.rent_amount)} ${person.rent_period === "weekly" ? "haftalık" : "aylık"}`}
                          />
                        </FormGridItem>
                      )}
                      <FormGridItem span={6}>
                        <ReadOnlyValue
                          label={term("skill.plural")}
                          value={person.skills.map(skillOf).join(", ") || null}
                        />
                      </FormGridItem>
                      <FormGridItem span={6}>
                        <ReadOnlyValue
                          label="Kullanabildiği cihazlar"
                          value={
                            person.devices.map(deviceOf).join(", ") || null
                          }
                        />
                      </FormGridItem>
                      {person.certificate !== null && (
                        <FormGridItem span={12}>
                          <ReadOnlyValue
                            label="Belgesi"
                            value={person.certificate}
                          />
                        </FormGridItem>
                      )}
                      <FormGridItem span={12}>
                        <ReadOnlyValue label="Not" value={person.note} />
                      </FormGridItem>
                    </FormGrid>
                  </ContentCard>
                  <ContentCard title="Çalışma saatleri">
                    <TotalsList
                      items={WEEKDAYS.map(({ value, label }) => ({
                        term: label,
                        description:
                          person.hours
                            .filter((row) => row.day === value)
                            .map((row) => `${row.start}–${row.end}`)
                            .join(", ") || "Çalışmıyor",
                      }))}
                    />
                  </ContentCard>
                  {program.isModuleOn("calendar") && (
                    <Absences key={round} staff={id} />
                  )}
                </>
              ),
          },
        ]}
      />
      {person === null || dialog === null ? null : dialog === "leave" ? (
        <LeaveDialog person={person} onClose={close} onLeft={changed} />
      ) : dialog === "pay" ? (
        <StaffPaymentDialog staffId={id} onClose={close} onSaved={changed} />
      ) : dialog === "rent" ? (
        <StaffRentDialog staffId={id} onClose={close} onSaved={changed} />
      ) : dialog === "expense" ? (
        <StaffExpenseDialog staffId={id} onClose={close} onSaved={changed} />
      ) : dialog === "adjust" ? (
        <StaffAdjustDialog staffId={id} onClose={close} onSaved={changed} />
      ) : dialog === "away" ? (
        <AwayDialog person={person} onClose={close} onSaved={changed} />
      ) : dialog === "remove" ? (
        <ConfirmDialog
          isOpen
          variant="destructive"
          title={`${person.name} silinsin mi?`}
          description="Fişte adı geçen çalışan silinmez; o zaman İşten ayrıldı deyin."
          confirmLabel="Kaydı sil"
          onClose={close}
          onConfirm={async () => {
            await act(async () => {
              const gone = await call<{ version: number }>(
                "staff.employee:remove",
                { id, version: person.version }
              );
              navigation.replace({ view: "staff" });
              toast.success(`${person.name} silindi.`, {
                action: {
                  label: "Geri al",
                  onClick: () =>
                    void act(async () => {
                      await call("staff.employee:restore", {
                        id,
                        version: gone.version,
                      });
                      openInShell({ view: "employee", id });
                    }),
                },
              });
            });
          }}
        />
      ) : (
        <ProgramRecordDialog
          record="employee"
          row={person}
          fields={
            dialog === "card"
              ? CARD_FIELDS
              : dialog === "work"
                ? WORK_FIELDS
                : EARNING_FIELDS
          }
          title={person.name}
          onClose={close}
          onSaved={changed}
        />
      )}
    </>
  );
};

/** Days or hours a person does not work. */
type Absence = {
  readonly ids: readonly string[];
  readonly from: string;
  readonly to: string;
  readonly start: string | null;
  readonly end: string | null;
  readonly note: string | null;
};

/** The appointments that stand in the time a person is away. */
type Away = { readonly appointments: number };
const sayAway = ({ appointments }: Away): void => {
  if (appointments === 0) toast.success("İzin kaydedildi.");
  else
    toast.info(
      `İzin kaydedildi. Bu saatlerde ${String(appointments)} randevusu var; Takvim'den taşıyın.`
    );
};

/** İzinler: the days off that are still to come, and those going on. */
const Absences = ({ staff }: { readonly staff: string }): ReactElement => {
  const { call } = useEngine();
  const list = useLoad(
    () => call<readonly Absence[]>("staff.absence.list", { staff }),
    [staff]
  );
  const canWrite = useCanWrite();
  const write = (
    { ids, ...away }: Absence,
    change: Partial<Absence>
  ): Promise<string | null> =>
    saveCell(async () => {
      sayAway(
        await call<Away>("staff.absence.save", {
          staff,
          ids,
          ...away,
          ...change,
        })
      );
      list.reload();
    });
  const dayCell = (key: "from" | "to"): DataTableCellEdit<Absence> =>
    dateCell<Absence>({
      canEdit: () => canWrite,
      value: (row) => row[key],
      onSave: (row, day) => write(row, { [key]: day ?? "" }),
    });
  // Hours are changed one by one; a whole day has none to change.
  const hourCell = (key: "end" | "start"): DataTableCellEdit<Absence> =>
    dateCell<Absence>({
      type: "time",
      canEdit: (row) => canWrite && row.start !== null,
      value: (row) => row[key],
      onSave: (row, hour) => write(row, { [key]: hour ?? "" }),
    });
  return (
    <TableCard title="İzinler">
      <DataTable<Absence>
        label="İzinler"
        rows={[...(list.data ?? [])]}
        getRowKey={(row) => row.ids.join()}
        isLoading={list.isLoading && list.data === null}
        error={list.error}
        emptyMessage="Yazılmış izin yok."
        columns={[
          {
            key: "from",
            label: "İlk gün",
            isAlwaysVisible: true,
            edit: dayCell("from"),
            render: (row) => formatDay(row.from),
          },
          {
            key: "to",
            label: "Son gün",
            isAlwaysVisible: true,
            edit: dayCell("to"),
            render: (row) => formatDay(row.to),
          },
          {
            key: "start",
            label: "Başlama saati",
            edit: hourCell("start"),
            render: (row) => row.start ?? "Bütün gün",
          },
          {
            key: "end",
            label: "Bitiş saati",
            edit: hourCell("end"),
            render: (row) => row.end ?? "Bütün gün",
          },
          {
            key: "note",
            label: "Not",
            isWrapped: true,
            edit: textCell<Absence>({
              canEdit: () => canWrite,
              maxLength: 200,
              value: (row) => row.note ?? "",
              onSave: (row, note) => write(row, { note: note || null }),
            }),
            render: (row) => row.note ?? "",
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
                onClick={() =>
                  press(async () => {
                    await call("staff.absence.remove", {
                      staff,
                      ids: row.ids,
                    });
                    toast.success("İzin kaldırıldı.");
                    list.reload();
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
  );
};

/** İzin yaz: whole days, or some hours of one. */
const AwayDialog = ({
  person,
  onClose,
  onSaved,
}: {
  readonly person: EmployeeRow;
  readonly onClose: () => void;
  readonly onSaved: () => void;
}): ReactElement => {
  const { call } = useEngine();
  const [from, setFrom] = useState(todayIso());
  const [to, setTo] = useState(todayIso());
  const [start, setStart] = useState("");
  const [end, setEnd] = useState("");
  const [note, setNote] = useState("");
  const days = useDayRange({ start: from, end: to }, (range) => {
    setFrom(range.start);
    setTo(range.end);
  });
  const save = useFormSave(["from", "to", "start", "end"]);
  return (
    <WriteFormDialog
      isOpen
      onClose={onClose}
      title={`İzin yaz · ${person.name}`}
      submitLabel="İzni kaydet"
      isSubmitting={save.isSaving}
      isDirty={note !== "" || start !== ""}
      error={save.error}
      onSubmit={async () => {
        await save.run(async () => {
          sayAway(
            await call<Away>("staff.absence.add", {
              staff: person.id,
              from,
              to,
              start: start === "" ? null : start,
              end: end === "" ? null : end,
              note: note === "" ? null : note,
            })
          );
          onSaved();
        });
      }}
      size="compact"
      testId="away-dialog"
    >
      <FormGrid>
        <FormGridItem span={6}>
          <Field label="İlk gün" isRequired error={save.fieldError("from")}>
            {(props) => (
              <DateField
                {...props}
                value={from}
                onChange={(event) => days.setStart(event.target.value)}
              />
            )}
          </Field>
        </FormGridItem>
        <FormGridItem span={6}>
          <Field label="Son gün" isRequired error={save.fieldError("to")}>
            {(props) => (
              <DateField
                {...props}
                min={from}
                value={to}
                onChange={(event) => days.setEnd(event.target.value)}
              />
            )}
          </Field>
        </FormGridItem>
        <FormGridItem span={6}>
          <Field
            label="Başlangıç saati"
            hint="Boşsa bütün gün."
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
          <Field label="Bitiş saati" error={save.fieldError("end")}>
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

type Work = {
  readonly key: string;
  readonly label: string;
  readonly count: number;
};

/** İşten ayrıldı: what stays behind, and who takes it. */
const LeaveDialog = ({
  person,
  onClose,
  onLeft,
}: {
  readonly person: EmployeeRow;
  readonly onClose: () => void;
  readonly onLeft: () => void;
}): ReactElement => {
  const { call } = useEngine();
  const staff = useStaff().filter(({ id }) => id !== person.id);
  const [leftOn, setLeftOn] = useState(todayIso());
  const [target, setTarget] = useState("");
  const save = useFormSave(["leftOn", "target"]);
  const preview = useLoad(
    () =>
      call<{ work: readonly Work[] }>("staff.leave.preview", {
        staff: person.id,
        leftOn,
      }),
    [person.id, leftOn]
  );
  const work = (preview.data?.work ?? []).filter(({ count }) => count > 0);
  return (
    <WriteFormDialog
      isOpen
      onClose={onClose}
      title={`${person.name} işten ayrıldı`}
      submitLabel="Ayrıldı olarak kaydet"
      // What stays behind is said before it is left.
      reads={[preview]}
      isSubmitting={save.isSaving}
      isDirty={target !== ""}
      error={save.error}
      onSubmit={async () => {
        const isDone = await save.run(() =>
          call("staff.leave.handover", {
            staff: person.id,
            leftOn,
            target: target === "" ? null : target,
          })
        );
        if (!isDone) return;
        toast.success(`${person.name} ayrıldı olarak kaydedildi.`);
        onLeft();
      }}
      size="compact"
      testId="leave-dialog"
    >
      <FormGrid>
        <FormGridItem span={12}>
          <Field
            label="Ayrıldığı gün"
            isRequired
            error={save.fieldError("leftOn")}
          >
            {(props) => (
              <DateField
                {...props}
                value={leftOn}
                onChange={(event) => setLeftOn(event.target.value)}
              />
            )}
          </Field>
        </FormGridItem>
        {work.length > 0 && (
          <FormGridItem span={12}>
            <TotalsList
              items={work.map(({ label, count }) => ({
                term: label,
                description: String(count),
              }))}
            />
          </FormGridItem>
        )}
        <FormGridItem span={12}>
          <Field
            label="İşlerini devralan"
            hint="Seçilmezse kimseye devredilmez."
            error={save.fieldError("target")}
          >
            {({ id }) => (
              <Select<string>
                id={id}
                label="İşlerini devralan"
                options={[
                  { value: "", label: "Kimse" },
                  ...staff.map((each) => ({
                    value: each.id,
                    label: each.name,
                  })),
                ]}
                value={target}
                onChange={setTarget}
              />
            )}
          </Field>
        </FormGridItem>
      </FormGrid>
    </WriteFormDialog>
  );
};

export { EmployeePage, StaffPage };
