// "Geri al" of an import asks what "Sil" asks: a record used since stays, with the reason said, and
// the unused ones go with everything the import wrote beside them.
import { isImported } from "@handijitcom/engine-salon";
import { StatementSync } from "node:sqlite";

import { describe, expect, it, onTestFinished, test } from "vitest";

import { ALL_RECORDS } from "../../lib/shared/records";
import { openSalon, tl } from "../support/salon";
import type { Row } from "../support/salon";

type Salon = ReturnType<typeof openSalon>;
type Use = (salon: Salon, id: string) => unknown;
type Import = {
  readonly mapping: Readonly<Record<string, number>>;
  /** Two rows; what they name is written first. */
  readonly rows: (salon: Salon) => readonly (readonly string[])[];
  /** What uses the first one since. */
  readonly uses: Readonly<Record<string, Use>>;
};

const SIGNATURE = "data:image/png;base64,iVBORw0KGgo=";
const AT = "2026-12-23T13:00";
const someone = (salon: Salon): string => salon.client("Başka Kişi").id;
const work = (salon: Salon): Row => salon.service("Başka iş", 100);
const label = (salon: Salon, list: string): string =>
  String(salon.list(`core.${list}`).rows[0]?.["label"]);
const book = (
  salon: Salon,
  client: string,
  service: string,
  staff?: string
): string =>
  salon.call<{ id: string }>("calendar.appointment.book", {
    client,
    items: [{ service, ...(staff === undefined ? {} : { staff }) }],
    startsAt: AT,
    override: "Deneme",
  }).id;
/** Sil; what its notice needs to take it back. */
const drop = (
  salon: Salon,
  channel: string,
  id: string
): { id: string; version: number } => ({
  id,
  version: salon.call<{ version: number }>(`${channel}:remove`, {
    id,
    version: salon.get(channel, id).version,
  }).version,
});
const template = (salon: Salon): Row =>
  salon.add("cards.template", {
    name: "Boya kartı",
    kind: "color_formula",
    fields: [{ label: "Not", kind: "text", required: false }],
    services: [],
    has_materials: true,
  });

const IMPORTS: Readonly<Record<string, Import>> = {
  "party.client": {
    mapping: { name: 0, phone: 1, opening_balance: 2 },
    rows: () => [
      ["Ayşe Aktarılan", "0532 111 22 33", "250"],
      ["Burcu Aktarılan", "0532 111 22 34", "400"],
    ],
    uses: {
      appointment: (salon, id) => {
        salon.employee("Yapan Usta");
        return book(salon, id, work(salon).id);
      },
      receipt: (salon, id) =>
        salon.receipt(salon.get("party.client", id), [work(salon)]),
      package: (salon, id) =>
        salon.add("packages.package", {
          client: id,
          name: "Eski paket",
          service: work(salon).id,
          sessions: 3,
        }),
      deposit: (salon, id) =>
        salon.call("billing.deposit.take", {
          client: id,
          amount: tl(10),
          method: "cash",
        }),
    },
  },
  "staff.employee": {
    mapping: { name: 0, primary_role: 1 },
    rows: (salon) => [
      ["Seda Aktarılan", label(salon, "staff-role")],
      ["Tülay Aktarılan", label(salon, "staff-role")],
    ],
    uses: {
      appointment: (salon, id) =>
        book(salon, someone(salon), work(salon).id, id),
      receipt: (salon, id) =>
        salon.receipt("Kapıdan gelen", [work(salon), { performer: id }]),
      tip: (salon, id) =>
        salon.pay(salon.receipt("Kapıdan gelen", [work(salon)]), 100, {
          tips: [{ staff: id, amount: tl(5), method: "cash" }],
        }),
      preferred: (salon, id) => salon.client("Seven", { preferred_staff: id }),
      package: (salon, id) =>
        salon.call("packages.sell", {
          client: someone(salon),
          name: "Paket",
          lines: [{ service: work(salon).id, sessions: 2 }],
          amount: tl(100),
          seller: id,
        }),
    },
  },
  "catalog.service": {
    mapping: { name: 0, sale_price: 1, service_group: 2, duration: 3 },
    rows: (salon) => [
      ["Aktarılan fön", "350", label(salon, "service-group"), "30"],
      ["Aktarılan maşa", "400", label(salon, "service-group"), "30"],
    ],
    uses: {
      set: (salon, id) =>
        salon.add("catalog.service-set", {
          name: "Gelin seti",
          steps: [{ service: id }],
        }),
      package: (salon, id) =>
        salon.add("catalog.package-template", {
          name: "Fön paketi",
          price: tl(10),
          lines: [{ service: id, sessions: 2 }],
        }),
    },
  },
  "catalog.product": {
    mapping: { name: 0, sale_price: 1 },
    rows: () => [
      ["Aktarılan şampuan", "90"],
      ["Aktarılan krem", "120"],
    ],
    uses: {
      recipe: (salon, id) =>
        salon.service("Boya", 10, {
          recipe: [{ product: id, qty: 10_000, disposable: true }],
        }),
      goods: (salon, id) =>
        salon.call("stock.receive", {
          lines: [{ product: id, quantity: 10_000, unitPrice: 100 }],
        }),
      count: (salon, id) =>
        salon.call("stock.count", { lines: [{ product: id, counted: 5 }] }),
      card: (salon, id) =>
        salon.call("cards.card.write", {
          client: someone(salon),
          template: template(salon).id,
          answers: {},
          materials: [{ product: id, qty: 10_000 }],
        }),
    },
  },
  "packages.package": {
    mapping: { client: 0, name: 1, service: 2, sessions: 3 },
    rows: (salon) => {
      const name = String(salon.service("Manikür", 350)["name"]);
      return ["Fatma Şahin", "Gül Demir"].map((client) => [
        String(salon.client(client)["name"]),
        "Eski paket",
        name,
        "3",
      ]);
    },
    uses: {
      session: (salon, id) => {
        salon.employee("Yapan Usta");
        const { client, service } = salon.get("packages.package", id);
        const appointment = book(salon, client as string, service as string);
        for (const transition of ["start", "complete"])
          salon.call("calendar.appointment.transition", {
            appointment,
            transition,
          });
      },
    },
  },
  "leads.lead": {
    mapping: { name: 0, phone: 1, source_channel: 2 },
    rows: (salon) => [
      ["Lale Aktarılan", "0532 111 22 44", label(salon, "source-channel")],
      ["Mine Aktarılan", "0532 111 22 45", label(salon, "source-channel")],
    ],
    uses: {
      consultation: (salon, id) =>
        salon.add("leads.consultation", {
          lead: id,
          consulted_on: "2026-12-22",
          staff: salon.employee("Görüşen Usta").id,
        }),
    },
  },
  // Nothing names an old card: it stands by its summary alone.
  "cards.card": {
    mapping: { client: 0, card_on: 1, template: 2, summary: 3 },
    rows: (salon) => {
      const name = String(template(salon)["name"]);
      return ["Fatma Şahin", "Gül Demir"].map((client) => [
        String(salon.client(client)["name"]),
        "01.06.2026",
        name,
        "7.1",
      ]);
    },
    uses: {},
  },
};

type Undone = {
  readonly done: number;
  readonly skipped: readonly { readonly reason: string }[];
};
const imported = (channel: string) => {
  const { mapping, rows } = IMPORTS[channel] as Import;
  const salon = openSalon();
  const { batchId, report } = salon.call<{
    batchId: number;
    report: { rows: { id: string }[] };
  }>(`${channel}:import-commit`, {
    fileName: "liste.csv",
    mapping,
    rows: rows(salon),
  });
  const [used = "", unused = ""] = report.rows.map(({ id }) => id);
  return {
    salon,
    used,
    unused,
    undo: () => salon.call<Undone>(`${channel}:import-undo`, batchId),
  };
};
const isListed = (salon: Salon, channel: string, id: string): boolean =>
  salon.list(channel, { limit: 200 }).rows.some((row) => row.id === id);

test("every record a spreadsheet brings in is here", () => {
  expect(Object.keys(IMPORTS).sort()).toEqual(
    ALL_RECORDS.filter(isImported)
      .map(({ channel }) => channel)
      .sort()
  );
});

describe.each(Object.keys(IMPORTS))("%s", (channel) => {
  it("goes with its import while nothing uses it", () => {
    const { salon, undo, unused, used } = imported(channel);
    expect(unused).not.toBe("");
    expect(undo()).toMatchObject({ done: 2, skipped: [] });
    expect(isListed(salon, channel, used)).toBe(false);
  });

  for (const [name, use] of Object.entries((IMPORTS[channel] as Import).uses))
    it(`stays once it is used: ${name}`, () => {
      const { salon, undo, unused, used } = imported(channel);
      use(salon, used);
      const { done, skipped } = undo();
      expect(done).toBe(1);
      expect(skipped).toHaveLength(1);
      expect(skipped[0]?.reason).toMatch(/\S/u);
      expect(isListed(salon, channel, used)).toBe(true);
      expect(isListed(salon, channel, unused)).toBe(false);
      // Sil refuses it too.
      expect(
        salon.refusal(`${channel}:remove`, {
          id: used,
          version: salon.get(channel, used).version,
        })
      ).toBeDefined();
    });
});

/** What a removed record leaves behind names nobody: each writes one that names `id` and removes it. */
const LEFT_BEHIND: Readonly<Record<string, Readonly<Record<string, Use>>>> = {
  "staff.employee": {
    "a removed receipt": (salon, id) =>
      drop(
        salon,
        "billing.receipt",
        salon.receipt("Kapıdan gelen", [work(salon), { performer: id }])
      ),
    "a cancelled package sale": (salon, id) => {
      const { id: sold } = salon.call<{ id: string }>("packages.sell", {
        client: someone(salon),
        name: "Paket",
        lines: [{ service: work(salon).id, sessions: 2 }],
        amount: tl(100),
        seller: id,
      });
      salon.call("packages.cancel", { package: sold });
    },
    "a removed client": (salon, id) =>
      drop(
        salon,
        "party.client",
        salon.client("Seven", { preferred_staff: id }).id
      ),
  },
  "catalog.service": {
    "a removed receipt": (salon, id) =>
      drop(
        salon,
        "billing.receipt",
        salon.receipt("Kapıdan gelen", [salon.get("catalog.service", id)])
      ),
    "a removed set": (salon, id) =>
      drop(
        salon,
        "catalog.service-set",
        salon.add("catalog.service-set", {
          name: "Gelin seti",
          steps: [{ service: id }],
        }).id
      ),
    "a removed package template": (salon, id) =>
      drop(
        salon,
        "catalog.package-template",
        salon.add("catalog.package-template", {
          name: "Fön paketi",
          price: tl(10),
          lines: [{ service: id, sessions: 2 }],
        }).id
      ),
  },
  "catalog.product": {
    "a removed receipt": (salon, id) =>
      drop(
        salon,
        "billing.receipt",
        salon.receipt("Kapıdan gelen", [salon.get("catalog.product", id)])
      ),
    "a removed service": (salon, id) =>
      drop(
        salon,
        "catalog.service",
        salon.service("Boya", 10, {
          recipe: [{ product: id, qty: 10_000, disposable: true }],
        }).id
      ),
  },
};

describe.each(Object.keys(LEFT_BEHIND))("%s, once named", (channel) => {
  it.each(Object.entries(LEFT_BEHIND[channel] as Record<string, Use>))(
    "goes both ways after %s",
    (_name, leave) => {
      const undone = imported(channel);
      leave(undone.salon, undone.used);
      expect(undone.undo()).toMatchObject({ done: 2, skipped: [] });

      const { salon, used } = imported(channel);
      leave(salon, used);
      drop(salon, channel, used);
      expect(isListed(salon, channel, used)).toBe(false);
    }
  );
});

test("a client whose only receipt was removed goes both ways", () => {
  const { salon, undo, used } = imported("party.client");
  // Written by hand: an imported one's old debt is a movement, which Sil does not take back.
  const { id } = salon.client("Elle Yazılan");
  for (const each of [used, id])
    drop(
      salon,
      "billing.receipt",
      salon.receipt(salon.get("party.client", each), [work(salon)])
    );
  expect(undo()).toMatchObject({ done: 2, skipped: [] });
  drop(salon, "party.client", id);
  expect(isListed(salon, "party.client", id)).toBe(false);
});

test("a receipt back from its removal still names the person removed since", () => {
  const { salon, used } = imported("staff.employee");
  const receipt = salon.receipt("Kapıdan gelen", [
    work(salon),
    { performer: used },
  ]);
  const gone = drop(salon, "billing.receipt", receipt);
  drop(salon, "staff.employee", used);
  salon.call("billing.receipt:restore", gone);
  const named = { lines: [{ performerName: "Seda Aktarılan" }] };
  expect(salon.detail(receipt)).toMatchObject(named);
  salon.pay(receipt, 100);
  expect(salon.detail(receipt)).toMatchObject(named);
  expect(salon.text(salon.print("receipt", receipt).html)).toContain(
    "Seda Aktarılan"
  );
});

test("a client back from their removal still names the person removed since", () => {
  const { salon, used } = imported("staff.employee");
  const client = salon.client("Seven", { preferred_staff: used });
  const gone = drop(salon, "party.client", client.id);
  drop(salon, "staff.employee", used);
  salon.call("party.client:restore", gone);
  expect(
    salon.call("party.client.summary", { client: client.id })
  ).toMatchObject({ preferredStaff: "Seda Aktarılan" });
  const card = salon.get("party.client", client.id);
  salon.change("party.client", card, { name: "Seven Kişi" });
});

test("one who leaves is told of the clients that are still there", () => {
  const salon = openSalon();
  const person = salon.employee("Ayrılan Usta");
  const [gone] = ["Giden", "Kalan"].map((name) =>
    salon.client(name, { preferred_staff: person.id })
  ) as [Row];
  drop(salon, "party.client", gone.id);
  expect(
    salon.call("staff.leave.preview", {
      staff: person.id,
      leftOn: "2026-12-23",
    })
  ).toMatchObject({
    work: expect.arrayContaining([
      { key: "clients", label: "Onu tercih edenler", count: 1 },
    ]) as unknown,
  });
});

describe("a list's entry", () => {
  const attribute = (salon: Salon): string =>
    salon.add("core.attribute", { label: "Ense", active: true }).id;
  const role = (salon: Salon): string =>
    salon.add("core.staff-role", { label: "Deneme görevi", active: true }).id;

  it.each<[string, string, (salon: Salon) => string, Use]>([
    [
      "a service's price",
      "core.attribute",
      attribute,
      (salon, id) =>
        drop(
          salon,
          "catalog.service",
          salon.service("Ağda", 10, {
            is_regional: true,
            prices: [{ attribute: id, price: 100_000 }],
          }).id
        ),
    ],
    [
      "a package template's line",
      "core.attribute",
      attribute,
      (salon, id) =>
        drop(
          salon,
          "catalog.package-template",
          salon.add("catalog.package-template", {
            name: "Ağda paketi",
            price: tl(10),
            lines: [
              {
                service: salon.service("Ağda", 10, { is_regional: true }).id,
                attribute: id,
                sessions: 2,
              },
            ],
          }).id
        ),
    ],
    [
      "a service's step",
      "core.staff-role",
      role,
      (salon, id) =>
        drop(
          salon,
          "catalog.service",
          salon.service("Boya", 10, {
            steps: [{ name: "Sür", kind: "apply", minutes: 30, role: id }],
          }).id
        ),
    ],
    [
      "a person's card",
      "core.staff-role",
      role,
      (salon, id) =>
        drop(
          salon,
          "staff.employee",
          salon.employee("Yanlış Kişi", { primary_role: id }).id
        ),
    ],
  ])("goes after %s is removed", (_name, channel, write, leave) => {
    const salon = openSalon();
    const id = write(salon);
    leave(salon, id);
    drop(salon, channel, id);
    expect(isListed(salon, channel, id)).toBe(false);
  });

  it("comes back with the person who has it", () => {
    const salon = openSalon();
    const id = role(salon);
    const person = salon.employee("Yanlış Kişi", { primary_role: id });
    const gone = drop(salon, "staff.employee", person.id);
    drop(salon, "core.staff-role", id);
    expect(salon.call("staff.employee:restore", gone)).toMatchObject({
      primary_role: id,
    });
    expect(isListed(salon, "core.staff-role", id)).toBe(true);
  });
});

describe("what a client's own papers are called", () => {
  const TEXT = "Bu metni okudum.";
  /** A client with an alert, a photo, a card and a signed form of kinds nobody else has. */
  const papers = () => {
    const salon = openSalon();
    const client = salon.client("Giden Müşteri").id;
    const kind = salon.add("core.alert-kind", {
      label: "Deneme uyarısı",
      active: true,
    }).id;
    const angle = salon.add("core.photo-angle", {
      label: "Deneme açısı",
      active: true,
    }).id;
    const card = template(salon).id;
    const form = salon.add("documents.form", {
      name: "Deneme izni",
      kind: "disclosure",
      body: TEXT,
    }).id;
    salon.add("party.alert", { client, alert_kind: kind, body: "Dikkat" });
    const { attachments } = salon.engine().services;
    const hash = "a".repeat(64);
    attachments.putFile({
      hash,
      storedName: `${hash}.jpg`,
      size: 1,
      mime: "image/jpeg",
      extension: "jpg",
      kind: "image",
      width: 1,
      height: 1,
      thumbnail: null,
    });
    const photo = attachments.createDocument({
      entity: { type: "salon.client", id: client },
      category: "photo",
      file: { hash, fileName: "once.jpg" },
    });
    const { db } = salon.engine().data;
    const [{ code }] = salon.read<{ code: string }>(
      "SELECT code FROM salon_value_item WHERE id = ?",
      angle
    ) as [{ code: string }];
    db.prepare(
      "UPDATE attachment_document SET tag = 'before', angle = ? WHERE id = ?"
    ).run(code, photo.id);
    salon.call("cards.card.write", {
      client,
      template: card,
      answers: {},
      materials: [],
    });
    const { id: signing } = salon.call<{ id: string }>("documents.sign", {
      form,
      client,
      signerName: "Giden Müşteri",
      signature: SIGNATURE,
    });
    const kinds = [
      ["core.alert-kind", kind],
      ["core.photo-angle", angle],
      ["cards.template", card],
      ["documents.form", form],
    ] as const;
    return { salon, client, card, kinds, signing };
  };

  it("is held by the client and goes once they are removed", () => {
    const { client, kinds, salon } = papers();
    for (const [channel, id] of kinds)
      expect(
        salon.refusal(`${channel}:remove`, {
          id,
          version: salon.get(channel, id).version,
        })
      ).toBeDefined();
    drop(salon, "party.client", client);
    for (const [channel, id] of kinds) {
      drop(salon, channel, id);
      expect(isListed(salon, channel, id)).toBe(false);
    }
  });

  it("is read again when the client comes back; the signed form says its own words", () => {
    const { card, client, kinds, salon, signing } = papers();
    const gone = drop(salon, "party.client", client);
    for (const [channel, id] of kinds) drop(salon, channel, id);
    salon.call("party.client:restore", gone);
    const summary = salon.call<{ alerts: unknown; cards: { id: string }[] }>(
      "party.client.summary",
      { client }
    );
    expect(summary).toMatchObject({
      alerts: [{ kind: "Deneme uyarısı" }],
      cards: [{ name: "Boya kartı" }],
    });
    expect(salon.call("attachments.compare", { client })).toMatchObject({
      pairs: [{ label: "Deneme açısı" }],
    });
    expect(isListed(salon, "cards.template", card)).toBe(true);
    expect(
      salon.call("cards.card.start", { card: summary.cards[0]?.id })
    ).toMatchObject({ template: { name: "Boya kartı" } });
    // The form is not asked for again; what was signed is as it was.
    expect(isListed(salon, "documents.form", kinds[3][1])).toBe(false);
    expect(salon.call("documents.ofClient", { client })).toMatchObject([
      { name: "Deneme izni", status: "signed" },
    ]);
    const printed = salon.text(salon.print("consent", signing).html);
    expect(printed).toContain("Deneme izni");
    expect(printed).toContain(TEXT);
  });

  it("leaves a new card template its name", () => {
    const { card, client, salon } = papers();
    const gone = drop(salon, "party.client", client);
    drop(salon, "cards.template", card);
    const newer = template(salon).id;
    salon.call("party.client:restore", gone);
    expect(isListed(salon, "cards.template", newer)).toBe(true);
    expect(isListed(salon, "cards.template", card)).toBe(false);
    expect(salon.call("party.client.summary", { client })).toMatchObject({
      cards: [{ name: "Boya kartı" }],
    });
  });
});

/** Every query answered while `work` runs. */
const askedDuring = (work: () => void): ReadonlySet<string> => {
  const asked = new Set<string>();
  const { all, get } = StatementSync.prototype;
  const stop = (): void => {
    Object.assign(StatementSync.prototype, { all, get });
  };
  onTestFinished(stop);
  const watched = (answer: (...params: never[]) => unknown) =>
    function (this: StatementSync, ...params: never[]): unknown {
      asked.add(this.sourceSQL);
      return answer.apply(this, params);
    };
  Object.assign(StatementSync.prototype, {
    all: watched(all as never),
    get: watched(get as never),
  });
  work();
  stop();
  return asked;
};

/** A search by a kind or a state alone goes through every paper there is, as a scan does. */
const WHOLE =
  /^SCAN |^SEARCH .*\((?:(?:\w+_)?(?:type|kind|status|state|code)=\?(?: AND )?)+\)$/u;
/** The table a plan names, by its short name in the query or its own. */
const tableOf = (sql: string, name: string): string =>
  [
    ...sql.matchAll(/(?:FROM|JOIN)\s+(\w+)(?:\([^)]*\))?\s+(?:AS\s+)?(\w+)/gu),
  ].find(([, , short]) => short === name)?.[1] ?? name;
const wholeReads = (salon: Salon, asked: ReadonlySet<string>): string[] => [
  ...new Set(
    [...asked].flatMap((sql) =>
      (
        salon.engine().data.db.prepare(`EXPLAIN QUERY PLAN ${sql}`).all() as {
          detail: string;
        }[]
      ).flatMap(({ detail }) =>
        WHOLE.test(detail) ? [tableOf(sql, detail.split(" ")[1] as string)] : []
      )
    )
  ),
];

test("an import taken back finds what uses each row by its id, however many papers there are", () => {
  const read = Object.keys(IMPORTS).flatMap((channel) => {
    const { salon, undo } = imported(channel);
    const asked = askedDuring(() => {
      expect(undo()).toMatchObject({ done: 2 });
    });
    expect(asked.size).toBeGreaterThan(5);
    return wholeReads(salon, asked);
  });
  // What does not grow with the salon's years: the undone movement's own rows (`c`, `n`), the value
  // lists, the services' sets, packages and materials, the devices, the warehouse, the last line of
  // the journal and the ties between people. The receipts' lines have no index of their people: they
  // are walked once for each person, of whom a salon has few.
  expect([...new Set(read)].toSorted()).toEqual([
    "(subquery-1)",
    "CONSTANT",
    "c",
    "data_journal",
    "json_each",
    "n",
    "party_contact_link",
    "product_product_fts",
    "salon_package_template_line",
    "salon_receipt_line",
    "salon_resource_profile",
    "salon_service_recipe",
    "salon_service_set_step",
    "salon_value_item",
    "stock_warehouse",
  ]);
});

describe("a person an import brought in", () => {
  const columns = (salon: Salon): string[] =>
    salon
      .call<{ columns: { name: string }[] }>("calendar.day", {
        from: "2026-12-23",
        to: "2026-12-23",
      })
      .columns.map(({ name }) => name);
  /** Whether the plan still takes an appointment for them. */
  const placeOf = (salon: Salon): unknown =>
    salon.read(
      "SELECT status FROM scheduling_resource WHERE name = ?",
      "Seda Aktarılan"
    );

  it("leaves the plan and the calendar with the import", () => {
    const { salon, undo } = imported("staff.employee");
    expect(columns(salon)).toContain("Seda Aktarılan");
    expect(placeOf(salon)).toEqual([{ status: "in_service" }]);
    undo();
    expect(columns(salon)).not.toContain("Seda Aktarılan");
    expect(placeOf(salon)).toEqual([{ status: "broken" }]);
  });

  it("is still named where an older version took them back", () => {
    const { salon, used } = imported("staff.employee");
    const service = work(salon);
    const client = salon.client("Seven Kişi", { preferred_staff: used });
    const receipt = salon.receipt(client, [service, { performer: used }]);
    salon.pay(receipt, 100, {
      tips: [{ staff: used, amount: tl(5), method: "cash" }],
    });
    const { id: sold } = salon.call<{ id: string }>("packages.sell", {
      client: client.id,
      name: "Paket",
      lines: [{ service: service.id, sessions: 2 }],
      amount: tl(100),
      seller: used,
    });
    const visit = book(salon, client.id, service.id, used);
    // As version 1.1.6 took back an import: the card alone, whoever named it.
    const { staff } = salon.engine().services.employee;
    staff.remove(
      used as never,
      (staff.get(used as never) as { version: number }).version
    );
    salon.world.restart();

    const NAME = "Seda Aktarılan";
    expect(salon.detail(receipt)).toMatchObject({
      lines: [{ performerName: NAME }],
      tips: [{ staffName: NAME }],
    });
    expect(salon.call("packages.detail", { package: sold })).toMatchObject({
      sellerName: NAME,
    });
    expect(
      salon.call("party.client.summary", { client: client.id })
    ).toMatchObject({ preferredStaff: NAME });
    expect(salon.text(salon.print("receipt", receipt).html)).toContain(NAME);
    // The visit is still in the calendar, on their own column; no new one is planned for them.
    expect(columns(salon)).toContain(NAME);
    expect(
      salon.call("calendar.appointment.detail", { appointment: visit })
    ).toBeDefined();
    expect(placeOf(salon)).toEqual([{ status: "broken" }]);
  });
});
