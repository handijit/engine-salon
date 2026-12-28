import type { JsonValue } from "@handijitcom/data";
import { checkProfile } from "@handijitcom/engine-kit";
import type { TermWords, TextRef } from "@handijitcom/engine-kit";

import { FOLLOWUP_KINDS } from "./followups";
import type { FollowupKind } from "./followups";
import { VALUE_LISTS, VALUE_SEEDS } from "./lists";
import type { ValueListCode, ValueSeed } from "./lists";
import { SETTING_DEFAULTS } from "./messages";
import { MODULE_LIST, MODULE_NEEDS } from "./modules";
import { ENGINE_TERMS } from "./terms";

/** The sidebar's items the engine has, Bugün first and Raporlar last. */
const MENU_ITEMS = Object.freeze([
  "today",
  "calendar",
  "till",
  "clients",
  "followups",
  "packages",
  "products",
  "staff",
  "services",
  "places",
  "reports",
] as const);

type MenuItemId = (typeof MENU_ITEMS)[number];

/** The figures the bottom bar can show, each of a list of the engine that opens with it. */
const BAR_FIGURES = Object.freeze([
  "appointments",
  "income",
  "receivable",
] as const);

type BarFigureId = (typeof BAR_FIGURES)[number];
type BarFigure = { readonly id: BarFigureId; readonly label: string };

const DEFAULT_BAR: readonly BarFigure[] = Object.freeze([
  { id: "appointments", label: "Bugünkü randevu" },
  { id: "income", label: "Bugünkü gelir" },
  { id: "receivable", label: "Alacak" },
]);

/** What Bugün's main button does. */
type PrimaryAction = "book" | "walkIn";

/** A part of the screens only some kinds of business have (engine document section 1.1). */
const PROGRAM_PARTS = Object.freeze(["regions", "skinTypes"] as const);
type ProgramPart = (typeof PROGRAM_PARTS)[number];

/** What a kind of business changes in the program it was set up as. */
type SetupChange = {
  /** The sector's words over the program's. */
  readonly terms?: TermWords;
  readonly menu?: readonly MenuItemId[];
  readonly primary?: PrimaryAction;
  /** The parts it has beside the program's own. */
  readonly parts?: readonly ProgramPart[];
};

/** The kind of the business, asked once at the first start (ORTAK section 8). */
type SalonSetup = {
  /** The step's name ("İşletmenin türü"). */
  readonly label: string;
  readonly description?: string;
  /** Several may be chosen (a beauty centre with laser and spa). Default one. */
  readonly multiple?: boolean;
  readonly options: readonly ({
    readonly value: string;
    readonly label: string;
    readonly description?: string;
  } & SetupChange)[];
};

/** What a program's sector file says (engine document section 8). */
type SalonProgramSpec = {
  /** The program's id at Han Dijit; it names its licence, backups and update feed. */
  readonly id: string;
  /** The name people see, ASCII. */
  readonly name: string;
  /** The logo's pictogram (`@handijitcom/program-identity`). */
  readonly glyph: string;
  /** The sidebar, in order; default every item of the engine. */
  readonly menu?: readonly MenuItemId[];
  /** The program's modules; default every module of the engine. */
  readonly modules?: readonly string[];
  /** The sector's words over the engine's. */
  readonly terms?: TermWords;
  /** The value lists the sector starts with in place of the engine's (`VALUE_SEEDS`). */
  readonly lists?: Partial<Record<ValueListCode, readonly ValueSeed[]>>;
  /** Whom the program says to call, each with its measure; default every kind of the engine. */
  readonly followups?: Partial<Record<FollowupKind, number>>;
  /** The settings' values until the user changes them, over the engine's (`SETTING_DEFAULTS`). */
  readonly settings?: Readonly<Record<string, JsonValue>>;
  /** Bugün's main button; default `book`. */
  readonly primary?: PrimaryAction;
  /** Default every part; a kind of business adds its own (`setup`). */
  readonly parts?: readonly ProgramPart[];
  readonly setup?: SalonSetup;
  /** The bottom bar's figures, in order, by the names the program gives them. */
  readonly bar?: readonly BarFigure[];
};

/** A program on the engine: the one object its three processes read. */
type SalonProgramDefinition = {
  readonly id: string;
  readonly name: string;
  readonly glyph: string;
  readonly menu: readonly MenuItemId[];
  readonly modules: readonly string[];
  readonly terms: TermWords;
  readonly lists: Readonly<Record<ValueListCode, readonly ValueSeed[]>>;
  readonly followups: Readonly<Partial<Record<FollowupKind, number>>>;
  readonly settings: Readonly<Record<string, JsonValue>>;
  readonly primary: PrimaryAction;
  readonly setup: SalonSetup | null;
  readonly bar: readonly BarFigure[];
  /** The program as the business it was set up for; the options that change nothing are passed. */
  readonly as: (chosen: readonly string[]) => SalonProgramDefinition;
  readonly isModuleOn: (module: string) => boolean;
  /** Whether the screens show the packages (the menu has them) or a part of `PROGRAM_PARTS`. */
  readonly shows: (part: ProgramPart | "packages") => boolean;
  /** A word of the program; the key itself when it has none. */
  readonly term: (key: string) => string;
  /** The same for the screens: undefined when the program has none. */
  readonly lookup: (key: string) => string | undefined;
  /** A text of a definition as the user reads it: a term said in the program's words. */
  readonly text: (ref: TextRef) => string;
};

/** Builds a program from its sector's definition; a mistake in it is a `TypeError` at start. */
const defineSalonProgram = (spec: SalonProgramSpec): SalonProgramDefinition => {
  const {
    id,
    name,
    glyph,
    menu = MENU_ITEMS,
    modules = MODULE_LIST,
    terms = {},
    lists = {},
    followups = Object.fromEntries(
      FOLLOWUP_KINDS.map((kind) => [kind.id, kind.value])
    ),
    settings = {},
    primary = "book",
    parts = PROGRAM_PARTS,
    setup,
    bar = DEFAULT_BAR,
  } = spec;
  checkProfile(
    { menu, modules },
    {
      owner: "defineSalonProgram",
      knownItems: MENU_ITEMS,
      knownModules: MODULE_LIST,
      moduleNeeds: MODULE_NEEDS,
    }
  );
  for (const list of Object.keys(lists))
    if (!(VALUE_LISTS as readonly string[]).includes(list))
      throw new TypeError(`defineSalonProgram: unknown value list "${list}"`);
  for (const key of Object.keys(settings))
    if (!Object.hasOwn(SETTING_DEFAULTS, key))
      throw new TypeError(`defineSalonProgram: unknown setting "${key}"`);
  const term = ENGINE_TERMS.of(terms);
  const program: SalonProgramDefinition = Object.freeze({
    id,
    name,
    glyph,
    menu,
    modules,
    terms: ENGINE_TERMS.all(terms),
    lists: Object.freeze({ ...VALUE_SEEDS, ...lists }),
    followups: Object.freeze({ ...followups }),
    settings: Object.freeze({ ...SETTING_DEFAULTS, ...settings }),
    primary,
    setup: setup ?? null,
    // Without the calendar there is no visit to count.
    bar: bar.filter(
      ({ id }) => id !== "appointments" || modules.includes("calendar")
    ),
    as: (chosen: readonly string[]) => {
      const changes = (setup?.options ?? []).filter(({ value }) =>
        chosen.includes(value)
      );
      if (changes.length === 0) return program;
      return defineSalonProgram({
        ...spec,
        terms: Object.assign({}, terms, ...changes.map((each) => each.terms)),
        parts: [...parts, ...changes.flatMap((each) => each.parts ?? [])],
        ...Object.assign(
          {},
          ...changes.map((each) => ({
            ...(each.menu === undefined ? {} : { menu: each.menu }),
            ...(each.primary === undefined ? {} : { primary: each.primary }),
          }))
        ),
      });
    },
    isModuleOn: (module: string) => modules.includes(module),
    shows: (part) =>
      part === "packages"
        ? modules.includes(part) && menu.includes(part)
        : parts.includes(part),
    term,
    lookup: ENGINE_TERMS.lookup(terms),
    text: (ref: TextRef) => (typeof ref === "string" ? ref : term(ref.term)),
  });
  return program;
};

export type {
  BarFigure,
  BarFigureId,
  MenuItemId,
  PrimaryAction,
  ProgramPart,
  SalonProgramDefinition,
  SalonProgramSpec,
  SalonSetup,
};
export { BAR_FIGURES, defineSalonProgram, MENU_ITEMS };
