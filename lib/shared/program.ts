import { checkProfile } from "@handijitcom/engine-kit";
import type { TermWords, TextRef } from "@handijitcom/engine-kit";

import { FOLLOWUP_KINDS } from "./followups";
import type { FollowupKind } from "./followups";
import { VALUE_LISTS, VALUE_SEEDS } from "./lists";
import type { ValueListCode, ValueSeed } from "./lists";
import { MODULE_LIST, MODULE_NEEDS } from "./modules";
import { ENGINE_TERMS } from "./terms";

/** The sidebar's items the engine has, Bugün first and Raporlar last. */
const MENU_ITEMS = Object.freeze([
  "today",
  "till",
  "clients",
  "products",
  "staff",
  "reports",
] as const);

type MenuItemId = (typeof MENU_ITEMS)[number];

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
};

/** A program on the engine: the one object its three processes read. */
type SalonProgramDefinition = Readonly<
  Required<Omit<SalonProgramSpec, "lists" | "followups">>
> & {
  readonly lists: Readonly<Record<ValueListCode, readonly ValueSeed[]>>;
  readonly followups: Readonly<Partial<Record<FollowupKind, number>>>;
  readonly isModuleOn: (module: string) => boolean;
  /** A word of the program; the key itself when it has none. */
  readonly term: (key: string) => string;
  /** The same for the screens: undefined when the program has none. */
  readonly lookup: (key: string) => string | undefined;
  /** A text of a definition as the user reads it: a term said in the program's words. */
  readonly text: (ref: TextRef) => string;
};

/** Builds a program from its sector's definition; a mistake in it is a `TypeError` at start. */
const defineSalonProgram = ({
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
}: SalonProgramSpec): SalonProgramDefinition => {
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
  const term = ENGINE_TERMS.of(terms);
  return Object.freeze({
    id,
    name,
    glyph,
    menu,
    modules,
    terms: ENGINE_TERMS.all(terms),
    lists: Object.freeze({ ...VALUE_SEEDS, ...lists }),
    followups: Object.freeze({ ...followups }),
    isModuleOn: (module: string) => modules.includes(module),
    term,
    lookup: ENGINE_TERMS.lookup(terms),
    text: (ref: TextRef) => (typeof ref === "string" ? ref : term(ref.term)),
  });
};

export type { MenuItemId, SalonProgramDefinition, SalonProgramSpec };
export { defineSalonProgram, MENU_ITEMS };
