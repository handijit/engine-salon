import type { HomeTile } from "@handijitcom/app-kit/react";
import { createContext, useContext } from "react";
import type { ReactNode } from "react";

/** A tab a sector adds to the client's page (engine document section 2, `salon.client.tabs`). */
type ClientTab = {
  readonly id: string;
  readonly label: string;
  readonly render: (clientId: string) => ReactNode;
};

/** What a sector adds to the engine's screens; a program that adds nothing gives none. */
type SalonSlots = {
  readonly clientTabs?: readonly ClientTab[];
  /** Counted tiles of Bugün (`salon.dashboard.tiles`), after the engine's. */
  readonly homeTiles?: readonly HomeTile[];
};

const SlotsContext = createContext<SalonSlots>({});

/** The program's additions to the engine's screens. */
const useSlots = (): SalonSlots => useContext(SlotsContext);

export type { ClientTab, SalonSlots };
export { SlotsContext, useSlots };
