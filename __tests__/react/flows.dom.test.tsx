// What is done in a few presses, over the sample salon in a page.
import { fireEvent, screen, within } from "@testing-library/react";
import { expect, test } from "vitest";

import { openProgram, settle } from "../support/program";

const press = async (name: string | RegExp, scope = screen): Promise<void> => {
  fireEvent.click(scope.getByRole("button", { name }));
  await settle(400);
};
/** An entry of the page's Diğer işlemler. */
const choose = async (name: string): Promise<void> => {
  const more = screen.getByRole("button", { name: /Diğer işlemler/u });
  fireEvent.pointerDown(more, { button: 0 });
  fireEvent.click(more);
  await settle();
  fireEvent.click(screen.getByRole("menuitem", { name }));
  await settle(300);
};

test("an invoice made out to the wrong one is cancelled and made out to another", async () => {
  const { salon, go } = await openProgram();
  const ali = salon.client("Ali Yanlış");
  salon.client("Veli Doğru");
  const id = salon.receipt(ali, [salon.service("Yıkama", 50)]);
  salon.pay(id, 50);
  await go({ view: "receipt", id });
  await press("Fatura kes");
  await choose("Faturayı iptal et");
  const question = within(screen.getByRole("dialog"));
  expect(question.getByText(/doğru kişiye yeniden kesilebilir/u)).toBeTruthy();
  await press("Faturayı iptal et", question as typeof screen);
  expect(
    salon.list("billing.invoice", { search: "yanlış" }).rows
  ).toMatchObject([{ status: "cancelled" }]);
  // The page says so and offers no more to do with it.
  expect(document.body.textContent).toContain("İptal");

  await go({ view: "receipt", id });
  await press("Fatura kes");
  const dialog = within(screen.getByRole("dialog"));
  const field = dialog.getByRole("combobox", { name: /Fatura alıcısı/u });
  fireEvent.click(field);
  await settle();
  fireEvent.change(field, { target: { value: "Veli Doğru" } });
  await settle(600);
  fireEvent.click(screen.getByRole("option", { name: /Veli Doğru/u }));
  await settle();
  expect(
    dialog.getByText("Borç ve ödeme Ali Yanlış hesabında kalır.")
  ).toBeTruthy();
  await press("Fatura kes", dialog as typeof screen);
  expect(salon.detail(id).invoice).toMatchObject({ isDraft: false });
  expect(
    salon.call("billing.invoice.detail", {
      invoice: salon.detail(id).invoice?.id,
    })
  ).toMatchObject({
    client_name: "Ali Yanlış",
    document: { party: { name: "Veli Doğru" } },
  });
}, 60_000);
