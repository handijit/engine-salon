import type { HelpArticle } from "@handijitcom/app-kit/react";

import type { Route } from "./routes";

/** The help panel's articles (TASARIM section 11): one per main task, the open screen's first. */
const HELP: readonly HelpArticle<Route>[] = [
  {
    id: "receipt",
    title: "Fiş açmak ve ödeme almak",
    summary: "Kasa > Yeni fiş: müşteri ya da ad, satırlar, ödeme.",
    body: (
      <p>
        Kasa&apos;da Yeni fiş&apos;e basın; kayıtlı müşteriyi seçin ya da
        kapıdan gelenin adını yazın. Hizmet ve ürünleri ekleyin, Ödemeyi
        al&apos;da tutarı nakit, kart ve havaleye bölün. Kayıtlı müşteride eksik
        kalan tutar müşterinin borcuna yazılır; ödeme tarihini de
        seçebilirsiniz.
      </p>
    ),
    keywords: ["fiş", "satış", "ödeme", "kart", "nakit", "veresiye", "bahşiş"],
    screens: ["till"],
    route: { view: "till" },
  },
  {
    id: "collect",
    title: "Borç tahsil etmek ve geri almak",
    summary: "Müşteri > Tahsil et; yanlış tahsilat aynı yerden geri alınır.",
    body: (
      <p>
        Müşterinin sayfasında Tahsil et&apos;e basın; para önce en eski borcu
        kapatır. Yanlış girilen tahsilatı Hesap sekmesinde açıp nedenini yazarak
        geri alın; borç eski hâline döner.
      </p>
    ),
    keywords: ["borç", "tahsilat", "geri al", "kapora", "hesap"],
    screens: ["clients"],
    route: { view: "clients", tab: "debtors" },
  },
  {
    id: "day-end",
    title: "Gün sonu",
    summary: "Kasa > Gün sonu: sayılan parayı yazın, farkı görün, kapatın.",
    body: (
      <p>
        Önce bekleyen fişleri bitirin. Kasa &gt; Gün sonu&apos;nda kasadaki
        parayı sayıp yazın. Fark varsa nedenini yazın ve günü kapatın. Kapanan
        günün parası değişmez; geçmiş günler Kasa&apos;nın üç nokta
        menüsündedir.
      </p>
    ),
    keywords: ["gün sonu", "kasa", "sayım", "fark"],
    screens: ["till"],
    route: { view: "day-end" },
  },
  {
    id: "merge",
    title: "Aynı kişinin iki kaydını birleştirmek",
    summary: "Müşteri > Diğer işlemler > Aynı kişiyi birleştir.",
    body: (
      <p>
        Kalacak müşterinin sayfasını açın, Diğer işlemler&apos;den Aynı kişiyi
        birleştir&apos;i seçin ve öteki kaydı gösterin. Fişler, borç, kapora ve
        uyarılar kalan kayda geçer; öteki kayıt silinir.
      </p>
    ),
    keywords: ["birleştir", "mükerrer", "çift kayıt"],
    screens: ["clients"],
    route: { view: "clients" },
  },
  {
    id: "backup",
    title: "Yedek almak ve geri yüklemek",
    summary: "Ayarlar > Yedekleme: otomatik yedek, şimdi yedek al, geri yükle.",
    body: (
      <p>
        Program her gün bir kez ve kapanırken yedek alır. Ayarlar &gt;
        Yedekleme&apos;den hemen yedek alabilir, bir USB belleği ikinci klasör
        seçebilir ve eski bir yedeği geri yükleyebilirsiniz.
      </p>
    ),
    keywords: ["yedek", "geri yükle", "usb"],
    screens: ["settings"],
    route: { view: "settings", section: "backup" },
  },
];

export { HELP };
