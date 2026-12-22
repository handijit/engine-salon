import { formatDay, todayIso } from "@handijitcom/app-kit";
import {
  ContentCard,
  ListPage,
  RecordPage,
  useNavigation,
  WriteFormDialog,
} from "@handijitcom/app-kit/react";
import {
  ProgramRecordDialog,
  sayError,
  useEngine,
  useLoad,
} from "@handijitcom/app-kit/program-react";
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
  ReadOnlyValue,
  Select,
  toast,
  TotalsList,
} from "@handijitcom/ui";
import type { ReactElement } from "react";
import { useState } from "react";

import { countText, LIST_LIMIT, useSave, useStaff } from "../kit";
import type { Page } from "../kit";
import type { Route } from "../routes";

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
    () => call<Page<Listed>>(`${channel}:list`, { limit: LIST_LIMIT }),
    [channel]
  );
  return (id) => {
    const row = list.data?.rows.find((each) => each.id === id);
    return String(row?.["label"] ?? row?.["name"] ?? "");
  };
};

/** Personel: who works here, and with "Ayrılanlar" who did. */
const StaffPage = (): ReactElement => {
  const { call, term, lower } = useEngine();
  const navigation = useNavigation<Route>();
  const [search, setSearch] = useState("");
  const [isActive, setActive] = useState(true);
  const [isAdding, setAdding] = useState(false);
  const roleOf = useNames("core.staff-role");
  const read = (
    active: boolean,
    limit: number,
    text = ""
  ): Promise<Page<EmployeeRow>> =>
    call("staff.employee:list", {
      filters: { active },
      limit,
      ...(text === "" ? {} : { search: text }),
    });
  const counts = useLoad(
    () => Promise.all([read(true, 1), read(false, 1)]),
    []
  );
  const list = useLoad(
    () => read(isActive, LIST_LIMIT, search),
    [isActive, search]
  );
  const newOne = {
    label: `Yeni ${lower("staff")}`,
    onClick: () => setAdding(true),
  };
  return (
    <>
      <ListPage
        title={term("staff.plural")}
        primaryAction={newOne}
        tabs={{
          items: [
            {
              id: "active",
              label: "Çalışanlar",
              count: counts.data?.[0].total ?? null,
            },
            {
              id: "left",
              label: "Ayrılanlar",
              count: counts.data?.[1].total ?? null,
            },
          ],
          activeId: isActive ? "active" : "left",
          onChange: (id) => setActive(id === "active"),
        }}
        search={{ value: search, onChange: setSearch, placeholder: "Ad" }}
        footer={{ count: countText(list.data, "kişi") }}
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
          onRowActivate={(row) =>
            navigation.navigate({ view: "employee", id: row.id })
          }
          columns={[
            {
              key: "name",
              label: "Ad",
              isAlwaysVisible: true,
              render: (row) => row.name,
            },
            {
              key: "role",
              label: term("staffRole"),
              render: (row) => roleOf(row.primary_role),
            },
            {
              key: "phone",
              label: "Telefon",
              render: (row) =>
                row.phone === null ? "–" : formatPhone(row.phone),
            },
            {
              key: "earning",
              label: "Kazanç",
              render: (row) => labelOf(EARNING_MODELS, row.earning_model),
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

type Dialog = "card" | "work" | "earning" | "leave" | "remove";

/** A person's page: their card, hours and how they earn; later modules add the account and the share. */
const EmployeePage = ({ id }: { readonly id: string }): ReactElement => {
  const { call, term } = useEngine();
  const navigation = useNavigation<Route>();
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
  };
  const act = async (work: () => Promise<void>): Promise<void> => {
    try {
      await work();
    } catch (cause) {
      toast.error(sayError(cause));
    }
  };
  const comeBack = (): void =>
    void act(async () => {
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
        actions={
          person === null
            ? []
            : [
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
            id: "card",
            label: "Bilgiler",
            frame: "cards",
            content:
              person === null ? null : (
                <>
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
                </>
              ),
          },
        ]}
      />
      {person === null || dialog === null ? null : dialog === "leave" ? (
        <LeaveDialog person={person} onClose={close} onLeft={changed} />
      ) : dialog === "remove" ? (
        <ConfirmDialog
          isOpen
          variant="destructive"
          title={`${person.name} silinsin mi?`}
          description="Fişte adı geçen çalışan silinmez; o zaman İşten ayrıldı deyin."
          confirmLabel="Kaydı sil"
          onClose={close}
          onConfirm={() =>
            act(async () => {
              const gone = await call<{ version: number }>(
                "staff.employee:remove",
                { id, version: person.version }
              );
              navigation.navigate({ view: "staff" });
              toast.success(`${person.name} silindi.`, {
                action: {
                  label: "Geri al",
                  onClick: () =>
                    void act(async () => {
                      await call("staff.employee:restore", {
                        id,
                        version: gone.version,
                      });
                      navigation.navigate({ view: "employee", id });
                    }),
                },
              });
            })
          }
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
  const save = useSave(["leftOn", "target"]);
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
