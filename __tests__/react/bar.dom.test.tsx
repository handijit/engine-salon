// Each figure at the foot of the program opens the list it is the total of, wherever that list was left.
import { fireEvent, screen, within } from "@testing-library/react";
import { expect, test } from "vitest";

import { openProgram, settle } from "../support/program";

/** The program's own foot; a page may have one of its own. */
const footOf = (): HTMLElement =>
  screen
    .getAllByRole("contentinfo")
    .find(({ textContent }) =>
      textContent?.includes("Bugünkü randevu")
    ) as HTMLElement;
const press = async (label: string): Promise<void> => {
  fireEvent.click(
    within(footOf()).getByRole("button", { name: new RegExp(`^${label}`, "u") })
  );
  await settle(300);
};
const chosenTabs = (): readonly (string | null)[] =>
  screen
    .getAllByRole("tab", { selected: true })
    .map(({ textContent }) => textContent);

test("every figure of the bar opens its own list", async () => {
  const { go, salon } = await openProgram();
  const figures = salon.call<Record<string, number>>("dashboard.bar");
  const bar = footOf().textContent;
  expect(bar).toContain(`Bugünkü randevu ${String(figures["appointments"])}`);
  // Left on their last tabs, the pages come back on what was pressed.
  await go({ view: "calendar", tab: "rules" });
  await go({ view: "till", tab: "invoices" });
  await go({ view: "clients", tab: "rules" });
  await press("Bugünkü randevu");
  expect(chosenTabs()).toEqual(["Randevular"]);
  await press("Bugünkü gelir");
  expect(chosenTabs()[0]).toMatch(/^Bugünkü fişler/u);
  await press("Alacak");
  expect(chosenTabs()[0]).toMatch(/^Borçlu/u);
}, 60_000);
