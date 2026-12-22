import type {
  GuidedTour,
  HelpArticle,
  HomeTile,
} from "@handijitcom/app-kit/react";
import type { ReactNode } from "react";

import type { Route } from "./routes";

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
  /** The help articles of the program's own tasks, after the engine's. */
  readonly help?: readonly HelpArticle<Route>[];
  /** The guided tours of the program's own tasks (TASARIM section 11), after the engine's. */
  readonly tours?: readonly GuidedTour<Route>[];
};

export type { ClientTab, SalonSlots };
