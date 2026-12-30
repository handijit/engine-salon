// The parts every program shares, driven in the built host as a user does.
import { readdirSync } from "node:fs";

import { expect } from "@playwright/test";

import { choose, menu, openRow, settings } from "./drive";
import { launchHost, launchReadOnlyHost, passFirstStart, test } from "./launch";

test("the shared parts work in the built host", async () => {
  const { app, page } = await launchHost();
  await passFirstStart(page, { company: "Demir Ticaret", isSample: false });

  await test.step("the company typed at the first start is in Ayarlar and is changed there", async () => {
    await settings(page, "Firma");
    await expect(page.getByRole("textbox", { name: /Firma adı/ })).toHaveValue(
      "Demir Ticaret"
    );
    await page
      .getByRole("textbox", { name: "İl", exact: true })
      .fill("Kocaeli");
    await page.getByRole("button", { name: "Kaydet" }).first().click();
    await expect(
      page.getByText("Firma bilgileri kaydedildi.").filter({ visible: true })
    ).toBeVisible();
  });

  await test.step("every menu item opens", async () => {
    await menu(page, "Raporlar");
    await expect(
      page.getByRole("heading", { name: "Raporlar" }).first()
    ).toBeVisible();
    await menu(page, "Bugün");
    await expect(
      page.getByRole("heading", { name: "Bugün" }).first()
    ).toBeVisible();
  });

  await test.step("the keys open what they are for, from any page", async () => {
    const at = (name: string) =>
      expect(page.getByRole("heading", { name }).first()).toBeVisible();
    await page.keyboard.press("F2");
    await at("Takvim");
    await page.keyboard.press("F4");
    await at("Kasa");
    await page.keyboard.press("F9");
    await expect(
      page.getByRole("textbox", { name: /Sayılan tutar/ })
    ).toBeVisible();
    await page.keyboard.press("F3");
    await expect(
      page.getByRole("dialog", { name: "Kapıdan gelen" })
    ).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(page.getByRole("dialog")).toHaveCount(0);
    await page.keyboard.press("ControlOrMeta+n");
    await expect(page.getByRole("dialog")).toBeVisible();
    await page.keyboard.press("Escape");
  });
  await app.close();
});

// A day's work is in a backup however the program is closed.
test("closing the program takes a backup", async () => {
  const { app, page, folder } = await launchHost();
  await passFirstStart(page, { company: "Demir Ticaret", isSample: false });
  const backups = (): string[] =>
    readdirSync(folder, { recursive: true, encoding: "utf8" }).filter((name) =>
      /backups[\\/][^\\/]+\.zip$/.test(name)
    );
  const before = backups().length;
  await app.close();
  expect(backups().length).toBeGreaterThan(before);
});

// ORTAK section 11: without a valid license every write is greyed and says why; reading, printing,
// exports and backups stay open. The engine adds its own writes here: a write without `isWrite`
// on a page's action, or a dialog that is not `WriteFormDialog`, stays open and fails.
test("the program is read-only while its license is not valid", async () => {
  const { app, page } = await launchReadOnlyHost("Demir Ticaret");
  await settings(page, "Firma");
  const save = page.getByRole("button", { name: "Kaydet" }).first();
  await expect(save).toBeDisabled();
  await save.locator('xpath=ancestor::*[@tabindex="0"][1]').focus();
  await expect(page.getByRole("tooltip")).toBeVisible();
  await settings(page, "Yedekleme");
  await expect(
    page.getByRole("button", { name: "Şimdi yedek al" })
  ).toBeEnabled();
  // The till, a client and the staff: every way to write is greyed, the paper is not.
  // By its words: a greyed button may draw its reason beside them, which joins its name.
  const greyed = (name: string) =>
    expect(
      page.getByRole("button").filter({ hasText: name }).first()
    ).toBeDisabled();
  await menu(page, "Kasa");
  await greyed("Yeni fiş");
  await openRow(page, /Selin Arslan/);
  await greyed("Ödemeyi al");
  await greyed("Çıkar");
  await expect(
    page.getByRole("combobox", { name: "Hizmet ya da ürün ekle" })
  ).toBeDisabled();
  // Counting the till opens its day: the closed days are shown instead.
  await menu(page, "Kasa");
  await page
    .getByRole("button", { name: "Gün sonu", exact: true })
    .first()
    .click();
  await greyed("Gün sonu yap");
  await menu(page, "Müşteriler");
  await greyed("Yeni müşteri");
  await openRow(page, /Fatma Şahin/);
  await greyed("Randevu ver");
  await page.getByRole("button", { name: "Diğer işlemler" }).click();
  for (const name of [
    "Tahsil et",
    "Düzenle",
    "Kapora al",
    "Aynı kişiyi birleştir",
  ])
    await expect(
      page.getByRole("menuitem").filter({ hasText: name })
    ).toBeDisabled();
  await page.keyboard.press("Escape");
  await page.getByRole("tab", { name: "Hesap" }).click();
  // A due day is written in its cell, which stays closed.
  await expect(
    page.locator('[data-ui-cell-stop="open"]').filter({ visible: true })
  ).toHaveCount(0);
  await expect(
    page.getByRole("button", { name: "Hesap dökümünü yazdır" })
  ).toBeEnabled();
  await menu(page, "Ürün ve stok");
  await greyed("Yeni ürün");
  await menu(page, "Personel");
  await greyed("Yeni çalışan");
  await menu(page, "Hizmetler");
  await greyed("Yeni hizmet");
  await page.getByRole("tab", { name: "Bölgeler" }).click();
  await greyed("Yeni bölge");
  await app.close();
});

test("the salon makes a card of its own, with what is asked on it", async () => {
  const { app, page } = await launchHost();
  await passFirstStart(page, { company: "Demir Ticaret", isSample: true });
  await menu(page, "Müşteriler");
  await page.getByRole("tab", { name: "Kartlar" }).click();
  await page.getByRole("button", { name: "Yeni kart" }).click();
  const box = page.getByRole("dialog").last();
  await box.getByRole("textbox", { name: /^Ad/ }).first().fill("Saç analizi");
  await box.getByRole("button", { name: "Satır ekle" }).first().click();
  await box.getByRole("textbox", { name: "1. satır, Alan" }).fill("Saç tipi");
  await box.getByRole("combobox", { name: /Tür/ }).last().click();
  await page.getByRole("option", { name: "Yazı", exact: true }).click();
  await box.getByRole("button", { name: "Kaydet" }).click();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(page.getByRole("cell", { name: "Saç analizi" })).toBeVisible();
  await app.close();
});

test("what is typed on a page is there when it is seen again", async () => {
  const { app, page } = await launchHost();
  await passFirstStart(page, { company: "Demir Ticaret", isSample: true });
  await menu(page, "Ürün ve stok");
  await page.getByRole("tab", { name: /^Sayım/ }).click();
  const counted = page.getByRole("row").nth(1);
  // The barcode is written in its cell too: what is counted is the row's last one.
  await counted.locator('[data-ui-cell-stop="open"]').last().click();
  await counted.getByRole("textbox").fill("7");
  await page.keyboard.press("Enter");
  await menu(page, "Kasa");
  // The page stays as it was behind the other: nothing is asked, nothing is lost.
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await menu(page, "Ürün ve stok");
  await expect(
    counted.locator('[data-ui-cell-stop="open"]').last()
  ).toContainText("7");
  await page.getByRole("button", { name: "Sayımı kaydet" }).click();
  await page
    .getByRole("dialog")
    .getByRole("button", { name: /kaydet/i })
    .click();
  await expect(page.getByRole("dialog")).toHaveCount(0);

  await page.getByRole("tab", { name: /^Mal kabul/ }).click();
  await page.getByRole("button", { name: "Mal kabul yap" }).click();
  await choose(page, page.getByRole("combobox", { name: /ekle/ }), "şampuan");
  await menu(page, "Kasa");
  // The page stays as it was behind the other: nothing is asked, nothing is lost.
  await expect(page.getByRole("dialog")).toHaveCount(0);
  // It waits in a tab of its own.
  await page
    .locator(".hd-tab-strip__tab")
    .filter({ hasText: "Mal kabul yap" })
    .click();
  // Once written, its page opens and nothing is asked.
  await page.getByRole("button", { name: "Stoğa al" }).click();
  await expect(
    page.getByText("Stoğa girdi", { exact: true }).filter({ visible: true })
  ).toBeVisible();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await app.close();
});
