import type { EventBus } from "@handijitcom/engine-kit";
import type { BarFigureId } from "@handijitcom/engine-salon";

import type { GivingBack } from "./receipts";

/** What the engine tells its later modules, inside the write's transaction. */
type SalonEvent =
  /** A receipt closed: stock, sessions and commission follow its lines. */
  | { readonly type: "salon.receipt.closed"; readonly receiptId: string }
  /** A refund receipt closed (`refundId`): they take back what the lines did. */
  | {
      readonly type: "salon.receipt.refunded";
      readonly receiptId: string;
      readonly refundId: string;
    }
  /** A card was written: its materials leave the cabin, a device's counter goes up. */
  | { readonly type: "salon.card.saved"; readonly cardId: string }
  | { readonly type: "salon.card.removed"; readonly cardId: string }
  /** An appointment is done: its sessions and materials are used. */
  | {
      readonly type: "salon.appointment.completed";
      readonly appointmentId: string;
    }
  /** It is not done after all: what it used comes back. */
  | {
      readonly type: "salon.appointment.reopened";
      readonly appointmentId: string;
    }
  /** A new one is in the calendar, maybe from a row of the calls (`followup`). */
  | {
      readonly type: "salon.appointment.booked";
      readonly appointmentId: string;
      readonly followup: string | null;
    }
  /** Its time came free (cancelled, postponed): others may be offered it. */
  | {
      readonly type: "salon.appointment.freed";
      readonly appointmentId: string;
    }
  /** A package was sold: its receipt has its lines. */
  | { readonly type: "salon.package.sold"; readonly packageId: string }
  /** A package nobody used is taken back: its open receipt goes. */
  | { readonly type: "salon.package.cancelled"; readonly packageId: string }
  /** The sessions left of a package are given back: its receipt's refund pays them. */
  | {
      readonly type: "salon.package.refunded";
      readonly packageId: string;
      readonly lines: readonly {
        readonly packageLine: string;
        readonly sessions: number;
      }[];
      readonly givingBack: GivingBack;
      readonly reason: string;
    }
  /** A visit was given up; `deposit`: what becomes of the money taken for it, when it was said. */
  | {
      readonly type: "salon.appointment.cancelled";
      readonly appointmentId: string;
      readonly deposit?: "returned" | "kept" | "forfeited" | undefined;
    }
  /** Who did a closed sale's line, or sold it, was put right. */
  | { readonly type: "salon.line.person"; readonly lineId: string }
  /** A tip became a person's: their account follows (`amount` below zero: taken back). */
  | {
      readonly type: "salon.tip.posted";
      readonly tipId: string;
      readonly staffId: string;
      readonly amount: number;
    }
  /** Two clients became one: the later modules' own links move. */
  | {
      readonly type: "salon.client.merged";
      readonly from: ClientKeys;
      readonly to: ClientKeys;
    }
  /** They are two again: what is worked out from their records is worked out for both. */
  | {
      readonly type: "salon.client.unmerged";
      readonly clients: readonly string[];
    };

type ClientKeys = {
  readonly clientId: string;
  readonly contactId: string;
  readonly accountId: string;
};

/** Something the staff must know of a client, from a module or a sector. */
type ClientAlert = {
  readonly id: string;
  readonly kind: string;
  readonly body: string;
  readonly requiresAck: boolean;
  readonly openedOn: string;
};

/** An appointment that is finished and waits for its receipt. */
type PendingReceipt = {
  readonly source: { readonly type: string; readonly id: string };
  readonly client: string | null;
  readonly name: string;
  readonly text: string;
  readonly since: string;
};

/** Whom and what a time is looked for (`salon.slot.eligibility`). */
type SlotBooking = {
  readonly client: string | null;
  /** The client's own tags (their skin type), from what their cards say. */
  readonly tags: ReadonlySet<string>;
  readonly services: readonly string[];
};

/** A small mark on an appointment of the calendar (`salon.appointment.badges`). */
type AppointmentBadge = {
  /** `alert`, `card`, `sessions`, `form`. */
  readonly kind: string;
  readonly text: string;
  readonly tone: "info" | "warning" | "danger" | "neutral";
};

/** What is missing before an appointment starts or ends (`salon.appointment.startGuards`). */
type StartGuard = {
  /** `alert`: the client's alert nobody read; `form`: a form nobody signed; `card`: a card nobody wrote. */
  readonly kind: string;
  readonly id: string;
  readonly text: string;
};

/** What keeps the day from being closed, with how many there are of it. */
type SessionBlocker = {
  /** What the wizard opens (`receipts`, `appointments`). */
  readonly action: string;
  readonly text: string;
};

/** What stays with a person who leaves, for the handover. */
type StaffWork = {
  readonly key: string;
  readonly label: string;
  readonly count: number;
};

/**
 * The places a later module or a sector adds to an earlier one (engine document section 2): each
 * a list the earlier module reads when it answers.
 */
type SalonHooks = {
  readonly events: EventBus<SalonEvent>;
  /** `salon.client.alertSources`. */
  readonly alertSources: ((clientId: string) => readonly ClientAlert[])[];
  /** More of a client's summary (the open packages, the last cards), by key. */
  readonly clientSummary: ((
    clientId: string
  ) => Readonly<Record<string, unknown>>)[];
  /** The tags of a client the devices are matched with, from the cards. */
  readonly clientTags: ((clientId: string) => readonly string[])[];
  /** `salon.slot.eligibility`: a sector's own rule over people and places. */
  readonly slotEligibility: ((
    booking: SlotBooking,
    at: { readonly startsAt: string; readonly resources: readonly string[] }
  ) => readonly { readonly resourceId: string; readonly reason: string }[])[];
  readonly badges: ((appointmentId: string) => readonly AppointmentBadge[])[];
  readonly startGuards: ((appointmentId: string) => readonly StartGuard[])[];
  /** What must be written before an appointment is finished. */
  readonly closeGuards: ((appointmentId: string) => readonly StartGuard[])[];
  /** More of Bugün, by key. */
  readonly today: (() => Readonly<Record<string, unknown>>)[];
  /** Work that is done and has no receipt yet, for Kasa › Bekleyen fişler. */
  readonly pendingReceipts: (() => readonly PendingReceipt[])[];
  /** The bottom bar's figures the later modules know, by their ids. */
  readonly figures: Partial<Record<BarFigureId, () => number>>;
  readonly sessionBlockers: ((day: string) => readonly SessionBlocker[])[];
  readonly staffWork: {
    readonly preview: (staffId: string, leftOn: string) => readonly StaffWork[];
    readonly handover: (
      staffId: string,
      targetId: string,
      leftOn: string
    ) => void;
  }[];
};

const createHooks = (events: EventBus): SalonHooks => ({
  events: events as unknown as EventBus<SalonEvent>,
  alertSources: [],
  clientSummary: [],
  clientTags: [],
  slotEligibility: [],
  badges: [],
  startGuards: [],
  closeGuards: [],
  today: [],
  pendingReceipts: [],
  figures: {},
  sessionBlockers: [],
  staffWork: [],
});

export type {
  AppointmentBadge,
  SlotBooking,
  StartGuard,
  ClientAlert,
  ClientKeys,
  PendingReceipt,
  SalonEvent,
  SalonHooks,
  SessionBlocker,
  StaffWork,
};
export { createHooks };
