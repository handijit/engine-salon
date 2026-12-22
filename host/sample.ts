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

  const elif = employee("Elif Demir", "Usta", { phone: "0532 410 22 31" });
  const murat = employee("Murat Aksoy", "Usta");
  employee("Zeynep Koç", "Asistan");

  const cut = service("Saç kesimi", "Saç", 450, 45);
  const blow = service("Fön", "Saç", 250, 30);
  const colour = service("Kök boya", "Saç", 1_400, 90, {
    steps: [
      { name: "Uygulama", kind: "apply", minutes: 30 },
      { name: "Bekleme", kind: "wait", minutes: 35 },
      { name: "Yıkama ve fön", kind: "finish", minutes: 25 },
    ],
  });
  const facial = service("Cilt bakımı", "Bakım", 1_100, 60);
  const manicure = service("Manikür", "El ve ayak", 350, 40);
  service("Kalıcı oje", "El ve ayak", 500, 50);
  add("catalog.service-set", {
    name: "Bakım günü",
    steps: [{ service: facial.id }, { service: manicure.id }],
    price: kurus(1_300),
  });

  const shampoo = product("Onarıcı şampuan 300 ml", 380);
  const oil = product("Argan yağı 100 ml", 520);
  product("Oksidan %6 1 lt", 210, { stock_kind: "cabin" });

  add("resources.resource", { name: "Koltuk 1", kind: "chair" });
  add("resources.resource", { name: "Koltuk 2", kind: "chair" });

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
  // The same person written twice: the merge has a pair to show.
  client("Selin Arslan", "0312 902 11 74");

  add("party.alert", {
    client: ayse.id,
    alert_kind: listed("alert-kind", "Alerji"),
    body: "Amonyaklı boya kullanılmaz",
    requires_ack: true,
  });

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
    today,
    () => {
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
