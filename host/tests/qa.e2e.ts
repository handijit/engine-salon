// The design standard's acceptance gates (TASARIM section 12) on the built host, with
// @handijitcom/qa: every screen, tab and dialog in both themes and the size set. The report goes
// to host/qa-report. The engine adds its screens, dialogs and tasks (program-docs ux/) here.
import { join } from "node:path";

import {
  assertQaPassed,
  DEFAULT_ALLOW,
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

/** Opens the page of a visit of today from the calendar. */
const visit =
  (name: RegExp) =>
  async (qaPage: QaPage): Promise<void> => {
    const page = asPage(qaPage);
    await menu(page, "Takvim");
    await page.getByRole("button", { name }).first().click();
    await click(page, "Randevuyu aç");
  };

/** The small lists and the rules beside a page's records: its menu item, its tab, its dialogs. */
const PANELS: readonly (readonly [string, string, ...string[]])[] = [
  ["Takvim", "İptal ve erteleme nedenleri", "İptal nedeni ekle"],
  ["Takvim", "Kurallar", "Kapalı gün ekle"],
  ["Müşteriler", "Kartlar", "Kart ekle"],
  ["Müşteriler", "Formlar", "Form ekle"],
  ["Müşteriler", "Uyarı türleri", "Uyarı türü ekle"],
  ["Müşteriler", "Geliş kanalları", "Geliş kanalı ekle"],
  ["Müşteriler", "Fotoğraf açıları", "Fotoğraf açısı ekle"],
  ["Müşteriler", "Kurallar"],
  ["Takip", "Çekinceler", "Çekince ekle"],
  ["Takip", "Kaybetme nedenleri", "Kaybetme nedeni ekle"],
  ["Takip", "Kurallar"],
  ["Paketler", "Şablonlar", "Paket şablonu ekle"],
  ["Paketler", "Organizasyon türleri", "Organizasyon türü ekle"],
  ["Paketler", "Kurallar"],
  ["Personel", "Görevler", "Görev ekle"],
  ["Personel", "Yetkinlikler", "Yetkinlik ekle"],
  ["Personel", "Kurallar", "Prim kuralı ekle"],
  ["Hizmetler", "Hizmet setleri", "Hizmet seti ekle"],
  ["Hizmetler", "Bölgeler", "Bölge ekle"],
  ["Hizmetler", "Hizmet grupları", "Hizmet grubu ekle"],
  ["Hizmetler", "Kurallar", "Aralık kuralı ekle"],
  ["Yer ve cihazlar", "Yer ve cihazlar", "Yer ya da cihaz ekle"],
  ["Yer ve cihazlar", "Cilt tipleri", "Cilt tipi ekle"],
];
/** Ayarlar's closed list. */
const SETTINGS = [
  "Firma",
  "Mesaj metinleri",
  "İçe ve dışa aktarma",
  "Yedekleme",
  "Örnek veri",
  "Lisans",
] as const;

/** Every screen of the engine; the read-only turn opens no dialog, its ways in are greyed. */
const routes = ({ hasDialogs }: { readonly hasDialogs: boolean }) =>
  [
    {
      name: "Bugün",
      open: { menu: "Bugün" },
      dialogs: [dialog("Randevu ver")],
    },
    {
      name: "Takvim",
      open: { menu: "Takvim" },
      dialogs: [
        dialog("Kapıdan gelen"),
        dialog("Hatırlatılacaklar"),
        {
          name: "Randevuya bakış",
          open: (page: QaPage) =>
            asPage(page)
              .getByRole("button", { name: /Derya Öztürk/ })
              .first()
              .click(),
        },
      ],
    },
    {
      name: "Randevu",
      open: visit(/Derya Öztürk/),
      dialogs: [
        more("Günü ve hizmeti değiştir"),
        more("Teyit edildi"),
        more("Mesaj yaz"),
        more("Kapora al"),
        more("Not yaz"),
        more("Ertele"),
        more("İptal et"),
      ],
    },
    { name: "Gelen randevu", open: visit(/Ayşe Yılmaz/) },
    {
      name: "Süren randevu",
      open: visit(/Ceren Aktaş/),
      dialogs: [dialog("Yaz")],
    },
    {
      name: "Kasa",
      open: { menu: "Kasa" },
      tabs: ["Bekleyen fişler", "Bugünkü fişler", "Faturalar"],
      dialogs: [dialog("Yeni fiş")],
    },
    {
      name: "Açık fiş",
      open: opening("Kasa", /Selin Arslan.*Açık/),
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
      tabs: [
        "Özet",
        "Ziyaretler",
        "Kartlar",
        "Fotoğraflar",
        "Formlar",
        "Paketler",
        "Hesap",
      ],
      dialogs: [
        dialog("Randevu ver"),
        more("Tahsil et"),
        more("Yeni fiş"),
        more("Takip ekle"),
        more("Ürün öner"),
        more("Fatura bilgileri"),
        more("Düzenle"),
        more("Uyarı ekle"),
        more("Kapora al"),
        more("Aynı kişiyi birleştir"),
      ],
    },
    {
      name: "Uyarılı müşteri",
      open: opening("Müşteriler", /Ayşe Yılmaz/),
      tabs: ["Özet", "Kartlar"],
    },
    {
      name: "Takip",
      open: { menu: "Takip" },
      tabs: ["Aranacaklar", "Sonra aranacaklar", "Sonuçlananlar", "Başvurular"],
      dialogs: [dialog("Takip ekle")],
    },
    {
      name: "Takip satırı",
      open: { menu: "Takip" },
      dialogs: [
        dialog("Sonuç yaz"),
        dialog("Mesaj yaz"),
        dialog("Ertele"),
        dialog("Randevu ver"),
      ],
    },
    {
      name: "Başvuru",
      open: opening("Takip", /Merve Kılıç/, /^Başvurular/),
      dialogs: [more("Ön görüşme yaz"), more("Düzenle"), more("Kaybedildi")],
    },
    {
      name: "Paketler",
      open: { menu: "Paketler" },
      tabs: [
        "Paketler",
        "Organizasyonlar",
        "Taksitler",
        "Dondurulanlar",
        "Bitenler",
      ],
      dialogs: [
        dialog(
          "Önceden satılmış paket ekle",
          "Diğer işlemler",
          "Önceden satılmış paket ekle"
        ),
      ],
    },
    {
      name: "Paket",
      open: opening("Paketler", /Derya Öztürk/),
      dialogs: [
        dialog("Taksit al"),
        more("Dondur"),
        more("Süreyi uzat"),
        more("Paketi iade et"),
      ],
    },
    {
      name: "Paket sat",
      open: async (page: QaPage) => {
        await menu(asPage(page), "Paketler");
        await click(asPage(page), "Paket sat");
      },
    },
    {
      name: "Organizasyon dosyası",
      open: opening("Paketler", /Selin Arslan/, /^Organizasyon/),
      dialogs: [
        dialog("Kapora al"),
        more("Günü düzenle"),
        more("Kişileri düzenle"),
        more("Dosyayı iptal et"),
      ],
    },
    {
      name: "Ürün ve stok",
      open: { menu: "Ürün ve stok" },
      tabs: [
        "Ürünler",
        "Kabin sarfı",
        "Sipariş edilecekler",
        "Mal kabul",
        "Sayım",
      ],
      dialogs: [dialog("Yeni ürün")],
    },
    {
      name: "Ürün",
      open: opening("Ürün ve stok", /Onarıcı şampuan/, /^Ürünler/),
    },
    {
      name: "Mal kabul",
      open: opening("Ürün ve stok", /İlk alım/, /^Mal kabul/),
    },
    {
      name: "Mal kabul yap",
      open: async (page: QaPage) => {
        await menu(asPage(page), "Ürün ve stok");
        await tab(asPage(page), /^Mal kabul/);
        await click(asPage(page), "Mal kabul yap");
      },
    },
    {
      name: "Personel",
      open: { menu: "Personel" },
      tabs: ["Çalışanlar", "Ayrılanlar"],
      dialogs: [dialog("Yeni çalışan")],
    },
    {
      name: "Çalışan",
      open: opening("Personel", /Elif Demir/, /^Çalışanlar/),
      tabs: ["Hesap", "Prim", "Bilgiler"],
      dialogs: [
        dialog("Ödeme yap"),
        more("Masraf ekle"),
        more("Düzeltme yaz"),
        more("İzin yaz"),
        more("İşten ayrıldı"),
      ],
    },
    {
      name: "Koltuk kiracısı",
      open: opening("Personel", /Serkan Usta/, /^Çalışanlar/),
      dialogs: [dialog("Kirayı tahsil et")],
    },
    {
      name: "Ayın primi",
      open: async (page: QaPage) => {
        await menu(asPage(page), "Personel");
        await click(asPage(page), "Diğer işlemler");
        await asPage(page)
          .getByRole("menuitem", { name: "Prim dönemleri" })
          .click();
        if (hasDialogs) await click(asPage(page), "Ayın primini hesapla");
      },
    },
    {
      name: "Prim dönemleri",
      open: async (page: QaPage) => {
        await menu(asPage(page), "Personel");
        await click(asPage(page), "Diğer işlemler");
        await asPage(page)
          .getByRole("menuitem", { name: "Prim dönemleri" })
          .click();
      },
    },
    {
      name: "Hizmetler",
      open: { menu: "Hizmetler" },
      dialogs: [
        dialog("Yeni hizmet"),
        dialog("Adımlar ve malzeme"),
        dialog("Bilgilendirme"),
      ],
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
    ...PANELS.map(([item, name, ...dialogs]) => ({
      name: `${item}: ${name}`,
      open: async (page: QaPage) => {
        await menu(asPage(page), item);
        await tab(asPage(page), new RegExp(`^${name}`));
      },
      dialogs: dialogs.map((each) => dialog(each)),
    })),
    ...SETTINGS.map(section),
  ].map((route) => (hasDialogs ? route : { ...route, dialogs: [] }));

/** Where a tile of Bugün lands: the list its number counts. */
const TARGETS = {
  "Salonda 2 Listeyi gör →": "Takvim",
  "Bugün gelecek 2 Listeyi gör →": "Takvim",
  "Kasada bekleyen 2 Listeyi gör →": "Kasa",
  "Vadesi geçen borçlu 2 Listeyi gör →": "Müşteriler",
};

/**
 * "Kart" is a way to pay beside the word it stands with, as it is alone (qa's own exception); and
 * what is written after a service is called a card in this trade (ux/salon.md section 5).
 */
const allow = [
  ...DEFAULT_ALLOW,
  /· Kart$/u,
  "Kart (TL)",
  "Kartlar",
  "Kart ekle",
  "Renk kartı",
];

/** `QA_QUICK=1`: one size and theme, while the screens are being written. */
const quick =
  process.env["QA_QUICK"] === undefined
    ? {}
    : {
        viewports: [{ width: 1280, height: 800 }],
        themes: ["light" as const],
      };

test("QA gates", async () => {
  test.setTimeout(30 * 60_000);
  const { app, page } = await launchHost();
  page.setDefaultTimeout(15_000);
  await passFirstStart(page, { company: "Demir Ticaret", isSample: true });
  const qa = defineQa({
    app: { name: PROGRAM.name, surface: "desktop", ...electronHooks(app) },
    allow,
    routes: routes({ hasDialogs: true }),
    ...quick,
  });
  const report = await runQa(page, qa, {
    out: join(import.meta.dirname, "../qa-report"),
    checks: ["tour"],
  });
  await app.close();
  assertQaPassed(report);
});

// Every button of every screen, a few screens at a time: pressing them changes the data, so each
// group starts on a sample of its own. What a button does depends on neither theme nor size.
const GROUP = 5;
const ALL = routes({ hasDialogs: true });
for (let from = 0; from < ALL.length; from += GROUP) {
  const group = ALL.slice(from, from + GROUP);
  test(`QA buttons: ${group.map(({ name }) => name).join(", ")}`, async () => {
    test.setTimeout(30 * 60_000);
    const { app, page } = await launchHost();
    await passFirstStart(page, { company: "Demir Ticaret", isSample: true });
    const qa = defineQa({
      app: { name: PROGRAM.name, surface: "desktop", ...electronHooks(app) },
      allow,
      routes: group,
      targets: TARGETS,
      viewports: [{ width: 1280, height: 800 }],
      themes: ["light"],
    });
    const report = await runQa(page, qa, {
      out: join(import.meta.dirname, `../qa-report/buttons-${from / GROUP}`),
      checks: ["buttons"],
    });
    await app.close();
    assertQaPassed(report);
  });
}

test("QA guided tours", async () => {
  test.setTimeout(10 * 60_000);
  const { app, page } = await launchHost();
  await passFirstStart(page, { company: "Demir Ticaret", isSample: true });
  const qa = defineQa({
    app: { name: PROGRAM.name, surface: "desktop", ...electronHooks(app) },
    allow,
    routes: [{ name: "Bugün", open: (each) => menu(asPage(each), "Bugün") }],
    viewports: [{ width: 1280, height: 800 }],
    themes: ["light"],
    // Every tour Yardım lists, run to its end: a step whose target is not found is a finding.
    tours: {
      open: (each) =>
        asPage(each).getByText("Yardım", { exact: true }).first().click(),
    },
  });
  const report = await runQa(page, qa, {
    out: join(import.meta.dirname, "../qa-report/tours"),
    checks: ["tours"],
  });
  await app.close();
  assertQaPassed(report);
});

test("QA gates of the read-only program", async () => {
  test.setTimeout(30 * 60_000);
  const { app, page } = await launchReadOnlyHost("Demir Ticaret");
  const qa = defineQa({
    app: { name: PROGRAM.name, surface: "desktop", ...electronHooks(app) },
    allow,
    routes: routes({ hasDialogs: false }),
  });
  const report = await runQa(page, qa, {
    out: join(import.meta.dirname, "../qa-report/read-only"),
    // Its buttons are the shell test's: which are greyed, which stay open.
    checks: ["tour"],
  });
  await app.close();
  assertQaPassed(report);
});
