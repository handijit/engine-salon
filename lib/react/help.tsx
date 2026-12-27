import type { HelpArticle } from "@handijitcom/app-kit/react";

import type { SalonProgramDefinition } from "@handijitcom/engine-salon";

import type { Route } from "./routes";

/** The help panel's articles (TASARIM section 11): one per main task, the open screen's first. */
const helpOf = ({
  shows,
  term,
}: Pick<
  SalonProgramDefinition,
  "shows" | "term"
>): readonly HelpArticle<Route>[] => {
  const one = term("client");
  const many = term("client.plural");
  const lower = one.toLocaleLowerCase("tr-TR");
  const articles: readonly HelpArticle<Route>[] = [
    {
      id: "appointment",
      title: "Randevu vermek",
      summary: `Takvim > Randevu ver: ${lower}, hizmet, saat.`,
      body: (
        <p>
          Takvim&apos;de boş saate ya da Randevu ver&apos;e basın. Gelecek
          kişiyi ve hizmeti seçin; program çalışan, oda ve cihazı birlikte boş
          olan saatleri gösterir. Çakışan bir saat için nedenini yazmanız
          istenir. Gün doluysa sonraki boş saatleri aynı pencerede görürsünüz.
        </p>
      ),
      keywords: ["randevu", "takvim", "boş saat", "çakışma"],
      screens: ["today", "calendar"],
      route: { view: "calendar" },
    },
    {
      id: "visit",
      title: "Geldi ve Ödemeyi al",
      summary: "Randevunun üstündeki düğme sıradaki adımı gösterir.",
      body: (
        <p>
          {one} gelince Geldi&apos;ye, iş bitince Ödemeyi al&apos;a basın:
          randevu tamamlanır, fişi açılır ve ödeme penceresi gelir. İşin
          süresini tutmak isterseniz Diğer işlemler&apos;den Başlat&apos;a
          basın. Uyarısı olanda önce Uyarıyı okudum gelir. Gelmediyse Diğer
          işlemler&apos;den Gelmedi&apos;yi seçin. Randevusu olmayanı Sıraya al
          ile bugünün listesine ekleyin.
        </p>
      ),
      keywords: [
        "geldi",
        "gelmedi",
        "kapıdan gelen",
        "sıra",
        "başlat",
        "ödeme",
      ],
      screens: ["calendar", "appointment"],
      route: { view: "calendar" },
    },
    {
      id: "cards",
      title: "İşlem notu, boya formülü ve formlar",
      summary: `Randevu sayfası ya da ${lower} sayfasında Kartlar > Yenisini yaz, Form imzalat.`,
      body: (
        <p>
          Yapılan işin ayrıntısını randevuda Yaz ile, {lower} sayfasında
          Yenisini yaz ile yazın; Aynısını kullan öncekini kopyalar. Form
          imzalat ile onam ve sağlık formunu ekranda imzalatın ya da yazdırıp
          kâğıtta imzalatın. Alanlarını {many} &gt; Kartlar ve Formlar
          sekmelerinde değiştirirsiniz.
        </p>
      ),
      keywords: ["kart", "formül", "onam", "form", "imza"],
      screens: ["appointment", "client", "sign", "visit-sign"],
      route: { view: "clients", tab: "cards" },
    },
    {
      id: "package",
      title: "Paket satmak ve seans düşmek",
      summary: "Paketler > Paket sat; seans her gelişte paketten düşer.",
      body: (
        <p>
          Paket sat&apos;ta kişiyi, paketi ve taksit sayısını seçip Sat ve
          ödemeyi al&apos;a basın: sözleşme yazdırılır, ödeme penceresi gelir.
          Peşinat, ilk taksitin günü ve son kullanma tarihi Diğer
          koşullar&apos;dadır. Paketi olanın fişinde o hizmet 0 TL yazılır ve
          bir seans düşer; randevusuz gelen için paketin sayfasında Seans
          kullan&apos;a basın. Dondurma, süre uzatma ve kalan seansların iadesi
          paketin Diğer işlemler menüsündedir.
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
      title: "Aranacaklar ve başvurular",
      summary: "Takip: kimi, neden arayacağınız hazır gelir.",
      body: (
        <p>
          Program dolgusu gelen, boyası geçen, paketi biten ya da uzun süredir
          gelmeyenleri listeler. Arayın, sonucu yazın ya da doğrudan randevu
          verin. Yeni soranları Başvurular&apos;a ekleyin. Kuralların süresini
          Takip &gt; Kurallar&apos;da değiştirirsiniz.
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
      summary: "Personel > çalışan: kalan alacağı ve ödemeleri tek yerde.",
      body: (
        <p>
          Prim kuralı Personel &gt; Kurallar&apos;dadır. Ay bitince Personel
          &gt; Diğer işlemler &gt; Ayın primini hesapla ile tutarları kontrol
          edip onaylayın; prim çalışanın alacağına yazılır ve onaylı ayın dökümü
          aynı ekrandan yazdırılır. Avans ve maaşı çalışanın sayfasında Ödeme
          yap ile yazın.
        </p>
      ),
      keywords: ["prim", "maaş", "avans", "koltuk kirası"],
      screens: ["staff", "employee", "commission", "commission-periods"],
      route: { view: "staff" },
    },
    {
      id: "receipt",
      title: "Fiş açmak ve ödeme almak",
      summary: `Kasa > Yeni fiş: ${lower} ya da ad, satırlar, ödeme.`,
      body: (
        <p>
          Kasa&apos;da Yeni fiş&apos;e basın; kayıtlı kişiyi seçin ya da kapıdan
          gelenin adını yazın. Hizmet ve ürünleri ekleyin, Ödemeyi al&apos;da
          tutarı ödeme yollarına bölün. Kayıtlı kişide eksik kalan tutar borcuna
          yazılır; ödeme tarihini de seçebilirsiniz.
        </p>
      ),
      keywords: [
        "fiş",
        "satış",
        "ödeme",
        "kart",
        "nakit",
        "veresiye",
        "bahşiş",
      ],
      screens: ["till"],
      route: { view: "till" },
    },
    {
      id: "collect",
      title: "Borç tahsil etmek ve geri almak",
      summary: `${one} sayfası > Tahsil et; yanlış tahsilat aynı yerden geri alınır.`,
      body: (
        <p>
          Borçlunun sayfasında Tahsil et&apos;e basın; para önce en eski borcu
          kapatır. Yanlış girilen tahsilatı kişinin sayfasında açıp nedenini
          yazarak geri alın; borç eski hâline döner.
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
      summary: `${one} sayfası > Diğer işlemler > Aynı kişiyi birleştir.`,
      body: (
        <p>
          Kalacak kişinin sayfasını açın, Diğer işlemler&apos;den Aynı kişiyi
          birleştir&apos;i seçin ve öteki kaydı gösterin. Fişler, borç, kapora
          ve uyarılar kalan kayda geçer; öteki kayıt silinir. Yanlış kaydı
          seçtiyseniz, kalan kayda yeni bir işlem yazılana kadar Diğer
          işlemler&apos;den Birleştirmeyi geri al&apos;ı seçin.
        </p>
      ),
      keywords: ["birleştir", "mükerrer", "çift kayıt"],
      screens: ["clients"],
      route: { view: "clients" },
    },
    {
      id: "document-choices",
      title: "Belgelerde logo, telefon ve not",
      summary: "Ayarlar > Belge seçenekleri: neyin basılacağını seçin.",
      body: (
        <p>
          Ayarlar &gt; Belge seçenekleri&apos;nde logoyu ve telefonu açıp
          kapatın, belgenin altına yazılacak notu girin. Seçiminiz bundan sonra
          kesilen belgelerde geçerlidir; kesilmiş belge değişmez.
        </p>
      ),
      keywords: ["belge", "logo", "telefon", "not", "fiş", "sözleşme"],
      screens: ["settings"],
      route: { view: "settings", section: "documents" },
    },
    {
      id: "backup",
      title: "Yedek almak ve geri yüklemek",
      summary:
        "Ayarlar > Yedekleme: otomatik yedek, şimdi yedek al, geri yükle.",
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
  return articles.filter(
    ({ id }) => (id !== "package" && id !== "instalment") || shows("packages")
  );
};

export { helpOf };
