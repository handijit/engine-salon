import { exposeProgramBridge } from "@handijitcom/app-kit/preload";

/** The engine's own main-side channels a page reaches (`SALON_BRIDGE_CHANNELS`). */
const SALON_PRELOAD_CHANNELS = Object.freeze({
  invoke: Object.freeze({ "attachments:call": true } as const),
});

/** The preload of a program on the engine: `window.desktop` with the program's channels. */
const exposeSalonProgramBridge = (): void => {
  exposeProgramBridge(SALON_PRELOAD_CHANNELS);
};

export { exposeSalonProgramBridge, SALON_PRELOAD_CHANNELS };
