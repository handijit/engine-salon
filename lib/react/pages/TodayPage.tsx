import { COMPANY_CHANNELS } from "@handijitcom/engine-kit";
import { formatDay } from "@handijitcom/app-kit";
import {
  HomePage,
  StartChecklist,
  useNavigation,
} from "@handijitcom/app-kit/react";
import type { HomeListItem } from "@handijitcom/app-kit/react";
import {
  loadTiles,
  useEngine,
  useLoad,
  useSeen,
} from "@handijitcom/app-kit/program-react";
import { formatMoney } from "@handijitcom/ui";
import type { ReactElement } from "react";
import { useState } from "react";

import { receiptBadge } from "../kit";
import type { Page, ReceiptListRow } from "../kit";
import type { Route } from "../routes";
import { useSlots } from "../slots";
import { NewReceipt } from "./TillPage";

/** `dashboard.today`. */
type Today = {
  readonly day: string;
  readonly collected: number;
  readonly receipts: { readonly count: number; readonly total: number };
};
type Debtor = {
  readonly client: string;
  readonly name: string;
  readonly balance: number;
  readonly overdueDays: number;
};

/** How many of each kind stand in the waiting list. */
const WAITING = 5;

/** Bugün: what waits at the till, who is late to pay, the day's money and the one main action. */
const TodayPage = (): ReactElement => {
  const { call, term } = useEngine();
  const navigation = useNavigation<Route>();
  const slots = useSlots();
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
        debtors: () =>
          call<Page<Debtor>>("party.account.debtors", { limit: 1 }),
        services: () =>
          call<Page<unknown>>("catalog.service:list", { limit: 1 }),
        staff: () => call<Page<unknown>>("staff.employee:list", { limit: 1 }),
        receipts: () =>
          call<Page<unknown>>("billing.receipt:list", { limit: 1 }),
        company: () =>
          call<{ address: string | null; phone: string | null }>(
            COMPANY_CHANNELS.get
          ),
      }),
    []
  );
  const data = load.data;
  const toTill = (tab: "pending" | "today") => (): void =>
    navigation.navigate({ view: "till", tab });
  const toDebtors = (): void =>
    navigation.navigate({ view: "clients", tab: "debtors" });
  const waiting: HomeListItem[] = [
    ...(data?.open?.rows ?? []).map((row): HomeListItem => ({
      id: row.id,
      title: row.client_name,
      meta: `Açık fiş · ${formatMoney(row.total)} · ${row.time}`,
      status: receiptBadge("open"),
      onOpen: () => navigation.navigate({ view: "receipt", id: row.id }),
    })),
    ...(data?.late?.rows ?? []).map((row): HomeListItem => ({
      id: row.client,
      title: row.name,
      meta: `${formatMoney(row.balance)} borç · ${String(row.overdueDays)} gün gecikti`,
      status: { label: "Vadesi geçti", tone: "danger" },
      onOpen: () =>
        navigation.navigate({
          view: "client",
          id: row.client,
          tab: "account",
        }),
    })),
  ];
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
      hint: "Ayarlar › Hizmetler; Excel listeniz varsa içe aktarın.",
      isDone: (data?.services?.total ?? 0) > 0,
      onSelect: () =>
        navigation.navigate({ view: "settings", section: "services" }),
    },
    {
      id: "staff",
      label: "Çalışanlarınızı ekleyin",
      hint: "Fişte işi kimin yaptığı seçilir.",
      isDone: (data?.staff?.total ?? 0) > 0,
      onSelect: () => navigation.navigate({ view: "staff" }),
    },
    {
      id: "receipt",
      label: "İlk fişi açın",
      hint: "Yeni fiş düğmesiyle.",
      isDone: (data?.receipts?.total ?? 0) > 0,
      onSelect: () => setAdding(true),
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
        primaryAction={{
          label: `Yeni ${term("receipt").toLocaleLowerCase("tr-TR")}`,
          onClick: () => setAdding(true),
        }}
        tiles={[
          {
            id: "open",
            label: "Kasada bekleyen fiş",
            count: data?.open?.total ?? 0,
            tone: "info",
            onOpen: toTill("pending"),
          },
          {
            id: "today",
            label: "Bugün kapanan fiş",
            count: data?.today?.receipts.count ?? 0,
            tone: "success",
            onOpen: toTill("today"),
          },
          {
            id: "debtors",
            label: "Borçlu",
            count: data?.debtors?.total ?? 0,
            tone: "warning",
            onOpen: toDebtors,
          },
          {
            id: "late",
            label: "Vadesi geçen",
            count: data?.late?.total ?? 0,
            tone: "danger",
            onOpen: toDebtors,
          },
          ...(slots.homeTiles ?? []),
        ]}
        nextUp={waiting}
        nextUpTitle="Bekleyenler"
        emptyNextUp={{
          text: "Bekleyen iş yok.",
          tip: "Açık fişler ve ödeme günü geçen borçlar burada görünür.",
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
      {isAdding && <NewReceipt onClose={() => setAdding(false)} />}
    </>
  );
};

export { TodayPage };
