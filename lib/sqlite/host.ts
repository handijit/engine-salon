import type { DataHost } from "@handijitcom/data/node";
import type { SalonProgramDefinition } from "@handijitcom/engine-salon";
import { RECORDS } from "@handijitcom/engine-salon";
import { createEngineDataHost } from "@handijitcom/engine-kit/sqlite";
import type {
  EngineModule,
  OperationTable,
  SampleScript,
} from "@handijitcom/engine-kit/sqlite";

import { createClientAccount } from "./account";
import { createAppointments } from "./appointments";
import { SALON_MIGRATION_CHAIN } from "./chain";
import { billingModule } from "./modules/billing";
import { calendarModule } from "./modules/calendar";
import { catalogModule } from "./modules/catalog";
import { coreModule } from "./modules/core";
import { dashboardModule } from "./modules/dashboard";
import { packagesModule } from "./modules/packages";
import { partyModule } from "./modules/party";
import { resourcesModule } from "./modules/resources";
import { sampleModule } from "./modules/sample";
import { shellModule } from "./modules/shell";
import { staffModule } from "./modules/staff";
import { transferModule } from "./modules/transfer";
import { registerOutputs } from "./outputs";
import { createPackages } from "./packages";
import { createReceipts } from "./receipts";
import { ENGINE } from "./schema";
import { createWorld } from "./world";
import type { SalonWorld } from "./world";

type SalonDataHostOptions = {
  readonly program: SalonProgramDefinition;
  /** The documents' stylesheet (`readDocumentCss()` of `@handijitcom/print/node`). */
  readonly stylesheet: string;
  /** The sector's data part: its `paket_` tables, its operations and its sample. */
  readonly sector?: {
    readonly modules?: readonly EngineModule[];
    readonly operations?: (world: SalonWorld) => OperationTable;
    readonly sample?: SampleScript;
  };
  /** The clock in milliseconds; default `Date.now()`. */
  readonly now?: () => number;
};

const NO_SAMPLE: SampleScript = () => undefined;

/** The data process's host of a program on the engine, over `data.sqlite`. */
const createSalonDataHost = ({
  program,
  stylesheet,
  sector = {},
  now,
}: SalonDataHostOptions): DataHost =>
  createEngineDataHost({
    engine: ENGINE,
    databaseFile: "data.sqlite",
    modules: SALON_MIGRATION_CHAIN,
    records: RECORDS,
    isModuleOn: program.isModuleOn,
    text: program.text,
    ...(now === undefined ? {} : { now }),
    ...(sector.modules === undefined
      ? {}
      : { sector: { modules: sector.modules } }),
    operations: (engine) => {
      const world = createWorld(engine, { program, stylesheet });
      engine.context.transaction(() => {
        world.lists.install(program.lists);
        if (program.isModuleOn("billing"))
          world.services.invoices.ensureSeries();
      });
      const account = createClientAccount(world);
      const appointments = createAppointments(world);
      const packages = createPackages(world);
      const receipts = createReceipts(world, {
        account,
        appointments,
        packages,
      });
      registerOutputs(world, { account, receipts });
      const operations = {
        ...coreModule(world),
        ...partyModule(world, account),
        ...catalogModule(world),
        ...staffModule(world),
        ...resourcesModule(world),
        ...calendarModule(world, appointments),
        ...packagesModule(world, packages),
        ...billingModule(world, { account, receipts }),
        ...shellModule(world),
        ...dashboardModule(world),
        ...transferModule(world),
        ...sampleModule(world, sector.sample ?? NO_SAMPLE),
        ...sector.operations?.(world),
      };
      world.outputs.install();
      return operations;
    },
  });

export type { SalonDataHostOptions };
export { createSalonDataHost };
