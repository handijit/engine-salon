import { engineProgramOptions } from "@handijitcom/app-kit/program";
import type { ProgramOptions } from "@handijitcom/app-kit/program";
import type { SalonProgramDefinition } from "@handijitcom/engine-salon";
import { OUTPUT_NAMES, SALON_CHANNELS } from "@handijitcom/engine-salon";

type SalonProgramOptions = ReturnType<typeof engineProgramOptions> &
  Required<Pick<ProgramOptions, "outputs">>;

/**
 * The engine's part of app-kit's `startProgram`: the page's channels, those the licence guard
 * refuses in read-only mode, and the outputs' names.
 */
const salonProgramOptions = (
  program: SalonProgramDefinition
): SalonProgramOptions => ({
  ...engineProgramOptions({
    channels: SALON_CHANNELS,
    modules: program.modules,
  }),
  outputs: () => ({ titleOf: (output: string) => OUTPUT_NAMES[output] }),
});

export type { SalonProgramOptions };
export { salonProgramOptions };
