import type { ProgramBridge } from "@handijitcom/app-kit";
import {
  createHelpScreenOf,
  DayStart,
  EngineProvider,
  FirstStart,
  ImportPage,
  ProgramFrame,
  ProgramSearch,
  useEngine,
  useLoad,
} from "@handijitcom/app-kit/program-react";
import type { ProgramFrameProps } from "@handijitcom/app-kit/program-react";
import {
  pressNewRecord,
  useNavigation,
  useShellNavigate,
} from "@handijitcom/app-kit/react";
import type { SearchHit } from "@handijitcom/app-kit/react";
import {
  ALL_RECORDS,
  omit,
  PACKAGE,
  SETUP_SETTING,
} from "@handijitcom/engine-salon";
import type { SalonProgramDefinition } from "@handijitcom/engine-salon";
import { SETTINGS_CHANNELS } from "@handijitcom/engine-kit";
import { toast } from "@handijitcom/ui";
import { Fragment, useEffect, useMemo, useState } from "react";
import type { FC, ReactElement, ReactNode } from "react";

import { barOf } from "./bar";
import { SalonContext } from "./context";
import type { Salon } from "./context";
import { BookingDialog, WalkInDialog } from "./dialogs/booking";
import type { BookingAsk, WalkInAsk } from "./dialogs/booking";
import { createDocuments } from "./documents";
import { helpOf } from "./help";
import { MENU, SETTINGS_ITEM } from "./menu";
import { AppointmentPage } from "./pages/AppointmentPage";
import { CalendarPage } from "./pages/CalendarPage";
import { ClientPage } from "./pages/ClientPage";
import { ClientsPage } from "./pages/ClientsPage";
import { CommissionPage, CommissionPeriodsPage } from "./pages/CommissionPage";
import { DayEndPage, DayEndsPage } from "./pages/DayEndPage";
import { EventFilePage } from "./pages/EventFilePage";
import { FollowupsPage } from "./pages/FollowupsPage";
import { GoodsPage } from "./pages/GoodsPage";
import { InvoicePage } from "./pages/InvoicePage";
import { LeadPage } from "./pages/LeadPage";
import { PackagePage } from "./pages/PackagePage";
import { PackagesPage } from "./pages/PackagesPage";
import { ProductPage } from "./pages/ProductPage";
import { ProductsPage } from "./pages/ProductsPage";
import { ReceiptPage } from "./pages/ReceiptPage";
import { ReportDetailScreen, ReportsScreen } from "./pages/ReportsScreen";
import { SellPackagePage } from "./pages/SellPackagePage";
import { PlacesPage } from "./pages/PlacesPage";
import { ServicesPage } from "./pages/ServicesPage";
import { SettingsScreen } from "./pages/SettingsScreen";
import { SignPage } from "./pages/SignPage";
import { EmployeePage, StaffPage } from "./pages/StaffPage";
import { TillPage } from "./pages/TillPage";
import { TodayPage } from "./pages/TodayPage";
import type { Route } from "./routes";
import type { SalonSlots } from "./slots";
import { useTimers } from "./timers";
import { toursOf } from "./tours";
import { timeOf } from "./visit";

const AT_WORK = { active: true };
/** Someone who left is not offered; where they are written already, their name stays. */
const REF_FILTERS = {
  card: { staff: AT_WORK },
  client: { preferred_staff: AT_WORK },
  commission_rule: { employee: AT_WORK },
  consultation: { staff: AT_WORK },
  event_file: { "people.staff": AT_WORK },
  lead: { staff: AT_WORK },
};

type SalonProgramProps = {
  readonly program: SalonProgramDefinition;
  /** The page's `window.desktop` as a client (`createClient()` of electron/renderer). */
  readonly bridge: ProgramBridge;
  /**
   * What the sector adds to the engine's screens; a function of the program as the business it was
   * set up for, when a tour or an article belongs to one kind of business alone.
   */
  readonly slots?:
    SalonSlots | ((program: SalonProgramDefinition) => SalonSlots);
};

const NO_SLOTS: SalonSlots = {};

/** The page of what the search found (`shell.search`). */
const routeOf = ({ kind, id }: SearchHit): Route | null =>
  kind === "client" || kind === "receipt"
    ? { view: kind, id: String(id) }
    : null;

/** What the keyboard asks for, done by whoever stands inside the frame. */
type Command = { readonly do: "book" | "walkIn" | Route["view"] };

/** The keys of the counter (engine document section 6.1). */
const KEYS: readonly {
  readonly id: string;
  readonly shortcut: string;
  readonly label: string;
  readonly command: Command["do"];
  /** It opens a form: while the program is read-only app-kit says why it does not. */
  readonly writes?: true;
}[] = [
  {
    id: "salon.calendar",
    shortcut: "F2",
    label: "Takvim",
    command: "calendar",
  },
  {
    id: "salon.book",
    shortcut: "Mod+N",
    label: "Yeni kayıt ya da Randevu ver",
    command: "book",
    writes: true,
  },
  {
    id: "salon.walk-in",
    shortcut: "F3",
    label: "Kapıdan gelen",
    command: "walkIn",
    writes: true,
  },
  { id: "salon.till", shortcut: "F4", label: "Kasa", command: "till" },
  {
    id: "salon.day-end",
    shortcut: "F9",
    label: "Gün sonu",
    command: "day-end",
  },
];

/** The kind of the business the file was set up as; until it is read nothing is drawn. */
const Setup = ({
  onRead,
}: {
  readonly onRead: (chosen: readonly string[]) => void;
}): null => {
  const { call } = useEngine();
  const load = useLoad(
    () =>
      call<Readonly<Record<string, { value: unknown }>>>(
        SETTINGS_CHANNELS.get,
        { keys: [SETUP_SETTING] }
      ),
    []
  );
  const chosen = load.data?.[SETUP_SETTING]?.value;
  useEffect(() => {
    if (Array.isArray(chosen)) onRead(chosen as readonly string[]);
  }, [chosen, onRead]);
  return null;
};

type Asked =
  | { readonly kind: "book"; readonly ask: BookingAsk }
  | { readonly kind: "walkIn"; readonly ask: WalkInAsk }
  | null;

/** The screens' shared part: Randevu ver and Kapıdan gelen open over any of them. */
const SalonShell = ({
  program,
  slots,
  documents,
  command,
  onCommandDone,
  children,
}: {
  readonly program: SalonProgramDefinition;
  readonly slots: SalonSlots;
  readonly documents: Salon["documents"];
  readonly command: Command | null;
  readonly onCommandDone: () => void;
  readonly children: ReactNode;
}): ReactElement => {
  const navigation = useNavigation<Route>();
  const openInShell = useShellNavigate<Route>();
  const [asked, setAsked] = useState<Asked>(null);
  const [revision, setRevision] = useState(0);
  const salon = useMemo(
    (): Salon => ({
      program,
      slots,
      documents,
      revision,
      book: (ask = {}) => setAsked({ kind: "book", ask }),
      walkIn: (ask = {}) => setAsked({ kind: "walkIn", ask }),
    }),
    [program, slots, documents, revision]
  );
  useEffect(() => {
    if (command === null) return;
    onCommandDone();
    // The key does what the open screen's own "Yeni …" button does; a greyed one says why itself.
    if (command.do === "book") {
      if (pressNewRecord() === "none") salon.book();
    } else if (command.do === "walkIn") salon.walkIn();
    else navigation.navigate({ view: command.do } as Route);
  }, [command, navigation, onCommandDone, salon]);
  useTimers(program.isModuleOn("calendar"), (due) => {
    setRevision((value) => value + 1);
    for (const { appointment, name, stepName } of due)
      toast.info(`${name}: ${stepName} süresi doldu.`, {
        action: {
          label: "Randevuyu aç",
          onClick: () => openInShell({ view: "appointment", id: appointment }),
        },
      });
  });
  const booked = (id: string, text: string): void => {
    const own = asked?.ask.onBooked;
    setAsked(null);
    setRevision((value) => value + 1);
    toast.success(text, {
      action: {
        label: "Randevuyu aç",
        onClick: () => openInShell({ view: "appointment", id }),
      },
    });
    own?.(id);
  };
  return (
    <SalonContext value={salon}>
      {children}
      {asked?.kind === "book" && (
        <BookingDialog
          ask={asked.ask}
          onClose={() => setAsked(null)}
          onBooked={(id, { needsDeposit }) =>
            booked(
              id,
              needsDeposit
                ? "Randevu kaydedildi. Bu kişiden kapora alın."
                : "Randevu kaydedildi."
            )
          }
        />
      )}
      {asked?.kind === "walkIn" && (
        <WalkInDialog
          ask={asked.ask}
          onClose={() => setAsked(null)}
          onBooked={(id, { startsAt, staff }) =>
            booked(id, `Sıraya alındı: ${timeOf(startsAt)}, ${staff}`)
          }
        />
      )}
    </SalonContext>
  );
};

/** The screens that hold what was not saved yet: an import taken back does not empty them. */
const HALF_FILLED: ReadonlySet<Route["view"]> = new Set([
  "import",
  "settings",
  "sign",
  "visit-sign",
  "package-sell",
  "goods",
  "day-end",
]);

/** The screens that are a form from the start; a delivery that is written is read by its id. */
const isWriteRoute = (route: Route): boolean =>
  route.view === "sign" ||
  route.view === "visit-sign" ||
  route.view === "package-sell" ||
  route.view === "import" ||
  (route.view === "goods" && route.id === undefined);

/** A whole program on the engine: app-kit's frame with the program's menu and screens. */
const SalonProgram: FC<SalonProgramProps> = ({
  program: base,
  bridge,
  slots: given = NO_SLOTS,
}) => {
  const glyph = base.glyph as ProgramFrameProps<Route>["glyph"];
  const { setup } = base;
  const [chosen, setChosen] = useState<readonly string[] | null>(
    setup === null ? [] : null
  );
  const program = useMemo(() => base.as(chosen ?? []), [base, chosen]);
  const slots = useMemo(
    () => (typeof given === "function" ? given(program) : given),
    [given, program]
  );
  const documents = useMemo(() => createDocuments(bridge), [bridge]);
  // The shell's own cards (the client beside a receipt, those who owe) name them as this trade does.
  const labels = useMemo(() => {
    const toClient = program.term("client.dat");
    return {
      templates: {
        account: {
          customer: program.term("client"),
          debtorsEmpty: `Borcu olan ${program.term("client").toLocaleLowerCase("tr-TR")} yok.`,
          goToCustomer: `${toClient.charAt(0).toLocaleUpperCase("tr-TR")}${toClient.slice(1)} git`,
        },
      },
    };
  }, [program]);
  const [command, setCommand] = useState<Command | null>(null);
  // An import may be taken back from its message while another screen is open: that screen is
  // then drawn again and reads what is left.
  const [imports, setImports] = useState(0);
  const bar = useMemo(() => barOf(program), [program]);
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
  // What no screen of this business shows is not brought in from a spreadsheet either.
  const records = useMemo(
    () =>
      program.shows("packages")
        ? ALL_RECORDS
        : ALL_RECORDS.filter(({ id }) => id !== PACKAGE.id),
    [program]
  );
  const tours = useMemo(
    () => [...toursOf(program), ...(slots.tours ?? [])],
    [program, slots]
  );
  const help = useMemo(
    () => [...helpOf(program), ...(slots.help ?? [])],
    [program, slots]
  );
  const helpScreenOf = useMemo(
    () => createHelpScreenOf([...items, SETTINGS_ITEM]),
    [items]
  );
  const shortcuts = useMemo(
    () =>
      KEYS.filter(
        ({ command: wanted }) =>
          wanted === "till" ||
          wanted === "day-end" ||
          program.isModuleOn("calendar")
      ).map(({ command: wanted, ...key }) => ({
        ...key,
        group: "Salon",
        run: () => setCommand({ do: wanted }),
      })),
    [program]
  );
  const screenOf = (route: Route): ReactNode => {
    switch (route.view) {
      case "today":
        return <TodayPage />;
      case "calendar":
        return <CalendarPage {...omit(route, "view", "isToday")} />;
      case "appointment":
        return <AppointmentPage key={route.id} id={route.id} />;
      case "sign":
      case "visit-sign":
        return <SignPage route={route} />;
      case "till":
        return <TillPage {...omit(route, "view")} />;
      case "receipt":
        return <ReceiptPage key={route.id} {...omit(route, "view")} />;
      case "invoice":
        return <InvoicePage key={route.id} id={route.id} />;
      case "day-end":
        return <DayEndPage />;
      case "day-ends":
        return <DayEndsPage />;
      case "clients":
        return <ClientsPage {...omit(route, "view")} />;
      case "client":
        return <ClientPage key={route.id} {...omit(route, "view")} />;
      case "followups":
        return <FollowupsPage {...omit(route, "view")} />;
      case "lead":
        return <LeadPage key={route.id} id={route.id} />;
      case "packages":
        return <PackagesPage {...omit(route, "view")} />;
      case "package":
        return <PackagePage key={route.id} id={route.id} />;
      case "package-sell":
        return <SellPackagePage {...omit(route, "view")} />;
      case "event-file":
        return <EventFilePage key={route.id} id={route.id} />;
      case "products":
        return <ProductsPage {...omit(route, "view")} />;
      case "product":
        return <ProductPage key={route.id} id={route.id} />;
      case "goods":
        return <GoodsPage {...omit(route, "view")} />;
      case "staff":
        return <StaffPage {...omit(route, "view")} />;
      case "commission":
        return <CommissionPage {...omit(route, "view")} />;
      case "commission-periods":
        return <CommissionPeriodsPage />;
      case "employee":
        return <EmployeePage key={route.id} {...omit(route, "view")} />;
      case "services":
        return <ServicesPage {...omit(route, "view")} />;
      case "places":
        return <PlacesPage {...omit(route, "view")} />;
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
        return <SettingsScreen bridge={bridge} {...omit(route, "view")} />;
    }
  };
  return (
    <ProgramFrame<Route>
      labels={labels}
      name={program.name}
      glyph={glyph}
      bridge={bridge}
      initial={{ view: "today" }}
      items={items}
      settings={SETTINGS_ITEM}
      tabs
      bar={bar}
      shortcuts={shortcuts}
      isWriteRoute={isWriteRoute}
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
      help={help}
      tours={tours}
      helpScreenOf={helpScreenOf}
      firstRun={(done) => (
        <FirstStart
          name={program.name}
          glyph={glyph}
          objects={program.term("client.plural").toLocaleLowerCase("tr-TR")}
          done={done}
          {...(setup === null
            ? {}
            : {
                setup: {
                  label: setup.label,
                  ...(setup.description === undefined
                    ? {}
                    : { description: setup.description }),
                  multiple: setup.multiple === true,
                  options: setup.options,
                  save: async (picked, call) => {
                    await call("shell.setup", { chosen: picked });
                    setChosen(picked);
                  },
                },
              })}
        />
      )}
    >
      {(route) => (
        <EngineProvider
          profile={program}
          terms={program.lookup}
          records={records}
          refFilters={REF_FILTERS}
        >
          {chosen === null ? (
            <Setup onRead={setChosen} />
          ) : (
            <DayStart channel="shell.day.start">
              <SalonShell
                program={program}
                slots={slots}
                documents={documents}
                command={command}
                onCommandDone={() => setCommand(null)}
              >
                <Fragment key={HALF_FILLED.has(route.view) ? "kept" : imports}>
                  {screenOf(route)}
                </Fragment>
              </SalonShell>
            </DayStart>
          )}
        </EngineProvider>
      )}
    </ProgramFrame>
  );
};

export type { SalonProgramProps };
export { SalonProgram };
