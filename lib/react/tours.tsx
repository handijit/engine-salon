import { tourTargets } from "@handijitcom/app-kit/react";
import type { GuidedTour, GuidedTourStep } from "@handijitcom/app-kit/react";
import type { SalonProgramDefinition } from "@handijitcom/engine-salon";
import { TourMotion } from "@handijitcom/ui";

import { MENU, SETTINGS_ITEM } from "./menu";
import type { Route } from "./routes";

/** A person who waits on Bugün: the name is the way in. */
const WAITING_ROW = ".hd-home__row-title";

type Tour = GuidedTour<Route>;
type Program = Pick<
  SalonProgramDefinition,
  "isModuleOn" | "menu" | "name" | "shows" | "term"
>;
type MenuId = keyof typeof MENU;

const { action, button, firstRow, listRow, menu, nextStep, tab } = tourTargets;
const CLICK = <TourMotion variant="click" />;
const TYPE = <TourMotion variant="type" />;
const PRINT = <TourMotion variant="print" />;

/** What each menu item is for, as the general tour tells it. */
const ABOUT: Readonly<Record<MenuId, string>> = {
  today:
    "İçeride kim var, sırada kim var, kasada ne bekliyor: hepsi burada. Bir kutuya basınca listesi açılır.",
  calendar:
    "Randevular çalışanlara göre yan yana durur. Boş saate basarak randevu verirsiniz.",
  till: "Biten işlerin ödemesini burada alır, akşam kasayı burada kapatırsınız.",
  clients: "Herkesin geçmişi, uyarıları, notları ve borcu kendi sayfasındadır.",
  followups:
    "Aranması gerekenler ve soranlar burada birikir; listeyi program hazırlar.",
  packages: "Satılan paketler, kalan seanslar ve taksitler buradadır.",
  products:
    "Rafta ve kabinde ne kaldığı burada durur; kullanılan malzeme kendiliğinden düşer.",
  staff: "Çalışanların izinleri, primi ve kalan alacağı buradadır.",
  services: "Hizmetlerinizi, sürelerini ve fiyatlarını buraya yazarsınız.",
  places:
    "Koltuk, oda ve cihazlar buradadır; randevu verilirken boş olanı bulunur.",
  reports: "Satışı, doluluğu ve primi istediğiniz tarihlerle görürsünüz.",
};

/**
 * The guided tours (TASARIM section 11): the general one first, then one for each main task. A
 * step names its page's tab: a page open behind comes back on the tab it was left on.
 */
const toursOf = (program: Program): readonly Tour[] => {
  const { term, isModuleOn, shows } = program;
  const lower = (key: string): string => term(key).toLocaleLowerCase("tr-TR");
  const nameOf = (id: MenuId): string => {
    const { term: key, label } = MENU[id];
    return key === undefined ? label : term(key);
  };
  const general: Tour = {
    id: "general",
    title: "Programı tanıyın",
    summary: "Bölümler ve günlük işin sırası; iki dakika.",
    steps: [
      ...program.menu.map((id): GuidedTourStep<Route> => ({
        id,
        target: menu(nameOf(id)),
        title: nameOf(id),
        content: ABOUT[id],
        placement: "right",
        route: MENU[id].route,
        ...(id === "today" ? { animation: CLICK } : {}),
      })),
      {
        id: SETTINGS_ITEM.id,
        target: menu("Ayarlar"),
        title: "Ayarlar",
        content:
          "Firma bilgileriniz, yedekleme, içe ve dışa aktarma ve programın genel ayarları buradadır.",
        placement: "right",
        route: SETTINGS_ITEM.route,
      },
      {
        id: "help",
        target: menu("Yardım"),
        title: "Yardım",
        content:
          "Konular ve bu turlar Yardım’dadır. F1 tuşu da açar; önce bulunduğunuz ekranın konusunu gösterir.",
        placement: "right",
        route: { view: "today" },
      },
    ],
  };
  const calendar: readonly Tour[] = [
    {
      id: "appointment",
      title: "Randevu verin",
      summary: `${term("client")}, hizmet ve uygun saat.`,
      steps: [
        {
          id: "book",
          target: button("Randevu ver"),
          title: "Randevu ver",
          content: `${term("client")} ve hizmeti seçin. Program çalışanı, odası ve cihazı birlikte boş olan saatleri gösterir; birine basıp kaydedin.`,
          route: { view: "calendar", tab: "calendar" },
          animation: CLICK,
        },
        {
          id: "reason",
          target: tab("Kurallar"),
          title: "Dolu ya da erken bir saat",
          content:
            "Yazdığınız saat çakışıyorsa ya da erkense program nedenini sorar; yazınca randevu verilir. Kurallar bu sekmededir.",
          route: { view: "calendar", tab: "calendar" },
        },
      ],
    },
    {
      id: "walk-in",
      title: "Kapıdan geleni sıraya alın",
      summary: "İlk boş çalışana yazılır.",
      steps: [
        {
          id: "walk-in",
          target: button("Kapıdan gelen"),
          title: "Kapıdan gelen",
          content:
            "Hizmeti seçip adını yazın. Program ilk boşalan çalışanı bulur ve gelen kişiyi sıraya alır. F3 tuşu da açar.",
          route: { view: "calendar", tab: "calendar" },
          animation: TYPE,
        },
      ],
    },
    {
      id: "visit",
      title: "Geleni karşılayın, ödemesini alın",
      summary: "Geldi, sonra Ödemeyi al.",
      steps: [
        {
          id: "waiting",
          target: WAITING_ROW,
          title: "Sıradaki kişiyi açın",
          content:
            "Bugün’de bekleyen kişinin adına basın. Uyarısı varsa önce onu okursunuz.",
          route: { view: "today" },
          animation: CLICK,
        },
        {
          id: "steps",
          target: nextStep,
          title: "Düğme sıradaki adımı söyler",
          content:
            "Sağ üstteki düğme önce Geldi, sonra Ödemeyi al olur; randevu tamamlanır ve fişi açılır. Süre tutmak için Diğer işlemler’de Başlat durur. Yapılanı yazmanız gerekiyorsa Aynısını kullan son kaydı getirir.",
          route: { view: "today" },
          open: WAITING_ROW,
        },
      ],
    },
  ];
  const payments: readonly Tour[] = [
    {
      id: "pay",
      title: "Ödemeyi alın",
      summary: "Birden çok ödeme, bahşiş ve veresiye.",
      steps: [
        {
          id: "pending",
          target: tab("Bekleyen fişler"),
          title: "Bekleyen fişler",
          content:
            "Ödemesi alınmamış fişler buradadır. Fişi açıp Ödemeyi al’a basın.",
          route: { view: "till", tab: "pending" },
          animation: CLICK,
        },
        {
          id: "new",
          target: action(`Yeni ${lower("receipt")}`),
          title: "Tutarı bölün",
          content:
            "Ödeme ekle ile bir kısmını nakit, kalanını kartla alırsınız. Eksik kalan tutar kayıtlı kişinin borcuna, seçtiğiniz ödeme tarihiyle yazılır. Randevusuz satış için fişi buradan açın.",
          route: { view: "till", tab: "pending" },
        },
      ],
    },
    {
      id: "invoice",
      title: "Fatura kesin",
      summary: "Kapanan fişten fatura ve e-Fatura dosyası.",
      steps: [
        {
          id: "today",
          target: tab("Bugünkü fişler"),
          title: "Kapanan fişi açın",
          content:
            "Ödemesi alınan fişin sağ üstünde Fatura kes durur; bilgiler kişinin sayfasından gelir.",
          route: { view: "till", tab: "today" },
          animation: CLICK,
        },
        {
          id: "invoices",
          target: tab("Faturalar"),
          title: "e-Fatura dosyası",
          content:
            "Faturayı açıp e-Fatura XML olarak kaydedin ya da alanları e-Arşiv portalına aktarın. Eksik bilgi varsa nerede düzelteceğinizi görürsünüz.",
          route: { view: "till", tab: "invoices" },
          animation: PRINT,
        },
      ],
    },
    {
      id: "collect",
      title: "Borç tahsil edin",
      summary: "Borçlular listesi ve Tahsil et.",
      steps: [
        {
          id: "debtors",
          target: tab("Borçlular"),
          title: "Borçlular",
          content:
            "Borcu olanlar ödeme tarihiyle sıralanır; geçen tarihler kırmızı görünür.",
          route: { view: "clients", tab: "debtors" },
        },
        {
          id: "row",
          target: listRow,
          title: "Tahsil et",
          content:
            "Satıra basıp sayfayı açın, sağ üstte Tahsil et’e basın. Alınan para önce en eski borcu kapatır.",
          route: { view: "clients", tab: "debtors" },
          animation: CLICK,
        },
      ],
    },
    {
      id: "day-end",
      title: "Gün sonu yapın",
      summary: "Kasayı sayın, farkı yazın, kapatın.",
      steps: [
        {
          id: "blockers",
          target: tab("Bekleyen fişler"),
          title: "Önce bekleyenler",
          content:
            "Ödemesi alınmamış fiş kalmışken gün kapanmaz. Önce bu sekmeyi bitirin.",
          route: { view: "till", tab: "pending" },
        },
        {
          id: "count",
          target: button("Gün sonu"),
          title: "Gün sonu",
          content:
            "Kasadaki parayı sayıp yazın. Fark varsa nedenini yazar, kasayı kapatırsınız; tutanağı yazdırabilirsiniz. Kapanan gün değişmez.",
          route: { view: "till", tab: "pending" },
          animation: TYPE,
        },
      ],
    },
  ];
  const followups: readonly Tour[] = [
    {
      id: "call",
      title: "Aranacakları arayın",
      summary: "Listeden arayın, randevu verin.",
      steps: [
        {
          id: "due",
          target: tab("Aranacaklar"),
          title: "Aranacaklar",
          content:
            "Boyası geçen, paketi biten ya da uzun süredir gelmeyenler burada nedeniyle durur.",
          route: { view: "followups", tab: "due" },
        },
        {
          id: "row",
          target: listRow,
          title: "Randevu ver ya da ertele",
          content:
            "Satırdaki Randevu ver ile hemen randevu yazarsınız. Ulaşamadıysanız başka güne bırakın; o gün yeniden çıkar.",
          route: { view: "followups", tab: "due" },
          animation: CLICK,
        },
      ],
    },
  ];
  const leads: readonly Tour[] = [
    {
      id: "lead",
      title: "Başvuruyu görüşmeye alın",
      summary: "Ön görüşme, çekince ve dönüş günü.",
      steps: [
        {
          id: "new",
          target: action(`Yeni ${lower("lead")}`),
          title: `Yeni ${lower("lead")}`,
          content:
            "Telefonla ya da mesajla soranı buraya yazın. Elinizde Excel listesi varsa Ayarlar › İçe ve dışa aktarma’dan alın.",
          route: { view: "followups", tab: "leads" },
          animation: TYPE,
        },
        {
          id: "row",
          target: listRow,
          title: "Ön görüşme yaz",
          content:
            "Satıra basıp açın. Neyi önerdiğinizi, çekincesini ve dönüş gününü yazın; o gün aranacaklara düşer.",
          route: { view: "followups", tab: "leads" },
          animation: CLICK,
        },
      ],
    },
  ];
  const packages: readonly Tour[] = [
    {
      id: "package",
      title: "Paket satın ve seans düşün",
      summary: "Satış, sözleşme, taksit ve dondurma.",
      steps: [
        {
          id: "sell",
          target: action(`${term("package")} sat`),
          title: `${term("package")} sat`,
          content:
            "Kişiyi, paketi ve taksit sayısını seçin; Sat ve ödemeyi al sözleşmeyi yazdırır, ödemeye geçer. Seans her gelişte paketten kendiliğinden düşer.",
          route: { view: "packages", tab: "packages" },
          animation: CLICK,
        },
        {
          id: "row",
          target: listRow,
          title: "Dondur, uzat, iade et",
          content:
            "Paketi açınca Diğer işlemler’de dondurma, süre uzatma ve iade durur. Dondurulan günler son kullanma tarihine eklenir.",
          route: { view: "packages", tab: "packages" },
        },
      ],
    },
    {
      id: "instalment",
      title: "Geciken taksiti alın",
      summary: "Taksitler listesinden tahsil edin.",
      steps: [
        {
          id: "instalments",
          target: tab("Taksitler"),
          title: "Taksitler",
          content:
            "Günü gelen ve geçen taksitler buradadır. Satırdaki Tahsil et ile parayı alırsınız.",
          route: { view: "packages", tab: "installments" },
          animation: CLICK,
        },
      ],
    },
  ];
  const events: readonly Tour[] = [
    {
      id: "event",
      title: `${term("eventFile")} açın`,
      summary: "Gün, kişiler, kapora ve plan.",
      steps: [
        {
          id: "new",
          target: action(`Yeni ${lower("eventFile")}`),
          title: `Yeni ${lower("eventFile")}`,
          content:
            "Günü, anlaşılan tutarı ve kaporayı yazın. Hazırlık işleri güne göre kendiliğinden sıralanır.",
          route: { view: "packages", tab: "events" },
          animation: TYPE,
        },
        {
          id: "row",
          target: listRow,
          title: "Planı yazdırın",
          content:
            "Dosyayı açınca kaporayı alır, kişileri saatleriyle yazar ve o günün planını yazdırırsınız.",
          route: { view: "packages", tab: "events" },
          animation: PRINT,
        },
      ],
    },
  ];
  const photos: readonly Tour[] = [
    {
      id: "photos",
      title: "Önce ve sonra fotoğrafları",
      summary: "Aynı açıdan yan yana.",
      steps: [
        {
          id: "client",
          target: listRow,
          title: "Kişinin sayfasını açın",
          content:
            "Satıra basın. İzin formunu Formlar sekmesinde bir kez imzalatmanız yeter.",
          route: { view: "clients", tab: "clients" },
          animation: CLICK,
        },
        {
          id: "photos",
          target: tab("Fotoğraflar"),
          title: "Fotoğraf ekle",
          content:
            "Önceyi ve sonrayı bu sekmede aynı açıyla ekleyin; ikisi yan yana durur.",
          route: { view: "clients", tab: "clients" },
          open: firstRow,
        },
      ],
    },
  ];
  const commission: readonly Tour[] = [
    {
      id: "commission",
      title: "Ayın primini hesaplayın",
      summary: "Hesaplayın, onaylayın, hesapta görün.",
      steps: [
        {
          id: "month",
          target: action("Diğer işlemler"),
          title: "Ayın primini hesapla",
          content:
            "Ay bitince bu menüden Ayın primini hesapla’yı seçin. Kişi kişi tutarı görür, aynı ekranda onaylarsınız.",
          route: { view: "staff", tab: "people" },
          animation: CLICK,
        },
        {
          id: "account",
          target: listRow,
          title: "Kalan alacağı",
          content:
            "Onaylanan prim, avans ve ödemeler çalışanın sayfasında birlikte durur.",
          route: { view: "staff", tab: "people" },
        },
      ],
    },
  ];
  return [
    general,
    ...(isModuleOn("calendar") ? calendar : []),
    ...payments,
    ...(isModuleOn("followups") ? followups : []),
    ...(isModuleOn("leads") ? leads : []),
    ...(isModuleOn("leads") && shows("packages") ? events : []),
    ...(shows("packages") ? packages : []),
    ...(isModuleOn("attachments") ? photos : []),
    ...(isModuleOn("commission") ? commission : []),
  ];
};

export { toursOf };
