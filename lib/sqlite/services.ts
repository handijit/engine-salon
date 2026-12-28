import type { Kurus, Pct2 } from "@handijitcom/decimal";
import {
  createStore,
  mergeRecords,
  readCompany,
} from "@handijitcom/data/sqlite";
import { mergePermissions } from "@handijitcom/access";
import { createAssetService } from "@handijitcom/domain-asset/sqlite";
import type { AssetService } from "@handijitcom/domain-asset/sqlite";
import { createAttachmentStore } from "@handijitcom/domain-attachment/sqlite";
import { BILLING_SCHEDULE_MOVEMENT_KINDS } from "@handijitcom/domain-billing-schedule";
import { createBillingScheduleService } from "@handijitcom/domain-billing-schedule/sqlite";
import type { BillingScheduleService } from "@handijitcom/domain-billing-schedule/sqlite";
import {
  CASE_FILE_PERMISSIONS,
  CASE_FILE_TYPE,
  CASE_FILE_WORKFLOW,
} from "@handijitcom/domain-case-file";
import { createCaseFileService } from "@handijitcom/domain-case-file/sqlite";
import { SALES_INVOICE_TYPES } from "@handijitcom/domain-commercial-document";
import {
  createCommercialDocumentService,
  createSalesInvoices,
} from "@handijitcom/domain-commercial-document/sqlite";
import type {
  CommercialDocumentService,
  SalesInvoices,
} from "@handijitcom/domain-commercial-document/sqlite";
import { createCommissionService } from "@handijitcom/domain-commission/sqlite";
import { createDynamicFormService } from "@handijitcom/domain-dynamic-form/sqlite";
import { createEmployeeService } from "@handijitcom/domain-employee/sqlite";
import type { EmployeeService } from "@handijitcom/domain-employee/sqlite";
import { createEntitlementService } from "@handijitcom/domain-entitlement/sqlite";
import type {
  Account,
  AccountId,
  Contact,
  MovementId,
} from "@handijitcom/domain-party";
import { createPartyStore } from "@handijitcom/domain-party/sqlite";
import type { PartyStore } from "@handijitcom/domain-party/sqlite";
import { createProductService } from "@handijitcom/domain-product/sqlite";
import type { ProductService } from "@handijitcom/domain-product/sqlite";
import {
  createFollowupService,
  createSqliteReminderStore,
  createTaskService,
} from "@handijitcom/domain-reminder/sqlite";
import type {
  FollowupService,
  TaskService,
} from "@handijitcom/domain-reminder/sqlite";
import {
  createSchedulingService,
  staffResources,
} from "@handijitcom/domain-scheduling/sqlite";
import type { StaffResources } from "@handijitcom/domain-scheduling/sqlite";
import { createStockService } from "@handijitcom/domain-stock/sqlite";
import { createTreasuryService } from "@handijitcom/domain-treasury/sqlite";
import type { TreasuryService } from "@handijitcom/domain-treasury/sqlite";
import {
  RESOURCE_KINDS,
  SALON_RECORD_TYPES,
  SLIP_TYPES,
} from "@handijitcom/engine-salon";
import type {
  CompanyClock,
  EngineContext,
} from "@handijitcom/engine-kit/sqlite";
import { WORKFLOW_PERMISSIONS } from "@handijitcom/workflow";
import { createWorkflowService } from "@handijitcom/workflow/sqlite";

import type { ClientKeys, SalonHooks } from "./hooks";
import {
  createCardMove,
  moveDerived,
  moveReferences,
  referencesTo,
} from "./merge";
import { createCardFollow } from "./card-follow";
import type { CardFollow } from "./card-follow";
import { SALON_MIGRATION_CHAIN } from "./chain";
import { SALON_TABLE, SALON_TABLES } from "./schema";

/** Who a file's steps are written by: a program has no users, and the flow's ledger wants a name. */
const PROGRAM_ACTOR = "program";

/** The follow-ups' name of a client: their account, which a candidate's key carries. */
const ACCOUNT_SUBJECT = "party.account";

const DERIVED_TABLES = SALON_TABLES.filter(
  (table) => table.class === "derived"
);
const RECORD_TABLES = SALON_TABLES.filter((table) => table.class !== "derived");
/** A till this far off its count is asked about: 1.000 lira. */
const LARGE_DIFFERENCE = 100_000 as Kurus;

/** The engine's own columns that name a client, and those that name a contact (a lead's). */
const CLIENT_REFERENCES = referencesTo(RECORD_TABLES, SALON_TABLE.client.name);
const DERIVED_CLIENT_REFERENCES = referencesTo(
  DERIVED_TABLES,
  SALON_TABLE.client.name
);
const CONTACT_REFERENCES = referencesTo(RECORD_TABLES, "party_contact").filter(
  // The client's own contact goes with the client.
  ({ table }) => table !== SALON_TABLE.client.name
);

/** The domain packages' services of one open file. */
type SalonServices = {
  /** Runs a write whose money the user already said yes to; what it posts reads `answered`. */
  readonly answering: <Result>(
    accept: readonly string[],
    run: () => Result
  ) => Result;
  readonly answered: () => readonly string[];
  readonly party: PartyStore;
  /** What waits for a client follows their card. */
  readonly cards: CardFollow;
  readonly treasury: TreasuryService;
  readonly billingSchedule: BillingScheduleService;
  readonly documents: CommercialDocumentService;
  readonly invoices: SalesInvoices;
  readonly followups: FollowupService;
  /** What is to be done before an event. */
  readonly tasks: TaskService;
  readonly employee: EmployeeService;
  readonly products: ProductService;
  readonly scheduling: ReturnType<typeof createSchedulingService>;
  /** The staff in the plan, each a resource. */
  readonly plan: StaffResources;
  readonly assets: AssetService;
  readonly attachments: ReturnType<typeof createAttachmentStore>;
  readonly stock: ReturnType<typeof createStockService>;
  readonly entitlements: ReturnType<typeof createEntitlementService>;
  readonly forms: ReturnType<typeof createDynamicFormService>;
  readonly commissions: ReturnType<typeof createCommissionService>;
  readonly caseFiles: ReturnType<typeof createCaseFileService>;
  /** The client of a contact, with its account; a contact without one is no client. */
  readonly clientOf: (contactId: string) => ClientKeys | null;
  /**
   * The name of who did a work, of one whose card is deleted too: older versions took back an
   * import's people although receipts and packages named them.
   */
  readonly staffName: (staffId: string) => string;
};

/** Makes the domain packages' services over the file, each told what the others need. */
const createServices = (
  { data, events }: EngineContext,
  clock: CompanyClock,
  hooks: SalonHooks,
  words: { readonly client: string; readonly clientOf: string },
  /** Ayarlar › Firma › KDV oranı, for a card without a rate of its own. */
  companyRate: () => Pct2 | null
): SalonServices => {
  const onEvent = events.emit;
  // Whose moments are business facts (a till's day, a file's stage): they read the company's
  // moment, which a sample moves to its past; every other row keeps the file's own stamp.
  const facts = { ...data, now: clock.now };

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

  /** Every package in the chain that names a card: a module's package is added here with its tables. */
  const moveCard = createCardMove(() => ({
    subjects: [
      assets,
      attachments,
      caseFiles,
      commissions,
      employee,
      entitlements,
      followups,
      forms,
      products,
      scheduling,
      stock,
    ],
    accounts: [treasury, documents, billingSchedule],
  }));

  /** Two contacts became one: their clients too, and everything that names the one that goes. */
  const mergeClients = (fromContact: string, toContact: string): void => {
    // Only `party.duplicates.merge` merges contacts, and it names two clients.
    moveCard("party.contact", fromContact, toContact);
    moveReferences(data, CONTACT_REFERENCES, fromContact, toContact);
    const from = clientOf(fromContact) as ClientKeys;
    const to = clientOf(toContact) as ClientKeys;
    // Whom both prefer is one link; the one that goes would meet it. In the journal, as a merge
    // taken back puts it back from there.
    const links = createStore(data, SALON_TABLE.client_staff);
    for (const link of links.list({
      where: `client_id = ? AND EXISTS (
        SELECT 1 FROM salon_client_staff k WHERE k.client_id = ? AND k.deleted_at IS NULL
          AND k.kind = salon_client_staff.kind
          AND (k.kind = 'preferred' OR k.staff_id = salon_client_staff.staff_id))`,
      params: [from.clientId, to.clientId],
    }))
      links.remove(link["id"] as string, link["version"] as number);
    moveDerived(data, DERIVED_CLIENT_REFERENCES, from.clientId, to.clientId);
    mergeRecords(data, {
      table: SALON_TABLE.client,
      fromId: from.clientId,
      toId: to.clientId,
      references: CLIENT_REFERENCES,
    });
    moveCard(SALON_RECORD_TYPES.client, from.clientId, to.clientId);
    hooks.events.emit({ type: "salon.client.merged", from, to });
  };

  /** Whom an account is of: an account has its contact as long as it lives. */
  const contactOf = (accountId: string): Contact =>
    party.contacts.get(
      (party.accounts.get(accountId as AccountId) as Account).contactId
    ) as Contact;

  const capacityOf = ({ id }: { readonly id: string }): number =>
    (
      data.db
        .prepare("SELECT capacity FROM salon_resource_profile WHERE id = ?")
        .get(id) as { capacity: number }
    ).capacity;

  const treasury = createTreasuryService(facts, {
    ledger: () => party.ledger,
    onEvent,
    requireReversalReason: true,
    ask: {
      overDebt: true,
      largeDifference: LARGE_DIFFERENCE,
      futureDate: true,
    },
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
          `SELECT 1 FROM salon_client s WHERE s.contact_id = ? AND (
             EXISTS (SELECT 1 FROM salon_receipt r WHERE r.client_id = s.id AND r.deleted_at IS NULL)
             OR EXISTS (SELECT 1 FROM salon_appointment a WHERE a.client_id = s.id AND a.deleted_at IS NULL)
             OR EXISTS (SELECT 1 FROM salon_package k WHERE k.client_id = s.id AND k.deleted_at IS NULL))`
        )
        .get(contactId) === undefined
        ? null
        : "Randevusu, paketi ya da fişi olan kayıt silinmez; durumunu Pasif yapın.",
    onContactMerge: mergeClients,
    onContactUnmerge: (contact, kept) =>
      hooks.events.emit({
        type: "salon.client.unmerged",
        clients: [contact, kept].map(
          (id) => (clientOf(id) as ClientKeys).clientId
        ),
      }),
    onAccountMerge: (from, to) => {
      moveCard(ACCOUNT_SUBJECT, from, to);
    },
    tables: SALON_MIGRATION_CHAIN.flatMap(({ tables }) => tables),
  });
  const billingSchedule = createBillingScheduleService(data, {
    ledger: party.ledger,
    onEvent,
    // The instalments are the days of the one debt the package's receipt left.
    planDebts: (plan) =>
      (
        data.db
          .prepare(
            `SELECT m.id AS id FROM salon_package k JOIN party_movement m
               ON m.source_type = '${SALON_RECORD_TYPES.receipt}'
                 AND m.source_id = k.sale_receipt_id AND m.side = 'debit'
             WHERE k.id = ?`
          )
          .all(plan.sourceId) as { id: MovementId }[]
      ).map(({ id }) => id),
  });
  const documents = createCommercialDocumentService(facts, {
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
      // How many clients a place takes at once is its profile's to say.
      RESOURCE_KINDS.map(({ value }) => [value, { capacity: capacityOf }])
    ),
  });
  const employee = createEmployeeService(data, {
    contacts: party.contacts,
    onEvent,
  });
  const products = createProductService(data, {
    companyRate,
    onEvent: (event) => {
      stock.onProductEvent(event);
      onEvent(event);
    },
  });
  const assets = createAssetService(data, { onEvent });
  const attachments = createAttachmentStore(data);
  const stock = createStockService(data, {
    onEvent,
    // A sale never waits for the stock to be entered.
    negativeStock: () => "allow",
  });
  const entitlements = createEntitlementService(data, { onEvent });
  const forms = createDynamicFormService(data, { onEvent });
  const commissions = createCommissionService(data, {
    staff: employee.staff,
    onEvent,
  });
  const reminders = createSqliteReminderStore({ context: facts });
  // The two refer to each other: the files read their flow on every call.
  const caseFiles = createCaseFileService(facts, {
    workflow: () => workflow,
    attachments,
    tasks: reminders,
    actor: () => PROGRAM_ACTOR,
  });
  const workflow = createWorkflowService(facts, {
    workflows: [CASE_FILE_WORKFLOW],
    subjects: { [CASE_FILE_TYPE]: caseFiles.subject },
    // No program has users (ORTAK): whoever is at the computer may do every step.
    permissions: { has: () => true },
    permissionRegistry: mergePermissions(
      WORKFLOW_PERMISSIONS,
      CASE_FILE_PERMISSIONS
    ),
  });
  const waitingVisits = `FROM salon_appointment a
    JOIN salon_client s ON s.id = a.client_id
    JOIN scheduling_appointment p ON p.id = a.scheduling_appointment_id
    WHERE a.deleted_at IS NULL AND a.status IN ('planned', 'confirmed', 'arrived', 'in_service')`;
  const openFiles = `FROM casefile_file f
    LEFT JOIN salon_client s ON f.party_type = '${SALON_RECORD_TYPES.client}' AND s.id = f.party_id
    WHERE f.deleted_at IS NULL AND f.state = 'open'
      AND (f.party_type = 'party.contact' OR s.id IS NOT NULL)`;
  const openEvents = `FROM salon_event_file e
    JOIN casefile_file f ON f.id = e.casefile_file_id AND f.state = 'open'
    JOIN salon_client s ON s.id = e.client_id
    JOIN salon_booking_group g ON g.id = e.booking_group_id AND g.deleted_at IS NULL
    WHERE e.deleted_at IS NULL`;
  const eventDays = createStore(data, SALON_TABLE.booking_group);
  const cards = createCardFollow(data, documents, {
    follow: (contact, renewed) => {
      for (const { id } of data.db
        .prepare(`SELECT p.id AS id ${waitingVisits} AND s.contact_id = ?`)
        .all(contact) as { id: string }[]) {
        const visit = scheduling.appointments.get(id);
        const title = renewed("name", visit.title as string);
        if (title !== visit.title)
          scheduling.appointments.save({
            id,
            version: visit.version,
            startsAt: visit.startsAt,
            endsAt: visit.endsAt,
            resources: [],
            heldByPlan: true,
            title,
            accountId: visit.accountId,
          });
      }
      for (const { id } of data.db
        .prepare(
          `SELECT f.id AS id ${openFiles} AND COALESCE(s.contact_id, f.party_id) = ?`
        )
        .all(contact) as { id: string }[]) {
        const file = caseFiles.files.get(id as never) as NonNullable<
          ReturnType<typeof caseFiles.files.get>
        >;
        const party = file.party as NonNullable<typeof file.party>;
        const said = {
          title: renewed("name", file.title),
          reference: renewed("phone", file.reference),
        };
        const name = renewed("name", party.name);
        if (
          said.title !== file.title ||
          said.reference !== file.reference ||
          name !== party.name
        )
          caseFiles.files.save({
            id: file.id,
            version: file.version,
            ...said,
            party: { ...party, name },
          });
      }
      for (const { id, title, version } of data.db
        .prepare(
          `SELECT g.id AS id, g.version AS version, g.title AS title ${openEvents} AND s.contact_id = ?`
        )
        .all(contact) as { id: string; version: number; title: string }[]) {
        const next = renewed("name", title);
        if (next !== title) eventDays.update(id, version, { title: next });
      }
    },
    waiting: `SELECT s.contact_id AS id ${waitingVisits}
      UNION SELECT COALESCE(s.contact_id, f.party_id) AS id ${openFiles}`,
  });
  let answers: readonly string[] = [];
  return {
    answering: (accept, run) => {
      const before = answers;
      answers = accept;
      try {
        return run();
      } finally {
        answers = before;
      }
    },
    answered: () => answers,
    party,
    cards,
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
    tasks: createTaskService({ store: reminders, now: clock.now }),
    employee,
    products,
    scheduling,
    /** The staff in the plan, each a resource. */
    plan: staffResources(data, scheduling, {
      subjectType: SALON_RECORD_TYPES.staff,
    }),
    assets,
    attachments,
    stock,
    entitlements,
    forms,
    commissions,
    caseFiles,
    clientOf,
    staffName: (staffId) =>
      (
        data.db
          .prepare("SELECT name FROM employee_staff WHERE id = ?")
          .get(staffId) as { name: string }
      ).name,
  };
};

export type { SalonServices };
export { ACCOUNT_SUBJECT, createServices };
