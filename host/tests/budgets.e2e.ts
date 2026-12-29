// The main tasks of a hairdresser and a beauty centre, on the sample, each inside its budget of
// clicks (program-docs ux/salon.md section 4), on a computer without internet (S15). Keys are free:
// what counts is reaching for the mouse.
import { join } from "node:path";

import { qaFolder } from "@handijitcom/qa";
import { expect } from "@playwright/test";
import type { ElectronApplication, Locator, Page } from "@playwright/test";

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
  pickHour,
  said,
  tab,
  unknown,
  written,
} from "./drive";
import { launchHost, passFirstStart, test } from "./launch";

/** The presses of the mouse a task takes. */
const within = async (
  page: Page,
  budget: number,
  task: () => Promise<void>
): Promise<void> => {
  const count = () =>
    page.evaluate(() => {
      const at = window as unknown as { presses?: number };
      if (at.presses === undefined) {
        at.presses = 0;
        window.addEventListener(
          "pointerdown",
          () => (at.presses = (at.presses ?? 0) + 1),
          true
        );
      }
      return at.presses;
    });
  const before = await count();
  await task();
  const presses = (await count()) - before;
  expect(presses, `${String(presses)} presses`).toBeLessThanOrEqual(budget);
};
/** The calendar by its key; Bugün, which names the same people, is behind it when this ends. */
const calendar = async (page: Page): Promise<void> => {
  await page.keyboard.press("F2");
  await page
    .locator(".salon-event")
    .filter({ visible: true })
    .first()
    .waitFor();
};
/** One task on a sample of its own; `ready` is where its user already stands. */
const task = (
  name: string,
  budget: number,
  run: (page: Page) => Promise<void>,
  ready: (page: Page, app: ElectronApplication) => Promise<void> = () =>
    Promise.resolve(),
  isSample = true
): void => {
  test(name, async () => {
    const { app, page } = await launchHost({ isOffline: true });
    await passFirstStart(page, { company: "Işıl Kuaför", isSample });
    // The first start writes the whole sample, which a busy computer takes its time for.
    page.setDefaultTimeout(8_000);
    await ready(page, app);
    await within(page, budget, () => run(page));
    await app.close();
  });
};
task("U1: an appointment for two services at a free time", 6, async (page) => {
  await calendar(page);
  await button(page, "Randevu ver").click();
  const box = dialog(page);
  await client(page, box, "Derya");
  const service = box.getByRole("combobox", { name: /Hizmet/ });
  await choose(page, service, "Kök boya");
  await choose(page, service, "Fön");
  await pickHour(page);
  await button(box, "Randevuyu kaydet").click();
  await closed(page);
});

const DAYS = [
  "Pazartesi",
  "Salı",
  "Çarşamba",
  "Perşembe",
  "Cuma",
  "Cumartesi",
  "Pazar",
];
/** Writes the days the salon is open, from midnight to midnight: the task asks no hour of its own. */
const openOn =
  (isOpen: (day: number) => boolean) =>
  async (page: Page): Promise<void> => {
    await menu(page, "Takvim");
    await tab(page, /^Kurallar/);
    const hours = page.getByRole("table", { name: "Çalışma saatleri" });
    for (const [day, name] of DAYS.entries()) {
      await hours
        .getByRole("checkbox", { name, exact: true })
        .setChecked(isOpen(day));
      if (!isOpen(day)) continue;
      await field(hours, `${name}, Açılış`).fill("00:00");
      await field(hours, `${name}, Kapanış`).fill("23:59");
    }
    await button(page, "Kaydet").click();
    await said(page, "Kaydedildi.");
    await menu(page, "Bugün");
  };
/** The sample's people work Monday to Saturday, 09:00 to 19:00: past that nobody is free, however long the salon is open. */
const isAfterWork = (): boolean =>
  new Date().getDay() === 0 || new Date().getHours() >= 18;
const walkIn = async (page: Page): Promise<Locator> => {
  await page.keyboard.press("F3");
  const box = dialog(page);
  await choose(page, box.getByRole("combobox", { name: /Hizmet/ }), "Kalıcı");
  await box.getByRole("combobox", { name: /Müşteri/ }).fill("Misafir Can");
  await button(box, "Sıraya al").click();
  return box;
};

task(
  "U2: a walk-in goes to the first who is free",
  isAfterWork() ? 4 : 3,
  async (page) => {
    const box = await walkIn(page);
    if (isAfterWork())
      await button(box, "Yine de sıraya al")
        .click()
        .catch(() => undefined);
    await said(page, /^Sıraya alındı/);
    await closed(page);
    await said(page, /Misafir Can/);
  },
  openOn(() => true)
);

task(
  "U2, while the salon is closed: it is said, and a second press takes them in",
  4,
  async (page) => {
    const box = await walkIn(page);
    await said(page, /Bugün çalışma saati içinde boş çalışan kalmadı/);
    await button(box, "Yine de sıraya al").click();
    await said(page, /^Sıraya alındı/);
    await closed(page);
    await said(page, /Misafir Can/);
  },
  // Open on one day, neither today nor tomorrow.
  openOn((day) => day === (new Date().getDay() + 2) % 7)
);

task("U3: the colour is finished with the last one's card", 6, async (page) => {
  await calendar(page);
  await button(page, /Ayşe Yılmaz/).click();
  await button(page, "Uyarıyı okudum").click();
  await button(page, "Aynısını kullan").click();
  await said(page, "Son kaydın aynısı yazıldı.");
  await button(page, "Ödemeyi al").click();
  await expect(dialog(page)).toContainText("Ödemeyi al");
});

task("U4: a part in cash, the rest by card and a tip", 5, async (page) => {
  await page.keyboard.press("F4");
  await openRow(page, /Selin Arslan.*Açık/);
  await button(page, "Ödemeyi al").click();
  const box = dialog(page);
  await box.getByRole("textbox", { name: "1. ödemenin tutarı" }).fill("500");
  await button(box, "Ödeme ekle").click();
  await box.getByLabel("Bahşiş", { exact: true }).fill("50");
  await unknown(page, /^Kim yaptı/);
  await button(box, "Ödemeyi al").click();
  await said(page, "Ödendi");
});

task("U5: an appointment from the call list", 4, async (page) => {
  await menu(page, "Takip");
  await page
    .getByRole("row", { name: /Fatma Şahin/ })
    .first()
    .getByRole("button", { name: "Randevu ver" })
    .click();
  // Not the dye: tomorrow's is booked already, and once the salon has closed for today the next
  // free hour is after it, which asks for a reason.
  // From the keyboard: the field after the client's.
  const service = dialog(page).getByRole("combobox", { name: /Hizmet/ });
  await service.focus();
  await page.keyboard.press("Enter");
  await page.keyboard.type("Saç kesimi");
  await page.keyboard.press("Enter");
  await pickHour(page);
  await button(dialog(page), "Randevuyu kaydet").click();
  await closed(page);
});

task(
  "U6: a wedding file, its deposit and its plan on paper",
  8,
  async (page) => {
    await menu(page, "Paketler");
    await tab(page, /^Organizasyonlar/);
    await button(page, "Yeni organizasyon dosyası").click();
    const box = dialog(page);
    await client(page, box, "Derya");
    await box.getByRole("combobox", { name: /Tür/ }).focus();
    await page.keyboard.press("Enter");
    await page.keyboard.press("Enter");
    await box.getByLabel(/^Gün/).fill(inDays(60));
    await field(box, /Anlaşılan tutar/).fill("12000");
    await field(box, /Kapora/).fill("3000");
    await page.keyboard.press("Enter");
    await button(page, "Kapora al").click();
    await page.keyboard.press("Enter");
    await closed(page);
    await button(page, "Planı yazdır").click();
    await said(page, /Yazdır/);
  }
);

task(
  "U7: the month's prim is approved and seen in an account",
  6,
  async (page) => {
    await menu(page, "Personel");
    await more(page, "Ayın primini hesapla");
    await button(page, "Primi onayla").click();
    await said(page, /primi onaylandı/);
    await menu(page, "Personel");
    await openRow(page, /Elif Demir/);
    await said(page, /Prim/);
  }
);

task(
  "U8 and Z8: the day end",
  3,
  async (page) => {
    await page.keyboard.press("F9");
    await field(page, /Sayılan tutar/).fill("0");
    await button(page, "Kasayı kapat").click();
    await said(page, /kapatıldı|kapandı/);
  },
  undefined,
  false
);

task(
  "U9: half of a receipt in cash, the rest owed by a day",
  5,
  async (page) => {
    await page.keyboard.press("F4");
    await openRow(page, /Selin Arslan.*Açık/);
    await button(page, "Ödemeyi al").click();
    const box = dialog(page);
    await box.getByRole("textbox", { name: "1. ödemenin tutarı" }).fill("875");
    await box.getByLabel(/Kalanın ödeme tarihi/).fill(inDays(19));
    await unknown(page, /^Kim yaptı/);
    await button(box, "Veresiye kapat").click();
    await said(page, "575,00 TL borçlu");
  }
);

task("U10: a debt is collected from the debtors", 4, async (page) => {
  await button(page, /^Vadesi geçen borçlu/).click();
  await openRow(page, /Fatma Şahin/);
  await button(page, "Tahsil et").click();
  await button(dialog(page), "Tahsil et").click();
  await said(page, /tahsil edildi/);
});

task(
  "Z1: a lead's consultation, the objection and the day to call back",
  5,
  async (page) => {
    await menu(page, "Takip");
    await tab(page, /^Başvurular/);
    await openRow(page, /Gizem Aydın/);
    await button(page, "Ön görüşme yaz").click();
    const box = dialog(page);
    await box.getByLabel(/Çekince/).focus();
    await page.keyboard.press("Enter");
    await page.keyboard.type("Fiyat");
    await expect(page.getByRole("option").first()).toContainText("Fiyat");
    await page.keyboard.press("Enter");
    await box.getByLabel(/Dönüş günü/).fill(inDays(7));
    await button(box, "Kaydet").click();
    await closed(page);
    await said(page, written(inDays(7)));
  }
);

task(
  "Z2: a package of six sessions, a down payment and three instalments",
  10,
  async (page) => {
    await menu(page, "Paketler");
    await button(page, "Paket sat").click();
    await client(page, page, "Fatma");
    await page.getByRole("combobox", { name: /Hazır paket/ }).click();
    await page.getByRole("option", { name: /6 seans/ }).click();
    await page.getByRole("combobox", { name: "Taksit", exact: true }).click();
    await page.getByRole("option", { name: "3 taksit", exact: true }).click();
    await page
      .getByText("Diğer koşullar", { exact: true })
      .filter({ visible: true })
      .click();
    await field(page, /Peşinat/).fill("1800");
    await unknown(page, /^Satan/);
    // The contract carries them; both copies are printed and signed by hand.
    await field(page, /adresi/).fill("Karşıyaka, İzmir");
    await field(page, /TC kimlik/).fill("10000000146");
    await button(page, "Sat ve ödemeyi al").click();
    await said(page, /satıldı/);
    await said(page, "Ödemeyi al");
    await expect(
      page.getByText(/Belge basılamıyor/).filter({ visible: true })
    ).toHaveCount(0);
  },
  // The contract names who sells, with an address, a telephone and an e-mail.
  company
);

task(
  "Z3: a laser session with a room and a device that are free",
  5,
  async (page) => {
    await calendar(page);
    await button(page, "Randevu ver").click();
    const box = dialog(page);
    await client(page, box, "Ceren");
    await choose(page, box.getByRole("combobox", { name: /Hizmet/ }), "Lazer");
    // Thirty days after the last one, as the service asks.
    await box.getByLabel(/^Gün/).fill(inDays(34));
    await pickHour(page);
    await button(box, "Randevuyu kaydet").click();
    await closed(page);
  }
);

task(
  "Z4: a session ends with the last setting and leaves the package",
  5,
  async (page) => {
    await calendar(page);
    await button(page, /Ceren Aktaş/).click();
    await button(page, "Aynısını kullan").click();
    await said(page, "Son kaydın aynısı yazıldı.");
    await button(page, "Ödemeyi al").click();
    await said(page, /paket/i);
  }
);

task(
  "Z5: the photos before and after stand side by side",
  3,
  async (page) => {
    await menu(page, "Müşteriler");
    await openRow(page, /Ceren Aktaş/);
    await tab(page, /^Fotoğraflar/);
    await expect(
      page
        .getByTestId("photo-compare")
        .filter({ visible: true })
        .getByRole("img", { name: /^(Önce|Sonra),/ })
    ).toHaveCount(2);
  },
  async (page, app) => {
    const desk = qaFolder("qa-photo-");
    await menu(page, "Müşteriler");
    await openRow(page, /Ceren Aktaş/);
    await tab(page, /^Fotoğraflar/);
    for (const when of ["Önce", "Sonra"]) {
      await button(page, "Fotoğraf ekle").click();
      const box = dialog(page);
      // A picture of its own each: the same file is kept once.
      const photo = join(desk, `${when}.png`);
      await box.getByRole("radio", { name: when }).click();
      await box.getByRole("combobox", { name: /Hangi açıdan/ }).click();
      await page.getByRole("option").first().click();
      await page.screenshot({ path: photo });
      await answerDialogs(app, { open: photo, save: photo });
      await button(box, "Dosyaları seç").click();
      await closed(page);
    }
  }
);

task("Z6: a late instalment is collected", 4, async (page) => {
  await menu(page, "Paketler");
  await tab(page, /^Taksitler/);
  await page
    .getByRole("row", { name: /Derya Öztürk/ })
    .first()
    .getByRole("button", { name: "Tahsil et" })
    .click();
  await page.keyboard.press("Enter");
  await said(page, /tahsil edildi/);
});

task(
  "Z7: a package is frozen for thirty days",
  4,
  async (page) => {
    await more(page, "Dondur");
    const box = dialog(page);
    await field(box, /Neden/).fill("Tatil");
    await button(box, "Dondur").click();
    await closed(page);
    await said(page, "Dondurulmuş");
  },
  async (page) => {
    await menu(page, "Paketler");
    await openRow(page, /Derya Öztürk/);
  }
);

task(
  "Z9: an invoice of a closed receipt, saved as an e-Fatura file",
  5,
  async (page) => {
    await button(page, "Fatura kes").click();
    await said(page, "Fatura kesildi.");
    await button(page, "e-Fatura XML olarak kaydet").click();
    await said(page, /kaydedildi/);
  },
  async (page, app) => {
    const file = join(qaFolder("qa-invoice-"), "fatura.xml");
    await company(page);
    await answerDialogs(app, { open: file, save: file });
    await menu(page, "Müşteriler");
    await openRow(page, /Selin Arslan.*0536/);
    await more(page, "Fatura bilgileri");
    const box = dialog(page);
    await box.getByLabel("e-Fatura mükellefi").press("Space");
    await field(box, /Vergi (kimlik )?no|TC/).fill("1234567890");
    await field(box, /Vergi dairesi/).fill("Karşıyaka");
    await field(box, /Adres/).fill("Bostanlı Mah. 12");
    await field(box, /İlçe/).fill("Karşıyaka");
    await field(box, /^İl(?!çe)/).fill("İzmir");
    await button(box, "Kaydet").click();
    await closed(page);
    await page.keyboard.press("F4");
    await openRow(page, /Selin Arslan.*Açık/);
    await button(page, "Ödemeyi al").click();
    await unknown(page, /^Kim yaptı/);
    await button(dialog(page), "Ödemeyi al").click();
    await said(page, "Ödendi");
  }
);
