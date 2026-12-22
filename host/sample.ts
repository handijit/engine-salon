import type { SampleScript } from "@handijitcom/engine-kit/sqlite";
import {
  createSectorWriter,
  daysFrom,
  kurus,
  QTY as ONE,
  unitPrice as price,
} from "@handijitcom/engine-salon/sqlite";
import type { SectorRow } from "@handijitcom/engine-salon/sqlite";

type Row = SectorRow;

/** The host's sample: two weeks of a small salon, so that no screen opens empty. */
export const SAMPLE: SampleScript = (call, { today, on }) => {
  const write = createSectorWriter(call);
  const { add, book, card, client, closeDay, employee, move, pay } = write;
  const { product, receipt, receiptOf, service, value: listed } = write;

  const elif = employee("Elif Demir", "Usta", {
    phone: "0532 410 22 31",
  });
  const murat = employee("Murat Aksoy", "Usta");
  const zeynep = employee("Zeynep Koç", "Asistan");
  employee("Serkan Usta", "Usta", {
    earning_model: "chair_rent",
    rent_amount: kurus(8_000),
    rent_period: "monthly",
  });
  add("commission.rule", {
    name: "Hizmet primi",
    applies_to: "service",
    method: "percent",
    rate: 2_000,
  });
  add("commission.rule", {
    name: "Ürün satış primi",
    applies_to: "product",
    method: "percent",
    rate: 1_000,
  });

  const cut = service("Saç kesimi", "Saç", 450, 45);
  const blow = service("Fön", "Saç", 250, 30);
  const colour = service(
    "Kök boya",
    "Saç",
    1_400,
    [
      ["Uygulama", "apply", 30, "Usta", 60],
      ["Bekleme", "wait", 35],
      ["Yıkama ve fön", "finish", 25, "Asistan", 40],
    ],
    {
      interval_days: 35,
      care: "İki gün yıkamayın; sonra renk koruyucu şampuan kullanın.",
    }
  );
  const facial = service("Cilt bakımı", "Bakım", 1_100, 60, {
    about: "Cilt temizlenir, buharla yumuşatılır ve maske uygulanır.",
    effects: "Birkaç saat süren hafif kızarıklık olabilir.",
    care: "24 saat makyaj yapmayın, güneş koruyucu sürün.",
  });
  const bridal = service("Gelin saçı ve makyajı", "Saç", 9_000, 180);
  const manicure = service("Manikür", "El ve ayak", 350, 40);
  const laser = service("Lazer epilasyon, tüm bacak", "Bakım", 1_200, 45, {
    is_laser: true,
    interval_days: 30,
    needs: [
      { step: 1, kind: "room", qty: 1, same_as: null },
      { step: 1, kind: "device", qty: 1, same_as: null },
    ],
  });
  add("catalog.service-set", {
    name: "Bakım günü",
    steps: [
      { service: facial.id, minutes: 60, kind: "room" },
      { service: manicure.id, minutes: 40, kind: "chair" },
    ],
    price: kurus(1_300),
  });

  const shampoo = product("Onarıcı şampuan 300 ml", 380);
  const oil = product("Argan yağı 100 ml", 520);
  const tone = product("Boya 7.3 60 ml", 160, {
    stock_kind: "cabin",
    content_qty: 60 * ONE,
    critical: 5 * ONE,
  });
  const oxide = product("Oksidan %6 1 lt", 210, {
    stock_kind: "cabin",
    content_qty: 1_000 * ONE,
  });
  const polish = product("Kalıcı oje 10 ml", 180, {
    stock_kind: "cabin",
    content_qty: 10 * ONE,
  });
  service("Kalıcı oje", "El ve ayak", 500, 50, {
    recipe: [{ product: polish.id, qty: 1 * ONE, disposable: false }],
  });
  add("catalog.interval-rule", {
    name: "Lazer aralığı",
    service: laser.id,
    wait_days: 30,
    grace_days: 14,
    steps: [
      { from: 1, to: 4, days: 30 },
      { from: 5, to: 8, days: 45 },
    ],
  });
  const template = add("catalog.package-template", {
    name: "6 seans cilt bakımı",
    lines: [{ service: facial.id, sessions: 6 }],
    price: kurus(5_400),
    validity_days: 365,
    max_installments: 6,
    active: true,
  });
  const laserPackage = add("catalog.package-template", {
    name: "8 seans lazer epilasyon",
    lines: [{ service: laser.id, sessions: 8 }],
    price: kurus(7_200),
    validity_days: 540,
    max_installments: 6,
    active: true,
  });
  const formula = add("cards.template", {
    name: "Renk kartı",
    kind: "color_formula",
    fields: [
      { label: "Bekleme", kind: "number", detail: "dk", required: true },
      { label: "Not", kind: "text", required: false },
    ],
    services: [{ service: colour.id, required: false }],
    has_materials: true,
  });
  const setting = add("cards.template", {
    name: "Lazer ayarı",
    kind: "laser_setting",
    fields: [
      { label: "Enerji", kind: "number", detail: "J/cm²", required: true },
      { label: "Atım süresi", kind: "number", detail: "ms", required: true },
      { label: "Atış sayısı", kind: "number", required: false },
    ],
    services: [{ service: laser.id, required: true }],
  });
  add("documents.form", {
    name: "Cilt bakımı bilgilendirmesi",
    kind: "info_consent",
    services: [{ service: facial.id, scope: "first_session", required: true }],
  });
  add("documents.form", {
    name: "Sağlık soruları",
    kind: "health_declaration",
    fields: [
      { label: "Bilinen alerjiniz", kind: "text", required: true },
      { label: "Kullandığınız ilaç", kind: "text", required: false },
    ],
  });
  add("documents.form", {
    name: "Fotoğraf izni",
    kind: "photo_permission",
  });

  add("resources.resource", { name: "Koltuk 1", kind: "chair" });
  add("resources.resource", { name: "Koltuk 2", kind: "chair" });
  const room = add("resources.resource", { name: "Oda 1", kind: "room" });
  add("resources.resource", {
    name: "Lazer 1",
    kind: "device",
    room: room.id,
    counter_limit: 200_000,
  });

  const ayse = client("Ayşe Yılmaz", "0533 214 56 78", {
    preferred_staff: elif.id,
    warning_note: "Amonyağa duyarlı",
    source_channel: listed("source_channel", "Tavsiye"),
  });
  let fatma!: Row;
  // What she owed before the program is written on the day it began.
  on(
    daysFrom(today, -13),
    () => {
      fatma = client("Fatma Şahin", "0542 318 90 12", {
        opening_balance: kurus(600),
      });
    },
    "10:00"
  );
  const derya = client("Derya Öztürk", "0555 671 23 45", {
    source_channel: listed("source_channel", "Instagram"),
  });
  const selin = client("Selin Arslan", "0536 902 11 74");
  const ceren = client("Ceren Aktaş", "0537 640 18 52");
  // The same person written twice: the merge has a pair to show.
  client("Selin Arslan", "0312 902 11 74");

  add("party.alert", {
    client: ayse.id,
    alert_kind: listed("alert_kind", "Alerji"),
    body: "Amonyaklı boya kullanılmaz",
    requires_ack: true,
  });

  const colourCard = (who: Row, appointment: string | null, grams: number) =>
    card(
      who,
      formula,
      { Bekleme: 35 },
      {
        appointment,
        staff: elif.id,
        materials: [
          { product: tone.id, qty: grams * ONE },
          { product: oxide.id, qty: 60 * ONE },
        ],
      }
    );

  /** Ceren's session of the open day; its setting is written when it is finished. */
  const laserSession = (
    day: string,
    hour: string,
    ...transitions: string[]
  ): void => {
    const session = book(ceren, day, hour, [{ service: laser, staff: murat }]);
    move(session, "arrive", "start");
    if (transitions.length === 0) return;
    card(
      ceren,
      setting,
      { Enerji: 14, "Atım süresi": 20, "Atış sayısı": 850 },
      { appointment: session, staff: murat.id }
    );
    move(session, ...transitions);
    // Its receipt takes the session from the package; there is nothing to pay.
    pay(receiptOf(session), []);
  };

  on(
    daysFrom(today, -12),
    () => {
      call("stock.receive", {
        note: "İlk alım",
        lines: [
          {
            product: shampoo.id,
            quantity: 12 * ONE,
            unitPrice: price(210),
          },
          { product: oil.id, quantity: 8 * ONE, unitPrice: price(290) },
          { product: tone.id, quantity: 6 * ONE, unitPrice: price(95) },
          { product: oxide.id, quantity: 3 * ONE, unitPrice: price(130) },
        ],
      });
      colourCard(ayse, null, 30);
      const sold = call<{ id: string }>("packages.sell", {
        client: ceren.id,
        template: laserPackage.id,
        seller: murat.id,
      }).id;
      pay(
        call<{ receipt: string }>("packages.detail", { package: sold }).receipt,
        [["card", 7_200]]
      );
      laserSession(daysFrom(today, -12), "17:00", "complete");
      pay(receipt(ayse, [[cut, { performer: elif.id }], [blow]]), [
        ["cash", 700],
      ]);
      pay(receipt(fatma, [[colour, { performer: elif.id }]]), [["cash", 400]], {
        dueOn: daysFrom(today, -5),
      });
      closeDay();
    },
    "12:00"
  );
  on(
    daysFrom(today, -4),
    () => {
      pay(
        receipt(derya, [[facial, { performer: murat.id }]], [[shampoo]]),
        [
          ["card", 1_000],
          ["cash", 480],
        ],
        { tips: [{ staff: murat.id, amount: kurus(100), method: "cash" }] }
      );
      closeDay();
    },
    "15:00"
  );
  on(
    daysFrom(today, -3),
    () => {
      const sold = call<{ id: string }>("packages.sell", {
        client: derya.id,
        template: template.id,
        seller: murat.id,
        plan: {
          downPayment: kurus(1_800),
          count: 3,
          firstDue: daysFrom(today, -1),
        },
      }).id;
      const { receipt: open } = call<{ receipt: string }>("packages.detail", {
        package: sold,
      });
      pay(open, [["card", 1_800]]);
      call("personnel.payment.record", {
        staff: zeynep.id,
        kind: "advance",
        date: daysFrom(today, -3),
        amount: kurus(1_000),
        method: "cash",
      });
      add("leads.lead", {
        name: "Gizem Aydın",
        phone: "0535 118 20 47",
        source_channel: listed("source_channel", "Instagram"),
      });
      const asked = add("leads.lead", {
        name: "Merve Kılıç",
        phone: "0541 660 31 85",
        source_channel: listed("source_channel", "Google"),
      });
      add("leads.consultation", {
        lead: asked.id,
        consulted_on: daysFrom(today, -3),
        recommended: [facial.id],
        quote: kurus(5_400),
        result: "thinking",
        objection: listed("objection", "Fiyat"),
        return_on: today,
      });
      closeDay();
    },
    "14:00"
  );
  on(
    today,
    () => {
      add("leads.event", {
        client: selin.id,
        event_kind: listed("event_kind", "Gelin"),
        event_on: daysFrom(today, 40),
        event_time: "18:00",
        venue: "Kordon Davet",
        trial_on: daysFrom(today, 20),
        amount: kurus(12_000),
        deposit: kurus(3_000),
        people: [
          {
            name: "Selin Arslan",
            role: "Gelin",
            service: bridal.id,
            time: "12:00",
          },
          {
            name: "Nurten Arslan",
            role: "Anne",
            service: blow.id,
            time: "11:00",
          },
        ],
      });
      call("followups.add", {
        client: fatma.id,
        dueOn: today,
        detail: "Kök boya zamanını sordu",
      });
      call("stock.recommend", { client: ayse.id, product: shampoo.id });
      const sitting = book(ayse, today, "10:00", [
        { service: colour, staff: elif },
      ]);
      move(sitting, "arrive");
      laserSession(today, "09:30");
      const done = book(fatma, today, "09:00", [
        { service: manicure, staff: zeynep },
      ]);
      move(done, "arrive", "start", "complete");
      book(derya, today, "15:00", [{ service: cut, staff: elif }]);
      book(selin, today, "17:00", [{ service: blow, staff: murat }]);
      book(fatma, daysFrom(today, 1), "11:00", [
        { service: colour, staff: elif },
      ]);
      const paid = receipt(derya, [[cut, { performer: elif.id }]], [[oil]]);
      pay(paid, [["card", 970]]);
      const { id, version } = call<Row>("billing.invoice.draft", {
        receipt: paid,
      });
      call("billing.invoice.issue", { invoice: id, version });
      pay(receipt("Kapıdan gelen", [[blow]]), [["cash", 250]]);
      call("billing.collect", {
        client: fatma.id,
        amount: kurus(500),
        method: "wire_transfer",
      });
      call("billing.deposit.take", {
        client: selin.id,
        amount: kurus(300),
        method: "cash",
      });
      receipt(selin, [[colour, { performer: elif.id }], [manicure]]);
    },
    "10:00"
  );
};
