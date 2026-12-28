import type { DataHost } from "@handijitcom/data/node";
import type { SalonProgramDefinition } from "@handijitcom/engine-salon";
import { RECORDS } from "@handijitcom/engine-salon";
import { createEngineDataHost } from "@handijitcom/engine-kit/sqlite";
import type {
  EngineModule,
  OperationTable,
} from "@handijitcom/engine-kit/sqlite";

import { createClientAccount } from "./account";
import { createAppointments } from "./appointments";
import { registerCareOutputs } from "./care-outputs";
import { FOLLOWED_SETTING } from "./card-follow";
import { createCards } from "./cards";
import { SALON_MIGRATION_CHAIN } from "./chain";
import { createCommission } from "./commission";
import { createDayLock } from "./day-lock";
import { createFollowups } from "./followups";
import { registerEventOutputs } from "./event-outputs";
import { createFormKeeper } from "./form-keeper";
import { createLeads } from "./leads";
import { createMaterials } from "./materials";
import { attachmentsModule } from "./modules/attachments";
import { billingModule } from "./modules/billing";
import { calendarModule } from "./modules/calendar";
import { cardsModule } from "./modules/cards";
import { catalogModule } from "./modules/catalog";
import { commissionModule } from "./modules/commission";
import { coreModule } from "./modules/core";
import { dashboardModule } from "./modules/dashboard";
import { documentsModule } from "./modules/documents";
import { followupsModule } from "./modules/followups";
import { leadsModule } from "./modules/leads";
import { packagesModule } from "./modules/packages";
import { partyModule } from "./modules/party";
import { personnelModule } from "./modules/personnel";
import { resourcesModule } from "./modules/resources";
import { sampleModule } from "./modules/sample";
import type { SalonSampleScript } from "./modules/sample";
import { shellModule } from "./modules/shell";
import type { SetupScript } from "./modules/shell";
import { staffModule } from "./modules/staff";
import { stockModule } from "./modules/stock";
import { transferModule } from "./modules/transfer";
import { registerOutputs } from "./outputs";
import { createPackages } from "./packages";
import { createReceipts } from "./receipts";
import { ENGINE } from "./schema";
import { createStaffLedger } from "./staff-account";
import { createWorld, INSTALMENTS_SETTING } from "./world";
import type { SalonWorld } from "./world";

type SalonDataHostOptions = {
  readonly program: SalonProgramDefinition;
  /** The documents' stylesheet (`readDocumentCss()` of `@handijitcom/print/node`). */
  readonly stylesheet: string;
  /** The sector's data part: its `paket_` tables, its operations and its sample. */
  readonly sector?: {
    readonly modules?: readonly EngineModule[];
    readonly operations?: (world: SalonWorld) => OperationTable;
    readonly sample?: SalonSampleScript;
    /**
     * What a new file of the sector begins with (its services, cards, forms, commission rules),
     * written once by the kinds of business chosen at the first start.
     */
    readonly setup?: SetupScript;
  };
  /** The clock in milliseconds; default `Date.now()`. */
  readonly now?: () => number;
};

const NO_SAMPLE: SalonSampleScript = () => undefined;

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
    // Before every write of the file, the undo's among them: a closed day stays as it was closed.
    beforeWrite: createDayLock,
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
      const keeper = createFormKeeper(world);
      const cards = createCards(world, keeper);
      const materials = createMaterials(world);
      const ledger = createStaffLedger(world);
      const periods = createCommission(world, ledger.account);
      const appointments = createAppointments(world);
      const packages = createPackages(world);
      const receipts = createReceipts(world, {
        account,
        appointments,
        packages,
      });
      engine.context.transaction(() => {
        if (world.settings.entry(INSTALMENTS_SETTING).version !== null) return;
        receipts.writeInstalments();
        world.settings.save(INSTALMENTS_SETTING, true);
      });
      engine.context.transaction(() => {
        if (world.settings.entry(FOLLOWED_SETTING).version !== null) return;
        world.services.cards.catchUp();
        world.settings.save(FOLLOWED_SETTING, true);
      });
      const leads = createLeads(world, appointments);
      const followups = createFollowups(world);
      // Two clients again: each has the follow-ups of their own.
      if (program.isModuleOn("followups"))
        world.hooks.events.on("salon.client.unmerged", () => {
          followups.scan();
        });
      const startDay = (): void => {
        if (program.isModuleOn("personnel")) ledger.accrueRent();
        if (program.isModuleOn("followups")) followups.scan();
      };
      registerOutputs(world, { account, receipts });
      registerEventOutputs(world);
      registerCareOutputs(world, {
        cards,
        keeper,
        packages,
        receipts,
      });
      const operations = {
        ...coreModule(world),
        ...partyModule(world, account),
        ...catalogModule(world, materials),
        ...staffModule(world),
        ...resourcesModule(world),
        ...attachmentsModule(world),
        ...documentsModule(world, keeper),
        ...calendarModule(world, appointments),
        ...cardsModule(world, keeper, cards),
        ...packagesModule(world, packages, receipts),
        ...stockModule(world, materials),
        ...billingModule(world, {
          account,
          appointments,
          materials,
          packages,
          receipts,
        }),
        ...personnelModule(world, ledger),
        ...commissionModule(world, periods),
        ...leadsModule(world, leads),
        ...followupsModule(world, followups),
        ...shellModule(world, { setup: sector.setup, startDay }),
        ...dashboardModule(world),
        ...transferModule(world),
        ...sampleModule(world, sector.sample ?? NO_SAMPLE, startDay),
        ...sector.operations?.(world),
      };
      world.outputs.install();
      return operations;
    },
  });

export type { SalonDataHostOptions, SetupScript };
export { createSalonDataHost };
