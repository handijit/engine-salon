import { openItemsOnSql } from "@handijitcom/domain-party";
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
    expect(
      report(salon, "packages", { filters: { today: "2026-12-22" } })
    ).toMatchObject([{ status: "Aktif", remaining: 4, left_amount: tl(2000) }]);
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

  // The report of a past day is the report of a file whose later rows were never written.
  it("tell the packages as they stood on the day asked about (S11)", () => {
    const salon = openSalon();
    const { call, client, employee, service } = salon;
    employee("Hakan");
    const cut = service("Kesim", 500);
    const wash = service("Yıkama", 250);
    const [derya, ayse, veli] = ["Derya", "Ayşe", "Veli"].map((name) =>
      client(name)
    ) as [Row, Row, Row];
    const sell = (who: Row, name: string, expiresOn: string | null) =>
      call<{ id: string; receipt: string }>("packages.sell", {
        client: who.id,
        name,
        lines: [
          { service: cut.id, sessions: 4 },
          { service: wash.id, sessions: 2 },
        ],
        amount: tl(2500),
        expiresOn,
      });
    const asOf = (today: string): Record<string, unknown>[] =>
      report(salon, "packages", {
        filters: { period: { from: null, to: null }, today },
        sort: { key: "date", direction: "asc" },
      }).map((row) => ({
        ...row,
        // A merged client is told by the name that stayed.
        client_name: "",
        name_sort: "",
      }));
    const stood = new Map<string, ReturnType<typeof asOf>>();
    /** Ends the day: what its report says now is what it must say ever after. */
    const nextDay = (): void => {
      const today = new Date(salon.clock.now).toISOString().slice(0, 10);
      stood.set(today, asOf(today));
      salon.days(1);
    };
    const visit = (who: Row): string => {
      const day = new Date(salon.clock.now).toISOString().slice(0, 10);
      const { id } = call<{ id: string }>("calendar.appointment.book", {
        client: who.id,
        items: [{ service: cut.id }],
        startsAt: `${day}T12:00`,
      });
      for (const transition of ["start", "complete"])
        call("calendar.appointment.transition", {
          appointment: id,
          transition,
        });
      return id;
    };

    const used = sell(derya, "Kullanılan", "2027-01-10");
    const cancelled = sell(ayse, "İptal", null);
    const refunded = sell(veli, "İade", "2027-06-01");
    salon.pay(refunded.receipt, 2500);
    nextDay();
    const done = visit(derya);
    nextDay();
    // A session given back, a package more and one that never was.
    call("calendar.appointment.transition", {
      appointment: done,
      transition: "undo",
    });
    sell(derya, "Sonradan", null);
    call("packages.cancel", { package: cancelled.id });
    nextDay();
    call("packages.freeze", {
      package: used.id,
      from: "2026-12-26",
      until: "2027-01-04",
      reason: "Tatil",
    });
    nextDay();
    nextDay();
    call("packages.unfreeze", { package: used.id });
    nextDay();
    call("packages.extend", {
      package: used.id,
      until: "2027-03-01",
      reason: "Hatır",
    });
    visit(veli);
    nextDay();
    call("packages.refund", { package: refunded.id, reason: "Taşındı" });
    nextDay();
    call("party.duplicates.merge", {
      keep: ayse.id,
      merge: derya.id,
      version: salon.get("party.client", derya.id).version,
    });
    visit(ayse);
    nextDay();

    // What the first package had left at the end of each day: 500 TL a haircut.
    const first = (day: string) => {
      const row = asOf(day).find(({ name }) => name === "Kullanılan");
      return [
        row?.["status"],
        row?.["remaining"],
        row?.["left_amount"],
        row?.["expires_on"],
      ];
    };
    expect([...stood.keys()].map((day) => [day, ...first(day)])).toEqual([
      ["2026-12-22", "Aktif", 6, tl(2500), "2027-01-10"],
      ["2026-12-23", "Aktif", 5, tl(2000), "2027-01-10"],
      ["2026-12-24", "Aktif", 6, tl(2500), "2027-01-10"],
      ["2026-12-25", "Aktif", 6, tl(2500), "2027-01-20"],
      ["2026-12-26", "Donduruldu", 6, tl(2500), "2027-01-20"],
      ["2026-12-27", "Aktif", 6, tl(2500), "2027-01-11"],
      ["2026-12-28", "Aktif", 6, tl(2500), "2027-03-01"],
      ["2026-12-29", "Aktif", 6, tl(2500), "2027-03-01"],
      ["2026-12-30", "Aktif", 5, tl(2000), "2027-03-01"],
    ]);
    expect(
      asOf("2026-12-30").map(({ name, status }) => [name, status])
    ).toEqual(
      expect.arrayContaining([
        ["İptal", "İptal"],
        ["İade", "İade edildi"],
        ["Sonradan", "Aktif"],
      ])
    );
    for (const [day, rows] of stood)
      expect([day, asOf(day)]).toEqual([day, rows]);
  });

  // Money that came in on its day goes out on the day it was taken back; the debt with it.
  it("tell what was taken back later on both days, and what was the same day on neither", () => {
    const salon = day();
    const { call, cut, derya, usta } = salon;
    const TODAY = "2026-12-22";
    const LATER = "2026-12-25";
    const filters = (date: string) => ({
      filters: { period: { from: date, to: date } },
    });
    const amounts = (id: string, date: string, key = "amount") =>
      report(salon, id, filters(date))
        .map((row) => row[key] as number)
        .sort((a, b) => a - b);
    const moneyOf = (receipt: string, kind: string): string =>
      salon.detail(receipt).payments.find((row) => row["kind"] === kind)!.id;
    const sale = (): string => {
      const id = salon.receipt(derya, [cut]);
      salon.pay(id, 500, {
        tips: [{ staff: usta.id, amount: tl(30), method: "cash" }],
      });
      return id;
    };
    const owed = (day: string) =>
      (
        salon
          .engine()
          .data.db.prepare(
            `SELECT SUM(open_amount) AS owed FROM ${openItemsOnSql("?")}`
          )
          .get(day) as { owed: number }
      ).owed;
    const reverse = (movement: string): void => {
      call("billing.collect.reverse", { movement, reason: "Yanlış" });
    };
    const account = () =>
      call<{ rows: { date: string; signed: number }[] }>("personnel.ledger", {
        staff: usta.id,
      }).rows;

    const [kept, gone] = [sale(), sale()];
    reverse(moneyOf(gone, "tip"));
    expect(amounts("tips", TODAY)).toEqual([tl(30), tl(50)]);
    const before = [owed(TODAY), report(salon, "performance", filters(TODAY))];
    expect(owed(TODAY)).toBe(tl(200));

    salon.days(3);
    reverse(moneyOf(kept, "tip"));
    reverse(moneyOf(kept, "collection"));
    expect(amounts("tips", TODAY)).toEqual([tl(30), tl(50)]);
    expect(amounts("tips", LATER)).toEqual([-tl(30)]);
    expect([owed(TODAY), report(salon, "performance", filters(TODAY))]).toEqual(
      before
    );
    expect(amounts("performance", LATER, "tips")).toEqual([-tl(30)]);
    expect(owed("2026-12-24")).toBe(tl(200));
    expect(owed(LATER)).toBe(tl(700));
    // The debt the payment leaves is owed from the sale's day on.
    expect(salon.account(derya).debts).toHaveLength(2);
    expect(new Set(salon.account(derya).debts.map(({ date }) => date))).toEqual(
      new Set([TODAY])
    );
    expect(account()).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ date: LATER, signed: -tl(30) }),
      ])
    );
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
