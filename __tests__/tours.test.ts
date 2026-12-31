import { MENU_ITEMS } from "@handijitcom/engine-salon";
import type { MenuItemId } from "@handijitcom/engine-salon";
import { expect, it } from "vitest";

import { toursOf } from "../lib/react/tours";

/** Two menus as the programs have them: one without a place of its own, one with every item. */
const MENUS: readonly (readonly MenuItemId[])[] = [
  MENU_ITEMS.filter((id) => id !== "places"),
  MENU_ITEMS,
];

it.each(MENUS.map((menu) => [menu.length, menu] as const))(
  "the general tour goes over all %i items of the menu, then Ayarlar and Yardım",
  (_, menu) => {
    const [general] = toursOf({
      menu,
      name: "Salon",
      term: (key: string) => key,
      isModuleOn: () => true,
      shows: () => true,
    });
    expect(general?.steps.map(({ id }) => id)).toEqual([
      ...menu,
      "settings",
      "help",
    ]);
  }
);

it("a step of a task names its page's tab, whatever tab the page was left on", () => {
  const [, ...tasks] = toursOf({
    menu: MENU_ITEMS,
    name: "Salon",
    term: (key: string) => key,
    isModuleOn: () => true,
    shows: () => true,
  });
  const unnamed = tasks.flatMap(({ id, steps }) =>
    steps
      .filter(
        ({ route }) =>
          route !== undefined && route.view !== "today" && !("tab" in route)
      )
      .map((step) => `${id}: ${step.id}`)
  );
  expect(tasks.length).toBeGreaterThan(5);
  expect(unnamed).toEqual([]);
});
