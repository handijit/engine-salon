// "Tüm verileri sil" (ORTAK section 7) and the way back: the backup it takes first brings every row
// of every table back, the company's document choices among them.
import { readdirSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";

import { expect } from "@playwright/test";

import { answerDialogs, button, dialog, said, settings } from "./drive";
import { launchHost, passFirstStart, test } from "./launch";

const find = (folder: string, name: RegExp): string => {
  const found = readdirSync(folder, { recursive: true, encoding: "utf8" })
    .filter((file) => name.test(file))
    .sort()
    .at(-1);
  if (found === undefined) throw new Error(`no ${String(name)} in ${folder}`);
  return join(folder, found);
};

/** A row as one text, without the moment a derived row was worked out again. */
const textOf = (row: unknown): string =>
  JSON.stringify(row, (key, value: unknown) => {
    if (key === "computed_at") return undefined;
    return typeof value === "bigint" ? String(value) : value;
  });

/** Every row of every table of the program's file. */
const readRows = (folder: string): Record<string, string[]> => {
  const db = new DatabaseSync(find(folder, /data\.sqlite$/u), {
    readOnly: true,
  });
  try {
    const tables = db
      .prepare(
        "SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'"
      )
      .all() as { name: string }[];
    return Object.fromEntries(
      tables.map(({ name }) => {
        const all = db.prepare(`SELECT * FROM "${name}"`);
        all.setReadBigInts(true);
        return [name, all.all().map(textOf).sort()];
      })
    );
  } finally {
    db.close();
  }
};

test("everything deleted comes back whole from the backup taken before it", async () => {
  test.setTimeout(240_000);
  const { app, page, folder } = await launchHost();
  page.setDefaultTimeout(10_000);
  await passFirstStart(page, { company: "Işıl Kuaför", isSample: true });

  await test.step("the document choices are the ones a salon has", async () => {
    await settings(page, "Belge seçenekleri");
    await expect(page.getByRole("switch", { name: /^Logo/ })).toBeVisible();
    for (const name of [/^İmza/, /^KDV/, /^Fotoğraf/])
      await expect(page.getByRole("switch", { name })).toHaveCount(0);
    await page
      .locator("#hd-settings-documents")
      .filter({ visible: true })
      .getByText("Telefon", { exact: true })
      .click();
    await page
      .getByRole("textbox", { name: /altına yazılan not/ })
      .fill("Yine bekleriz.");
    await button(
      page.locator("#hd-settings-documents").filter({ visible: true }),
      "Kaydet"
    ).click();
    await said(page, "Kaydedildi.");
  });
  const before = readRows(folder);

  await test.step("all of it is deleted", async () => {
    await settings(page, "Yedekleme");
    await button(page, /Tüm verileri sil/).click();
    await button(dialog(page), "Devam et").click();
    await dialog(page).getByRole("textbox").fill("SİL");
    // The page is read anew once all is gone: nothing is typed before that.
    await Promise.all([
      page.waitForEvent("load"),
      button(dialog(page), "Hepsini sil").click(),
    ]);
    await passFirstStart(page, { company: "Boş", isSample: false });
    expect(readRows(folder)["party_contact"]).toEqual([]);
  });

  await test.step("and the backup taken before it brings every row back", async () => {
    const taken = find(folder, /sifirlama-oncesi[^/]*\.zip$/u);
    await answerDialogs(app, { open: taken, save: taken });
    await settings(page, "Yedekleme");
    await button(page, /Dosyadan geri yükle/).click();
    await button(page, "Yedeği seç").click();
    await expect(
      page.getByText("Yedek geri yüklendi.").filter({ visible: true })
    ).toBeVisible({
      timeout: 60_000,
    });
    expect(before["party_contact"]?.length).toBeGreaterThan(0);
    expect(readRows(folder)).toEqual(before);
    await settings(page, "Belge seçenekleri");
    await expect(
      page.getByRole("switch", { name: /^Telefon/ })
    ).not.toBeChecked();
    await expect(
      page.getByRole("textbox", { name: /altına yazılan not/ })
    ).toHaveValue("Yine bekleriz.");
  });
  await app.close();
});
