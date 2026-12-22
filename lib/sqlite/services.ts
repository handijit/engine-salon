import { mergeRecords, readCompany } from "@handijitcom/data/sqlite";
import { createAssetService } from "@handijitcom/domain-asset/sqlite";
import type { AssetService } from "@handijitcom/domain-asset/sqlite";
import { BILLING_SCHEDULE_MOVEMENT_KINDS } from "@handijitcom/domain-billing-schedule";
import { createBillingScheduleService } from "@handijitcom/domain-billing-schedule/sqlite";
import type { BillingScheduleService } from "@handijitcom/domain-billing-schedule/sqlite";
import { SALES_INVOICE_TYPES } from "@handijitcom/domain-commercial-document";
import {
  createCommercialDocumentService,
  createSalesInvoices,
} from "@handijitcom/domain-commercial-document/sqlite";
import type {
  CommercialDocumentService,
  SalesInvoices,
} from "@handijitcom/domain-commercial-document/sqlite";
import { createEmployeeService } from "@handijitcom/domain-employee/sqlite";
import type { EmployeeService } from "@handijitcom/domain-employee/sqlite";
import type { Account, AccountId, Contact } from "@handijitcom/domain-party";
import { createPartyStore } from "@handijitcom/domain-party/sqlite";
import type { PartyStore } from "@handijitcom/domain-party/sqlite";
import { createProductService } from "@handijitcom/domain-product/sqlite";
import type { ProductService } from "@handijitcom/domain-product/sqlite";
import { createFollowupService } from "@handijitcom/domain-reminder/sqlite";
import type { FollowupService } from "@handijitcom/domain-reminder/sqlite";
import {
  createSchedulingService,
  staffResources,
} from "@handijitcom/domain-scheduling/sqlite";
import type { StaffResources } from "@handijitcom/domain-scheduling/sqlite";
import { createTreasuryService } from "@handijitcom/domain-treasury/sqlite";
import type { TreasuryService } from "@handijitcom/domain-treasury/sqlite";
import {
  RESOURCE_KINDS,
  SALON_RECORD_TYPES,
  SLIP_TYPES,
} from "@handijitcom/engine-salon";
import type { EngineContext } from "@handijitcom/engine-kit/sqlite";

import type { ClientKeys, SalonHooks } from "./hooks";
import { SALON_TABLE, SALON_TABLES } from "./schema";

/** The follow-ups' name of a client: their account, which a candidate's key carries. */
const ACCOUNT_SUBJECT = "party.account";

/** The engine's own columns that name a client, derived tables aside (their owners rebuild them). */
const CLIENT_REFERENCES = SALON_TABLES.filter(
  (table) => table.class !== "derived"
).flatMap((table) =>
  Object.entries(table.columns).flatMap(([column, { references }]) =>
    references === SALON_TABLE.client.name
      ? [{ table: table.name, column }]
      : []
  )
);

/** The domain packages' services of one open file. */
type SalonServices = {
  readonly party: PartyStore;
  readonly treasury: TreasuryService;
  readonly billingSchedule: BillingScheduleService;
  readonly documents: CommercialDocumentService;
  readonly invoices: SalesInvoices;
  readonly followups: FollowupService;
  readonly employee: EmployeeService;
  readonly products: ProductService;
  readonly scheduling: ReturnType<typeof createSchedulingService>;
  /** The staff in the plan, each a resource. */
  readonly plan: StaffResources;
  readonly assets: AssetService;
  /** The client of a contact, with its account; a contact without one is no client. */
  readonly clientOf: (contactId: string) => ClientKeys | null;
};

/** Makes the domain packages' services over the file, each told what the others need. */
const createServices = (
  { data, events }: EngineContext,
  hooks: SalonHooks,
  words: { readonly client: string; readonly clientOf: string }
): SalonServices => {
  const onEvent = events.emit;

  /** The client of a contact, with its account; a contact without one is no client. */
  const clientOf = (contactId: string): ClientKeys | null =>
    (data.db
      .prepare(
        `SELECT s.id AS clientId, s.contact_id AS contactId, a.id AS accountId
         FROM salon_client s JOIN party_account a ON a.contact_id = s.contact_id
           AND a.deleted_at IS NULL
         WHERE s.contact_id = ? AND s.deleted_at IS NULL
         ORDER BY a.created_at, a.id LIMIT 1`
      )
      .get(contactId) as ClientKeys | undefined) ?? null;

  /** Two contacts became one: their clients too, and everything that names the one that goes. */
  const mergeClients = (fromContact: string, toContact: string): void => {
    // Only `party.duplicates.merge` merges contacts, and it names two clients.
    const from = clientOf(fromContact) as ClientKeys;
    const to = clientOf(toContact) as ClientKeys;
    // Whom both prefer is one link; the one that goes would meet it.
    data.db
      .prepare(
        `UPDATE salon_client_staff SET deleted_at = ?1, updated_at = ?1, version = version + 1
         WHERE client_id = ?2 AND deleted_at IS NULL AND EXISTS (
           SELECT 1 FROM salon_client_staff k WHERE k.client_id = ?3 AND k.deleted_at IS NULL
             AND k.kind = salon_client_staff.kind
             AND (k.kind = 'preferred' OR k.staff_id = salon_client_staff.staff_id))`
      )
      .run(data.now(), from.clientId, to.clientId);
    mergeRecords(data, {
      table: SALON_TABLE.client,
      fromId: from.clientId,
      toId: to.clientId,
      references: CLIENT_REFERENCES,
    });
    hooks.events.emit({ type: "salon.client.merged", from, to });
  };

  /** Whom an account is of: an account has its contact as long as it lives. */
  const contactOf = (accountId: string): Contact =>
    party.contacts.get(
      (party.accounts.get(accountId as AccountId) as Account).contactId
    ) as Contact;

  const treasury = createTreasuryService(data, {
    ledger: () => party.ledger,
    onEvent,
    requireReversalReason: true,
    extraMovementKinds: [
      // A tip is the staff's money in the till: no sale, no income.
      {
        id: "tip",
        label: "Bahşiş",
        sign: "in",
        manual: true,
        internal: false,
        pnl: false,
      },
      {
        id: "tip_return",
        label: "Bahşiş iadesi",
        sign: "out",
        manual: true,
        internal: false,
        pnl: false,
      },
    ],
  });
  const followups = createFollowupService({ context: data, triggers: [] });
  const party = createPartyStore(data, {
    cash: treasury.cashBridge,
    kinds: BILLING_SCHEDULE_MOVEMENT_KINDS,
    onEvent,
    isContactInUse: (contactId) =>
      data.db
        .prepare(
          `SELECT 1 FROM salon_receipt r JOIN salon_client s ON s.id = r.client_id
           WHERE s.contact_id = ? AND r.deleted_at IS NULL`
        )
        .get(contactId) === undefined
        ? null
        : "Fişi olan kayıt silinmez; durumunu Pasif yapın.",
    onContactMerge: mergeClients,
    onAccountMerge: (from, to) => {
      treasury.movePartyAccount(from as never, to as never);
      documents.movePartyAccount(from, to);
      billingSchedule.movePartyAccount(from as never, to as never);
      followups.moveSubject(ACCOUNT_SUBJECT, from, to);
    },
  });
  const billingSchedule = createBillingScheduleService(data, {
    ledger: party.ledger,
    onEvent,
  });
  const documents = createCommercialDocumentService(data, {
    ledger: () => party.ledger,
    types: SLIP_TYPES,
    partyOf: (accountId) => {
      const contact = contactOf(accountId);
      return { ...contact, phone: contact.phoneE164 };
    },
    unpostedTypes: [...SALES_INVOICE_TYPES, "proforma"],
    onEvent,
  });
  const scheduling = createSchedulingService(data, {
    onEvent,
    resources: Object.fromEntries(
      RESOURCE_KINDS.map(({ value }) => [value, {}])
    ),
  });
  return {
    party,
    treasury,
    billingSchedule,
    documents,
    invoices: createSalesInvoices(documents, {
      contactOf,
      company: () => readCompany(data),
      eInvoice: true,
      customer: { name: words.client, of: words.clientOf },
    }),
    followups,
    employee: createEmployeeService(data, {
      contacts: party.contacts,
      onEvent,
    }),
    products: createProductService(data, { onEvent }),
    scheduling,
    /** The staff in the plan, each a resource. */
    plan: staffResources(data, scheduling, {
      subjectType: SALON_RECORD_TYPES.staff,
    }),
    assets: createAssetService(data, { onEvent }),
    clientOf,
  };
};

export type { SalonServices };
export { ACCOUNT_SUBJECT, createServices };
