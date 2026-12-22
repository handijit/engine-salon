import { moduleTables, sampleOps } from "@handijitcom/engine-kit/sqlite";
import type {
  OperationTable,
  SampleScript,
} from "@handijitcom/engine-kit/sqlite";

import { SETUP_SETTING } from "@handijitcom/engine-salon";

import { SALON_MIGRATION_CHAIN } from "../chain";
import type { SalonWorld } from "../world";

/** A sector's sample script, told the kinds of business the file was set up as. */
type SalonSampleScript = SampleScript<{ readonly chosen: readonly string[] }>;

/** `sample`: the sector's sample through the engine's own operations, removed row by row. */
const sampleModule = (
  { clock, data, operations, ops, settings, undo }: SalonWorld,
  script: SalonSampleScript
): OperationTable =>
  sampleOps(operations, {
    data,
    script,
    ops,
    registry: moduleTables(SALON_MIGRATION_CHAIN),
    clock,
    undo,
    extra: {
      get chosen() {
        return settings.read(SETUP_SETTING) as readonly string[];
      },
    },
  });

export type { SalonSampleScript };
export { sampleModule };
