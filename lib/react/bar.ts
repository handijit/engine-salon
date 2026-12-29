import type { ProgramBar } from "@handijitcom/app-kit/program-react";
import type {
  BarFigure,
  BarFigureId,
  SalonProgramDefinition,
} from "@handijitcom/engine-salon";

import type { Route } from "./routes";

/** What each figure of the bottom bar is, and the list it opens: the figure is that list's own total. */
const FIGURES: Readonly<
  Record<
    BarFigureId,
    { readonly kind: "count" | "money"; readonly open: Route }
  >
> = {
  appointments: {
    kind: "count",
    open: { view: "calendar", tab: "calendar", isToday: true },
  },
  income: { kind: "money", open: { view: "till", tab: "today" } },
  receivable: { kind: "money", open: { view: "clients", tab: "debtors" } },
};

/** The figures as the program's data process reads them; money in kuruş. */
const readBar: ProgramBar<Route>["read"] = (run) => run("dashboard.bar", {});

/** The bottom bar of a program: its own figures, in its order and words. */
const barOf = ({
  bar,
}: Pick<SalonProgramDefinition, "bar">): ProgramBar<Route> => ({
  items: bar.map(({ id, label }: BarFigure) => ({ id, label, ...FIGURES[id] })),
  read: readBar,
});

export { barOf };
