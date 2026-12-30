// The design standard's acceptance gates (TASARIM section 12) on the built host, with
// @handijitcom/qa: every screen, tab and dialog in both themes and the size set. The report goes
// to host/qa-report. The engine adds its screens, dialogs and tasks (program-docs ux/) here.
import { join } from "node:path";

import {
  assertQaPassed,
  DEFAULT_ALLOW,
  defineQa,
  electronHooks,
  engineOf,
  keepScreenList,
  runQa,
} from "@handijitcom/qa";
import type { QaPage } from "@handijitcom/qa";
import type { Page } from "@playwright/test";

import { PROGRAM } from "../program";
import { pressedOf } from "./buttons";
import {
  choose,
  menu as press,
  more as inMenu,
  openNamed,
  openRow,
  settings,
} from "./drive";
import { launchHost, launchReadOnlyHost, passFirstStart, test } from "./launch";

const ROOT = join(import.meta.dirname, "../..");
const REPORTS_FOLDER = join(import.meta.dirname, "../qa-report");
const ENGINE = engineOf(ROOT);

/** qa hands its structural page; the program's page is Playwright's. */
const asPage = (page: QaPage): Page => page as unknown as Page;

const section = (name: string) => ({
  name: `Ayarlar: ${name}`,
  open: (page: QaPage) => settings(asPage(page), name),
});

/** A button by its name, the names of the open tabs left out. */
const click = (page: Page, name: string | RegExp) =>
  page
    .locator(":not(.hd-tab-strip *)")
    .and(page.getByRole("button", { name, exact: typeof name === "string" }))
    .first()
    .click();
const tab = (page: Page, name: RegExp) =>
  page.getByRole("tab", { name }).click();
/** A menu item on its first tab: a page left open behind comes back on the tab it was left on. */
const menu = async (page: Page, item: string): Promise<void> => {
  await press(page, item);
  const first = page
    .locator(".hd-app-shell__content")
    .filter({ visible: true })
    .getByRole("tablist")
    .first()
    .getByRole("tab")
    .first();
  if ((await first.count()) > 0) await first.click();
};
const at = (item: string) => (page: QaPage) => menu(asPage(page), item);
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
    await click(page, name);
    await click(page, "Randevuyu aç");
  };

/** Teyit edildi: asked of a visit that waits; one an earlier press has moved on is taken back. */
const confirming = async (qaPage: QaPage): Promise<void> => {
  const page = asPage(qaPage);
  const item = (name: string) =>
    page.getByRole("menuitem", { name, exact: true });
  await click(page, "Diğer işlemler");
  await item("Not yaz").waitFor();
  if ((await item("Teyit edildi").count()) === 0) {
    await item("Durumu geri al").click();
    await click(page, "Diğer işlemler");
  }
  await item("Teyit edildi").click();
};

/** An open receipt of Selin's; once an earlier press has taken its money, a new one. */
const openReceipt = async (qaPage: QaPage): Promise<void> => {
  const page = asPage(qaPage);
  await menu(page, "Kasa");
  const row = page.getByRole("row", { name: /Selin Arslan.*Açık/ }).first();
  const isThere = await row.waitFor({ timeout: 5_000 }).then(
    () => true,
    () => false
  );
  if (isThere) return openRow(page, /Selin Arslan.*Açık/);
  await menu(page, "Müşteriler");
  await openRow(page, /Selin Arslan/);
  await inMenu(page, "Yeni fiş");
  await choose(
    page,
    page.getByRole("combobox", { name: "Hizmet ya da ürün ekle" }),
    "Manikür"
  );
};

/** The next instalment; while the package's own step is another, under its other actions. */
const openInstalment = async (qaPage: QaPage): Promise<void> => {
  const page = asPage(qaPage);
  const press = page.getByRole("button", { name: /taksiti? al$/iu });
  if ((await press.count()) > 0) await press.first().click();
  else await inMenu(page, "Taksit al");
};

/** The small lists and the rules beside a page's records: its menu item, its tab, its dialogs. */
const PANELS: readonly (readonly [string, string, ...string[]])[] = [
  ["Takvim", "İptal ve erteleme nedenleri", "Yeni iptal nedeni"],
  ["Takvim", "Kurallar", "Yeni kapalı gün"],
  ["Müşteriler", "Kartlar", "Yeni kart"],
  ["Müşteriler", "Formlar", "Yeni form"],
  ["Müşteriler", "Uyarı türleri", "Yeni uyarı türü"],
  ["Müşteriler", "Geliş kanalları", "Yeni geliş kanalı"],
  ["Müşteriler", "Fotoğraf açıları", "Yeni fotoğraf açısı"],
  ["Müşteriler", "Kurallar"],
  ["Takip", "Çekinceler", "Yeni çekince"],
  ["Takip", "Kaybetme nedenleri", "Yeni kaybetme nedeni"],
  ["Takip", "Kurallar"],
  ["Paketler", "Şablonlar", "Yeni paket şablonu"],
  ["Paketler", "Organizasyon türleri", "Yeni organizasyon türü"],
  ["Paketler", "Kurallar"],
  ["Personel", "Görevler", "Yeni görev"],
  ["Personel", "Yetkinlikler", "Yeni yetkinlik"],
  ["Personel", "Kurallar", "Yeni prim kuralı"],
  ["Hizmetler", "Hizmet setleri", "Yeni hizmet seti"],
  ["Hizmetler", "Bölgeler", "Yeni bölge"],
  ["Hizmetler", "Hizmet grupları", "Yeni hizmet grubu"],
  ["Hizmetler", "Kurallar", "Yeni aralık kuralı"],
  ["Yer ve cihazlar", "Yer ve cihazlar", "Yeni yer ya da cihaz"],
  ["Yer ve cihazlar", "Cilt tipleri", "Yeni cilt tipi"],
];
/** Ayarlar's closed list. */
const SETTINGS = [
  "Firma",
  "Belge seçenekleri",
  "Mesaj metinleri",
  "İçe ve dışa aktarma",
  "Yedekleme",
  "Örnek veri",
  "Lisans",
  "Görünüm",
] as const;

/** The screens that only write: their way in is greyed while the program is read-only. */
const WRITING = ["Paket sat", "Mal kabul yap"];

/** Every screen of the engine; the read-only turn opens no dialog, its ways in are greyed. */
const routes = ({ hasDialogs }: { readonly hasDialogs: boolean }) =>
  [
    {
      name: "Bugün",
      open: at("Bugün"),
      dialogs: [dialog("Randevu ver")],
    },
    {
      name: "Takvim",
      open: at("Takvim"),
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
        { name: "Teyit edildi", open: confirming },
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
      // Once an earlier press has written the card, the same window puts it right.
      dialogs: [
        {
          name: "Yaz",
          open: (page: QaPage) => click(asPage(page), /^(?:Yaz|Düzelt)$/u),
        },
      ],
    },
    {
      name: "Kasa",
      open: at("Kasa"),
      tabs: ["Bekleyen fişler", "Bugünkü fişler", "Bütün fişler", "Faturalar"],
      dialogs: [dialog("Yeni fiş")],
    },
    {
      name: "Açık fiş",
      open: openReceipt,
      dialogs: [
        dialog("Ödemeyi al"),
        more("İskonto uygula"),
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
        await click(asPage(page), "Gün sonu");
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
      open: at("Müşteriler"),
      tabs: ["Müşteriler", "Borçlular"],
      dialogs: [dialog("Yeni müşteri")],
    },
    {
      name: "Borçlu müşteri",
      // Left on Hesap the page offers "Tahsil et" first; its windows are opened from Özet.
      open: async (page: QaPage) => {
        await opening("Müşteriler", /Fatma Şahin/)(page);
        await tab(asPage(page), /^Özet/);
      },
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
        more("Yeni takip"),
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
      open: at("Takip"),
      tabs: ["Aranacaklar", "Sonra aranacaklar", "Sonuçlananlar", "Başvurular"],
      dialogs: [dialog("Yeni takip")],
    },
    {
      name: "Takip satırı",
      open: at("Takip"),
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
      dialogs: [
        more("Ön görüşme yaz"),
        more("Düzenle"),
        more("Kaybedildi"),
        {
          name: "Ön görüşme",
          open: (page: QaPage) => openNamed(asPage(page), /Fiyat/),
        },
      ],
    },
    {
      name: "Paketler",
      open: at("Paketler"),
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
        { name: "Taksit al", open: openInstalment },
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
      open: opening("Paketler", /Selin Arslan/, /^Organizasyonlar/),
      dialogs: [
        dialog("Kapora al"),
        more("Günü düzenle"),
        more("Dosyayı iptal et"),
      ],
    },
    {
      name: "Ürün ve stok",
      open: at("Ürün ve stok"),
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
      dialogs: [more("Düzenle"), more("Kullanım ve öneri")],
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
      open: at("Personel"),
      tabs: ["Çalışanlar", "Ayrılanlar"],
      dialogs: [dialog("Yeni çalışan")],
    },
    {
      name: "Çalışan",
      open: opening("Personel", /Elif Demir/, /^Çalışanlar/),
      tabs: ["Hesap", "Prim", "Bilgiler"],
      dialogs: [
        dialog("Ödeme yap"),
        more("Düzenle"),
        more("Çalışma saatleri ve yetkinlikler"),
        more("Kazanç modeli"),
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
      name: "Çalışan primi",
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
      open: at("Hizmetler"),
      dialogs: [
        dialog("Yeni hizmet"),
        dialog("Adımlar ve malzeme"),
        dialog("Bilgilendirme"),
      ],
    },
    { name: "Raporlar", open: at("Raporlar") },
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
  ].flatMap((route) =>
    hasDialogs
      ? [route]
      : WRITING.includes(route.name)
        ? []
        : [{ ...route, dialogs: [] }]
  );

/** Where a tile of Bugün lands: the list its number counts. */
const TILES = {
  İçeride: "Takvim",
  "Bugün gelecek": "Takvim",
  "Kasada bekleyen": "Kasa",
  "Vadesi geçen borçlu": "Müşteriler",
};
const LABELS: Readonly<Record<string, string>> = {
  // Whatever the number is by then: it follows the hour and what was pressed before.
  ...Object.fromEntries(
    Object.entries(TILES).flatMap(([tile, screen]) =>
      Array.from({ length: 100 }, (_, count) => [
        `${tile} ${String(count)} Listeyi gör →`,
        screen,
      ])
    )
  ),
  Tümü: "Takvim",
  // A visit's next step: its receipt, with the payment's window over it.
  "Ödemeyi al": "Kasa",
  // A client's new receipt opens under Kasa, headed by the client's name.
  "Fişi aç": "Kasa",
  // The amount of a package opens the receipt it was sold on.
  "5.400,00 TL": "Kasa",
  // A day of Ziyaretler opens that day's visit or receipt, which is headed by the client's name;
  // tomorrow is among them, for a run that crosses midnight.
  ...Object.fromEntries(
    Array.from({ length: 401 }, (_, back) => [
      new Date(Date.now() - (back - 1) * 86_400_000).toLocaleDateString(
        "tr-TR",
        {
          day: "2-digit",
          month: "2-digit",
          year: "numeric",
        }
      ),
      "Fatma Şahin",
    ])
  ),
};
/** The figures at the foot, shown or hidden: the list each one is the total of. */
const FIGURES: readonly (readonly [RegExp, string])[] = [
  [/^Bugünkü randevu (?=[\d•])/u, "Takvim"],
  [/^Bugünkü gelir (?=[-−\d•])/u, "Kasa"],
  [/^Alacak (?=[-−\d•])/u, "Müşteriler"],
];
const TARGETS = new Proxy<Record<string, string>>(
  {},
  {
    get: (_, label) =>
      LABELS[String(label)] ??
      FIGURES.find(([begins]) => begins.test(String(label)))?.[1],
  }
);

/**
 * "Kart" is a way to pay beside the word it stands with, as it is alone (qa's own exception); and
 * what is written after a service is called a card in this trade (ux/salon.md section 5).
 */
const allow = [
  ...DEFAULT_ALLOW,
  /· Kart$/u,
  "Kart (TL)",
  "Kartlar",
  "Yeni kart",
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
    engine: ENGINE,
    app: { name: PROGRAM.name, surface: "desktop", ...electronHooks(app) },
    allow,
    routes: routes({ hasDialogs: true }),
    ...quick,
  });
  const report = await runQa(page, qa, {
    out: join(REPORTS_FOLDER, "gates"),
    checks: ["tour"],
  });
  await app.close();
  assertQaPassed(report);
});

// Every button of every screen, a few screens at a time: pressing them changes the data, so each
// group starts on a sample of its own. What a button does depends on neither theme nor size.
const ALL = routes({ hasDialogs: true });
for (const [at, { buttons, routes: group }] of pressedOf(ALL).entries()) {
  test(`QA buttons: ${group.map(({ name }) => name).join(", ")}`, async () => {
    test.setTimeout(30 * 60_000);
    const { app, page } = await launchHost();
    await passFirstStart(page, { company: "Demir Ticaret", isSample: true });
    const qa = defineQa({
      engine: ENGINE,
      app: { name: PROGRAM.name, surface: "desktop", ...electronHooks(app) },
      allow,
      routes: group,
      buttons,
      targets: TARGETS,
      viewports: [{ width: 1280, height: 800 }],
      themes: ["light"],
    });
    const report = await runQa(page, qa, {
      out: join(REPORTS_FOLDER, `buttons-${String(at)}`),
      checks: ["buttons"],
    });
    await app.close();
    assertQaPassed(report);
  });
}

// Every field of every dialog, written in the moment it opens: nothing typed is lost.
test("QA typing", async () => {
  test.setTimeout(30 * 60_000);
  const { app, page } = await launchHost();
  page.setDefaultTimeout(15_000);
  await passFirstStart(page, { company: "Demir Ticaret", isSample: true });
  const qa = defineQa({
    engine: ENGINE,
    app: { name: PROGRAM.name, surface: "desktop", ...electronHooks(app) },
    allow,
    routes: ALL,
    viewports: [{ width: 1280, height: 800 }],
    themes: ["light"],
  });
  const report = await runQa(page, qa, {
    out: join(REPORTS_FOLDER, "typing"),
    checks: ["typing"],
  });
  await app.close();
  assertQaPassed(report);
});

test("QA guided tours", async () => {
  test.setTimeout(10 * 60_000);
  const { app, page } = await launchHost();
  await passFirstStart(page, { company: "Demir Ticaret", isSample: true });
  const qa = defineQa({
    engine: ENGINE,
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
    out: join(REPORTS_FOLDER, "tours"),
    checks: ["tours"],
  });
  await app.close();
  assertQaPassed(report);
});

test("QA gates of the read-only program", async () => {
  test.setTimeout(30 * 60_000);
  const { app, page } = await launchReadOnlyHost("Demir Ticaret");
  const qa = defineQa({
    engine: ENGINE,
    app: { name: PROGRAM.name, surface: "desktop", ...electronHooks(app) },
    allow,
    routes: routes({ hasDialogs: false }),
  });
  const report = await runQa(page, qa, {
    out: join(REPORTS_FOLDER, "read-only"),
    // Its buttons are the shell test's: which are greyed, which stay open.
    checks: ["tour"],
  });
  await app.close();
  assertQaPassed(report);
});

// What a program of the engine only looks at: the screens this version's whole tour passed.
test("QA screen list", () => {
  keepScreenList({
    reports: REPORTS_FOLDER,
    engine: ENGINE,
    program: PROGRAM,
    file: join(ROOT, "qa-screens.json"),
  });
});
