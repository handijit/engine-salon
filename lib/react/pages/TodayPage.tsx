import { COMPANY_CHANNELS } from "@handijitcom/engine-kit";
import { debtParts, formatDay } from "@handijitcom/app-kit";
import {
  HomePage,
  StartChecklist,
  TableCard,
  useNavigation,
} from "@handijitcom/app-kit/react";
import type { HomeListItem } from "@handijitcom/app-kit/react";
import {
  loadTiles,
  useEngine,
  useLoad,
  useSeen,
} from "@handijitcom/app-kit/program-react";
import { DataTable, formatMoney, formatPhone } from "@handijitcom/ui";
import type { ReactElement } from "react";
import { useState } from "react";

import { closedColumns, nameLink } from "../cells";
import { RemindersDrawer } from "../dialogs/reminders";
import { receiptBadge } from "../kit";
import type { Page, ReceiptListRow } from "../kit";
import type { Route } from "../routes";
import { useSalon } from "../context";
import { timeOf, visitBadge } from "../visit";
import type { VisitRow } from "../visit";
import { NewReceipt } from "./TillPage";

/** `dashboard.today`. */
type Today = {
  readonly day: string;
  readonly collected: number;
  readonly receipts: { readonly count: number; readonly total: number };
  readonly pending: readonly {
    readonly source: { readonly type: string; readonly id: string };
    readonly name: string;
    readonly text: string;
  }[];
  /** What the later modules know of the day; none of theirs without the module. */
  readonly inSalon?: readonly (VisitRow & {
    readonly step: string | null;
    readonly dueAt: string | null;
    readonly isLate: boolean;
  })[];
  readonly upcoming?: readonly VisitRow[];
  readonly reminders?: number;
  readonly birthdays?: readonly {
    readonly id: string;
    readonly name: string;
    readonly phone: string | null;
  }[];
  readonly newLeads?: number;
  readonly critical?: number;
  readonly installments?: {
    readonly near: number;
    readonly late: number;
    readonly lateAmount: number;
  };
  readonly followups?: Readonly<Record<string, number>>;
};
/** A line of the day's other work: how many, and where it is done. */
type Chore = {
  readonly id: string;
  readonly label: string;
  readonly count: number;
  readonly onOpen: () => void;
};
type Debtor = {
  readonly client: string;
  readonly name: string;
  readonly balance: number;
  readonly overdueAmount: number;
  readonly overdueDays: number;
};

/** How many of each kind stand in the waiting list. */
const WAITING = 5;

/** Bugün: what waits at the till, who is late to pay, the day's money and the one main action. */
const TodayPage = (): ReactElement => {
  const { call, term } = useEngine();
  const navigation = useNavigation<Route>();
  const { book, program, revision, slots, walkIn } = useSalon();
  const [isReminding, setReminding] = useState(false);
  const checklistSeen = useSeen("checklist");
  const [isAdding, setAdding] = useState(false);
  const load = useLoad(
    () =>
      loadTiles({
        today: () => call<Today>("dashboard.today"),
        open: () =>
          call<Page<ReceiptListRow>>("billing.receipt:list", {
            filters: { status: ["open"] },
            limit: WAITING,
          }),
        late: () =>
          call<Page<Debtor>>("party.account.debtors", {
            overdue: true,
            limit: WAITING,
          }),
        services: () =>
          call<Page<unknown>>("catalog.service:list", { limit: 1 }),
        staff: () => call<Page<unknown>>("staff.employee:list", { limit: 1 }),
        receipts: () =>
          call<Page<unknown>>("billing.receipt:list", { limit: 1 }),
        visits: () =>
          program.isModuleOn("calendar")
            ? call<Page<unknown>>("calendar.appointment:list", { limit: 1 })
            : Promise.resolve(null),
        company: () =>
          call<{ address: string | null; phone: string | null }>(
            COMPANY_CHANNELS.get
          ),
      }),
    [revision]
  );
  const data = load.data;
  const day = data?.today ?? null;
  const toTill = (tab: "pending" | "today") => (): void =>
    navigation.navigate({ view: "till", tab });
  const toDebtors = (): void =>
    navigation.navigate({ view: "clients", tab: "debtors" });
  const openVisit = (id: string) => (): void =>
    navigation.navigate({ view: "appointment", id });
  const visitItem = (row: VisitRow, more: string | null): HomeListItem => ({
    id: row.id,
    title: row.name,
    meta: [timeOf(row.startsAt), row.services, row.staff, more]
      .filter(Boolean)
      .join(" · "),
    status: visitBadge(row.status),
    onOpen: openVisit(row.id),
  });
  const here = day?.inSalon ?? [];
  const waiting: HomeListItem[] = [
    // Whose waiting time is over comes before everybody.
    ...[...here.filter(({ isLate }) => isLate)].map((row): HomeListItem => ({
      ...visitItem(row, row.step),
      status: { label: "Süresi doldu", tone: "danger" },
    })),
    ...here
      .filter(({ isLate }) => !isLate)
      .map((row) =>
        visitItem(
          row,
          row.dueAt === null || row.step === null
            ? row.step
            : `${row.step} sürüyor`
        )
      ),
    ...(day?.pending ?? []).map((row): HomeListItem => ({
      id: row.source.id,
      title: row.name,
      meta: `Fişi açılacak · ${row.text}`,
      status: { label: "Kasada", tone: "warning" },
      onOpen: openVisit(row.source.id),
    })),
    ...(data?.open?.rows ?? []).map((row): HomeListItem => ({
      id: row.id,
      title: row.client_name,
      meta: `Açık fiş · ${row.time}`,
      amount: formatMoney(row.total),
      status: receiptBadge("open"),
      onOpen: () => navigation.navigate({ view: "receipt", id: row.id }),
    })),
    ...(data?.late?.rows ?? []).map((row): HomeListItem => ({
      id: row.client,
      title: row.name,
      meta: debtParts(row).late ?? `${String(row.overdueDays)} gün gecikti`,
      amount: formatMoney(row.balance),
      status: { label: "Vadesi geçti", tone: "danger" },
      onOpen: () =>
        navigation.navigate({
          view: "client",
          id: row.client,
          tab: "account",
        }),
    })),
    ...(day?.upcoming ?? []).map((row) => visitItem(row, null)),
  ];
  const called = Object.values(day?.followups ?? {}).reduce(
    (sum, count) => sum + count,
    0
  );
  const chores: Chore[] = [
    {
      id: "reminders",
      label: "Yarın için hatırlatılacak",
      count: day?.reminders ?? 0,
      onOpen: () => setReminding(true),
    },
    {
      id: "followups",
      label: "Aranacak",
      count: called,
      onOpen: () => navigation.navigate({ view: "followups" }),
    },
    {
      id: "leads",
      label: "Yeni başvuru",
      count: day?.newLeads ?? 0,
      onOpen: () => navigation.navigate({ view: "followups", tab: "leads" }),
    },
    {
      id: "late-installments",
      label: "Geciken taksit",
      count: day?.installments?.late ?? 0,
      onOpen: () =>
        navigation.navigate({ view: "packages", tab: "installments" }),
    },
    {
      id: "near-installments",
      label: "Vadesi yaklaşan taksit",
      count: day?.installments?.near ?? 0,
      onOpen: () =>
        navigation.navigate({ view: "packages", tab: "installments" }),
    },
    {
      id: "critical",
      label: "Azalan ürün",
      count: day?.critical ?? 0,
      onOpen: () => navigation.navigate({ view: "products", tab: "to-order" }),
    },
  ].filter(({ count }) => count > 0);
  const birthdays = day?.birthdays ?? [];
  const hasCalendar = program.isModuleOn("calendar");
  const newReceipt = {
    label: `Yeni ${term("receipt").toLocaleLowerCase("tr-TR")}`,
    onClick: () => setAdding(true),
  };
  const checklist = [
    {
      id: "company",
      label: "Firma bilgilerinizi girin",
      hint: "Fişte ve faturada adınız, adresiniz yazar.",
      isDone: data?.company?.address != null || data?.company?.phone != null,
      onSelect: () =>
        navigation.navigate({ view: "settings", section: "company" }),
    },
    {
      id: "services",
      label: "Hizmetlerinizi ve fiyatlarını yazın",
      hint: "Hizmetler sayfasında; randevuda ve fişte buradan seçilir.",
      isDone: (data?.services?.total ?? 0) > 0,
      onSelect: () => navigation.navigate({ view: "services" }),
    },
    {
      id: "staff",
      label: "Çalışanlarınızı ekleyin",
      hint: "Fişte işi kimin yaptığı seçilir.",
      isDone: (data?.staff?.total ?? 0) > 0,
      onSelect: () => navigation.navigate({ view: "staff" }),
    },
    hasCalendar
      ? {
          id: "visit",
          label: "İlk randevuyu verin",
          hint: "Randevu ver düğmesiyle.",
          isDone: (data?.visits?.total ?? 0) > 0,
          onSelect: () => book(),
        }
      : {
          id: "receipt",
          label: "İlk fişi açın",
          hint: "Yeni fiş düğmesiyle.",
          isDone: (data?.receipts?.total ?? 0) > 0,
          onSelect: newReceipt.onClick,
        },
  ];
  const isStarting =
    data !== null &&
    checklistSeen.isSeen === false &&
    checklist.some((item) => !item.isDone);
  return (
    <>
      <HomePage
        {...(data?.today == null
          ? {}
          : {
              subtitle: `${formatDay(data.today.day)} · Bugün ${formatMoney(data.today.collected)} alındı`,
            })}
        primaryAction={
          !hasCalendar
            ? newReceipt
            : program.primary === "walkIn"
              ? { label: "Kapıdan gelen", onClick: () => walkIn() }
              : { label: "Randevu ver", onClick: () => book() }
        }
        {...(chores.length === 0 && birthdays.length === 0
          ? {}
          : {
              aside: (
                <>
                  {chores.length > 0 && (
                    <TableCard title="Bugün yapılacaklar">
                      <DataTable<Chore>
                        label="Bugün yapılacaklar"
                        rows={chores}
                        getRowKey={(row) => row.id}
                        onRowActivate={(row) => row.onOpen()}
                        columns={closedColumns<Chore>("computed", [
                          {
                            key: "label",
                            label: "İş",
                            isAlwaysVisible: true,
                            render: (row) => row.label,
                          },
                          {
                            key: "count",
                            label: "Sayı",
                            isNumeric: true,
                            isAlwaysVisible: true,
                            render: (row) => row.count,
                          },
                        ])}
                      />
                    </TableCard>
                  )}
                  {birthdays.length > 0 && (
                    <TableCard title="Bugün doğum günü olanlar">
                      <DataTable<(typeof birthdays)[number]>
                        label="Bugün doğum günü olanlar"
                        rows={[...birthdays]}
                        getRowKey={(row) => row.id}
                        onRowActivate={(row) =>
                          navigation.navigate({ view: "client", id: row.id })
                        }
                        columns={[
                          {
                            key: "name",
                            label: term("client"),
                            isAlwaysVisible: true,
                            readOnly: "page",
                            render: (row) =>
                              nameLink(row.name, () =>
                                navigation.navigate({
                                  view: "client",
                                  id: row.id,
                                })
                              ),
                          },
                          {
                            key: "phone",
                            label: "Telefon",
                            readOnly: "page",
                            render: (row) =>
                              row.phone === null ? "–" : formatPhone(row.phone),
                          },
                        ]}
                      />
                    </TableCard>
                  )}
                </>
              ),
            })}
        tiles={[
          ...(hasCalendar
            ? [
                {
                  id: "here",
                  label: "İçeride",
                  count: here.length,
                  tone: "info" as const,
                  onOpen: () =>
                    navigation.navigate({ view: "calendar", isToday: true }),
                },
                {
                  id: "upcoming",
                  label: "Bugün gelecek",
                  count: day?.upcoming?.length ?? 0,
                  tone: "neutral" as const,
                  onOpen: () =>
                    navigation.navigate({ view: "calendar", isToday: true }),
                },
              ]
            : []),
          {
            id: "open",
            label: "Kasada bekleyen",
            count: (data?.open?.total ?? 0) + (day?.pending.length ?? 0),
            tone: "warning",
            onOpen: toTill("pending"),
          },
          ...(hasCalendar
            ? []
            : [
                {
                  id: "today",
                  label: "Bugün kapanan fiş",
                  count: day?.receipts.count ?? 0,
                  tone: "success" as const,
                  onOpen: toTill("today"),
                },
              ]),
          {
            id: "late",
            label: "Vadesi geçen borçlu",
            count: data?.late?.total ?? 0,
            tone: "danger",
            onOpen: toDebtors,
          },
          ...(slots.homeTiles ?? []),
        ]}
        nextUp={waiting}
        nextUpTitle="Bekleyenler"
        {...(hasCalendar
          ? {
              onShowAll: () =>
                navigation.navigate({ view: "calendar", isToday: true }),
            }
          : {})}
        emptyNextUp={{
          text: "Bekleyen iş yok.",
          tip: "İçeridekiler, sıradaki randevular, açık fişler ve ödeme günü geçen borçlar burada görünür.",
        }}
        {...(isStarting
          ? {
              checklist: (
                <StartChecklist
                  items={checklist}
                  onDismiss={() => void checklistSeen.markSeen()}
                />
              ),
            }
          : {})}
        isLoading={load.isLoading && data === null}
        error={load.error}
        onRetry={load.reload}
        testId="today"
      />
      {isReminding && <RemindersDrawer onClose={() => setReminding(false)} />}
      {isAdding && <NewReceipt onClose={() => setAdding(false)} />}
    </>
  );
};

export { TodayPage };
