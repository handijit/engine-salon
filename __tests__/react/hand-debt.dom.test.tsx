// "Borç yaz" from the client's page: written, opened from the statement, deleted and taken back.
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { expect, test } from "vitest";

import { openProgram, settle } from "../support/program";
import { tl } from "../support/salon";

test("a debt is written by hand, told in the statement, deleted and taken back", async () => {
  const { salon, go } = await openProgram();
  const veli = salon.client("Veli Borçlu");
  await go({ view: "client", id: veli.id, tab: "account" });
  const more = screen.getByRole("button", { name: /Diğer işlemler/u });
  fireEvent.pointerDown(more, { button: 0 });
  fireEvent.click(more);
  await settle();
  fireEvent.click(screen.getByRole("menuitem", { name: "Borç yaz" }));
  await settle(300);
  const dialog = within(screen.getByRole("dialog"));
  fireEvent.change(dialog.getByLabelText(/^Tutar/u), {
    target: { value: "250" },
  });
  fireEvent.change(dialog.getByLabelText(/^Açıklama/u), {
    target: { value: "Eski defterden" },
  });
  fireEvent.click(dialog.getByRole("button", { name: "Kaydet" }));
  await waitFor(() => {
    expect(salon.account(veli).balance).toBe(tl(250));
  });
  await settle(400);

  // One row under the open debts: what it is, what it was for and how much; it opens the debt.
  const row = screen
    .getAllByRole("row")
    .findLast(
      ({ textContent }) =>
        /Borç/u.test(textContent) && textContent.includes("Eski defterden")
    ) as HTMLElement;
  expect(row.textContent).toContain("250,00");
  const statement = salon.call<{ rows: { documentId: string }[] }>(
    "party.account.statement",
    { client: veli.id }
  );
  expect(statement.rows).toMatchObject([
    { document: "charge", type: "Borç", no: "", description: "Eski defterden" },
  ]);
  fireEvent.click(row);
  await settle(400);
  const opened = screen.queryByTestId("hand-debt");
  expect(opened).not.toBeNull();
  fireEvent.click(
    within(opened as HTMLElement).getByRole("button", { name: "Sil" })
  );
  await waitFor(() => {
    expect(salon.account(veli).balance).toBe(0);
  });
  await settle(300);
  // The message of its writing may still stand beside the one of its deletion.
  const offers = screen.getAllByRole("button", { name: "Geri al" });
  const offer = offers.find((each) =>
    each.parentElement?.textContent.includes("silindi")
  );
  fireEvent.click(offer as HTMLElement);
  await waitFor(() => {
    expect(salon.account(veli).balance).toBe(tl(250));
  });
}, 60_000);
