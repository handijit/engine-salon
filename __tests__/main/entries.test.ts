import {
  defineSalonProgram,
  OUTPUT_NAMES,
  SALON_BRIDGE_CHANNELS,
  SALON_CHANNELS,
} from "@handijitcom/engine-salon";
import { salonProgramOptions } from "@handijitcom/engine-salon/main";
import {
  exposeSalonProgramBridge,
  SALON_PRELOAD_CHANNELS,
} from "@handijitcom/engine-salon/preload";
import { contextBridge } from "electron";
import { expect, it } from "vitest";

const program = defineSalonProgram({
  id: "deneme",
  name: "Deneme",
  glyph: "program-frame",
});

it("gives startProgram the page's channels, the guarded writes and the outputs' names", () => {
  const options = salonProgramOptions(program);
  expect(options.channels).toEqual(SALON_CHANNELS.all);
  expect(options.writeChannels).toEqual(
    expect.arrayContaining([...SALON_CHANNELS.writes])
  );
  const { titleOf } = options.outputs(undefined as never);
  for (const [output, name] of Object.entries(OUTPUT_NAMES))
    expect(titleOf?.(output)).toBe(name);
  expect(titleOf?.("unknown")).toBeUndefined();
  expect(
    Object.keys(options.jobs({ request: () => Promise.resolve() } as never))
  ).toHaveLength(2);
});

it("exposes one bridge, window.desktop", () => {
  exposeSalonProgramBridge();
  expect(contextBridge.exposeInMainWorld).toHaveBeenCalledWith(
    "desktop",
    expect.anything()
  );
  // The preload writes the names itself, to stay one small file.
  expect(Object.keys(SALON_PRELOAD_CHANNELS.invoke)).toEqual(
    Object.values(SALON_BRIDGE_CHANNELS)
  );
});
