// The acceptance scenarios (engine document section 9) a user walks through screens the click
// budgets do not reach: what stops a visit, a day end or an e-document, and how it is put right.
// The days they skip (a later term, eleven days on) are the unit scenarios'.
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { qaFolder } from "@handijitcom/qa";
import { expect } from "@playwright/test";
import type { ElectronApplication, Page } from "@playwright/test";

import {
  answerDialogs,
  button,
  choose,
  client,
  closed,
  company,
  dialog,
  field,
  inDays,
  menu,
  more,
  openRow,
  said,
  settings,
  tab,
  unknown,
} from "./drive";
import { launchHost, passFirstStart, test } from "./launch";

/** One scenario on a sample of its own, with no internet (S15). */
const scenario = (
  name: string,
  run: (page: Page, app: ElectronApplication) => Promise<void>
): void => {
  test(name, async () => {
    test.setTimeout(120_000);
    const { app, page } = await launchHost({ isOffline: true });
    page.setDefaultTimeout(8_000);
    await passFirstStart(page, { company: "Işıl Kuaför", isSample: true });
    await run(page, app);
    await app.close();
  });
};
/** A receipt of `name`, opened from its card, with one service on it. */
const receiptOf = async (
  page: Page,
  name: RegExp,
  service: string
): Promise<void> => {
  await menu(page, "Müşteriler");
  await openRow(page, name);
  await more(page, "Yeni fiş");
  await choose(
    page,
    page.getByRole("combobox", { name: "Hizmet ya da ürün ekle" }),
    service
  );
  await expect(
    page.getByRole("table", { name: "Fişin satırları" }).getByText(service)
  ).toBeVisible();
};

scenario(
  "S03: a package is left, and what was paid for goes back",
  async (page) => {
    await menu(page, "Paketler");
    await openRow(page, /Derya Öztürk/);
    await more(page, "Paketi iade et");
    const box = dialog(page);
    await box.getByRole("radio", { name: "Geri verdim" }).click();
    await field(box, /Neden/).fill("Taşınıyor");
    await button(box, "İade et").click();
    await closed(page);
    await menu(page, "Müşteriler");
    await openRow(page, /Derya Öztürk/);
    // Of the 5.400 the 3.600 owed fall away, the 1.800 paid go back the way they came.
    await said(page, "Borç yok");
    await tab(page, /^Ziyaretler/);
    await page
      .getByRole("table", { name: "Fişler" })
      .getByRole("row", { name: /IA000001/ })
      .getByRole("cell")
      .first()
      .click();
    await expect(page.getByRole("table", { name: "Ödemeler" })).toContainText(
      "1.800,00 TL"
    );
  }
);

scenario("S04: a session before its day asks for a reason", async (page) => {
  await page.keyboard.press("F2");
  await button(page, "Randevu ver").click();
  const box = dialog(page);
  await client(page, box, "Ceren");
  await choose(page, box.getByRole("combobox", { name: /Hizmet/ }), "Lazer");
  await box.getByLabel(/^Gün/).fill(inDays(14));
  await box.getByLabel(/^Saat/).fill("11:00");
  await button(box, "Randevuyu kaydet").click();
  // The focus stands in the reason, what stands against it read under the field.
  const reason = field(box, /Yine de verme nedeni/);
  await expect(reason).toBeFocused();
  await expect(box.getByText(/erken/)).toBeInViewport();
  await button(box, "Yine de kaydet").click();
  await expect(reason).toBeFocused();
  await reason.fill("Tatile gidecek");
  await button(box, "Yine de kaydet").click();
  await closed(page);
});

/** Signs on the pad of the open page. */
const drawSignature = async (page: Page): Promise<void> => {
  const pad = page.locator("canvas").filter({ visible: true }).first();
  await pad.scrollIntoViewIfNeeded();
  const at = await pad.boundingBox();
  if (at === null) throw new Error("No signature pad.");
  await page.mouse.move(at.x + 40, at.y + 40);
  await page.mouse.down();
  await page.mouse.move(at.x + 160, at.y + 70, { steps: 8 });
  await page.mouse.move(at.x + 240, at.y + 30, { steps: 8 });
  await page.mouse.up();
};

scenario("S09: a visit waits for the form its service needs", async (page) => {
  await page.keyboard.press("F2");
  await button(page, "Randevu ver").click();
  const box = dialog(page);
  await client(page, box, "Fatma");
  await choose(
    page,
    box.getByRole("combobox", { name: /Hizmet/ }),
    "Cilt bakımı"
  );
  await box.getByLabel(/^Gün/).fill(inDays(6));
  await box.getByLabel(/^Saat/).fill("14:00");
  await button(box, "Randevuyu kaydet").click();
  await closed(page);
  await button(page, "Randevuyu aç").click();
  await button(page, "Geldi").click();
  await more(page, "Ödemeyi al");
  await expect(dialog(page)).toContainText(
    "İmzalanmamış form: Cilt bakımı bilgilendirmesi"
  );
  await button(dialog(page), "Vazgeç").click();
  await button(page, "Formu imzalat").click();
  await field(page, /^İmzalayan/).fill("Fatma Şahin");
  await drawSignature(page);
  await button(page, "İmzalandı olarak kaydet").click();
  await said(page, "İmzalandı");
  await button(page, "Ödemeyi al").click();
  await expect(dialog(page)).toContainText("Ödemeyi al");
});

scenario(
  "S11: a list of applications comes in once each and one becomes a package",
  async (page, app) => {
    const file = join(qaFolder("qa-leads-"), "basvurular.csv");
    const rows = [
      "Ad;Telefon;Geliş",
      ...Array.from(
        { length: 20 },
        (_, index) =>
          `Aday ${String(index + 1)};0532 555 02 ${String(index % 17).padStart(2, "0")};Instagram`
      ),
    ];
    writeFileSync(file, rows.join("\n"));
    await answerDialogs(app, { open: file, save: file });
    await settings(page, "İçe ve dışa aktarma");
    await button(page, "İçe aktarmayı başlat").click();
    await page.getByRole("radio", { name: "Başvurular" }).click();
    await button(page, "Dosya seç").click();
    await button(page, "İleri").click();
    await button(page, "İleri").click();
    await said(page, "Dosyada 3 hatalı satır var");
    await said(page, "3 satırda sorun var");
    await button(page, "İçe aktar").click();
    // Nothing is half written: the file is put right and taken again.
    await said(page, /hiçbir satır eklenmez/);
    writeFileSync(file, rows.slice(0, 18).join("\n"));
    const back = page.getByRole("button", { name: "Geri", exact: true }).last();
    await back.click();
    await back.click();
    await button(page, "Dosya seç").click();
    await button(page, "İleri").click();
    await button(page, "İleri").click();
    await button(page, "İçe aktar").click();
    await expect(button(page, "İçe aktar")).toHaveCount(0);
    await menu(page, "Takip");
    await tab(page, /^Başvurular/);
    await said(page, /19 başvuru|Başvurular\s*19/);
    await openRow(page, /Aday 12/);
    await button(page, "Ön görüşme yaz").click();
    const box = dialog(page);
    await choose(page, box.getByLabel(/Çekince/), "Fiyat");
    await button(box, "Kaydet").click();
    await closed(page);
    await button(page, "Paket sat").click();
    await page.getByRole("combobox", { name: /Hazır paket/ }).click();
    await page.getByRole("option", { name: /6 seans/ }).click();
    await unknown(page, /^Satan/);
    await button(page, "Sat ve ödemeyi al").click();
    // The contract is printed once it is known what was paid.
    await button(dialog(page), "Ödemeyi al").click();
    await said(page, "Hizmet paketi sözleşmesi");
    await button(dialog(page), "Kapat").click();
    await said(page, "Ödendi");
    await menu(page, "Raporlar");
    await button(page, /^Başvurudan pakete/).click();
    await said(page, "Aday 12");
    await expect(
      page
        .getByText(/Pakete dönen:\s*1/)
        .filter({ visible: true })
        .first()
    ).toBeVisible();
  }
);

scenario(
  "S19: a part is owed on top of an old debt, and collected from the oldest",
  async (page) => {
    await receiptOf(page, /Fatma Şahin/, "Lazer epilasyon");
    await button(page, "Ödemeyi al").click();
    const box = dialog(page);
    await box.getByRole("textbox", { name: "1. ödemenin tutarı" }).fill("700");
    await box.getByLabel(/Kalanın ödeme tarihi/).fill(inDays(10));
    await unknown(page, /^Kim yaptı/);
    await button(box, "Veresiye kapat").click();
    // 1.100 of before and the 500 left; the invoice owes nothing more.
    await said(page, "1.600,00 TL borç");
    await more(page, "Fatura kes");
    await said(page, "Fatura kesildi.");
    await menu(page, "Müşteriler");
    await openRow(page, /Fatma Şahin/);
    await said(page, "1.600,00 TL borç");
    await more(page, "Tahsil et");
    const collect = dialog(page);
    await collect.getByRole("textbox").first().fill("1100");
    await collect.getByRole("radio", { name: /Havale/ }).click();
    await button(collect, "Tahsil et").click();
    await said(page, "500,00 TL borçlu");
    await tab(page, /^Ziyaretler/);
    // The oldest is closed first: what is left is this day's.
    await expect(
      page
        .getByRole("table", { name: "Fişler" })
        .getByRole("row", { name: /F000004/ })
        .first()
    ).toContainText("0,00 TL");
    await expect(
      page
        .getByRole("table", { name: "Fişler" })
        .getByRole("row", { name: /F000009/ })
        .first()
    ).toContainText("500,00 TL");
  }
);

/** Until the e-document has a number its part of the invoice is closed. */
const openEDocument = (page: Page): Promise<void> =>
  page.getByText("e-Belge", { exact: true }).filter({ visible: true }).click();

scenario(
  "S20: an e-document names what is missing and where it is put right",
  async (page, app) => {
    await company(page);
    await menu(page, "Kasa");
    await tab(page, /^Faturalar/);
    await openRow(page, /Derya Öztürk/);
    await openEDocument(page);
    await button(page, "e-Arşiv portalına aktar").click();
    await button(dialog(page), "Numarayı yaz").click();
    await field(dialog(page), /no/).fill("GIB2026000000001");
    await button(dialog(page), "Kaydet").click();
    await closed(page);
    await said(page, "GIB2026000000001");
    // A taxpayer's, without a district.
    await menu(page, "Müşteriler");
    await openRow(page, /Selin Arslan.*0536/);
    const invoiceData = async (district: string): Promise<void> => {
      await more(page, "Fatura bilgileri");
      const box = dialog(page);
      const taxpayer = box.getByLabel("e-Fatura mükellefi");
      if (!(await taxpayer.isChecked())) await taxpayer.press("Space");
      await field(box, /Vergi (kimlik )?no|TC/).fill("1234567890");
      await field(box, /Vergi dairesi/).fill("Karşıyaka");
      await field(box, /Adres/).fill("Bostanlı Mah. 12");
      await field(box, /İlçe/).fill(district);
      await field(box, /^İl(?!çe)/).fill("İzmir");
      await button(box, "Kaydet").click();
      await closed(page);
    };
    await invoiceData("");
    await page.keyboard.press("F4");
    // Kasa is as it was left, on its invoices.
    await tab(page, /^Bekleyen/);
    await openRow(page, /Selin Arslan.*Açık/);
    await button(page, "Ödemeyi al").click();
    await unknown(page, /^Kim yaptı/);
    await button(dialog(page), "Ödemeyi al").click();
    await button(page, "Fatura kes").click();
    await said(page, "Fatura kesildi.");
    await said(page, new RegExp(`EFT${inDays(0).slice(0, 4)}`));
    await openEDocument(page);
    await said(page, "Müşteri bilgisi eksik ya da hatalı: ilçe ve il.");
    await menu(page, "Müşteriler");
    await openRow(page, /Selin Arslan.*0536/);
    await invoiceData("Karşıyaka");
    await menu(page, "Kasa");
    await tab(page, /^Faturalar/);
    await openRow(page, /Selin Arslan/);
    const file = join(qaFolder("qa-invoice-"), "fatura.xml");
    await answerDialogs(app, { open: file, save: file });
    await button(page, "e-Fatura XML olarak kaydet").click();
    await expect.poll(() => existsSync(file)).toBe(true);
    expect(readFileSync(file, "utf8")).toContain("Karşıyaka");
  }
);

/** Every answer of the program comes half a second late from now on. */
const slowDown = (app: ElectronApplication): Promise<number> =>
  app.evaluate(({ ipcMain }) => {
    type Handler = (...args: unknown[]) => unknown;
    const { _invokeHandlers: handlers } = ipcMain as unknown as {
      _invokeHandlers: Map<string, Handler>;
    };
    for (const [channel, handler] of [...handlers])
      handlers.set(channel, async (...args) => {
        await new Promise((go) => setTimeout(go, 500));
        return handler(...args);
      });
    return handlers.size;
  });
/** Goes to the call list right after the last press and is still there once `done` is said. */
const goesOn = async (page: Page, done: string | RegExp): Promise<void> => {
  await menu(page, "Takip");
  await expect(
    page.getByText(done).filter({ visible: true }).first()
  ).toHaveCount(0);
  await said(page, done);
  // What would take the person back comes with the answer.
  await page.waitForTimeout(700);
  await expect(
    page.getByRole("heading", { name: "Takip", exact: true }).first()
  ).toBeVisible();
};

scenario(
  "who leaves before a package's sale has answered is not taken to it",
  async (page, app) => {
    await menu(page, "Paketler");
    await button(page, "Paket sat").click();
    await client(page, page, "Fatma");
    await page.getByRole("combobox", { name: /Hazır paket/ }).click();
    await page.getByRole("option", { name: /6 seans/ }).click();
    await unknown(page, /^Satan/);
    expect(await slowDown(app)).toBeGreaterThan(0);
    await button(page, "Sat ve ödemeyi al").click();
    await goesOn(page, /satıldı\.$/);
  }
);

scenario(
  "who leaves before a signature has answered is not taken back to the client",
  async (page, app) => {
    await menu(page, "Müşteriler");
    await openRow(page, /Fatma Şahin/);
    await tab(page, /^Formlar/);
    await button(page, "Form imzalat").click();
    await dialog(page).getByRole("combobox", { name: /Form/ }).first().click();
    await page.getByRole("option", { name: /Fotoğraf izni/ }).click();
    await button(dialog(page), "Formu aç").click();
    await field(page, /^İmzalayan/).fill("Fatma Şahin");
    await drawSignature(page);
    await slowDown(app);
    await button(page, "İmzalandı olarak kaydet").click();
    await goesOn(page, /kaydedildi\.$/);
  }
);

scenario(
  "a double click moves a visit on once, and the step says that it is under way",
  async (page, app) => {
    await menu(page, "Takvim");
    await button(page, /Derya Öztürk/).click();
    await button(page, "Geldi").dblclick({ delay: 40 });
    await page.waitForTimeout(500);
    await expect(button(page, "Ödemeyi al")).toBeEnabled();
    await button(page, "Randevuyu aç").click();
    await slowDown(app);
    await button(page, "Ödemeyi al").dblclick({ delay: 40 });
    await expect(button(page, "Ödemeyi al")).toBeDisabled();
    // One receipt, waiting to be paid.
    await expect(dialog(page)).toContainText("Ödemeyi al");
    await page.waitForTimeout(700);
    await expect(dialog(page)).toContainText("Ödemeyi al");
  }
);
