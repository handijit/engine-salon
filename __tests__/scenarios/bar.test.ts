import { BAR_FIGURES } from "@handijitcom/engine-salon";
import { expect, it } from "vitest";

import { SAMPLE } from "../../host/sample";
import { openSalon } from "../support/salon";

type Rows<Row> = { readonly rows: readonly Row[] };

it("shows for each figure of the bottom bar the total of the list it opens", () => {
  const salon = openSalon({ sector: { sample: SAMPLE } });
  salon.call("sample.load");
  const { day } = salon.call<{ day: string }>("dashboard.today");

  const { blocks } = salon.call<{
    blocks: readonly { appointment: string }[];
  }>("calendar.day", { from: day, to: day });
  const { rows: receipts } = salon.call<
    Rows<{ kind: string; status: string; total: number }>
  >("billing.receipt:list", {
    filters: { date: { from: day, to: day } },
    limit: 200,
  });
  const { rows: debtors } = salon.call<Rows<{ balance: number }>>(
    "party.account.debtors",
    { limit: 500 }
  );

  const bar = salon.call<Record<string, number>>("dashboard.bar");
  expect(Object.keys(bar)).toEqual(BAR_FIGURES);
  expect(bar).toEqual({
    appointments: new Set(blocks.map(({ appointment }) => appointment)).size,
    income: receipts
      .filter(({ status }) => status !== "open")
      .reduce(
        (sum, { kind, total }) => sum + (kind === "refund" ? -total : total),
        0
      ),
    receivable: debtors.reduce((sum, { balance }) => sum + balance, 0),
  });
  for (const id of BAR_FIGURES)
    expect([id, (bar[id] as number) > 0]).toEqual([id, true]);
});
