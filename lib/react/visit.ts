import { formatDay } from "@handijitcom/app-kit";
import { APPOINTMENT_STATUSES } from "@handijitcom/engine-salon";
import type { AppointmentStatus } from "@handijitcom/engine-salon";
import type { StatusTone } from "@handijitcom/ui";

/** What is known of a visit at a glance (`hooks.badges`): an alert, the last card, sessions left. */
type VisitBadge = {
  readonly kind: string;
  readonly text: string;
  readonly tone: StatusTone;
};

/** A service a visit is booked with. */
type VisitItem = {
  readonly service: string;
  readonly name: string;
  readonly attribute: string | null;
  readonly region: string | null;
  readonly staff: string | null;
  readonly minutes: number | null;
};

type VisitStep = {
  readonly id: string;
  readonly service: string;
  readonly serviceName: string;
  readonly stepName: string;
  /** The region's name. */
  readonly attribute: string | null;
  readonly staff: string | null;
  readonly startsAt: string;
  readonly endsAt: string;
  readonly status: "planned" | "started" | "done";
  readonly startedAt: string | null;
  readonly timerDueAt: string | null;
  readonly resources: readonly {
    readonly id: string;
    readonly name: string;
    readonly kind: string;
  }[];
};

/** `calendar.appointment.detail`. */
type VisitDetail = {
  readonly appointment: {
    readonly id: string;
    readonly version: number;
    readonly date: string;
    readonly time: string;
    readonly ends: string;
    readonly client: string | null;
    readonly client_name: string;
    readonly services: string | null;
    readonly staff_names: string | null;
    readonly status: AppointmentStatus;
    readonly source_channel: string | null;
    readonly note: string | null;
  };
  readonly phone: string | null;
  readonly overrideReason: string | null;
  readonly closeReason: string | null;
  readonly steps: readonly VisitStep[];
  readonly items: readonly VisitItem[];
  /** Whether a service of it has care words to print for the client. */
  readonly hasInfoNote: boolean;
  readonly missing: readonly {
    readonly kind: string;
    readonly id: string;
    readonly text: string;
  }[];
  readonly badges: readonly VisitBadge[];
  readonly needsDeposit: boolean;
  readonly deposit: number;
  readonly receipt: string | null;
  readonly isPaid: boolean;
  /** Its event has other visits to finish before their one receipt. */
  readonly awaitsOthers: boolean;
};

/** A visit of a list (`dashboard.today`, a client's coming ones). */
type VisitRow = {
  readonly id: string;
  readonly startsAt: string;
  readonly status: AppointmentStatus;
  readonly client: string | null;
  readonly name: string;
  readonly phone: string | null;
  readonly services: string | null;
  readonly staff: string | null;
};

const TONES: Readonly<Record<AppointmentStatus, StatusTone>> = {
  planned: "info",
  confirmed: "info",
  arrived: "warning",
  in_service: "info",
  completed: "warning",
  invoiced: "success",
  no_show: "danger",
  cancelled: "neutral",
  postponed: "neutral",
};

/** The badge of a visit's state (ux/salon.md section 3). */
const visitBadge = (
  status: AppointmentStatus
): { label: string; tone: StatusTone } => ({
  label: APPOINTMENT_STATUSES.find(({ value }) => value === status)
    ?.label as string,
  tone: TONES[status],
});

/** "10:30" of a wall moment. */
const timeOf = (wall: string): string => wall.slice(11, 16);

/** "22.12.2026 10:30". */
const whenText = (wall: string): string =>
  `${formatDay(wall.slice(0, 10))} ${timeOf(wall)}`;

/** "1 sa 30 dk". */
const minutesText = (minutes: number): string => {
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  return [
    ...(hours === 0 ? [] : [`${String(hours)} sa`]),
    ...(rest === 0 && hours > 0 ? [] : [`${String(rest)} dk`]),
  ].join(" ");
};

const MINUTE = 60_000;

/** A wall moment moved by minutes; the calendar's times carry no zone. */
const shiftMinutes = (wall: string, minutes: number): string =>
  new Date(Date.parse(`${wall}:00Z`) + minutes * MINUTE)
    .toISOString()
    .slice(0, 16);

const minutesBetween = (from: string, to: string): number =>
  (Date.parse(`${to}:00Z`) - Date.parse(`${from}:00Z`)) / MINUTE;

export type { VisitBadge, VisitDetail, VisitItem, VisitRow, VisitStep };
export {
  minutesBetween,
  minutesText,
  shiftMinutes,
  timeOf,
  visitBadge,
  whenText,
};
