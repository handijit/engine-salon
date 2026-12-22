/// <reference types="vite/client" />
// What only the whole engine shows: an operation main does not know is refused on the screen, and a
// form that is not app-kit's loses what was typed. The other tests call the data process directly.
import {
  auditDialogs,
  auditEngineChannels,
} from "@handijitcom/engine-kit/testing";
import { SALON_CHANNELS, SETTING_DEFAULTS } from "@handijitcom/engine-salon";
import { createTestWorld } from "@handijitcom/engine-salon/testing";
import type { SalonWorld } from "@handijitcom/engine-salon/sqlite";
import { expect, it } from "vitest";

const PAGES = import.meta.glob<string>("../lib/react/**/*.{ts,tsx}", {
  query: "?raw",
  import: "default",
  eager: true,
});

it("lists every operation of the data process, and the screens call only listed ones", () => {
  const worlds: SalonWorld[] = [];
  const world = createTestWorld({
    sector: {
      operations: (opened) => {
        worlds.push(opened);
        return {};
      },
    },
  });
  const found = auditEngineChannels({
    channels: SALON_CHANNELS,
    operations: worlds[0]?.ops ?? {},
    pages: PAGES,
    // The staff's term is called as its module is.
    names: [...Object.keys(SETTING_DEFAULTS), "staff.plural"],
  });
  world.close();
  expect(found).toEqual([]);
});

it("has no dialog that drops what is typed without a question", () => {
  expect(auditDialogs({ pages: PAGES })).toEqual([]);
});
