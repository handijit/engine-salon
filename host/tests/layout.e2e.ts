// What the eye catches in a full window and a unit test cannot: a dialog whose lines are cut, a
// visit in the calendar with half a line. On the sample, whose records hold lines of every kind.
import { expect } from "@playwright/test";
import type { Locator, Page } from "@playwright/test";

import { button, dialog, menu, openNamed, openRow, tab } from "./drive";
import { launchHost, passFirstStart, test } from "./launch";

/** A cell a value is written in is not narrower than this, but for a tick, a count or an hour. */
const NARROWEST = 60;

/** What is cut in a dialog or a page's table: a value wider than its box, a box out of what scrolls. */
const cutIn = (scope: Locator): Promise<string[]> =>
  scope.evaluate((box, narrowest) => {
    const found: string[] = [];
    const frame = box.getBoundingClientRect();
    if (box.scrollWidth > box.clientWidth + 1) found.push("it scrolls");
    const pen = document.createElement("canvas").getContext("2d")!;
    for (const table of box.querySelectorAll("table")) {
      let holder = table.parentElement!;
      while (
        holder !== box &&
        !/auto|scroll/.test(getComputedStyle(holder).overflowX)
      )
        holder = holder.parentElement!;
      const held = holder.getBoundingClientRect();
      if (held.right > frame.right + 1) found.push("the table leaves the box");
      // Its last columns would have to be looked for.
      if (table.getBoundingClientRect().width > held.width + 1)
        found.push("the table is wider than what holds it");
    }
    const fields = box.querySelectorAll<HTMLElement>(
      'td input:not([type="checkbox"]), td select, td [role="combobox"]'
    );
    for (const field of fields) {
      const style = getComputedStyle(field);
      const text =
        field instanceof HTMLInputElement
          ? field.value
          : field instanceof HTMLSelectElement
            ? (field.selectedOptions[0]?.textContent ?? "")
            : field.innerText;
      const name = `${field.getAttribute("aria-label") ?? field.tagName}: ${text}`;
      if (field.clientWidth < narrowest) found.push(`${name} is narrow`);
      const room =
        field.clientWidth -
        parseFloat(style.paddingInlineStart) -
        parseFloat(style.paddingInlineEnd);
      pen.font = style.font;
      if (pen.measureText(text.trim()).width > room + 1)
        found.push(`${name} is cut`);
    }
    return found;
  }, NARROWEST);

/** Its rows are drawn: a dialog of no lines proves nothing. */
const expectWhole = async (
  page: Page,
  name: string,
  scope = dialog(page)
): Promise<void> => {
  const cells = scope.locator("td input, td select, td [role=combobox]");
  await expect(cells.first(), name).toBeVisible();
  // Soft: one run names every dialog that is cut.
  expect.soft(await cutIn(scope), name).toEqual([]);
};
const close = async (page: Page): Promise<void> => {
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog")).toHaveCount(0);
};

test("nothing written is cut", async () => {
  const { app, page } = await launchHost();
  await passFirstStart(page, { company: "Demir Ticaret", isSample: true });

  await test.step("a visit in the calendar draws whole lines only", async () => {
    await menu(page, "Takvim");
    await page
      .locator(".salon-event")
      .filter({ visible: true })
      .first()
      .waitFor();
    const half = await page
      .locator(".salon-event")
      .filter({ visible: true })
      .evaluateAll((events) =>
        events.flatMap((event) => {
          const box = event.closest("button")!.getBoundingClientRect();
          return [...event.children]
            .map((line) => ({
              text: line.textContent,
              at: line.getBoundingClientRect(),
            }))
            .filter(
              ({ at }) =>
                // Beside the box: a line that did not fit and is not drawn.
                at.width > 0 &&
                at.left < box.right &&
                at.bottom > box.bottom + 1
            )
            .map(({ text }) => text);
        })
      );
    expect(half).toEqual([]);
    // A visit of 25 minutes says whose it is and what is done.
    const short = page
      .locator(".salon-event", { hasText: "11:05 Ayşe" })
      .filter({ visible: true });
    const box = (await short.boundingBox())!;
    const service = (await short.getByText("Kök boya").boundingBox())!;
    expect(service.x).toBeLessThan(box.x + box.width);
    expect(service.y + service.height).toBeLessThanOrEqual(
      box.y + box.height + 1
    );
    // What is not drawn is on the hint.
    await expect(
      page
        .locator('.salon-event[title*="Son: Enerji"]')
        .filter({ visible: true })
        .first()
    ).toBeVisible();
  });

  await test.step("the lines of a record are read whole", async () => {
    const lists: readonly (readonly [string, RegExp, RegExp])[] = [
      ["Müşteriler", /^Kartlar/, /Renk kartı/],
      ["Müşteriler", /^Kartlar/, /Lazer ayarı/],
      ["Müşteriler", /^Formlar/, /Sağlık soruları/],
      ["Paketler", /^Şablonlar/, /8 seans lazer/],
      ["Hizmetler", /^Hizmet setleri/, /Bakım günü/],
      ["Hizmetler", /^Kurallar/, /Lazer aralığı/],
    ];
    for (const [item, listTab, row] of lists) {
      await menu(page, item);
      await tab(page, listTab);
      await openNamed(page, row);
      await expectWhole(page, String(row));
      await close(page);
    }
    for (const service of [/Kök boya/, /Lazer epilasyon/, /Kalıcı oje/]) {
      await menu(page, "Hizmetler");
      await tab(page, /^Hizmetler/);
      await button(
        page.getByRole("row", { name: service }).first(),
        "Adımlar ve malzeme"
      ).click();
      await expectWhole(page, String(service));
      await close(page);
    }
    await menu(page, "Paketler");
    await tab(page, /^Organizasyonlar/);
    await openRow(page, /Selin Arslan/);
    await button(page, "Kişi ekle").click();
    // They are written on the file's page, a new row open in all its cells.
    await expectWhole(
      page,
      "Kişiler",
      page.getByRole("region", { name: "Kişiler", exact: true })
    );
  });
  await app.close();
});
