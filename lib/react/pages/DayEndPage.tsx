import { formatDay } from "@handijitcom/app-kit";
import {
  ContentCard,
  ListPage,
  useNavigation,
  useReadOnly,
  useTabState,
  WriteButton,
  WriteFormDialog,
} from "@handijitcom/app-kit/react";
import {
  readAll,
  useEngine,
  useFormSave,
  useLoad,
} from "@handijitcom/app-kit/program-react";
import type { CashSession } from "@handijitcom/domain-treasury";
import {
  CashCloseWizard,
  formatCashDifference,
} from "@handijitcom/domain-treasury/react";
import type { CashClosePort } from "@handijitcom/domain-treasury/react";
import {
  Alert,
  Button,
  Checkbox,
  ChipGroup,
  DataTable,
  Field,
  ConfirmDialog,
  formatMoney,
  toast,
  UISize,
  UIVariant,
} from "@handijitcom/ui";
import type { ReactElement } from "react";
import { useState } from "react";

import { closedColumns } from "../cells";
import { act } from "../kit";
import type { Route } from "../routes";

/** The day as `treasury.session.read` answers it: a blocker names what opens it. */
type ReadDay = Omit<Awaited<ReturnType<CashClosePort["read"]>>, "blockers"> & {
  readonly blockers: readonly {
    readonly text: string;
    readonly action: string;
  }[];
};
type Pool = {
  readonly day: string;
  readonly amount: number;
  readonly staff: readonly {
    readonly id: string;
    readonly name: string;
    readonly minutes: number;
  }[];
};
type PoolRule = "equal" | "hours";

/** The day's shared tips among those who worked, equally or by their hours. */
const PoolDialog = ({
  pool,
  onClose,
  onShared,
}: {
  readonly pool: Pool;
  readonly onClose: () => void;
  readonly onShared: () => void;
}): ReactElement => {
  const { call } = useEngine();
  const [rule, setRule] = useState<PoolRule>("equal");
  const [people, setPeople] = useState<ReadonlySet<string>>(
    new Set(pool.staff.flatMap(({ id, minutes }) => (minutes > 0 ? [id] : [])))
  );
  const save = useFormSave(["rule"]);
  return (
    <WriteFormDialog
      isOpen
      onClose={onClose}
      title="Ortak bahşişi dağıt"
      description={`${formatDay(pool.day)} gününün ortak bahşişi ${formatMoney(pool.amount)}.`}
      submitLabel="Dağıt"
      isSubmitting={save.isSaving}
      error={save.error}
      onSubmit={async () => {
        const isDone = await save.run(() =>
          call("billing.tips.distribute", {
            day: pool.day,
            rule,
            staff: [...people],
          })
        );
        if (!isDone) return;
        toast.success("Bahşiş dağıtıldı.");
        onShared();
      }}
      size="compact"
      testId="pool-dialog"
    >
      <Field label="Nasıl" error={save.fieldError("rule")}>
        {({ id }) => (
          <ChipGroup<PoolRule>
            id={id}
            label="Nasıl"
            options={[
              { value: "equal", label: "Eşit" },
              { value: "hours", label: "Çalışma saatine göre" },
            ]}
            value={rule}
            onChange={(chosen) => {
              if (chosen !== null) setRule(chosen);
            }}
          />
        )}
      </Field>
      {pool.staff.map((person) => (
        <Checkbox
          key={person.id}
          label={person.name}
          checked={people.has(person.id)}
          onChange={(event) => {
            const next = new Set(people);
            if (event.target.checked) next.add(person.id);
            else next.delete(person.id);
            setPeople(next);
          }}
        />
      ))}
    </WriteFormDialog>
  );
};

/** The till counted once, the difference explained, the day closed. */
const DayEndWizard = (): ReactElement => {
  const { call, print, printMerged } = useEngine();
  const navigation = useNavigation<Route>();
  const [isSharing, setSharing] = useState(false);
  const pool = useLoad(() => call<Pool>("billing.tips.pool", {}), []);
  const toTill = (): void => navigation.navigate({ view: "till" });
  const shared = pool.data?.amount ?? 0;
  return (
    <>
      <CashCloseWizard
        port={{
          read: async () => {
            const day = await call<ReadDay>("treasury.session.read");
            return {
              ...day,
              blockers: day.blockers.map(({ text, action }) => ({
                text,
                ...(action === "receipts"
                  ? { action: { label: "Bekleyen fişler", onClick: toTill } }
                  : action === "appointments"
                    ? {
                        action: {
                          label: "Takvimi aç",
                          onClick: () =>
                            navigation.navigate({
                              view: "calendar",
                              isToday: true,
                            }),
                        },
                      }
                    : {}),
              })),
            };
          },
          // Asking for the till opens its day.
          open: () => Promise.resolve(),
          close: (counts, yes) =>
            call("treasury.session.close", { counts, ...yes }),
          print: (sessions) =>
            sessions.length === 1
              ? print({ output: "cash-close", record: sessions[0] as string })
              : printMerged(
                  sessions.map((record) => ({ output: "cash-close", record }))
                ),
        }}
        onDone={toTill}
      />
      {pool.error !== null && (
        <Alert
          tone="danger"
          title="Ortak bahşiş"
          action={
            <Button
              type="button"
              variant={UIVariant.SECONDARY}
              size={UISize.SMALL}
              onClick={pool.reload}
            >
              Yeniden dene
            </Button>
          }
        >
          {pool.error}
        </Alert>
      )}
      {shared > 0 && (
        <ContentCard
          title="Ortak bahşiş"
          actions={
            <WriteButton
              type="button"
              variant={UIVariant.SECONDARY}
              size={UISize.MEDIUM}
              reads={[pool]}
              onClick={() => setSharing(true)}
            >
              Bahşişi dağıt
            </WriteButton>
          }
        >
          <p>{`Ortak havuzda ${formatDay(pool.data?.day ?? "")} gününün ${formatMoney(shared)} bahşişi var.`}</p>
        </ContentCard>
      )}
      {isSharing && pool.data !== null && (
        <PoolDialog
          pool={pool.data}
          onClose={() => setSharing(false)}
          onShared={() => {
            setSharing(false);
            pool.reload();
          }}
        />
      )}
    </>
  );
};

/** The days closed before, each with its report to print again. */
const DayEndsPage = (): ReactElement => {
  const { call, print } = useEngine();
  const navigation = useNavigation<Route>();
  const [search, setSearch] = useTabState("search", "");
  const [reopened, setReopened] = useState<CashSession | null>(null);
  const list = useLoad(
    () => readAll<CashSession>(call, "treasury.session.list"),
    []
  );
  const closed = (list.data ?? []).filter(
    (row) =>
      row.closingDate !== null && formatDay(row.closingDate).includes(search)
  );
  // Only the last day counted can be opened again; the newest stands first.
  const [last] = search === "" ? closed : [];
  return (
    <>
      <ListPage
        title="Geçmiş gün sonları"
        primaryAction={{
          label: "Gün sonu yap",
          isWrite: true,
          onClick: () => navigation.navigate({ view: "day-end" }),
        }}
        {...(last === undefined
          ? {}
          : {
              actions: (
                <WriteButton
                  type="button"
                  variant={UIVariant.SECONDARY}
                  size={UISize.MEDIUM}
                  onClick={() => setReopened(last)}
                >
                  Son gün sonunu geri al
                </WriteButton>
              ),
            })}
        search={{
          value: search,
          onChange: setSearch,
          placeholder: "Tarih (21.12.2026)",
        }}
        footer={{
          count: `${String(closed.length)} kayıt`,
          hint: "Satıra tıklayınca gün sonu tutanağı açılır",
        }}
        isLoading={list.isLoading}
        error={list.error}
        onRetry={list.reload}
        isEmpty={closed.length === 0}
        isFiltered={search !== ""}
        onClearFilter={() => setSearch("")}
        empty={{ title: "Henüz kapanmış gün yok." }}
        testId="day-ends"
      >
        <DataTable<CashSession>
          label="Geçmiş gün sonları"
          rows={closed}
          getRowKey={(row) => row.id}
          onRowActivate={(row) =>
            print({ output: "cash-close", record: row.id })
          }
          columns={closedColumns<CashSession>("final", [
            {
              key: "day",
              label: "Gün",
              isAlwaysVisible: true,
              render: (row) => formatDay(row.closingDate as string),
            },
            {
              key: "expected",
              label: "Kasada olması gereken",
              isMoney: true,
              render: (row) => formatMoney(row.expected ?? 0),
            },
            {
              key: "counted",
              label: "Sayılan",
              isMoney: true,
              render: (row) => formatMoney(row.counted ?? 0),
            },
            {
              key: "difference",
              label: "Fark",
              // Words, not an amount: "Fark yok", "Eksik 5,00 TL".
              isNumeric: true,
              render: (row) => formatCashDifference(row.difference ?? 0),
            },
            {
              key: "note",
              label: "Not",
              isWrapped: true,
              render: (row) => row.note ?? "",
            },
          ])}
        />
      </ListPage>
      {reopened === null ? null : (
        <ConfirmDialog
          isOpen
          variant="neutral"
          title={`${formatDay(reopened.closingDate as string)} gün sonu geri alınsın mı?`}
          description="Kasa o günden devam eder, sayım farkı silinir. Bitince kasayı yeniden sayıp gün sonu yapın."
          confirmLabel="Gün sonunu geri al"
          onClose={() => setReopened(null)}
          onConfirm={async () => {
            const isDone = await act(() =>
              call("treasury.session.reopen", { session: reopened.id })
            );
            setReopened(null);
            if (isDone) toast.success("Gün sonu geri alındı.");
            list.reload();
          }}
        />
      )}
    </>
  );
};

/** Gün sonu; asking for the till opens its day, so a read-only program shows the closed ones. */
const DayEndPage = (): ReactElement =>
  useReadOnly() === null ? <DayEndWizard /> : <DayEndsPage />;

export { DayEndPage, DayEndsPage };
