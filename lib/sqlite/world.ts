import { companyVatRate } from "@handijitcom/app-kit";
import type { Pct2 } from "@handijitcom/decimal";
import type { DataContext } from "@handijitcom/data/sqlite";
import type { Outputs } from "@handijitcom/doc-template/sqlite";
import {
  createDocTemplateStore,
  createOutputs,
} from "@handijitcom/doc-template/sqlite";
import type { SalonProgramDefinition } from "@handijitcom/engine-salon";
import { SETUP_SETTING } from "@handijitcom/engine-salon";
import { registerReportFunctions } from "@handijitcom/report/sqlite";
import {
  BANK_ACCOUNTS_SETTING,
  serviceRecordOps,
} from "@handijitcom/engine-kit";
import type {
  FieldMap,
  RecordDefinition,
  RecordService,
} from "@handijitcom/engine-kit";
import {
  companyLetterhead,
  createCompanyClock,
  createSettingStore,
} from "@handijitcom/engine-kit/sqlite";
import type {
  CompanyClock,
  EngineWorld,
  OperationTable,
  OperationWorld,
  SettingStore,
} from "@handijitcom/engine-kit/sqlite";

import { DOCUMENT_RULES } from "./document-rules";
import { FOLLOWED_SETTING } from "./card-follow";
import { createHooks } from "./hooks";
import type { SalonHooks } from "./hooks";
import { createLists } from "./lists";
import type { Lists } from "./lists";
import { SETTING_TABLE } from "./schema";
import { createServiceSteps } from "./service-steps";
import type { ServiceSteps } from "./service-steps";
import { createServices } from "./services";
import type { SalonServices } from "./services";

/** What a world is made with. */
type WorldOptions = {
  readonly program: SalonProgramDefinition;
  /** The documents' stylesheet (`readDocumentCss()`). */
  readonly stylesheet: string;
};

/** One open file's services (`createWorld`). */
type SalonWorld = EngineWorld & {
  readonly program: SalonProgramDefinition;
  readonly data: DataContext;
  readonly operations: OperationWorld;
  readonly clock: CompanyClock;
  readonly settings: SettingStore;
  readonly outputs: Outputs;
  /** The domain packages' services. */
  readonly services: SalonServices;
  /** What the later modules and the sector add to the earlier ones. */
  readonly hooks: SalonHooks;
  readonly lists: Lists;
  readonly steps: ServiceSteps;
  /**
   * A record's channels over the service that keeps it, known from then on to the records that
   * refer to it.
   */
  readonly bridge: <F extends FieldMap>(
    definition: RecordDefinition<F>,
    service: RecordService
  ) => OperationTable;
  /** The service of a record a module bridged. */
  readonly record: (id: string) => RecordService;
};

/** The debts of the packages sold before 1.1.2 were given their instalments (once in a file). */
const INSTALMENTS_SETTING = "packages.instalmentsWritten";

/**
 * One open file's services, made once and handed to every module: engine-kit's world, the
 * company's clock, the settings and the outputs. A module adds the domain services it owns.
 */
const createWorld = (
  engine: EngineWorld,
  { program: base, stylesheet }: WorldOptions
): SalonWorld => {
  const { context, undo } = engine;
  const { data, transaction } = context;
  const hooks = createHooks(context.events);
  // `report_day`: a stored instant is UTC, its day is Turkey's.
  registerReportFunctions(engine.db.raw);
  const records = new Map<string, RecordService>();
  const operations: OperationWorld = {
    isModuleOn: base.isModuleOn,
    track: undo.track,
    transaction,
  };
  const clock = createCompanyClock(data);
  const settings = createSettingStore(data, {
    table: SETTING_TABLE,
    defaults: {
      [SETUP_SETTING]: [],
      [INSTALMENTS_SETTING]: false,
      [FOLLOWED_SETTING]: false,
      [BANK_ACCOUNTS_SETTING]: [],
      ...base.settings,
    },
  });
  // The words are read at every use: the file learns what it is after it was opened.
  const now = (): SalonProgramDefinition =>
    base.as(settings.read(SETUP_SETTING) as readonly string[]);
  const program: SalonProgramDefinition = {
    ...base,
    term: (key) => now().term(key),
    text: (ref) => now().text(ref),
  };
  const lists = createLists(data);
  const outputs = createOutputs({
    data,
    store: createDocTemplateStore(data),
    company: () => companyLetterhead(data, settings),
    stylesheet,
  });
  return {
    ...engine,
    program,
    data,
    operations,
    clock,
    settings,
    outputs: {
      ...outputs,
      register: (provider) =>
        outputs.register({
          choices: DOCUMENT_RULES[provider.code] ?? {},
          ...provider,
        }),
    },
    hooks,
    services: createServices(
      context,
      clock,
      hooks,
      {
        client: program.term("client"),
        clientOf: program.term("client.gen"),
      },
      () => companyVatRate(settings) as Pct2 | null
    ),
    lists,
    steps: createServiceSteps({ data, lists }),
    bridge: (definition, service) => {
      records.set(definition.id, service);
      return serviceRecordOps(definition, service, {
        track: undo.track,
        isModuleOn: program.isModuleOn,
        text: program.text,
        transaction,
        batches: engine.serviceImports,
        refs: (record) => records.get(record),
      });
    },
    record: (id) => records.get(id) as RecordService,
  };
};

export type { SalonWorld, WorldOptions };
export { createWorld, INSTALMENTS_SETTING };
