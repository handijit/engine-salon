import { join } from "node:path";

import type { ProgramOptions } from "@handijitcom/app-kit/program";
import {
  createAttachmentDispatcher,
  createRecordsOverData,
} from "@handijitcom/domain-attachment";
import {
  createAttachmentPageService,
  createNativeImageCodec,
} from "@handijitcom/domain-attachment/electron";
import {
  createAttachmentService,
  createFileStore,
} from "@handijitcom/domain-attachment/node";
import { SALON_BRIDGE_CHANNELS } from "@handijitcom/engine-salon";
import { app, nativeImage, shell } from "electron";
import { z } from "zod";

type Extension = NonNullable<ProgramOptions["extension"]>;
type ExtensionContext = Parameters<Extension["handlers"]>[0];
type AttachmentService = ReturnType<typeof createAttachmentService>;

const CONTRACT = {
  invoke: {
    [SALON_BRIDGE_CHANNELS.attachments]: {
      input: z.object({ method: z.string(), args: z.array(z.unknown()) }),
      output: z.unknown(),
    },
  },
  events: {},
};

const openService = async ({
  data,
  folders,
}: ExtensionContext): Promise<AttachmentService> => {
  const files = createFileStore({ directory: folders.attachments });
  const service = createAttachmentService({
    records: createRecordsOverData({
      request: (message) => data.request(message),
    }),
    files,
    codec: createNativeImageCodec(nativeImage as never, {
      platform: process.platform,
    }),
    openDirectory: join(app.getPath("userData"), "acilan-belgeler"),
  });
  // What a crash left behind: a copy opened outside, files nobody refers to.
  await service.clearOpenCopies();
  await service.cleanup();
  return service;
};

/**
 * Main's half of the photos and papers (`attachments`): the files' folder, the system's dialogs and
 * the copies opened outside, which go at the quit and at the next start.
 */
const createAttachmentExtension = (): Extension => {
  let service: Promise<AttachmentService> | undefined;
  let ready: AttachmentService | undefined;
  return {
    contract: CONTRACT,
    handlers: ((context: ExtensionContext) => {
      /** Opened once; after a failure (the data did not open) the next call tries again. */
      const opened = (): Promise<AttachmentService> =>
        (service ??= openService(context).then(
          (open) => (ready = open),
          (cause: unknown) => {
            service = undefined;
            throw cause;
          }
        ));
      // A failure at the start is said by the first call.
      opened().catch(() => undefined);
      return {
        [SALON_BRIDGE_CHANNELS.attachments]: async ({
          method,
          args,
        }: {
          method: string;
          args: unknown[];
        }) =>
          createAttachmentDispatcher(
            createAttachmentPageService({
              service: await opened(),
              dialog: context.dialog as never,
              shell,
              window: context.window as never,
            }),
            {
              readOnly: () =>
                context.guard.check(SALON_BRIDGE_CHANNELS.attachments) !== null,
            }
          )(method, args),
      };
    }) as never,
    // Records that never opened are not waited for: the quit would hang.
    atQuit: async () => {
      await ready?.clearOpenCopies();
    },
  } as Extension;
};

export { createAttachmentExtension };
