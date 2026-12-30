// The salon's own day, driven in the built host as a user does (program-docs ux/salon.md section 4):
// a client, a service sale with a split payment, a debt collected and taken back, two cards of one
// person made one, and the day end.
import { expect } from "@playwright/test";
import type { Locator, Page } from "@playwright/test";

import { menu, openNamed, openRow } from "./drive";
import { launchHost, passFirstStart, test } from "./launch";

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
      page
        .getByText("Ödendi", { exact: true })
        .filter({ visible: true })
        .first()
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
    await expect(
      page.getByText("300,00 TL borçlu").filter({ visible: true }).first()
    ).toBeVisible();
  });

  await test.step("the debt is collected, and the collection taken back", async () => {
    await button(page, "Müşteriye git").click();
    await more(page, "Tahsil et");
    await button(dialog(page), "Tahsil et").click();
    await expect(
      page.getByText("Borç yok").filter({ visible: true }).first()
    ).toBeVisible();
    await tab(page, /^Hesap/);
    // The newest is the first line; it opens by its number.
    await openNamed(page, /TH-/);
    await button(dialog(page), "Geri al").click();
    await dialog(page).getByLabel(/Neden/).fill("Yanlış müşteri");
    await button(dialog(page), "Geri al").click();
    await expect(
      page.getByText("300,00 TL borçlu").filter({ visible: true }).first()
    ).toBeVisible();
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
    await expect(
      page.getByText("İki kayıt birleştirildi.").filter({ visible: true })
    ).toBeVisible();
    await tab(page, /^Ziyaretler/);
    await expect(
      page.getByRole("table", { name: "Fişler" }).getByRole("row")
    ).toHaveCount(4);
    await menu(page, "Müşteriler");
    await expect(
      page.getByText("1 kayıt", { exact: true }).filter({ visible: true })
    ).toBeVisible();
  });

  await test.step("an open receipt keeps the day open (S10)", async () => {
    await openRow(page, /Ayşe Yılmaz/);
    await newReceipt(page);
    await addLine(page, "Saç kesimi");
    await menu(page, "Kasa");
    await button(page, "Gün sonu").click();
    await expect(
      page.getByText(/1 açık fiş var/).filter({ visible: true })
    ).toBeVisible();
    await button(page, "Bekleyen fişler").click();
    await openRow(page, /Ayşe Yılmaz/);
    await button(page, "Ödemeyi al").click();
    await button(dialog(page), "Ödemeyi al").click();
    await expect(
      page
        .getByText("Ödendi", { exact: true })
        .filter({ visible: true })
        .first()
    ).toBeVisible();
  });

  await test.step("the day is closed fifty short, and changes no more", async () => {
    await menu(page, "Kasa");
    // The page opened before stands in the strip under the same name.
    await button(page.getByTestId("till"), "Gün sonu").click();
    // 200 and 150 in cash and two of 450; the debt's collection was taken back.
    await expect(
      page.getByText("1.250,00 TL").filter({ visible: true }).first()
    ).toBeVisible();
    await page.getByRole("textbox", { name: /Sayılan tutar/ }).fill("1200");
    await expect(
      page.getByText("Eksik 50,00 TL").filter({ visible: true }).first()
    ).toBeVisible();
    await button(page, "Kasayı kapat").click();
    await expect(
      page.getByText("Farkın nedenini yazın.").filter({ visible: true }).first()
    ).toBeVisible();
    await page
      .getByLabel(/^Fark nedeni/)
      .filter({ visible: true })
      .fill("Para üstü yanlış verildi");
    await button(page, "Kasayı kapat").click();
    // Who goes on before the till has answered is not taken back to it.
    await menu(page, "Müşteriler");
    await expect(
      page.getByText("Kasa kapandı.").filter({ visible: true })
    ).toBeVisible();
    await openRow(page, /Ayşe Yılmaz/);
    await tab(page, /^Ziyaretler/);
    await row(page, /450,00 TL/)
      .getByRole("cell")
      .first()
      .click();
    await page
      .getByText("Ödendi", { exact: true })
      .filter({ visible: true })
      .first()
      .waitFor();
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
  ).toHaveValue(/Selin Arslan/);
  await expect(
    page.getByText("İki kayıt birleştirildi.").filter({ visible: true })
  ).toHaveCount(0);
  await button(box, "Birleştir").click();
  await expect(
    page.getByText("İki kayıt birleştirildi.").filter({ visible: true })
  ).toBeVisible();
  // The wrong two were chosen: the one that went opens again.
  await more(page, "Birleştirmeyi geri al");
  await button(dialog(page), "Birleştirmeyi geri al").click();
  await expect(
    page.getByText(/Selin Arslan yeniden açıldı/).filter({ visible: true })
  ).toBeVisible();
  await menu(page, "Müşteriler");
  await expect(page.getByRole("row", { name: /Selin Arslan/ })).toHaveCount(2);
  await app.close();
});

test("what a card keeps is asked for and read again", async () => {
  const { app, page } = await launchHost();
  page.setDefaultTimeout(8_000);
  await passFirstStart(page, { company: "Işıl Kuaför", isSample: true });
  const pick = async (
    label: string | RegExp,
    option: string
  ): Promise<void> => {
    await dialog(page).getByLabel(label).first().click();
    await page.getByRole("option", { name: option, exact: true }).click();
  };
  const type = async (label: RegExp, text: string): Promise<void> => {
    // The moment the dialog is there, as a fast hand does: nothing of it is lost.
    await dialog(page).getByLabel(label).fill(text);
  };
  const save = async (): Promise<void> => {
    await button(dialog(page), "Kaydet").click();
    await expect(page.getByRole("dialog")).toHaveCount(0);
  };

  await test.step("a skin's type is written", async () => {
    await menu(page, "Yer ve cihazlar");
    await tab(page, /^Cilt tipleri/);
    await button(page, "Yeni cilt tipi").first().click();
    await fillDialog(page, { Ad: "Tip II" }, "Kaydet");
    await expect(row(page, "Tip II")).toBeVisible();
  });

  await test.step("a client's earlier debt and its skin's type", async () => {
    await menu(page, "Müşteriler");
    await button(page, "Yeni müşteri").first().click();
    await fillDialog(
      page,
      { Ad: "Nehir Tunalı", Telefon: "0533 902 11 47", "Önceki borcu": "500" },
      "Kaydet"
    );
    await expect(
      page.getByText("500,00 TL borçlu").filter({ visible: true }).first()
    ).toBeVisible();
    await more(page, "Düzenle");
    await expect(dialog(page).getByLabel(/^Önceki borcu/)).toHaveValue(
      "500,00"
    );
    await type(/^Önceki borcu/, "350");
    await pick(/^Cilt tipi/, "Tip II");
    await save();
    await expect(
      page.getByText("350,00 TL borçlu").filter({ visible: true }).first()
    ).toBeVisible();
    await expect(
      page.getByText("Tip II", { exact: true }).filter({ visible: true })
    ).toBeVisible();
    await more(page, "Düzenle");
    const box = dialog(page);
    await expect(box.getByLabel(/^Önceki borcu/)).toHaveValue("350,00");
    await expect(box.getByLabel(/^Cilt tipi/)).toHaveValue("Tip II");
    await button(box, "Vazgeç").click();
  });

  await test.step("whose work an old card is", async () => {
    await tab(page, /^Kartlar/);
    await button(page, "Eski kaydı ekle").first().click();
    await dialog(page)
      .getByLabel(/^Tarih/)
      .fill("2026-11-03");
    await pick(/^Çalışan/, "Elif Demir");
    await type(/^Özet/, "7.1, 30 gram");
    await save();
    await expect(row(page, /7\.1, 30 gram/)).toContainText("Elif Demir");
    await expect(row(page, /7\.1, 30 gram/)).toContainText("03.11.2026");
  });

  await test.step("what was said at a consultation", async () => {
    await menu(page, "Takip");
    await tab(page, /^Başvurular/);
    await openRow(page, /Merve Kılıç/);
    const said = page.getByRole("row", { name: /Fiyat/ }).first();
    // By its day: every other cell of the row is written in where it is.
    await openNamed(page, /Düşünüyor/);
    await type(/^Not/, "Maaşından sonra arayacak");
    await type(/^Verilen fiyat/, "5300");
    await save();
    // The list is read again: a row clicked before that is the old one.
    await expect(said).toContainText("5.300,00 TL");
    await openNamed(page, /Düşünüyor/);
    await expect(dialog(page).getByLabel(/^Not/)).toHaveValue(
      "Maaşından sonra arayacak"
    );
    await button(dialog(page), "Vazgeç").click();
  });

  await test.step("the paper of who does the work", async () => {
    await menu(page, "Personel");
    await openRow(page, /Usta/);
    await more(page, "Düzenle");
    await type(/^Belgesi/, "Ustalık belgesi 2019/114");
    await save();
    await tab(page, /^Bilgiler/);
    await expect(
      page.getByText("Ustalık belgesi 2019/114").filter({ visible: true })
    ).toBeVisible();
    await more(page, "Düzenle");
    await expect(dialog(page).getByLabel(/^Belgesi/)).toHaveValue(
      "Ustalık belgesi 2019/114"
    );
    await button(dialog(page), "Vazgeç").click();
  });
  await app.close();
});
