import { describe, expect, it } from "vitest";

import { openSalon, price, tl } from "../support/salon";
import type { Row, Salon } from "../support/salon";

type Page = {
  rows: { values: Record<string, unknown> }[];
};
const report = (
  salon: Salon,
  id: string,
  more: Record<string, unknown> = {}
): Record<string, unknown>[] =>
  salon
    .call<Page>("dashboard.report.page", { id, request: more })
    .rows.map(({ values }) => values);

/** A day of a salon: a cut done, one missed, a package used, a product sold and refunded. */
const day = () => {
  const salon = openSalon();
  const { call, client, employee, item, pay, product, receipt, service } =
    salon;
  const usta = employee("Hakan");
  const cream = product("Krem", 300, {
    purchase_price: price(100),
    opening: 100_000,
  });
  const cut = service("Kesim", 600, {
    recipe: [{ product: cream.id, qty: 1_000, disposable: false }],
  });
  const derya = client("Derya", {
    source_channel: item("source-channel", "Instagram"),
  });
  const book = (hour: string, who: Row): string =>
    call<{ id: string }>("calendar.appointment.book", {
      client: who.id,
      items: [{ service: cut.id, staff: usta.id }],
      startsAt: `2026-12-22T${hour}:00`,
    }).id;
  const done = book("12", derya);
  const gone = book("14", client("Ayşe"));
  const move = (appointment: string, transition: string, more = {}): void => {
    call("calendar.appointment.transition", {
      appointment,
      transition,
      ...more,
    });
  };
  salon.clock.now += 10 * 60_000;
  move(done, "start");
  move(done, "complete");
  move(gone, "cancel", { reason: item("cancel-reason", "Müşteri istedi") });
  const { id } = call<{ id: string }>("billing.receipt.open", {
    appointment: done,
  });
  pay(id, 600, { tips: [{ staff: usta.id, amount: tl(50), method: "cash" }] });
  const shop = receipt(derya, [cream, { seller: usta.id }]);
  pay(shop, 300);
  return { ...salon, book, cut, derya, move, usta };
};

describe("the reports", () => {
  it("count the day's work, its people and what is left of it", () => {
    const salon = day();
    const { usta } = salon;
    const occupancy = report(salon, "occupancy", {
      filters: { period: { from: "2026-12-22", to: "2026-12-22" } },
    });
    expect(occupancy).toMatchObject([
      { name: "Hakan", kind: "Çalışan", times: 1, busy_minutes: 30 },
    ]);
    const [{ open_minutes: open, filled }] = occupancy as [
      { open_minutes: number; filled: number },
    ];
    expect(open).toBeGreaterThan(0);
    expect(filled).toBe(Math.floor((30 * 10_000) / open));
    expect(report(salon, "hours")).toMatchObject([
      { hour: "12:00", count: 1, waited: 10 },
    ]);
    expect(
      report(salon, "missed", { filters: { staff: usta.id } })
    ).toMatchObject([
      { status: "İptal", reason: "Müşteri istedi", staff: "Hakan" },
    ]);
    expect(report(salon, "performance")).toMatchObject([
      {
        staff: "Hakan",
        jobs: 1,
        service_amount: tl(600),
        product_amount: tl(300),
        tips: tl(50),
      },
    ]);
    expect(report(salon, "profit")).toEqual(
      expect.arrayContaining([
        // 0,1 piece of a cream bought for 100 TL with its VAT.
        expect.objectContaining({
          name: "Kesim",
          net: tl(500),
          cost: 833,
          profit: tl(500) - 833,
        }),
        expect.objectContaining({
          name: "Krem",
          net: tl(250),
          cost: 8_333,
          profit: tl(250) - 8_333,
        }),
      ])
    );
    expect(report(salon, "materials")).toMatchObject([
      { product: "Krem", quantity: 1_000, amount: 833 },
    ]);
    expect(report(salon, "stock")).toMatchObject([
      { name: "Krem", quantity: 89_000, amount: 74_167 },
    ]);
    expect(
      report(salon, "sales", { grouping: "source_channel" })
    ).toMatchObject([{ source_channel: "Instagram", total: tl(900) }]);
  });

  it("follow a package, an application and a call to what came of them (S11)", () => {
    const salon = day();
    const { add, call, cut, item } = salon;
    const lead = (name: string, phone: string): Row =>
      add("leads.lead", {
        name,
        phone,
        source_channel: item("source-channel", "Instagram"),
        campaign: "Yaz",
      });
    const asked = lead("Selin", "0532 555 01 01");
    const lost = lead("Oya", "0532 555 01 02");
    for (const [who, result] of [
      [asked, "pending"],
      [lost, "declined"],
    ] as const)
      add("leads.consultation", {
        lead: who.id,
        consulted_on: "2026-12-22",
        objection: item("objection", "Fiyat"),
        result,
      });
    const { client } = call<{ client: string }>("leads.lead.client", {
      lead: asked.id,
    });
    call("packages.sell", {
      client,
      name: "Bakım paketi",
      lines: [{ service: cut.id, sessions: 4 }],
      amount: tl(2000),
      expiresOn: "2027-03-01",
    });
    expect(report(salon, "leads", { grouping: "source" })).toMatchObject([
      {
        source: "Instagram",
        arrived: 2,
        consulted: 2,
        won: 1,
        lost: 1,
        amount: tl(2000),
      },
    ]);
    expect(report(salon, "leads", { grouping: "objection" })).toMatchObject([
      { objection: "Fiyat", arrived: 2 },
    ]);
    expect(report(salon, "packages")).toMatchObject([
      { status: "Aktif", remaining: 4, left_amount: tl(2000) },
    ]);
    expect(
      report(salon, "packages", {
        filters: {
          period: { from: null, to: null },
          today: "2027-04-01",
        },
      })
    ).toMatchObject([{ status: "Süresi doldu" }]);

    const call1 = call<Row>("followups.add", {
      client: salon.derya.id,
      dueOn: "2026-12-22",
      detail: "Hatır",
    });
    const { id } = call<{ id: string }>("calendar.appointment.book", {
      client: salon.derya.id,
      items: [{ service: cut.id }],
      startsAt: "2026-12-22T16:00",
      followup: call1.id,
    });
    salon.move(id, "start");
    salon.move(id, "complete");
    expect(report(salon, "followups")).toMatchObject([
      {
        kind: "Elle eklenen",
        listed: 1,
        called: 1,
        booked: 1,
        direct: 0,
        came: 1,
      },
    ]);
  });

  it("lists the alerts, the open and the closed", () => {
    const salon = openSalon();
    const veli = salon.client("Veli Can");
    const alert = (body: string): Row =>
      salon.add("party.alert", {
        client: veli.id,
        alert_kind: salon.item("alert-kind", "Alerji"),
        body,
      });
    alert("Amonyak");
    const seen = alert("Kızarıklık");
    salon.call("party.alert.close", { alert: seen.id, reason: "Geçti" });
    expect(
      report(salon, "alerts", { filters: { status: "Kapandı" } })
    ).toMatchObject([
      { client_name: "Veli Can", kind: "Alerji", close_reason: "Geçti" },
    ]);
    expect(report(salon, "alerts", { grouping: "kind" })).toMatchObject([
      { kind: "Alerji", count: 2 },
    ]);
  });
});
