// A list and an account statement open on every record: a period is chosen by whoever wants one.
import { screen } from "@testing-library/react";
import { expect, test } from "vitest";

import { openProgram, settle } from "../support/program";

test("what was done three years ago is there before anything is chosen", async () => {
  const { salon, go } = await openProgram();
  const veli = salon.client("Veli Eski");
  const id = salon.receipt(veli, [salon.service("Kesim", 400)]);
  salon.pay(id, 100);
  salon.days(3 * 365);
  salon.pay(salon.receipt(veli, [salon.service("Fön", 250)]), 250);

  await go({ view: "client", id: veli.id, tab: "account" });
  await settle(300);
  expect(
    screen.getAllByText((text) => text.includes("400,00")).length
  ).toBeGreaterThan(0);
  expect(screen.queryByText("Bu tarihler arasında hareket yok.")).toBeNull();

  await go({ view: "till", tab: "all" });
  const total = salon.list("billing.receipt").total;
  expect(
    screen.getByRole("tab", { name: /Bütün fişler/u }).textContent
  ).toContain(String(total));
  // The newest first; the old one is there, on a later row.
  const { rows } = salon.list("billing.receipt", { limit: 200 });
  expect(rows.findIndex((row) => row.id === id)).toBeGreaterThan(0);
}, 60_000);
