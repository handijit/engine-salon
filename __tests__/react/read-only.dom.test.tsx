// No key and no link opens a form in a program whose license is not valid.
import { fireEvent, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import type { Route } from "@handijitcom/engine-salon/react";
import { openProgram, settle } from "../support/program";

const KEYS = [
  ["Ctrl+N", { key: "n", ctrlKey: true }],
  ["F3", { key: "F3" }],
] as const;
const FORMS: readonly Route[] = [
  { view: "goods" },
  { view: "package-sell" },
  { view: "import" },
];

/** Presses each key and closes what it opened. */
const opened = async (): Promise<readonly string[]> => {
  const names: string[] = [];
  for (const [name, key] of KEYS) {
    fireEvent.keyDown(document.body, key);
    await settle(400);
    if (screen.queryByRole("dialog") === null) continue;
    names.push(name);
    fireEvent.keyDown(screen.getByRole("dialog"), { key: "Escape" });
    await settle(400);
  }
  return names;
};
const heading = (): string | null | undefined =>
  screen.queryByRole("heading", { level: 1 })?.textContent;

describe("the keys and the pages that are a form", () => {
  it("open while the license is valid", async () => {
    const { go } = await openProgram();
    await go({ view: "goods" });
    expect(screen.getByRole("button", { name: "Stoğa al" })).toBeTruthy();
    expect(await opened()).toEqual(["Ctrl+N", "F3"]);
  });

  it("stay closed in a read-only program, whose pages are still read", async () => {
    const { go, salon } = await openProgram("expired");
    expect(await opened()).toEqual([]);
    await go({ view: "products", tab: "goods" });
    const before = heading();
    expect(before).toBe("Ürün ve stok");
    const client = salon.list("party.client").rows[0]!.id;
    const form = salon.list("documents.form").rows[0]!.id;
    for (const route of [...FORMS, { view: "sign", client, form } as const]) {
      await go(route);
      expect(heading()).toBe(before);
    }
    const [goods] = salon.call<{ rows: { id: string }[] }>(
      "stock.receive.list",
      {}
    ).rows;
    await go({ view: "goods", id: goods!.id });
    expect(heading()).not.toBe(before);
    fireEvent.keyDown(document.body, { key: "F4" });
    await settle(400);
    expect(heading()).toBe("Kasa");
    fireEvent.keyDown(document.body, { key: "F9" });
    await settle(400);
    expect(heading()).toBe("Geçmiş gün sonları");
    fireEvent.keyDown(document.body, { key: "F2" });
    await settle(400);
    expect(
      screen.getByRole("link", { name: "Takvim" }).getAttribute("aria-current")
    ).toBe("page");
  });
});
