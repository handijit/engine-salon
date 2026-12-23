// A list longer than one page in the real program: its count, "Daha fazla göster" and the last row.
import { expect } from "@playwright/test";

import { button, menu } from "./drive";
import { launchHost, passFirstStart, test } from "./launch";

test("a list past 200 rows brings the rest", async () => {
  const { app, page } = await launchHost();
  await passFirstStart(page, { company: "Demir Ticaret", isSample: false });
  await page.evaluate(async () => {
    const { desktop } = window as unknown as {
      desktop: {
        invoke: Record<string, (asked: object) => Promise<{ ok?: boolean }>>;
      };
    };
    for (let index = 1; index <= 205; index += 1) {
      const answer = await desktop.invoke["program:invoke"]?.({
        channel: "party.client:save",
        input: {
          name: `Kişi ${String(index).padStart(3, "0")}`,
          phone: `0532 100 ${String(1000 + index)}`,
        },
      });
      if (answer?.ok !== true) throw new Error(JSON.stringify(answer));
    }
  });
  await menu(page, "Müşteriler");
  await expect(page.getByText("205 müşteri, ilk 200 satır")).toBeVisible();
  await expect(page.getByText("Kişi 205")).toHaveCount(0);
  await button(page, "Daha fazla göster").click();
  await expect(page.getByText("Kişi 205")).toBeVisible();
  await expect(page.getByText("205 müşteri", { exact: true })).toBeVisible();
  await expect(button(page, "Daha fazla göster")).toHaveCount(0);
  await app.close();
});
