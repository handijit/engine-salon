import { ACCESS_MODULE } from "@handijitcom/access/sqlite";
import { ASSET_MODULE } from "@handijitcom/domain-asset/sqlite";
import { ATTACHMENT_MODULE } from "@handijitcom/domain-attachment/sqlite";
import { BILLING_SCHEDULE_MODULE } from "@handijitcom/domain-billing-schedule/sqlite";
import { CASE_FILE_MODULE } from "@handijitcom/domain-case-file/sqlite";
import { COMMERCIAL_DOCUMENT_MODULE } from "@handijitcom/domain-commercial-document/sqlite";
import { COMMISSION_MODULE } from "@handijitcom/domain-commission/sqlite";
import { CUSTOM_FIELD_MODULE } from "@handijitcom/domain-custom-field/sqlite";
import { DOC_TEMPLATE_MODULE } from "@handijitcom/doc-template/sqlite";
import { DYNAMIC_FORM_MODULE } from "@handijitcom/domain-dynamic-form/sqlite";
import { EMPLOYEE_MODULE } from "@handijitcom/domain-employee/sqlite";
import { ENTITLEMENT_MODULE } from "@handijitcom/domain-entitlement/sqlite";
import { PARTY_MODULE } from "@handijitcom/domain-party/sqlite";
import { PRINT_MODULE } from "@handijitcom/print/sqlite";
import { VAT_RATE_SETTING } from "@handijitcom/app-kit";
import type { Pct2 } from "@handijitcom/decimal";
import {
  dropInheritedVatRates,
  PRODUCT_MODULE,
} from "@handijitcom/domain-product/sqlite";
import { SETTING_DEFAULTS } from "@handijitcom/engine-salon";
import { REMINDER_MODULE } from "@handijitcom/domain-reminder/sqlite";
import { REPORT_MODULE } from "@handijitcom/report/sqlite";
import { SCHEDULING_MODULE } from "@handijitcom/domain-scheduling/sqlite";
import { STOCK_MODULE } from "@handijitcom/domain-stock/sqlite";
import { TAX_MODULE } from "@handijitcom/domain-tax/sqlite";
import { TREASURY_MODULE } from "@handijitcom/domain-treasury/sqlite";
import { WORKFLOW_MODULE } from "@handijitcom/workflow/sqlite";
import { defineEngineModule } from "@handijitcom/engine-kit/sqlite";
import type {
  EngineModule,
  EngineModuleSpec,
} from "@handijitcom/engine-kit/sqlite";

import {
  ENGINE,
  SALON_SCHEMA_V1_SQL,
  SALON_SCHEMA_V2_SQL,
  SALON_SCHEMA_V4_SQL,
  SALON_SCHEMA_V5_SQL,
  SALON_TABLES,
} from "./schema";

/** The packages' tables, in the engine document's order (section 3.3). */
const PACKAGE_MODULES: readonly EngineModuleSpec[] = [
  ACCESS_MODULE,
  PRINT_MODULE,
  REPORT_MODULE,
  DOC_TEMPLATE_MODULE,
  PARTY_MODULE,
  TAX_MODULE,
  CUSTOM_FIELD_MODULE,
  ATTACHMENT_MODULE,
  REMINDER_MODULE,
  PRODUCT_MODULE,
  STOCK_MODULE,
  COMMERCIAL_DOCUMENT_MODULE,
  TREASURY_MODULE,
  BILLING_SCHEDULE_MODULE,
  ASSET_MODULE,
  SCHEDULING_MODULE,
  EMPLOYEE_MODULE,
  ENTITLEMENT_MODULE,
  DYNAMIC_FORM_MODULE,
  WORKFLOW_MODULE,
  CASE_FILE_MODULE,
  COMMISSION_MODULE,
];

/** The engine's own module. */
const SALON_MODULE: EngineModule = defineEngineModule({
  name: ENGINE.name,
  layer: "engine",
  tables: SALON_TABLES,
  steps: [
    SALON_SCHEMA_V1_SQL,
    SALON_SCHEMA_V2_SQL,
    // Every card had to have a rate: one like the company's goes, and follows it from now on.
    (db) => {
      dropInheritedVatRates(db, {
        companyRate: () => SETTING_DEFAULTS[VAT_RATE_SETTING] as Pct2,
      });
    },
    SALON_SCHEMA_V4_SQL,
    SALON_SCHEMA_V5_SQL,
  ],
});

/** The migration chain (engine document section 3.3): it only ever grows. */
const SALON_MIGRATION_CHAIN: readonly EngineModule[] = Object.freeze([
  ...PACKAGE_MODULES.map((module) => defineEngineModule(module)),
  SALON_MODULE,
]);

export { SALON_MIGRATION_CHAIN, SALON_MODULE };
