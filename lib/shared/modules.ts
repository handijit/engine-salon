/**
 * The engine's modules (engine document section 2) in their order. A program has a module or it
 * does not, fixed when it is built; nothing in the program switches one.
 */
const MODULE_LIST = [
  "core",
  "party",
  "messaging",
  "catalog",
  "staff",
  "resources",
  "billing",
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
  catalog: "core",
  staff: "catalog",
  resources: "staff",
  billing: "staff",
  dashboard: "core",
});

export type { SalonModule };
export { MODULE_LIST, MODULE_NEEDS };
