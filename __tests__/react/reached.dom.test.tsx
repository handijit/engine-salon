// What the engine can do has its button on the screen, and Enter in a window answers.
import { fireEvent, screen, within } from "@testing-library/react";
import { expect, test } from "vitest";

import { openProgram, settle } from "../support/program";
import { tl } from "../support/salon";

const press = async (name: string | RegExp): Promise<void> => {
  fireEvent.click(screen.getByRole("button", { name }));
  await settle(400);
};

test("the last day's end is taken back from the list of the days", async () => {
  const { salon, go } = await openProgram();
  // The sample's open visits keep the day open.
  salon.call("sample.clear");
  salon.pay(salon.receipt("Veli Can", [salon.service("Saç kesimi", 400)]), 400);
  const [till] = salon.call<{
    tills: [{ summary: { session: { id: string } } }];
  }>("treasury.session.read").tills;
  const { summary } = till;
  salon.call("treasury.session.close", {
    counts: [
      { sessionId: summary.session.id, counted: tl(350), note: "Yanlış" },
    ],
  });
  await go({ view: "till" });
  expect(screen.getByRole("button", { name: "Gün sonu" })).toBeTruthy();
  await go({ view: "day-ends" });
  await press("Son gün sonunu geri al");
  await press("Gün sonunu geri al");
  // The day goes on, the same one.
  expect(salon.call("treasury.session.read")).toMatchObject({
    tills: [{ summary: { session: { id: summary.session.id } } }],
  });
}, 60_000);

test("a refund of nothing says what to write, by Enter as by its button", async () => {
  const { salon, go } = await openProgram();
  const id = salon.receipt(
    "Veli Can",
    [salon.service("Fön", 100)],
    [salon.service("Boya", 200)]
  );
  salon.pay(id, 300);
  await go({ view: "receipt", id });
  const more = screen.getByRole("button", { name: /Diğer işlemler/u });
  fireEvent.pointerDown(more, { button: 0 });
  fireEvent.click(more);
  await settle();
  fireEvent.click(screen.getByRole("menuitem", { name: "Fişi iade et" }));
  await settle(300);
  const window = within(screen.getByTestId("refund-dialog"));
  const [first] = window.getAllByRole("textbox") as [HTMLElement];
  fireEvent.submit(first.closest("form") as HTMLFormElement);
  await settle(200);
  expect(window.getByText("Kaç tane iade edildiğini yazın.")).toBeTruthy();
}, 60_000);
