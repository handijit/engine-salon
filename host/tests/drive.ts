// What every host test does: go to a menu item or a settings section, answer the file dialogs.
import { expect } from "@playwright/test";
import type { ElectronApplication, Locator, Page } from "@playwright/test";

/** Answers the system's file dialogs, which no test can click. */
export const answerDialogs = (
  app: ElectronApplication,
  paths: { open: string; save: string }
) =>
  app.evaluate(({ dialog }, { open, save }) => {
    dialog.showOpenDialog = () =>
      Promise.resolve({ canceled: false, filePaths: [open] });
    dialog.showSaveDialog = () =>
      Promise.resolve({ canceled: false, filePath: save });
  }, paths);

export const menu = (page: Page, name: string) =>
  page.getByRole("link", { name, exact: true }).first().click();
/** The same, leaving behind what an earlier press changed on the page: the program asks first. */
export const leaveTo = async (page: Page, name: string): Promise<void> => {
  await menu(page, name);
  const leave = page.getByRole("button", { name: "Sil ve çık" });
  // Nothing on the screen says that no question will come.
  await leave.waitFor({ timeout: 1_500 }).then(
    () => leave.click(),
    () => undefined
  );
};

export const settings = async (page: Page, section: string): Promise<void> => {
  await menu(page, "Ayarlar");
  await page
    .getByRole("navigation", { name: "Ayar bölümleri" })
    .getByRole("button", { name: section, exact: true })
    .click();
};

/**
 * Opens the record of the row with `text`, by the first cell nothing is written in: a link in
 * another opens its own.
 */
export const openRow = (page: Page, text: RegExp): Promise<void> =>
  page
    .getByRole("row", { name: text })
    .first()
    .getByRole("cell")
    .filter({ hasNot: page.locator('[data-ui-cell-stop="open"]') })
    .first()
    .click();

export const button = (page: Page | Locator, name: string | RegExp) =>
  page.getByRole("button", { name, exact: typeof name === "string" }).first();
export const dialog = (page: Page) => page.getByRole("dialog").last();
export const tab = (page: Page, name: RegExp) =>
  page.getByRole("tab", { name }).click();
export const more = async (page: Page, name: string): Promise<void> => {
  await button(page, "Diğer işlemler").click();
  await page.getByRole("menuitem", { name, exact: true }).click();
};
/** Opens a choice with the mouse and takes what is typed. */
export const choose = async (page: Page, field: Locator, text: string) => {
  await field.click();
  // As a fast hand does: Enter waits for the answer to what was typed.
  await page.keyboard.type(text);
  await page.keyboard.press("Enter");
  await expect(page.getByRole("listbox")).toHaveCount(0);
};
/** Chooses the client and sees that it is the one. */
export const client = async (
  page: Page,
  scope: Page | Locator,
  name: string
) => {
  const field = scope.getByRole("combobox", { name: /Müşteri/ });
  await field.click();
  await page.keyboard.type(name);
  // Enter alone would keep a name typed as that of somebody without a card.
  await page.getByRole("option", { name }).first().click();
  await expect(field).toHaveValue(new RegExp(name));
};
export const said = (page: Page, text: string | RegExp) =>
  expect(page.getByText(text).filter({ visible: true }).first()).toBeVisible();

export const field = (scope: Page | Locator, name: string | RegExp) =>
  scope.getByRole("textbox", { name }).first();
export const pickHour = (page: Page): Promise<void> =>
  dialog(page)
    .getByRole("radiogroup", { name: "Uygun saatler" })
    .getByRole("radio")
    .first()
    .click();
export const closed = (page: Page) =>
  expect(page.getByRole("dialog")).toHaveCount(0);

/** What a contract and an e-document need of the salon itself. */
export const company = async (page: Page): Promise<void> => {
  await settings(page, "Firma");
  await field(page, /^Vergi (kimlik )?no|^VKN/).fill("1234567890");
  await field(page, /^Vergi dairesi/).fill("Konak");
  await field(page, /^Adres/).fill("Atatürk Cad. 14");
  await field(page, /^İlçe/).fill("Konak");
  await field(page, /^İl(?!çe)/).fill("İzmir");
  await field(page, /^Telefon/).fill("0232 410 20 30");
  await field(page, /^E-posta/).fill("bilgi@isilkuafor.com.tr");
  await button(page, "Kaydet").click();
  await said(page, "Firma bilgileri kaydedildi.");
};

/** A day `count` days on as a date field takes it, no Sunday: nobody works on it. */
export const inDays = (count: number): string => {
  const day = new Date();
  day.setDate(day.getDate() + count);
  if (day.getDay() === 0) day.setDate(day.getDate() + 1);
  // Swedish writes a day as ISO does, in the computer's own zone.
  return day.toLocaleDateString("sv-SE");
};
/** The same day as the program writes it. */
export const written = (iso: string): string =>
  iso.split("-").reverse().join(".");
