import { PACKAGE_STATUSES } from "@handijitcom/engine-salon";
import type { PackageStatus } from "@handijitcom/engine-salon";
import type { StatusTone } from "@handijitcom/ui";

/** A package as the lists draw it (`packages.package:list`). */
type PackageRow = {
  readonly id: string;
  readonly version: number;
  readonly number: string;
  readonly client: string;
  readonly client_name: string;
  readonly name: string;
  /** Sessions left. */
  readonly sessions: number;
  readonly total: number;
  readonly sold_on: string;
  readonly expires_on: string | null;
  readonly amount: number;
  /** What was paid of it and what is left; null of one that is given up. */
  readonly paid: number | null;
  readonly open: number | null;
  readonly phone: string | null;
  readonly status: PackageStatus;
  readonly note: string | null;
};

/** An instalment that is not paid yet (`packages.installments.due`). */
type DueInstallment = {
  readonly id: string;
  readonly package: string;
  readonly packageName: string;
  readonly client: string;
  readonly clientName: string;
  readonly phone: string | null;
  readonly seq: number;
  readonly dueOn: string;
  readonly amount: number;
  readonly open: number;
  readonly daysOverdue: number;
  readonly status: InstallmentStatus;
};
/** `cancelled`: its package was given back before it was paid. */
type InstallmentStatus = "planned" | "near" | "paid" | "late" | "cancelled";

/** `packages.detail`. */
type PackageDetail = {
  readonly package: PackageRow;
  readonly lines: readonly {
    readonly id: string;
    readonly service: string;
    readonly name: string;
    readonly sessions: number;
    readonly left: number;
    readonly amount: number;
    /** What a session cost. */
    readonly unit: number;
    readonly back: number;
  }[];
  readonly uses: readonly {
    readonly id: string;
    readonly usedOn: string;
    readonly service: string;
    readonly region: string | null;
    readonly appointment: string | null;
    readonly receipt: string | null;
    readonly staff: string | null;
  }[];
  readonly installments: readonly {
    readonly seq: number;
    readonly dueOn: string;
    readonly amount: number;
    readonly open: number;
    readonly status: InstallmentStatus;
  }[];
  readonly cashPrice: number;
  readonly downPayment: number;
  readonly seller: string | null;
  readonly sellerName: string | null;
  readonly receipt: string | null;
  readonly isUnpaid: boolean;
  /** What is still owed for it. */
  readonly debt: number;
  readonly paid: number;
  readonly freezes: readonly {
    readonly id: string;
    readonly from: string;
    readonly until: string;
    readonly reason: string;
  }[];
};

type Badge = { readonly label: string; readonly tone: StatusTone };

const PACKAGE_TONES: Readonly<Record<PackageStatus, StatusTone>> = {
  active: "info",
  ending: "warning",
  frozen: "warning",
  finished: "success",
  expired: "danger",
  refunded: "neutral",
  cancelled: "neutral",
};
/** The badge of a package's state (ux/salon.md section 3). */
const packageBadge = (status: PackageStatus): Badge => ({
  label: PACKAGE_STATUSES.find(({ value }) => value === status)
    ?.label as string,
  tone: PACKAGE_TONES[status],
});

const INSTALLMENT_BADGES: Readonly<Record<InstallmentStatus, Badge>> = {
  planned: { label: "Planlandı", tone: "info" },
  near: { label: "Vadesi yaklaşıyor", tone: "warning" },
  paid: { label: "Ödendi", tone: "success" },
  late: { label: "Gecikti", tone: "danger" },
  cancelled: { label: "İptal", tone: "neutral" },
};

const isUsable = (status: PackageStatus): boolean =>
  status === "active" || status === "ending";

export type { DueInstallment, PackageDetail, PackageRow };
export { INSTALLMENT_BADGES, isUsable, packageBadge };
