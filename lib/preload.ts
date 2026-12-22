import { exposeProgramBridge } from "@handijitcom/app-kit/preload";

/** The preload of a program on the engine: `window.desktop` with the program's channels. */
const exposeSalonProgramBridge = (): void => {
  exposeProgramBridge();
};

export { exposeSalonProgramBridge };
