import type { BarFigureId } from "@handijitcom/engine-salon";

import type { Route } from "./routes";

/** The list each figure of the bottom bar opens; the figure is that list's own total. */
const BAR_ROUTES: Readonly<Record<BarFigureId, Route>> = {
  appointments: { view: "calendar" },
  income: { view: "till", tab: "today" },
  receivable: { view: "clients", tab: "debtors" },
};

export { BAR_ROUTES };
