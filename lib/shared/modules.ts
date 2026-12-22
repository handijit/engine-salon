/**
 * The engine's modules (engine document section 2) in their order. A program has a module or it
 * does not, fixed when it is built; nothing in the program switches one.
 */
const MODULE_LIST = [
  "core",
  "party",
  "messaging",
  "attachments",
  "catalog",
  "staff",
  "resources",
  "documents",
  "calendar",
  "cards",
  "packages",
  "stock",
  "billing",
  "personnel",
  "commission",
  "leads",
  "followups",
  "dashboard",
  "transfer",
  "sample",
  "shell",
] as const;

type SalonModule = (typeof MODULE_LIST)[number];

/** The module a module needs: a program that has the first must have the second. */
const MODULE_NEEDS: Readonly<Record<string, string>> = Object.freeze({
  party: "core",
  messaging: "party",
  attachments: "party",
  catalog: "core",
  staff: "catalog",
  resources: "staff",
  documents: "attachments",
  calendar: "resources",
  cards: "calendar",
  packages: "calendar",
  stock: "cards",
  billing: "calendar",
  personnel: "billing",
  commission: "personnel",
  leads: "packages",
  followups: "leads",
  dashboard: "core",
});

export type { SalonModule };
export { MODULE_LIST, MODULE_NEEDS };
