import type { HelpArticle } from "@handijitcom/app-kit/react";

import type { Route } from "./routes";

/** The help panel's articles (TASARIM section 11): one per main task, the open screen's first. */
const HELP: readonly HelpArticle<Route>[] = [
  {
    id: "appointment",
    title: "Randevu vermek",
    summary: "Takvim > Randevu ver: müşteri, hizmet, saat.",
    body: (
      <p>
        Takvim&apos;de boş saate ya da Randevu ver&apos;e basın. Müşteriyi ve
        hizmeti seçin; program çalışan, oda ve cihazı birlikte boş olan saatleri
        gösterir. Çakışan bir saat için nedenini yazmanız istenir. Gün doluysa
        sonraki boş saatleri aynı pencerede görürsünüz.
      </p>
    ),
    keywords: ["randevu", "takvim", "boş saat", "çakışma"],
    screens: ["today", "calendar"],
    route: { view: "calendar" },
  },
  {
    id: "visit",
    title: "Geldi, Başlat, Tamamla",
    summary: "Randevunun üstündeki düğme sıradaki adımı gösterir.",
    body: (
      <p>
        Müşteri gelince Geldi&apos;ye, işlem başlarken Başlat&apos;a, bitince
        Tamamla&apos;ya basın; sonra Fişini aç ile ödemeyi alın. Gelmediyse
        Diğer işlemler&apos;den Gelmedi&apos;yi seçin. Randevusu olmayanı Sıraya
        al ile bugünün listesine ekleyin.
      </p>
    ),
    keywords: ["geldi", "gelmedi", "kapıdan gelen", "sıra", "başlat"],
    screens: ["calendar", "appointment"],
    route: { view: "calendar" },
  },
  {
    id: "cards",
    title: "İşlem notu, boya formülü ve formlar",
    summary: "Randevu ya da müşteri sayfası > Kart ekle, Form imzala.",
    body: (
      <p>
        Yapılan işin ayrıntısını Kart ekle ile yazın; önceki üç kart yanında
        durur ve yeni karta kopyalanabilir. Form imzala ile onam ve sağlık
        formunu ekranda imzalatın ya da yazdırıp kâğıtta imzalatın. Kart ve form
        alanlarını Ayarlar &gt; Kartlar ve formlar&apos;da değiştirirsiniz.
      </p>
    ),
    keywords: ["kart", "formül", "onam", "form", "imza"],
    screens: ["appointment", "client", "sign"],
    route: { view: "settings", section: "cards" },
  },
  {
    id: "package",
    title: "Paket satmak ve seans düşmek",
    summary: "Paketler > Paket sat; seans her gelişte paketten düşer.",
    body: (
      <p>
        Paket sat&apos;ta müşteriyi, hizmetleri ve seans sayısını seçin; ödemeyi
        peşin ya da taksitle alın. Paketi olan müşterinin fişinde o hizmet 0 TL
        yazılır ve bir seans düşer; randevusuz gelen için paketin sayfasında
        Seans kullan&apos;a basın. Dondurma, süre uzatma ve kalan seansların
        iadesi paketin Diğer işlemler menüsündedir.
      </p>
    ),
    keywords: ["paket", "seans", "dondurma", "iade"],
    screens: ["packages", "package", "package-sell"],
    route: { view: "packages" },
  },
  {
    id: "instalment",
    title: "Taksit almak",
    summary: "Paketler > Taksitler: vadesi gelen ve geçen taksitler.",
    body: (
      <p>
        Taksitler sekmesinde vadesi gelenleri görürsünüz. Satıra basıp paketi
        açın, Taksit al ile tutarı alın.
      </p>
    ),
    keywords: ["taksit", "vade", "gecikme"],
    screens: ["packages", "package"],
    route: { view: "packages", tab: "installments" },
  },
  {
    id: "followup",
    title: "Aranacak müşteriler ve başvurular",
    summary: "Takip: kimi, neden arayacağınız hazır gelir.",
    body: (
      <p>
        Program dolgusu gelen, boyası geçen, paketi biten ya da uzun süredir
        gelmeyen müşterileri listeler. Arayın, sonucu yazın ya da doğrudan
        randevu verin. Yeni soranları Başvurular&apos;a ekleyin. Kuralların
        süresini Ayarlar &gt; Takip kuralları&apos;nda değiştirirsiniz.
      </p>
    ),
    keywords: ["takip", "arama", "başvuru", "gelmeyen"],
    screens: ["followups", "lead"],
    route: { view: "followups" },
  },
  {
    id: "stock",
    title: "Mal kabul, sarf ve sayım",
    summary: "Ürün ve stok: gelen malı yazın, sayımla düzeltin.",
    body: (
      <p>
        Tedarikçiden geleni Mal kabul yap ile yazın. Satılan ürün ve hizmette
        harcanan malzeme stoktan kendiliğinden düşer. Raftaki miktar farklıysa
        Sayım sekmesinde saydığınızı yazın; farkı program işler.
      </p>
    ),
    keywords: ["stok", "mal kabul", "sayım", "sarf", "malzeme"],
    screens: ["products", "product", "goods"],
    route: { view: "products" },
  },
  {
    id: "commission",
    title: "Prim, maaş, avans ve koltuk kirası",
    summary: "Personel > çalışan: hesabı ve ödemeleri tek yerde.",
    body: (
      <p>
        Prim kuralı Ayarlar &gt; Prim kuralları&apos;ndadır. Ay bitince Personel
        &gt; Diğer işlemler &gt; Ayın primini hesapla ile tutarları kontrol edip
        onaylayın; prim çalışanın alacağına yazılır. Avans ve maaşı çalışanın
        sayfasında Ödeme yap ile yazın.
      </p>
    ),
    keywords: ["prim", "maaş", "avans", "koltuk kirası"],
    screens: ["staff", "employee", "commission", "commission-periods"],
    route: { view: "staff" },
  },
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
