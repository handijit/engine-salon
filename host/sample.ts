import type { SampleScript } from "@handijitcom/engine-kit/sqlite";

type Row = { readonly id: string; readonly version: number };

/** `day` moved by whole days. */
const daysFrom = (day: string, count: number): string =>
  new Date(Date.parse(`${day}T00:00:00Z`) + count * 86_400_000)
    .toISOString()
    .slice(0, 10);

/** Kuruş of a lira amount, and ten-thousandths of a lira for a unit price. */
const kurus = (lira: number): number => lira * 100;
const price = (lira: number): number => lira * 10_000;

/** The scale amounts of a card, a form's number and a stock movement are kept in. */
const ONE = 10_000;

/** The host's sample: two weeks of a small salon, so that no screen opens empty. */
export const SAMPLE: SampleScript = (call, { today, on }) => {
  const add = (channel: string, values: Record<string, unknown>): Row =>
    call<{ row: Row }>(`${channel}:save`, values).row;
  const listed = (list: string, label: string): string => {
    const { rows } = call<{ rows: { id: string; label: string }[] }>(
      `core.${list}:list`,
      { limit: 200 }
    );
    const row = rows.find((each) => each.label === label);
    if (row === undefined) throw new Error(`${list}: no "${label}"`);
    return row.id;
  };

  const employee = (name: string, role: string, more = {}): Row =>
    add("staff.employee", {
      name,
      primary_role: listed("staff-role", role),
      hours: [1, 2, 3, 4, 5, 6].map((day) => ({
        day: String(day),
        start: "09:00",
        end: "19:00",
      })),
      ...more,
    });
  const service = (
    name: string,
    group: string,
    lira: number,
    minutes: number,
    more = {}
  ): Row =>
    add("catalog.service", {
      name,
      service_group: listed("service-group", group),
      sale_price: price(lira),
      vat_rate: 2_000,
      steps: [{ name: "Uygulama", kind: "apply", minutes }],
      ...more,
    });
  const product = (name: string, lira: number, more = {}): Row =>
    add("catalog.product", {
      name,
      sale_price: price(lira),
      vat_rate: 2_000,
      stock_kind: "retail",
      ...more,
    });
  const client = (name: string, phone: string, more = {}): Row =>
    add("party.client", { name, phone, ...more });

  type Line = readonly [Row, Record<string, unknown>?];
  const receipt = (
    who: Row | string,
    services: readonly Line[],
    products: readonly Line[] = []
  ): string => {
    const { id } = add(
      "billing.receipt",
      typeof who === "string" ? { walk_in_name: who } : { client: who.id }
    );
    const lines = [
      ...services.map(([item, more]) => ({ kind: "service", item, more })),
      ...products.map(([item, more]) => ({ kind: "product", item, more })),
    ];
    for (const { kind, item, more } of lines)
      call("billing.receipt.addLine", {
        receipt: id,
        kind,
        item: item.id,
        ...more,
      });
    return id;
  };
  const pay = (
    id: string,
    payments: readonly (readonly ["cash" | "card" | "wire_transfer", number])[],
    more: Record<string, unknown> = {}
  ): void => {
    call("billing.receipt.pay", {
      receipt: id,
      payments: payments.map(([method, lira]) => ({
        method,
        amount: kurus(lira),
      })),
      ...more,
    });
  };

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
  const colour = service("Kök boya", "Saç", 1_400, 90, {
    steps: [
      { name: "Uygulama", kind: "apply", minutes: 30 },
      { name: "Bekleme", kind: "wait", minutes: 35 },
      { name: "Yıkama ve fön", kind: "finish", minutes: 25 },
    ],
    interval_days: 35,
    care: "İki gün yıkamayın; sonra renk koruyucu şampuan kullanın.",
  });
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
  service("Kalıcı oje", "El ve ayak", 500, 50);
  add("catalog.service-set", {
    name: "Bakım günü",
    steps: [{ service: facial.id }, { service: manicure.id }],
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
  add("cards.template", {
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
    source_channel: listed("source-channel", "Tavsiye"),
  });
  const fatma = client("Fatma Şahin", "0542 318 90 12", {
    opening_balance: kurus(600),
  });
  const derya = client("Derya Öztürk", "0555 671 23 45", {
    source_channel: listed("source-channel", "Instagram"),
  });
  const selin = client("Selin Arslan", "0536 902 11 74");
  const ceren = client("Ceren Aktaş", "0537 640 18 52");
  // The same person written twice: the merge has a pair to show.
  client("Selin Arslan", "0312 902 11 74");

  add("party.alert", {
    client: ayse.id,
    alert_kind: listed("alert-kind", "Alerji"),
    body: "Amonyaklı boya kullanılmaz",
    requires_ack: true,
  });

  const [waited] = call<{ fields: { code: string }[] }>("cards.card.start", {
    client: ayse.id,
    template: formula.id,
  }).fields;
  type Visit = { readonly id: string };
  const book = (
    who: Row,
    day: string,
    hour: string,
    items: readonly { service: Row; staff?: Row }[],
    more: Record<string, unknown> = {}
  ): string =>
    call<Visit>("calendar.appointment.book", {
      client: who.id,
      startsAt: `${day}T${hour}`,
      items: items.map((item) => ({
        service: item.service.id,
        ...(item.staff === undefined ? {} : { staff: item.staff.id }),
      })),
      override: "Örnek",
      ...more,
    }).id;
  const move = (appointment: string, ...transitions: string[]): void => {
    for (const transition of transitions)
      call("calendar.appointment.transition", {
        appointment,
        transition,
        override: "Örnek",
      });
  };
  const colourCard = (who: Row, appointment: string | null, grams: number) =>
    call("cards.card.write", {
      client: who.id,
      template: formula.id,
      appointment,
      staff: elif.id,
      answers: { [(waited as { code: string }).code]: 35 * ONE },
      materials: [
        { product: tone.id, qty: grams * ONE },
        { product: oxide.id, qty: 60 * ONE },
      ],
    });

  /** Ceren's session of the open day; its setting is written when it is finished. */
  const laserSession = (
    day: string,
    hour: string,
    ...transitions: string[]
  ): void => {
    const session = book(ceren, day, hour, [{ service: laser, staff: murat }]);
    move(session, "arrive", "start");
    if (transitions.length === 0) return;
    const [card] = call<{ template: string }[]>("cards.ofAppointment", {
      appointment: session,
    });
    const { fields } = call<{ fields: { code: string }[] }>(
      "cards.card.start",
      { client: ceren.id, template: card?.template }
    );
    call("cards.card.write", {
      client: ceren.id,
      template: card?.template,
      appointment: session,
      staff: murat.id,
      answers: Object.fromEntries(
        fields.map(({ code }, index) => [
          code,
          ([14, 20, 850][index] ?? 0) * ONE,
        ])
      ),
      materials: [],
    });
    move(session, ...transitions);
    // Its receipt takes the session from the package; there is nothing to pay.
    pay(call<Row>("billing.receipt.open", { appointment: session }).id, []);
  };

  const closeDay = (): void => {
    const { tills } = call<{
      tills: { summary: { session: { id: string }; expected: number } }[];
    }>("treasury.session.read");
    call("treasury.session.close", {
      counts: tills.map(({ summary }) => ({
        sessionId: summary.session.id,
        counted: summary.expected,
      })),
    });
  };

  on(
    daysFrom(today, -12),
    () => {
      call("stock.receive", {
        note: "İlk alım",
        lines: [
          { product: shampoo.id, quantity: 12 * ONE },
          { product: oil.id, quantity: 8 * ONE },
          { product: tone.id, quantity: 6 * ONE },
          { product: oxide.id, quantity: 3 * ONE },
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
        source_channel: listed("source-channel", "Instagram"),
      });
      const asked = add("leads.lead", {
        name: "Merve Kılıç",
        phone: "0541 660 31 85",
        source_channel: listed("source-channel", "Google"),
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
        event_kind: listed("event-kind", "Gelin"),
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
        { service: manicure, staff: murat },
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
