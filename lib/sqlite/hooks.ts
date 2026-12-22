import type { EventBus } from "@handijitcom/engine-kit";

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
  /** Work that is done and has no receipt yet, for Kasa › Bekleyen fişler. */
  readonly pendingReceipts: (() => readonly PendingReceipt[])[];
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
  pendingReceipts: [],
  sessionBlockers: [],
  staffWork: [],
});

export type {
  ClientAlert,
  ClientKeys,
  PendingReceipt,
  SalonEvent,
  SalonHooks,
  SessionBlocker,
  StaffWork,
};
export { createHooks };
