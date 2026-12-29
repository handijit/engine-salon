// Every kind of Ayarlar › İçe ve dışa aktarma taken to its end in the real program, from a .csv and
// from an .xlsx: the preview, the rows on their own list, then taken back.
import { writeFileSync } from "node:fs";
import { join } from "node:path";

import { writeXlsx } from "@handijitcom/data/sheet";
import { qaFolder } from "@handijitcom/qa";
import { expect } from "@playwright/test";

import {
  answerDialogs,
  button,
  inDays,
  menu,
  said,
  settings,
  tab,
  written,
} from "./drive";
import { launchHost, passFirstStart, test } from "./launch";

type Kind = {
  /** The kind's name in the first step. */
  readonly name: string;
  readonly header: readonly string[];
  readonly row: readonly string[];
  /** Where the row is seen after, and by what. */
  readonly at: readonly [item: string, listTab?: RegExp];
  readonly seen: string;
  /** Found on a client's page, its row opened first. */
  readonly client?: string;
};

const KINDS: readonly Kind[] = [
  {
    name: "Müşteriler",
    header: ["Ad soyad", "Cep telefonu", "Doğum tarihi", "Borç"],
    row: ["Aylin Doğru", "0532 555 10 01", "12.04.1990", "350,00"],
    at: ["Müşteriler"],
    seen: "Aylin Doğru",
  },
  {
    name: "Ürünler",
    header: ["Ürün adı", "Barkod", "Satış fiyatı", "Stok"],
    row: ["Bukle kremi 200 ml", "8690000000012", "380,00", "6"],
    at: ["Ürün ve stok"],
    seen: "Bukle kremi 200 ml",
  },
  {
    name: "Hizmetler",
    header: ["Hizmet adı", "Grup", "Fiyat", "KDV", "Süre"],
    row: ["Bukle fön", "Saç", "450,00", "20", "40"],
    at: ["Hizmetler"],
    seen: "Bukle fön",
  },
  {
    name: "Personel",
    header: ["Ad soyad", "Görev", "Telefon", "İşe giriş"],
    row: ["Tülay Er", "Usta", "0532 555 10 02", "01.03.2026"],
    at: ["Personel"],
    seen: "Tülay Er",
  },
  {
    name: "Kartlar",
    header: ["Müşteri", "Tarih", "Kart", "Formül"],
    row: ["Fatma Şahin", "03.02.2026", "Renk kartı", "6.0 30 gr, %6 oksidan"],
    at: ["Müşteriler"],
    client: "Fatma Şahin",
    seen: "6.0 30 gr, %6 oksidan",
  },
  {
    name: "Paketler",
    header: ["Müşteri", "Paket adı", "Hizmet", "Kalan seans", "Son kullanma"],
    row: [
      "Fatma Şahin",
      "Eski manikür paketi",
      "Manikür",
      "3",
      written(inDays(150)),
    ],
    at: ["Paketler"],
    seen: "Eski manikür paketi",
  },
  {
    name: "Başvurular",
    header: ["Ad", "Telefon", "Geliş"],
    row: ["Sevgi Ak", "0532 555 10 03", "Instagram"],
    at: ["Takip", /^Başvurular/],
    seen: "Sevgi Ak",
  },
];

/** A cell as Excel keeps it: a day as a date, a number (a price, a barcode) as a number. */
const typed = (text: string): Date | number | string => {
  const day = /^(\d{2})\.(\d{2})\.(\d{4})$/u.exec(text);
  if (day !== null)
    return new Date(
      Date.UTC(Number(day[3]), Number(day[2]) - 1, Number(day[1]))
    );
  return /^\d+(,\d+)?$/u.test(text) ? Number(text.replace(",", ".")) : text;
};

for (const type of ["csv", "xlsx"] as const)
  test(`every kind of import comes in from a .${type} and is taken back`, async () => {
    test.setTimeout(5 * 60_000);
    const folder = qaFolder("qa-imports-");
    const { app, page } = await launchHost();
    page.setDefaultTimeout(10_000);
    await passFirstStart(page, { company: "Işıl Kuaför", isSample: true });
    for (const { name, header, row, at, seen, client } of KINDS)
      await test.step(name, async () => {
        const file = join(
          folder,
          `${String(KINDS.findIndex((kind) => kind.name === name))}.${type}`
        );
        writeFileSync(
          file,
          type === "csv"
            ? `\uFEFF${header.join(";")}\n${row.join(";")}\n`
            : writeXlsx([
                {
                  name: "Sayfa1",
                  columns: header.map((label) => ({ header: label })),
                  rows: [row.map(typed)],
                },
              ])
        );
        await answerDialogs(app, { open: file, save: file });
        await settings(page, "İçe ve dışa aktarma");
        await button(page, "İçe aktarmayı başlat").click();
        // Every kind offered is tried here, so each has a screen of the program that shows it.
        await expect(page.getByRole("radio")).toHaveText(
          KINDS.map((kind) => kind.name)
        );
        await page.getByRole("radio", { name, exact: true }).click();
        await button(page, "Dosya seç").click();
        await button(page, "İleri").click();
        await button(page, "İleri").click();
        await said(page, /1 yeni kayıt eklenecek/);
        await button(page, "İçe aktar").click();
        await expect(button(page, "İçe aktar")).toHaveCount(0);
        const look = async (): Promise<void> => {
          await menu(page, at[0]);
          if (at[1] !== undefined) await tab(page, at[1]);
          if (client !== undefined) {
            await page.getByRole("cell", { name: client }).first().click();
            await tab(page, /^Kartlar/);
          }
        };
        await look();
        await expect(
          page.getByText(seen).filter({ visible: true }).first()
        ).toBeVisible();
        await button(page, "Geri al").click();
        await said(page, /İçe aktarma geri alındı/);
        // The screen in front lets it go by itself, and it is not there on coming back either.
        await expect(
          page.getByText(seen).filter({ visible: true })
        ).toHaveCount(0);
        await look();
        await expect(
          page.getByText(seen).filter({ visible: true })
        ).toHaveCount(0);
      });
    await app.close();
  });
