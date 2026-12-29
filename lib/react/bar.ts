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
  appointments: { kind: "count", open: { view: "calendar" } },
  income: { kind: "money", open: { view: "till", tab: "today" } },
  receivable: { kind: "money", open: { view: "clients", tab: "debtors" } },
};

/** What `ProgramFrame` asks the figures with. */
type Run = <Result>(channel: string, input?: unknown) => Promise<Result>;

/** The figures as the program's data process reads them; money in kuruş. */
const readBar = (run: Run): Promise<Readonly<Record<string, number | null>>> =>
  run("dashboard.bar");

/** One figure: its name, whether it counts or is money, and the list it opens. */
type BarItem = {
  readonly id: string;
  readonly label: string;
  readonly kind: "count" | "money";
  readonly open: Route;
  /** Above none it waits for someone. */
  readonly isWarning?: boolean;
};

type Bar = {
  readonly items: readonly BarItem[];
  readonly read: typeof readBar;
};

/** The bottom bar of a program: its own figures, in its order and words. */
const barOf = ({ bar }: Pick<SalonProgramDefinition, "bar">): Bar => ({
  items: bar.map(({ id, label }: BarFigure) => ({ id, label, ...FIGURES[id] })),
  read: readBar,
});

export { barOf };
