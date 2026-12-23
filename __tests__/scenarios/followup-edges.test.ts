import { addDays } from "@handijitcom/date";
import { defineSalonProgram } from "@handijitcom/engine-salon";
import { describe, expect, it } from "vitest";

import { DAY, openSalon, tl, versionOf } from "../support/salon";
import type { Row, Salon, Values } from "../support/salon";

type Call = Row & {
  kind: string;
  name: string;
  detail: string;
  booking: Record<string, string | null>;
};
const calls = (salon: Salon, query: Values = {}): Call[] =>
  salon.call<{ rows: Call[] }>("followups.list", { limit: 200, ...query }).rows;
const visit = (
  salon: Salon,
  client: Row,
  item: Values,
  day: string
): string => {
  const { id } = salon.call<{ id: string }>("calendar.appointment.book", {
    client: client.id,
    items: [item],
    startsAt: `${day}T14:00`,
    override: "Test",
  });
  for (const transition of ["start", "complete"])
    salon.call("calendar.appointment.transition", {
      appointment: id,
      transition,
    });
  return id;
};

describe("the calls' corners", () => {
  it("take a rhythm from four gaps, name the region and print the list", () => {
    const salon = openSalon();
    salon.employee("Seda");
    const arm = salon.add("core.attribute", { label: "Kol" });
    const laser = salon.service("Lazer", 500, {
      is_regional: true,
      prices: [{ attribute: arm.id, price: 1_000_000 }],
    });
    salon.add("catalog.interval-rule", {
      name: "Lazer aralığı",
      service: laser.id,
      wait_days: 20,
      grace_days: 5,
    });
    const derya = salon.client("Derya Kaya", { phone: "0532 555 12 34" });
    const item = { service: laser.id, attribute: arm.id };
    let day = DAY;
    for (const gap of [0, 10, 12, 14, 16]) {
      salon.days(gap);
      day = addDays(day, gap);
      visit(salon, derya, item, day);
    }
    // Two visits in a day are one.
    visit(salon, derya, item, day);
    salon.call("followups.scan");
    expect(
      salon.read(
        "SELECT median_interval_days AS days, source FROM salon_visit_rhythm"
      )
    ).toEqual([{ days: 13, source: "history" }]);
    expect(calls(salon)).toEqual([]);
    salon.days(14);
    // Late, but not yet by half of the rhythm.
    salon.call("followups.scan");
    expect(calls(salon, { kinds: ["rhythm_late"] })).toEqual([]);
    salon.days(20);
    salon.call("followups.scan");
    const [due] = calls(salon, { kinds: ["interval_due"] });
    expect(due).toMatchObject({
      booking: { serviceName: "Lazer", region: "Kol", attribute: arm.id },
    });
    expect(due?.detail).toContain("(Kol)");
    // The service may be gone; the call and its reason stay.
    salon.call(
      "catalog.interval-rule:remove",
      versionOf(salon.list("catalog.interval-rule").rows[0] as Row)
    );
    salon.call(
      "catalog.service:remove",
      versionOf(salon.get("catalog.service", laser.id))
    );
    expect(calls(salon, { kinds: ["interval_due"] })).toMatchObject([
      { booking: { serviceName: null } },
    ]);
    expect(calls(salon, { search: "derya" })).not.toEqual([]);
    expect(calls(salon, { search: "yokböyle" })).toEqual([]);
    // A phone is found however it is written, and by its last four digits.
    for (const search of [
      "0532 555 12 34",
      "5325551234",
      "+90 532 555 12 34",
      "1234",
    ])
      for (const found of [
        calls(salon, { search }),
        salon.list("party.client", { search }).rows,
        salon.list("calendar.appointment", { search }).rows,
        salon.call<unknown[]>("shell.search", { text: search }),
      ])
        expect(found, search).not.toEqual([]);
    expect(salon.text(salon.print("call-list", "all").html)).toContain("Derya");
    expect(salon.text(salon.print("call-list", "touch_up").html)).not.toContain(
      "Derya"
    );
  });

  it("print an empty list; a removed client is not called", () => {
    const salon = openSalon();
    expect(salon.text(salon.print("call-list", "all").html)).toContain(
      "Aranacaklar"
    );
    const ali = salon.client("Ali");
    salon.call("followups.add", { client: ali.id, dueOn: DAY, detail: "Sor" });
    expect(salon.text(salon.print("call-list", "all").html)).toContain("Ali");
    salon.call("party.client:remove", versionOf(ali));
    expect(
      salon.refusal("followups.add", {
        client: ali.id,
        dueOn: DAY,
        detail: "Sor",
      })
    ).toBe("NOT_FOUND");
  });

  it("ask a client who is still thinking, with nothing recommended", () => {
    const salon = openSalon();
    const derya = salon.client("Derya");
    salon.add("leads.consultation", {
      client: derya.id,
      consulted_on: DAY,
      result: "pending",
    });
    salon.days(10);
    salon.call("followups.scan");
    expect(calls(salon)).toMatchObject([
      { kind: "decision_pending", client: derya.id, detail: "Ön görüşme" },
    ]);
  });

  it("offer a freed time again at the next scan, and say what could not be read", () => {
    const salon = openSalon();
    const usta = salon.employee("Hakan");
    const dye = salon.service("Dip boya", 1500, { interval_days: 28 });
    const [busy, other] = ["Randevulu", "Bekleyen"].map((name) =>
      salon.client(name, { preferred_staff: usta.id })
    ) as [Row, Row];
    visit(salon, other, { service: dye.id }, DAY);
    salon.days(28);
    salon.call("followups.scan");
    const book = (staff: string, startsAt: string): string =>
      salon.call<{ id: string }>("calendar.appointment.book", {
        client: busy.id,
        items: [{ service: dye.id, staff }],
        startsAt,
      }).id;
    const cancel = (appointment: string): void => {
      salon.call("calendar.appointment.transition", {
        appointment,
        transition: "cancel",
        reason: salon.firstItem("cancel-reason"),
      });
    };
    const freed = book(usta.id, "2027-01-20T15:00");
    cancel(freed);
    const offers = () => calls(salon, { kinds: ["gap_offer"] }).length;
    const before = offers();
    expect(before).toBe(1);
    // Given back and freed again it is not offered twice; nor is a time that passed.
    salon.call("calendar.appointment.transition", {
      appointment: freed,
      transition: "undo",
    });
    cancel(freed);
    salon.call("followups.scan");
    expect(offers()).toBe(before);

    salon.add("leads.consultation", {
      client: other.id,
      consulted_on: "2027-01-10",
      recommended: [dye.id],
    });
    salon
      .engine()
      .data.db.exec("UPDATE salon_consultation SET recommended_json = 'bozuk'");
    expect(() => salon.call("followups.scan")).toThrow();
  });
});

it("a program without a kind of call neither looks for it nor shows its rule", () => {
  const salon = openSalon({
    program: defineSalonProgram({
      id: "az",
      name: "Az",
      glyph: "program-frame",
      followups: { lapsed: 90 },
    }),
  });
  expect(salon.call<Row[]>("followups.rules")).toMatchObject([
    { kind: "lapsed", value: 90 },
  ]);
  const hers = salon.client("Derya");
  salon.employee("Seda");
  const cut = salon.service("Kesim", 500);
  const { id } = salon.call<{ id: string }>("calendar.appointment.book", {
    client: hers.id,
    items: [{ service: cut.id }],
    startsAt: `${DAY}T14:00`,
  });
  salon.call("calendar.appointment.transition", {
    appointment: id,
    transition: "cancel",
    reason: salon.firstItem("cancel-reason"),
  });
  expect(calls(salon)).toEqual([]);
});

describe("an application's corners", () => {
  const apply = (salon: Salon, more: Values = {}): Row =>
    salon.add("leads.lead", {
      name: "Selin",
      phone: "0532 555 77 77",
      source_channel: salon.firstItem("source-channel"),
      ...more,
    });
  const talk = (salon: Salon, lead: Row, result: string): Row =>
    salon.add("leads.consultation", {
      lead: lead.id,
      consulted_on: DAY,
      result,
    });

  it("asked twice stays where it is, and one that is lost is not won by a sale", () => {
    const salon = openSalon();
    const laser = salon.service("Lazer", 500);
    const lead = apply(salon);
    talk(salon, lead, "pending");
    talk(salon, lead, "pending");
    expect(salon.get("leads.lead", lead.id)["stage"]).toBe("waiting");
    const { client } = salon.call<{ client: string }>("leads.lead.client", {
      lead: lead.id,
    });
    salon.call("leads.markLost", {
      lead: lead.id,
      reason: salon.firstItem("lost-reason"),
    });
    salon.call("packages.sell", {
      client,
      name: "Lazer",
      lines: [{ service: laser.id, sessions: 2 }],
      amount: tl(900),
    });
    expect(salon.get("leads.lead", lead.id)["stage"]).toBe("lost");

    // Whoever became a client after asking is found by their telephone.
    const late = apply(salon, { name: "Naz", phone: "0532 555 88 88" });
    const naz = salon.client("Naz Er", { phone: "0532 555 88 88" });
    expect(salon.call("leads.lead.client", { lead: late.id })).toEqual({
      client: naz.id,
    });
  });

  it("an event with the least written is planned and printed", () => {
    const salon = openSalon();
    const usta = salon.employee("Hakan");
    const hair = salon.service("Gelin saçı", 5000);
    const bride = salon.client("Elif");
    const event = salon.add("leads.event", {
      client: bride.id,
      event_kind: salon.firstItem("event-kind"),
      event_on: "2027-02-20",
      amount: tl(5000),
      deposit: tl(1000),
    });
    const plan = () => salon.text(salon.print("event-plan", event.id).html);
    expect(plan()).toContain("Elif");
    salon.change("leads.event", salon.get("leads.event", event.id), {
      people: [
        { name: "Elif", service: hair.id, staff: usta.id, time: "09:00" },
        { name: "Naz", role: "kardeş" },
      ],
    });
    expect(plan()).toContain("Usta seçilmedi");
    salon.change("party.client", salon.get("party.client", bride.id), {
      tax_number: "10000000146",
      address: "Lale Cad. 7",
    });
    expect(salon.text(salon.print("event-contract", event.id).html)).toContain(
      "1.000,00 TL"
    );
    // Paid after it was called off, the file stays called off.
    const receipt = salon.receipt(bride, [hair]);
    salon
      .engine()
      .data.db.prepare(
        "UPDATE salon_receipt SET event_file_id = ? WHERE id = ?"
      )
      .run(event.id, receipt);
    salon.call("leads.event.cancel", { event: event.id, reason: "Vazgeçildi" });
    salon.pay(receipt, 5000);
    expect(salon.get("leads.event", event.id)["status"]).toBe("cancelled");
  });
});
