// A screen stays as it was behind the others: what was saved, asked for or deleted there is not
// met again.
import { fireEvent, screen, within } from "@testing-library/react";
import { expect, test } from "vitest";

import { openProgram, settle } from "../support/program";

const press = async (name: string | RegExp): Promise<void> => {
  fireEvent.click(screen.getByRole("button", { name }));
  await settle(400);
};
const choose = async (name: RegExp): Promise<void> => {
  const more = screen.getByRole("button", { name: /Diğer işlemler/u });
  fireEvent.pointerDown(more, { button: 0 });
  fireEvent.click(more);
  await settle();
  fireEvent.click(screen.getByRole("menuitem", { name }));
  await settle(300);
};
const cancel = async (time: string): Promise<void> => {
  fireEvent.click(
    within(screen.getByRole("dialog")).getByRole("button", { name: "Vazgeç" })
  );
  await settle(300);
  expect(screen.queryByRole("dialog"), time).toBeNull();
};

test("the window of a saved record is closed when its list is seen again", async () => {
  const { go } = await openProgram();
  await go({ view: "products" });
  await press("Yeni ürün");
  const dialog = screen.getByRole("dialog");
  fireEvent.change(within(dialog).getAllByRole("textbox")[0] as HTMLElement, {
    target: { value: "Deneme şampuanı" },
  });
  await press("Kaydet");
  expect(screen.getByRole("heading", { name: "Deneme şampuanı" })).toBeTruthy();
  await go({ view: "products" });
  expect(screen.queryByRole("dialog")).toBeNull();
}, 60_000);

test("a payment's window opens as often as it is asked for", async () => {
  const { salon, go } = await openProgram();
  const id = salon.receipt(salon.client("Aylin Kısa"), [
    salon.service("Fön", 80),
  ]);
  for (const time of ["first", "second"]) {
    await go({ view: "receipt", id, isPaying: true });
    await cancel(time);
  }
  // Looked at again it is only a receipt.
  await go({ view: "today" });
  await go({ view: "receipt", id });
  expect(screen.queryByRole("dialog")).toBeNull();
}, 60_000);

test("a key opens its window as often as it is pressed", async () => {
  const { go } = await openProgram();
  await go({ view: "clients" });
  for (const time of ["first", "second"]) {
    fireEvent.keyDown(document.body, { key: "F3" });
    await settle(400);
    await cancel(time);
  }
}, 60_000);

test("a deleted record leaves its list in its place", async () => {
  const { salon, go } = await openProgram();
  const { id } = salon.client("Berna Silinen");
  await go({ view: "client", id });
  await choose(/ sil$/u);
  await press("Sil");
  expect(screen.getByTestId("clients")).toBeTruthy();
  expect(screen.queryByRole("heading", { name: "Berna Silinen" })).toBeNull();
}, 60_000);

test("what a message offers opens its record, whichever tab is on view", async () => {
  const { salon, go } = await openProgram();
  const { id } = salon.client("Ceren Silinen");
  await go({ view: "client", id });
  await choose(/ sil$/u);
  await press("Sil");
  await go({ view: "till" });
  // The messages of what was deleted before may still stand; this one is of Ceren.
  const offered = screen
    .getAllByRole("button", { name: "Geri al" })
    .find((each) => each.parentElement?.textContent.includes("Ceren"));
  fireEvent.click(offered as HTMLElement);
  await settle(400);
  expect(screen.getByTestId("client")).toBeTruthy();
  expect(screen.getByRole("heading", { name: "Ceren Silinen" })).toBeTruthy();
}, 60_000);

test("the window a form was chosen in is closed when its client is seen again", async () => {
  const { salon, go } = await openProgram();
  const { id } = salon.client("Defne İmzalayan");
  salon.add("documents.form", {
    name: "Deneme izni",
    kind: "other",
    body: "Metin",
  });
  await go({ view: "client", id, tab: "forms" });
  await press("Form imzalat");
  fireEvent.click(screen.getByRole("combobox", { name: /^Form/u }));
  await settle();
  fireEvent.click(screen.getByRole("option", { name: /Deneme izni/u }));
  await settle(200);
  await press("Formu aç");
  expect(screen.queryByTestId("choose-form")).toBeNull();
  await go({ view: "client", id, tab: "forms" });
  expect(screen.queryByRole("dialog")).toBeNull();
}, 60_000);
