import type { RecordDefinition } from "@handijitcom/engine-kit";

import { VALUE_LIST_RECORDS } from "./lists";
import { INVOICE, RECEIPT } from "./records/billing";
import {
  INTERVAL_RULE,
  PACKAGE_TEMPLATE,
  PRODUCT,
  SERVICE,
  SERVICE_SET,
} from "./records/catalog";
import { APPOINTMENT } from "./records/calendar";
import { CARD, CARD_TEMPLATE } from "./records/cards";
import { COMMISSION_RULE } from "./records/commission";
import { FORM } from "./records/documents";
import { CONSULTATION, EVENT_FILE, LEAD } from "./records/leads";
import { PACKAGE } from "./records/packages";
import { ALERT, CLIENT } from "./records/party";
import { EMPLOYEE, RESOURCE, SKILL } from "./records/staff";

/** The records engine-kit keeps itself (their tables come from the definition). */
const RECORDS: readonly RecordDefinition[] = Object.freeze([]);

/** The records a domain package or the engine's own service keeps (`serviceRecordOps`). */
const SERVICE_RECORDS: readonly RecordDefinition[] = Object.freeze([
  CLIENT,
  ALERT,
  PRODUCT,
  SERVICE,
  SERVICE_SET,
  INTERVAL_RULE,
  PACKAGE_TEMPLATE,
  EMPLOYEE,
  SKILL,
  RESOURCE,
  FORM,
  APPOINTMENT,
  CARD_TEMPLATE,
  CARD,
  PACKAGE,
  RECEIPT,
  INVOICE,
  COMMISSION_RULE,
  LEAD,
  CONSULTATION,
  EVENT_FILE,
  ...VALUE_LIST_RECORDS,
] as unknown as readonly RecordDefinition[]);

/** Every record, in the order the export and the import list them. */
const ALL_RECORDS: readonly RecordDefinition[] = Object.freeze([
  ...RECORDS,
  ...SERVICE_RECORDS,
]);

/** Whether a record goes into the Excel export; one that declares no columns stays out. */
const isExported = (record: Pick<RecordDefinition, "export">): boolean =>
  typeof record.export === "object";

/** Whether a spreadsheet can bring the record in. */
const isImported = (record: Pick<RecordDefinition, "import">): boolean =>
  typeof record.import === "object";

export { ALL_RECORDS, isExported, isImported, RECORDS, SERVICE_RECORDS };
