import type { ProgramBridge } from "@handijitcom/app-kit";
import {
  createHelpScreenOf,
  EngineProvider,
  FirstStart,
  ImportPage,
  ProgramFrame,
  ProgramSearch,
} from "@handijitcom/app-kit/program-react";
import type { ProgramFrameProps } from "@handijitcom/app-kit/program-react";
import type { SearchHit } from "@handijitcom/app-kit/react";
import { ALL_RECORDS } from "@handijitcom/engine-salon";
import type { SalonProgramDefinition } from "@handijitcom/engine-salon";
import { useMemo, useState } from "react";
import type { FC, ReactNode } from "react";

import { HELP } from "./help";
import { MENU, SETTINGS_ITEM } from "./menu";
import { ReportDetailScreen, ReportsScreen } from "./pages/ReportsScreen";
import { ClientPage } from "./pages/ClientPage";
import { ClientsPage } from "./pages/ClientsPage";
import { DayEndPage, DayEndsPage } from "./pages/DayEndPage";
import { InvoicePage } from "./pages/InvoicePage";
import { ProductsPage } from "./pages/ProductsPage";
import { ReceiptPage } from "./pages/ReceiptPage";
import { SettingsScreen } from "./pages/SettingsScreen";
import { EmployeePage, StaffPage } from "./pages/StaffPage";
import { TillPage } from "./pages/TillPage";
import { TodayPage } from "./pages/TodayPage";
import type { Route } from "./routes";
import { SlotsContext } from "./slots";
import type { SalonSlots } from "./slots";

type SalonProgramProps = {
  readonly program: SalonProgramDefinition;
  /** The page's `window.desktop` as a client (`createClient()` of electron/renderer). */
  readonly bridge: ProgramBridge;
  /** What the sector adds to the engine's screens. */
  readonly slots?: SalonSlots;
};

const NO_SLOTS: SalonSlots = {};

/** The page of what the search found (`shell.search`). */
const routeOf = ({ kind, id }: SearchHit): Route | null =>
  kind === "client" || kind === "receipt"
    ? { view: kind, id: String(id) }
    : null;

/** A whole program on the engine: app-kit's frame with the program's menu and screens. */
const SalonProgram: FC<SalonProgramProps> = ({
  program,
  bridge,
  slots = NO_SLOTS,
}) => {
  const glyph = program.glyph as ProgramFrameProps<Route>["glyph"];
  // An import may be taken back from its message while another screen is open: that screen is
  // then drawn again and reads what is left.
  const [imports, setImports] = useState(0);
  const items = useMemo(
    () =>
      program.menu.map((id) => {
        const { term, label, ...item } = MENU[id];
        return {
          id,
          ...item,
          label: term === undefined ? label : program.term(term),
        };
      }),
    [program]
  );
  const helpScreenOf = useMemo(
    () => createHelpScreenOf([...items, SETTINGS_ITEM]),
    [items]
  );
  const screenOf = (route: Route): ReactNode => {
    switch (route.view) {
      case "today":
        return <TodayPage key={imports} />;
      case "till":
        return (
          <TillPage {...(route.tab === undefined ? {} : { tab: route.tab })} />
        );
      case "receipt":
        return <ReceiptPage key={route.id} id={route.id} />;
      case "invoice":
        return <InvoicePage key={route.id} id={route.id} />;
      case "day-end":
        return <DayEndPage />;
      case "day-ends":
        return <DayEndsPage />;
      case "clients":
        return (
          <ClientsPage
            key={imports}
            {...(route.tab === undefined ? {} : { tab: route.tab })}
          />
        );
      case "client":
        return (
          <ClientPage
            key={route.id}
            id={route.id}
            {...(route.tab === undefined ? {} : { tab: route.tab })}
          />
        );
      case "products":
        return <ProductsPage key={imports} />;
      case "staff":
        return <StaffPage key={imports} />;
      case "employee":
        return <EmployeePage key={route.id} id={route.id} />;
      case "reports":
        return <ReportsScreen />;
      case "report":
        return <ReportDetailScreen key={route.id} id={route.id} />;
      case "import":
        return (
          <ImportPage
            onDone={(outcome) => {
              if (outcome !== "cancelled") setImports((count) => count + 1);
            }}
          />
        );
      case "settings":
        // Not keyed by the section: a screen drawn anew would lose its unsaved fields.
        return (
          <SettingsScreen
            bridge={bridge}
            {...(route.section === undefined ? {} : { section: route.section })}
          />
        );
    }
  };
  return (
    <ProgramFrame<Route>
      name={program.name}
      glyph={glyph}
      bridge={bridge}
      initial={{ view: "today" }}
      items={items}
      settings={SETTINGS_ITEM}
      search={
        <ProgramSearch<Route>
          routeOf={routeOf}
          placeholder={`${program.term("client")} ya da ${program.term("receipt").toLocaleLowerCase("tr-TR")} ara`}
          kindLabels={{
            client: program.term("client"),
            receipt: program.term("receipt"),
          }}
        />
      }
      help={HELP}
      helpScreenOf={helpScreenOf}
      firstRun={(done) => (
        <FirstStart
          name={program.name}
          glyph={glyph}
          objects={program.term("client.plural").toLocaleLowerCase("tr-TR")}
          done={done}
        />
      )}
    >
      {(route) => (
        <EngineProvider
          profile={program}
          terms={program.lookup}
          records={ALL_RECORDS}
        >
          <SlotsContext value={slots}>{screenOf(route)}</SlotsContext>
        </EngineProvider>
      )}
    </ProgramFrame>
  );
};

export type { SalonProgramProps };
export { SalonProgram };
