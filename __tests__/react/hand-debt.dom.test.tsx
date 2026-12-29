// "Borç yaz" from the client's page: written, opened from the statement, corrected, deleted and taken back.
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
  const openDebt = async (): Promise<HTMLElement> => {
    fireEvent.click(
      screen
        .getAllByRole("row")
        .findLast(({ textContent }) =>
          textContent.includes("Eski defterden")
        ) as HTMLElement
    );
    await settle(400);
    return screen.getByTestId("hand-debt");
  };
  const press = async (inside: HTMLElement, name: string): Promise<void> => {
    fireEvent.click(within(inside).getByRole("button", { name }));
    await settle(400);
  };
  const isOwed = (amount: number): Promise<void> =>
    waitFor(() => {
      expect(salon.account(veli).balance).toBe(tl(amount));
    });
  // One notice stands: that of the last change. Its writing's would have deleted the correction.
  const undo = (): Promise<void> => press(document.body, "Geri al");

  await press(await openDebt(), "Düzelt");
  const again = screen.getByRole("dialog");
  fireEvent.change(within(again).getByLabelText(/^Tutar/u), {
    target: { value: "200" },
  });
  await press(again, "Kaydet");
  await isOwed(200);
  await settle(400);
  await undo();
  await isOwed(250);
  await settle(400);

  await press(await openDebt(), "Sil");
  await isOwed(0);
  await undo();
  await isOwed(250);
  await settle(400);

  // Written again on another computer before "Geri al" is pressed here: nothing is written.
  await press(await openDebt(), "Sil");
  await isOwed(0);
  salon.call("party.charge.change", {
    debt: statement.rows[0]?.documentId,
    amount: tl(300),
  });
  await undo();
  await screen.findByText("Bu borç sonradan değişti; geri alınmadı.");
  expect(salon.account(veli).balance).toBe(tl(300));
}, 60_000);
