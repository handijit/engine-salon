// The design standard's acceptance gates (TASARIM section 12) on the built host, with
// @handijitcom/qa: every screen, tab and dialog in both themes and the size set. The report goes
// to host/qa-report. The engine adds its screens, dialogs and tasks (program-docs ux/) here.
import { join } from "node:path";

import {
  assertQaPassed,
  defineQa,
  electronHooks,
  runQa,
} from "@handijitcom/qa";
import type { QaPage } from "@handijitcom/qa";
import { test } from "@playwright/test";
import type { Page } from "@playwright/test";

import { PROGRAM } from "../program";
import { menu, openRow, settings } from "./drive";
import { launchHost, launchReadOnlyHost, passFirstStart } from "./launch";

/** qa hands its structural page; the program's page is Playwright's. */
const asPage = (page: QaPage): Page => page as unknown as Page;

const section = (name: string) => ({
  name: `Ayarlar: ${name}`,
  open: (page: QaPage) => settings(asPage(page), name),
});

const click = (page: Page, name: string | RegExp) =>
  page
    .getByRole("button", { name, exact: typeof name === "string" })
    .first()
    .click();
const tab = (page: Page, name: RegExp) =>
  page.getByRole("tab", { name }).click();
/** Opens the page of the row with `text` in the list of a menu item, on its tab if named. */
const opening =
  (item: string, text: RegExp, listTab?: RegExp) =>
  async (qaPage: QaPage): Promise<void> => {
    const page = asPage(qaPage);
    await menu(page, item);
    if (listTab !== undefined) await tab(page, listTab);
    await openRow(page, text);
  };
const dialog = (name: string, ...steps: readonly string[]) => ({
  name,
  open: async (qaPage: QaPage): Promise<void> => {
    const page = asPage(qaPage);
    const [first = name, item] = steps;
    await click(page, first);
    if (item !== undefined)
      await page.getByRole("menuitem", { name: item, exact: true }).click();
  },
});
/** A dialog under the record's "Diğer işlemler". */
const more = (name: string) => dialog(name, "Diğer işlemler", name);

/** Every screen of the engine; the read-only turn opens no dialog, its ways in are greyed. */
const routes = ({ hasDialogs }: { readonly hasDialogs: boolean }) =>
  [
    { name: "Bugün", open: { menu: "Bugün" } },
    {
      name: "Kasa",
      open: { menu: "Kasa" },
      tabs: ["Bekleyen fişler", "Bugünkü fişler", "Faturalar"],
      dialogs: [dialog("Yeni fiş")],
    },
    {
      name: "Açık fiş",
      open: opening("Kasa", /Selin Arslan/),
      dialogs: [
        dialog("Ödemeyi al"),
        more("Fişe indirim"),
        {
          name: "Satır",
          open: (page: QaPage) => openRow(asPage(page), /Manikür/),
        },
      ],
    },
    {
      name: "Ödenmiş fiş",
      open: opening("Kasa", /Derya Öztürk/, /^Bugünkü/),
      dialogs: [
        more("Fişi iade et"),
        {
          name: "Ödeme",
          open: (page: QaPage) => openRow(asPage(page), /Ödeme · Kart/),
        },
      ],
    },
    { name: "Fatura", open: opening("Kasa", /Derya Öztürk/, /^Faturalar/) },
    {
      name: "Gün sonu",
      open: async (page: QaPage) => {
        await menu(asPage(page), "Kasa");
        await tab(asPage(page), /^Gün sonu/);
      },
    },
    {
      name: "Geçmiş gün sonları",
      open: async (page: QaPage) => {
        await menu(asPage(page), "Kasa");
        await click(asPage(page), "Diğer işlemler");
        await asPage(page)
          .getByRole("menuitem", { name: "Geçmiş gün sonları" })
          .click();
      },
    },
    {
      name: "Müşteriler",
      open: { menu: "Müşteriler" },
      tabs: ["Müşteriler", "Borçlular"],
      dialogs: [dialog("Yeni müşteri")],
    },
    {
      name: "Borçlu müşteri",
      open: opening("Müşteriler", /Fatma Şahin/),
      tabs: ["Özet", "Ziyaretler", "Hesap"],
      dialogs: [
        dialog("Tahsil et"),
        more("Düzenle"),
        more("Uyarı ekle"),
        more("Kapora al"),
        more("Aynı kişiyi birleştir"),
      ],
    },
    { name: "Uyarılı müşteri", open: opening("Müşteriler", /Ayşe Yılmaz/) },
    {
      name: "Ürün ve stok",
      open: { menu: "Ürün ve stok" },
      tabs: ["Satılanlar", "Salonda kullanılanlar", "Tümü"],
      dialogs: [dialog("Yeni ürün")],
    },
    {
      name: "Personel",
      open: { menu: "Personel" },
      tabs: ["Çalışanlar", "Ayrılanlar"],
      dialogs: [dialog("Yeni çalışan")],
    },
    {
      name: "Çalışan",
      open: opening("Personel", /Elif Demir/),
      dialogs: [more("İşten ayrıldı")],
    },
    { name: "Raporlar", open: { menu: "Raporlar" } },
    ...[
      "Gün sonu kasa özeti",
      "Satış",
      "Bahşiş",
      "Borçlular ve yaşlandırma",
      "Cihaz sayacı",
    ].map((name) => ({
      name: `Rapor: ${name}`,
      open: async (page: QaPage) => {
        await menu(asPage(page), "Raporlar");
        await click(asPage(page), new RegExp(`^${name}`));
      },
    })),
    ...[
      ["Firma"],
      ["Yer ve cihazlar", "Yer ya da cihaz ekle"],
      ["Hizmetler", "Hizmet ekle", "Adımlar ve malzeme"],
      ["Hizmet setleri", "Hizmet seti ekle"],
      ["Bölgeler", "Bölge ekle"],
      ["Aralık kuralları", "Aralık kuralı ekle"],
      ["Paket şablonları", "Paket şablonu ekle"],
      ["Yetkinlikler", "Yetkinlik ekle"],
      ["Listeler", "Hizmet grubu ekle"],
      ["Kasa"],
      ["Mesaj metinleri"],
      ["İçe ve dışa aktarma"],
      ["Örnek veri"],
      ["Yedekleme"],
      ["Lisans"],
    ].map(([name = "", ...dialogs]) => ({
      ...section(name),
      dialogs: dialogs.map((each) => dialog(each)),
    })),
  ].map((route) => (hasDialogs ? route : { ...route, dialogs: [] }));

test("QA gates", async () => {
  test.setTimeout(60 * 60_000);
  const { app, page } = await launchHost();
  await passFirstStart(page, { company: "Demir Ticaret", isSample: true });
  const qa = defineQa({
    app: { name: PROGRAM.name, surface: "desktop", ...electronHooks(app) },
    routes: routes({ hasDialogs: true }),
  });
  const report = await runQa(page, qa, {
    out: join(import.meta.dirname, "../qa-report"),
  });
  await app.close();
  assertQaPassed(report);
});

test("QA gates of the read-only program", async () => {
  test.setTimeout(30 * 60_000);
  const { app, page } = await launchReadOnlyHost("Demir Ticaret");
  const qa = defineQa({
    app: { name: PROGRAM.name, surface: "desktop", ...electronHooks(app) },
    routes: routes({ hasDialogs: false }),
  });
  const report = await runQa(page, qa, {
    out: join(import.meta.dirname, "../qa-report/read-only"),
  });
  await app.close();
  assertQaPassed(report);
});
