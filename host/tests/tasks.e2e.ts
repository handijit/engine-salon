// The salon's own day, driven in the built host as a user does (program-docs ux/salon.md section 4):
// a client, a service sale with a split payment, a debt collected and taken back, two cards of one
// person made one, and the day end.
import { expect, test } from "@playwright/test";
import type { Locator, Page } from "@playwright/test";

import { menu, openRow } from "./drive";
import { launchHost, passFirstStart } from "./launch";

const button = (page: Page | Locator, name: string | RegExp) =>
  page.getByRole("button", { name, exact: typeof name === "string" });
const dialog = (page: Page) => page.getByRole("dialog").last();

/** Fills a dialog's text fields by label and submits it. */
const fillDialog = async (
  page: Page,
  fields: Readonly<Record<string, string>>,
  submit: string
): Promise<void> => {
  const box = dialog(page);
  for (const [label, value] of Object.entries(fields))
    await box.getByLabel(label, { exact: false }).first().fill(value);
  await box.getByRole("button", { name: submit, exact: true }).click();
  await expect(page.getByRole("dialog")).toHaveCount(0);
};

/** Types in the receipt's search and takes the row it finds. */
const addLine = async (page: Page, name: string): Promise<void> => {
  await page.getByRole("combobox", { name: "Hizmet ya da ürün ekle" }).click();
  await page.keyboard.type(name);
  await page
    .getByRole("option", { name: new RegExp(name) })
    .first()
    .click();
  await expect(
    page.getByRole("table", { name: "Fişin satırları" }).getByText(name)
  ).toBeVisible();
};

/** The tab of the open page. */
const tab = (page: Page, name: RegExp) =>
  page.getByRole("tab", { name }).click();
const row = (page: Page, text: string | RegExp) =>
  page.getByRole("row", { name: text }).first();
/** An action under the record's "Diğer işlemler". */
const more = async (page: Page, name: string): Promise<void> => {
  await button(page, "Diğer işlemler").click();
  await page.getByRole("menuitem", { name, exact: true }).click();
};
const newReceipt = async (page: Page): Promise<void> => {
  await more(page, "Yeni fiş");
  await button(dialog(page), "Fişi aç").click();
};

test("a salon's day from the first start to the day end", async () => {
  test.setTimeout(120_000);
  const { app, page } = await launchHost({ isOffline: true });
  page.setDefaultTimeout(8_000);
  await passFirstStart(page, { company: "Işıl Kuaför", isSample: false });

  await test.step("a service is written with its price", async () => {
    await menu(page, "Hizmetler");
    await button(page, "Yeni hizmet").first().click();
    const box = dialog(page);
    await box.getByLabel("Grup").first().click();
    await page.getByRole("option", { name: "Saç" }).click();
    await fillDialog(page, { Ad: "Saç kesimi", Fiyat: "450" }, "Kaydet");
    await expect(row(page, /Saç kesimi/)).toContainText("450,00 TL");
  });

  await test.step("a client is added", async () => {
    await menu(page, "Müşteriler");
    await button(page, "Yeni müşteri").first().click();
    await fillDialog(
      page,
      { Ad: "Ayşe Yılmaz", Telefon: "0533 214 56 78" },
      "Kaydet"
    );
    await expect(
      page.getByRole("heading", { name: "Ayşe Yılmaz" }).first()
    ).toBeVisible();
  });

  await test.step("a receipt is paid part in cash, part by card", async () => {
    await newReceipt(page);
    await addLine(page, "Saç kesimi");
    await button(page, "Ödemeyi al").click();
    const box = dialog(page);
    await box.getByRole("textbox", { name: "1. ödemenin tutarı" }).fill("200");
    await button(box, "Ödeme ekle").click();
    await expect(
      box.getByRole("textbox", { name: "2. ödemenin tutarı" })
    ).toHaveValue("250,00");
    await button(box, "Ödemeyi al").click();
    await expect(
      page.getByText("Ödendi", { exact: true }).first()
    ).toBeVisible();
    const payments = page.getByRole("table", { name: "Ödemeler" });
    await expect(payments).toContainText("200,00 TL");
    await expect(payments).toContainText("250,00 TL");
  });

  await test.step("a receipt is left as the client's debt", async () => {
    await button(page, "Müşteriye git").click();
    await newReceipt(page);
    await addLine(page, "Saç kesimi");
    await button(page, "Ödemeyi al").click();
    const box = dialog(page);
    await box.getByRole("textbox", { name: "1. ödemenin tutarı" }).fill("150");
    await button(box, "Veresiye kapat").click();
    await expect(page.getByText("300,00 TL borçlu").first()).toBeVisible();
  });

  await test.step("the debt is collected, and the collection taken back", async () => {
    await button(page, "Müşteriye git").click();
    await more(page, "Tahsil et");
    await button(dialog(page), "Tahsil et").click();
    await expect(page.getByText("Hesabı kapalı").first()).toBeVisible();
    await tab(page, /^Hesap/);
    await page
      .getByRole("button", { name: /^Tahsilat/ })
      .last()
      .click();
    await button(dialog(page), "Geri al").click();
    await dialog(page).getByLabel(/Neden/).fill("Yanlış müşteri");
    await button(dialog(page), "Geri al").click();
    await expect(page.getByText("300,00 TL borçlu").first()).toBeVisible();
  });

  await test.step("two cards of one person become one", async () => {
    await menu(page, "Müşteriler");
    await button(page, "Yeni müşteri").first().click();
    await fillDialog(
      page,
      { Ad: "Ayşe Yilmaz", Telefon: "0212 214 56 78" },
      "Kaydet"
    );
    await expect(
      page.getByRole("heading", { name: "Ayşe Yilmaz" }).first()
    ).toBeVisible();
    await newReceipt(page);
    await addLine(page, "Saç kesimi");
    await button(page, "Ödemeyi al").click();
    await button(dialog(page), "Ödemeyi al").click();
    await menu(page, "Müşteriler");
    await openRow(page, /Ayşe Yılmaz/);
    await more(page, "Aynı kişiyi birleştir");
    const box = dialog(page);
    await box.getByRole("combobox", { name: /Birleştirilecek kayıt/ }).click();
    await page.keyboard.type("Yilmaz");
    await page
      .getByRole("option", { name: /Ayşe Yilmaz/ })
      .first()
      .click();
    await button(box, "Birleştir").click();
    await expect(page.getByText("İki kayıt birleştirildi.")).toBeVisible();
    await tab(page, /^Ziyaretler/);
    await expect(
      page.getByRole("table", { name: "Ziyaretler" }).getByRole("row")
    ).toHaveCount(4);
    await menu(page, "Müşteriler");
    await expect(page.getByText("1 müşteri", { exact: true })).toBeVisible();
  });

  await test.step("an open receipt keeps the day open (S10)", async () => {
    await openRow(page, /Ayşe Yılmaz/);
    await newReceipt(page);
    await addLine(page, "Saç kesimi");
    await menu(page, "Kasa");
    await tab(page, /^Gün sonu/);
    await expect(page.getByText(/1 açık fiş var/)).toBeVisible();
    await button(page, "Bekleyen fişler").click();
    await openRow(page, /Ayşe Yılmaz/);
    await button(page, "Ödemeyi al").click();
    await button(dialog(page), "Ödemeyi al").click();
    await expect(
      page.getByText("Ödendi", { exact: true }).first()
    ).toBeVisible();
  });

  await test.step("the day is closed fifty short, and changes no more", async () => {
    await menu(page, "Kasa");
    await tab(page, /^Gün sonu/);
    // 200 and 150 in cash and two of 450; the debt's collection was taken back.
    await expect(page.getByText("1.250,00 TL").first()).toBeVisible();
    await page.getByRole("textbox", { name: /Sayılan tutar/ }).fill("1200");
    await button(page, "İleri").click();
    await expect(page.getByText("Eksik 50,00 TL").first()).toBeVisible();
    await button(page, "Kasayı kapat").click();
    await expect(
      page.getByText("Farkın nedenini yazın.").first()
    ).toBeVisible();
    await page.getByLabel(/^Fark nedeni/).fill("Para üstü yanlış verildi");
    await button(page, "Kasayı kapat").click();
    await expect(page.getByText(/kapatıldı|kapandı/).first()).toBeVisible();
    await menu(page, "Müşteriler");
    await openRow(page, /Ayşe Yılmaz/);
    await tab(page, /^Ziyaretler/);
    await row(page, /450,00 TL/)
      .getByRole("cell")
      .first()
      .click();
    await page.getByText("Ödendi", { exact: true }).first().waitFor();
    await button(page, "Diğer işlemler").click();
    await expect(page.getByRole("menuitem").first()).toBeVisible();
    await expect(
      page.getByRole("menuitem", { name: /Geri al|Sil/ })
    ).toHaveCount(0);
  });
  await app.close();
});

test("the found card is only taken into the merge, which waits for its button", async () => {
  const { app, page } = await launchHost();
  page.setDefaultTimeout(8_000);
  await passFirstStart(page, { company: "Işıl Kuaför", isSample: true });
  await menu(page, "Müşteriler");
  await openRow(page, /Selin Arslan.*0536/);
  await more(page, "Aynı kişiyi birleştir");
  const box = dialog(page);
  await box.getByRole("button", { name: "Bunu kullan: Selin Arslan" }).click();
  await expect(
    box.getByRole("combobox", { name: /Birleştirilecek kayıt/ })
  ).toContainText("Selin Arslan");
  await expect(page.getByText("İki kayıt birleştirildi.")).toHaveCount(0);
  await button(box, "Birleştir").click();
  await expect(page.getByText("İki kayıt birleştirildi.")).toBeVisible();
  await app.close();
});
