export { SALON_BRIDGE_CHANNELS } from "./shared/bridge";
export {
  SALON_CHANNELS,
  SALON_JOB_CHANNELS,
  SALON_OPERATIONS,
  SALON_OUTPUT_CHANNELS,
} from "./shared/channels";
export {
  REFUND_SLIP,
  SALE_SLIP,
  SALON_RECORD_TYPES,
  SLIP_TYPES,
} from "./shared/documents";
export { salonError } from "./shared/errors";
export * from "./shared/form-fields";
export { CONSENT } from "./shared/print/consent";
export { EVENT_CONTRACT, PACKAGE_CONTRACT } from "./shared/print/contracts";
export * from "./shared/print/slips";
export {
  VALUE_LIST_RECORDS,
  VALUE_LISTS,
  VALUE_SEEDS,
  valueRef,
} from "./shared/lists";
export type { FollowupKind, FollowupStatusId } from "./shared/followups";
export {
  FOLLOWUP_KINDS,
  FOLLOWUP_STATUSES,
  followupKindLabel,
  MANUAL_FOLLOWUP,
} from "./shared/followups";
export type { ValueListCode, ValueSeed } from "./shared/lists";
export {
  MESSAGE_TEXTS,
  SETTING_DEFAULTS,
  SETUP_SETTING,
} from "./shared/messages";
export { MODULE_LIST, MODULE_NEEDS } from "./shared/modules";
export type { SalonModule } from "./shared/modules";
export { OUTPUT_NAMES } from "./shared/outputs";
export { BAR_FIGURES, defineSalonProgram, MENU_ITEMS } from "./shared/program";
export type {
  BarFigure,
  BarFigureId,
  MenuItemId,
  PrimaryAction,
  ProgramPart,
  SalonProgramDefinition,
  SalonProgramSpec,
  SalonSetup,
} from "./shared/program";
export { omit } from "./shared/omit";
export {
  ALL_RECORDS,
  isExported,
  isImported,
  RECORDS,
  SERVICE_RECORDS,
} from "./shared/records";
export * from "./shared/records/billing";
export * from "./shared/records/calendar";
export * from "./shared/records/cards";
export * from "./shared/records/catalog";
export * from "./shared/records/commission";
export * from "./shared/records/documents";
export * from "./shared/records/leads";
export * from "./shared/records/packages";
export * from "./shared/records/party";
export * from "./shared/records/staff";
export { reportGroups, salonReports } from "./shared/reports";
export { ENGINE_TERMS } from "./shared/terms";
export type { Discount } from "./shared/discount";
export { discountName, discountText, parseDiscount } from "./shared/discount";
