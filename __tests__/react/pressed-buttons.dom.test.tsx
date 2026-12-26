// A button that does its work by the press alone is at work until the answer and takes no second
// press.
import { fireEvent, screen } from "@testing-library/react";
import { expect, test } from "vitest";

import { openProgram, settle } from "../support/program";

test("a line is taken off the receipt once, however often its button is pressed", async () => {
  const { salon, go, sent, hold } = await openProgram();
  const id = salon.receipt("Kapıdan", [salon.service("Perma", 1_000)]);
  await go({ view: "receipt", id });
  const release = hold("billing.receipt.removeLine");
  const button = (): HTMLElement =>
    screen.getByRole("button", { name: /Çıkar/u });
  fireEvent.click(button());
  await settle();
  expect(button().getAttribute("aria-busy")).toBe("true");
  fireEvent.click(button());
  await settle();
  release();
  await settle(300);
  expect(sent.filter((to) => to === "billing.receipt.removeLine")).toHaveLength(
    1
  );
  expect(screen.queryByRole("button", { name: /Çıkar/u })).toBeNull();
}, 60_000);
