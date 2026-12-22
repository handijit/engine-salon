import {
  createOperationJobs,
  engineProgramOptions,
} from "@handijitcom/app-kit/program";
import type { ProgramOptions } from "@handijitcom/app-kit/program";
import { createAttachmentExtension } from "@handijitcom/domain-attachment/electron";
import type { SalonProgramDefinition } from "@handijitcom/engine-salon";
import {
  OUTPUT_NAMES,
  SALON_BRIDGE_CHANNELS,
  SALON_CHANNELS,
} from "@handijitcom/engine-salon";
import { app, nativeImage, shell } from "electron";

type SalonProgramOptions = ReturnType<typeof engineProgramOptions> &
  Required<Pick<ProgramOptions, "outputs" | "extension" | "jobs">>;

/**
 * The engine's part of app-kit's `startProgram`: the page's channels, those the licence guard
 * refuses in read-only mode, the outputs' names, the photos and papers, and the night's jobs.
 */
const salonProgramOptions = (
  program: SalonProgramDefinition
): SalonProgramOptions => {
  const options = engineProgramOptions({
    channels: SALON_CHANNELS,
    modules: program.modules,
  });
  return {
    ...options,
    writeChannels: [
      ...options.writeChannels,
      SALON_BRIDGE_CHANNELS.attachments,
    ],
    outputs: () => ({ titleOf: (output: string) => OUTPUT_NAMES[output] }),
    extension: createAttachmentExtension({
      channel: SALON_BRIDGE_CHANNELS.attachments,
      electron: { app, nativeImage, shell },
    }),
    jobs: (data) =>
      createOperationJobs(
        data,
        [
          {
            channel: "personnel.rent.accrue",
            label: "Koltuk kirası",
            schedule: { kind: "daily", at: "06:00" },
            module: "personnel",
          },
          {
            channel: "followups.scan",
            label: "Takip listesi",
            schedule: { kind: "daily", at: "06:10" },
            module: "followups",
          },
        ],
        program.modules
      ),
  };
};

export type { SalonProgramOptions };
export { salonProgramOptions };
