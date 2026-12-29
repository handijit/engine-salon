// A page's tabs stand still: the one pressed is under the pointer on the next page too.
import { expect } from "@playwright/test";

import { menu } from "./drive";
import { launchHost, passFirstStart, test } from "./launch";

test("Takvim's tabs stay where they are from tab to tab", async () => {
  const { app, page } = await launchHost();
  await passFirstStart(page, { company: "Demir Ticaret", isSample: false });
  await menu(page, "Takvim");
  const strip = page.getByRole("tablist").first();
  const tabs = page.getByRole("tab");
  const top = async (): Promise<number | undefined> =>
    (await strip.boundingBox())?.y;
  await expect(tabs.first()).toBeVisible();
  const first = await top();
  const tops: string[] = [];
  for (let index = (await tabs.count()) - 1; index >= 0; index -= 1) {
    await tabs.nth(index).click();
    await expect(tabs.nth(index)).toHaveAttribute("aria-selected", "true");
    const at = await top();
    if (at !== first)
      tops.push(
        `${await tabs.nth(index).innerText()}: ${String(at)}, not ${String(first)}`
      );
  }
  expect(tops).toEqual([]);
  await app.close();
});
