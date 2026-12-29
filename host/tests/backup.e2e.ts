// S14: the salon's data moves to another computer in the backup taken on closing, whole and without
// a password: the photo, the signed permission and the debt are there; its Excel file is written
// and read back in the import's trial, which changes nothing.
import { existsSync, readdirSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { qaFolder } from "@handijitcom/qa";
import { expect } from "@playwright/test";
import type { Locator, Page } from "@playwright/test";

import { answerDialogs, menu, openRow, settings } from "./drive";
import { launchHost, passFirstStart, test } from "./launch";

const PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==",
  "base64"
);
const button = (page: Page | Locator, name: string | RegExp) =>
  page.getByRole("button", { name, exact: typeof name === "string" }).first();
const dialog = (page: Page) => page.getByRole("dialog").last();
const tab = (page: Page, name: RegExp) =>
  page.getByRole("tab", { name }).click();
const openClient = async (page: Page): Promise<void> => {
  await menu(page, "Müşteriler");
  await openRow(page, /Derya Öztürk/);
};
/** The backups taken on closing. */
const backupsIn = (folder: string): string[] =>
  readdirSync(folder, { recursive: true, encoding: "utf8" })
    .filter((name) => name.endsWith("_otomatik.zip"))
    .map((name) => join(folder, name));

test("S14: the data opens whole on another computer and goes out to Excel", async () => {
  test.setTimeout(240_000);
  const desk = qaFolder("qa-salon-");
  const photo = join(desk, "once.png");
  writeFileSync(photo, PNG);
  const { app, page, folder } = await launchHost();
  page.setDefaultTimeout(10_000);
  await passFirstStart(page, { company: "Işıl Kuaför", isSample: true });

  await test.step("a photo and a signed permission are kept with a client", async () => {
    await answerDialogs(app, { open: photo, save: photo });
    await openClient(page);
    await tab(page, /^Formlar/);
    await button(page, "Form imzalat").click();
    await dialog(page).getByRole("combobox", { name: /Form/ }).click();
    await page.getByRole("option", { name: "Fotoğraf izni" }).click();
    await button(dialog(page), "Formu aç").click();
    await page
      .getByLabel(/kayıtta saklanmasına/)
      .filter({ visible: true })
      .check();
    await page
      .getByLabel(/^İmzalayan/)
      .filter({ visible: true })
      .fill("Derya Öztürk");
    await button(page, "Kaydet").click();
    await expect(
      page.getByText("Kâğıtta imzalı").filter({ visible: true }).first()
    ).toBeVisible();
    await tab(page, /^Fotoğraflar/);
    await button(page, "Fotoğraf ekle").click();
    await button(dialog(page), "Dosyaları seç").click();
    await expect(
      page
        .getByTestId("photo-compare")
        .filter({ visible: true })
        .getByRole("img")
    ).toHaveCount(1);
  });

  const before = backupsIn(folder);
  await app.close();
  const taken = backupsIn(folder).filter((name) => !before.includes(name));
  expect(taken).toHaveLength(1);

  const other = await launchHost();
  other.page.setDefaultTimeout(10_000);
  await passFirstStart(other.page, { company: "Başka", isSample: false });

  await test.step("the backup is restored on the other computer", async () => {
    await answerDialogs(other.app, { open: taken[0] as string, save: desk });
    await settings(other.page, "Yedekleme");
    await button(other.page, /Dosyadan geri yükle/).click();
    await button(other.page, "Yedeği seç").click();
    await expect(
      other.page.getByText("Yedek geri yüklendi.").filter({ visible: true })
    ).toBeVisible({
      timeout: 60_000,
    });
    await openClient(other.page);
    await tab(other.page, /^Formlar/);
    await expect(
      other.page.getByText("Kâğıtta imzalı").filter({ visible: true }).first()
    ).toBeVisible();
    await tab(other.page, /^Fotoğraflar/);
    await expect(
      other.page
        .getByTestId("photo-compare")
        .filter({ visible: true })
        .getByRole("img")
    ).toHaveCount(1);
    await menu(other.page, "Müşteriler");
    await tab(other.page, /^Borçlular/);
    await expect(
      other.page.getByRole("row", { name: /Fatma Şahin/ }).first()
    ).toBeVisible();
  });

  await test.step("every record goes to one Excel file, which the import reads in its trial", async () => {
    const book = join(desk, "salon.xlsx");
    await answerDialogs(other.app, { open: book, save: book });
    await settings(other.page, "İçe ve dışa aktarma");
    await button(other.page, "Excel dosyası oluştur").click();
    await expect.poll(() => existsSync(book)).toBe(true);
    expect(statSync(book).size).toBeGreaterThan(5_000);
    await button(other.page, "İçe aktarmayı başlat").click();
    await other.page.getByRole("radio", { name: "Müşteriler" }).click();
    await button(other.page, "Dosya seç").click();
    await button(other.page, "İleri").click();
    await button(other.page, "İleri").click();
    // The trial knows them: nobody is written twice.
    await expect(
      other.page
        .getByText(/güncellenecek|zaten|değişmeyecek/)
        .filter({ visible: true })
        .first()
    ).toBeVisible();
  });
  await other.app.close();
});
