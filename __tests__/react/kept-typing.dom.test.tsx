// What is typed on a page filled from the data stands when its tab is left and seen again, also
// when the data changed meanwhile.
import { fireEvent, screen } from "@testing-library/react";
import { expect, test } from "vitest";

import { openProgram, settle } from "../support/program";

test("a rule and a count that are half written stand when their tab is seen again", async () => {
  const { salon, go } = await openProgram();
  const box = (name: RegExp): HTMLInputElement =>
    screen
      .getAllByLabelText<HTMLInputElement>(name)
      .find((each) => each.closest('[style*="none"]') === null)!;
  const type = async (name: RegExp, value: string): Promise<void> => {
    box(name).focus();
    fireEvent.input(box(name), { target: { value } });
    fireEvent.blur(box(name));
    await settle();
  };
  const back = async (tab: string): Promise<void> => {
    fireEvent.click(screen.getByRole("button", { name: tab }));
    await settle(400);
  };

  await go({ view: "packages", tab: "rules" });
  await settle(400);
  await type(/^İade kaç günde ödensin/u, "9");
  await go({ view: "day-end" });
  await settle(400);
  await type(/^Sayılan/u, "1234");

  // Something is sold from another window while both wait behind.
  await go({ view: "clients" });
  const cut = salon.service("Fön", 100);
  salon.pay(salon.receipt("Ali", [cut]), 100);
  await back("Gün sonu");
  expect(box(/^Sayılan/u).value).toMatch(/^1\.?234/u);
  await back("Paketler");
  expect(box(/^İade kaç günde ödensin/u).value).toBe("9");
}, 60_000);
