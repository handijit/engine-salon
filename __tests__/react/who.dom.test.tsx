// Who a receipt or a visit is for is one field: typed or picked, never two boxes for one person.
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { expect, test } from "vitest";
import type { Route } from "@handijitcom/engine-salon/react";

import { openProgram, settle } from "../support/program";

test("a new receipt offers the clients found, and keeps a name not picked as it was typed", async () => {
  const { salon, go } = await openProgram();
  const veli = salon.client("Veli Can");
  const open = async () => {
    await go({ view: "till", tab: "pending" });
    fireEvent.click(screen.getByRole("button", { name: "Yeni fiş" }));
    await settle(300);
    return within(screen.getByRole("dialog"));
  };
  const read = () => salon.list("billing.receipt", { limit: 200 }).rows;
  const samples = new Set(read().map(({ id }) => id));
  const receipts = () => read().filter(({ id }) => !samples.has(id));

  const dialog = await open();
  expect(dialog.getAllByRole("combobox")).toHaveLength(1);
  // Nobody written: said on the field, nothing is opened.
  fireEvent.click(dialog.getByRole("button", { name: "Fişi aç" }));
  await settle(300);
  expect(
    dialog.getByText("Kayıtlı birini seçin ya da adını yazın.")
  ).toBeTruthy();
  const field = dialog.getByRole("combobox", { name: /Müşteri/u });
  fireEvent.change(field, { target: { value: "Veli" } });
  await settle(400);
  fireEvent.click(await screen.findByRole("option", { name: /Veli Can/u }));
  await settle();
  expect((field as HTMLInputElement).value).toBe("Veli Can");
  fireEvent.click(dialog.getByRole("button", { name: "Fişi aç" }));
  await waitFor(() => {
    expect(receipts()).toMatchObject([{ client: veli.id, walk_in_name: null }]);
  });
  await settle(300);

  const second = await open();
  fireEvent.change(second.getByRole("combobox", { name: /Müşteri/u }), {
    target: { value: "Veli" },
  });
  await settle(400);
  fireEvent.click(second.getByRole("button", { name: "Fişi aç" }));
  await waitFor(() => {
    expect(receipts()).toHaveLength(2);
  });
  // A name alike is not taken for the client's: only a pick is.
  expect(receipts()).toContainEqual(
    expect.objectContaining({ client: null, walk_in_name: "Veli" })
  );
}, 60_000);

test("a window opened with what is already written closes without a question", async () => {
  const { salon, go } = await openProgram();
  const veli = salon.client("Veli Can");
  const receipt = salon.receipt(veli);
  const visit = salon.call<{ id: string }>("calendar.appointment.book", {
    client: veli.id,
    items: [
      {
        service: salon.service("Fön", 300).id,
        staff: salon.employee("Can").id,
      },
    ],
    startsAt: "2026-12-23T15:00",
  });
  const open = async (route: Route, item: string) => {
    await go(route);
    const more = screen.getByRole("button", { name: /Diğer işlemler/u });
    fireEvent.pointerDown(more, { button: 0 });
    fireEvent.click(more);
    await settle();
    fireEvent.click(screen.getByRole("menuitem", { name: item }));
    await settle(400);
    return within(screen.getByRole("dialog"));
  };
  const leave = async (dialog: Awaited<ReturnType<typeof open>>) => {
    fireEvent.click(dialog.getByRole("button", { name: "Vazgeç" }));
    await settle(300);
  };
  const who = [
    { view: "receipt", id: receipt },
    "Müşteri bilgisini değiştir",
  ] as const;
  await leave(await open(...who));
  expect(screen.queryByRole("dialog")).toBeNull();
  await leave(
    await open(
      { view: "appointment", id: visit.id },
      "Günü ve hizmeti değiştir"
    )
  );
  expect(screen.queryByRole("dialog")).toBeNull();
  // Somebody else written there is asked about.
  const typed = await open(...who);
  fireEvent.input(typed.getByRole("combobox", { name: /Müşteri/u }), {
    target: { value: "Ali Kaya" },
  });
  await settle(400);
  await leave(typed);
  expect(
    screen.queryByRole("button", { name: "Yazmaya devam et" })
  ).not.toBeNull();
}, 60_000);
