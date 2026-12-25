import { addDays } from "@handijitcom/date";
import { describe, expect, it } from "vitest";

import { writeHistory } from "../support/history";
import { DAY, openSalon, tl, versionOf } from "../support/salon";
import type { Row, Salon } from "../support/salon";

type Call = Row & {
  kind: string;
  kindLabel: string;
  status: string;
  client: string | null;
  lead: string | null;
  name: string;
  detail: string;
  nextOn: string;
  note: string;
  booking: {
    service: string | null;
    attribute: string | null;
    staff: string | null;
    startsAt: string | null;
  };
};
type Calls = { rows: Call[]; total: number; counts: Record<string, number> };

const calls = (salon: Salon, query: Record<string, unknown> = {}): Calls =>
  salon.call<Calls>("followups.list", { limit: 200, ...query });
const visit = (
  salon: Salon,
  client: Row,
  service: Row,
  more: Record<string, unknown> = {}
): string => {
  const at = new Date(salon.clock.now + 3 * 3_600_000).toISOString();
  const { id } = salon.call<{ id: string }>("calendar.appointment.book", {
    client: client.id,
    items: [{ service: service.id }],
    startsAt: at.slice(0, 16),
    override: "Test",
    ...more,
  });
  return id;
};
const finish = (salon: Salon, appointment: string): void => {
  for (const transition of ["start", "complete"])
    salon.call("calendar.appointment.transition", { appointment, transition });
};
const cancel = (salon: Salon, appointment: string): void => {
  salon.call("calendar.appointment.transition", {
    appointment,
    transition: "cancel",
    reason: salon.item("cancel-reason", "Müşteri istedi"),
  });
};

describe("the calls (S07)", () => {
  it("find whose rhythm grew longer once, and follow a call to its appointment", () => {
    const salon = openSalon();
    const { call, client, service } = salon;
    salon.employee("Hakan");
    const dye = service("Dip boya", 1500);
    const first = client("Derya Kaya");
    const appointment = visit(salon, first, dye);
    finish(salon, appointment);
    // 1.000 clients who came every 30 days; 40 of them have not for 50, the rest came lately.
    writeHistory(salon.engine(), {
      client: first.id,
      appointment,
      count: 1000,
      dayOf: (daysAgo) => addDays(DAY, -daysAgo),
      daysOf: (index) =>
        [0, 30, 60, 90].map((gap) => gap + (index < 40 ? 50 : 10)),
    });
    expect(call("followups.scan")).toEqual({
      added: 40,
      reopened: 0,
      closed: 0,
    });
    expect(call("followups.scan")).toEqual({
      added: 0,
      reopened: 0,
      closed: 0,
    });
    const { rows, total, counts } = calls(salon, { kinds: ["rhythm_late"] });
    expect(total).toBe(40);
    expect(counts).toEqual({ rhythm_late: 40 });
    const [row, other, third] = rows as [Call, Call, Call];
    expect(row).toMatchObject({
      kindLabel: "Ritmi uzayan",
      status: "open",
      detail: "Dip boya · 30 günde bir gelirdi",
      nextOn: addDays(DAY, -5),
      isLate: true,
      booking: { service: dye.id },
    });

    // Called, nobody answered: again another day.
    call("followups.result", {
      ...versionOf(other),
      outcome: "unreachable",
      note: "Kapalı",
    });
    expect(calls(salon, { view: "later" }).rows).toMatchObject([
      {
        id: other.id,
        status: "retry",
        nextOn: addDays(DAY, 1),
        note: "Kapalı",
      },
    ]);
    call("followups.result", { ...versionOf(third), outcome: "declined" });
    // Said yes: the appointment is given from the row.
    const { id: booked } = call<{ id: string }>("calendar.appointment.book", {
      client: row.client,
      items: [{ service: dye.id }],
      startsAt: `${addDays(DAY, 1)}T10:00`,
      followup: row.id,
    });
    expect(
      calls(salon, { view: "done" })
        .rows.map((each) => each.status)
        .sort()
    ).toEqual(["booked", "dismissed"]);
    expect(call("followups.scan")).toEqual({
      added: 0,
      reopened: 0,
      closed: 0,
    });
    // The appointment falls through: the client is to be called again.
    cancel(salon, booked);
    expect(
      calls(salon, { client: row.client }).rows.map((each) => each.status)
    ).toEqual(["open"]);
    expect(call<{ followups: object }>("dashboard.today").followups).toEqual({
      rhythm_late: 38,
    });
  });

  it("find each kind by its own measure, and let go of what passed", () => {
    const salon = openSalon();
    const { add, call, client, days, item, pay, product, receipt, service } =
      salon;
    salon.employee("Seda");
    const laser = service("Lazer", 2500);
    add("catalog.interval-rule", {
      name: "Lazer aralığı",
      service: laser.id,
      wait_days: 42,
      grace_days: 14,
    });
    const cut = service("Kesim", 500);
    const cream = product("Krem", 300, { usage_days: 30 });
    const [lale, ceren, pakize, tugce, ertan] = [
      "Lale",
      "Ceren",
      "Pakize",
      "Tuğçe",
      "Ertan",
    ].map((name) => client(name)) as [Row, Row, Row, Row, Row];

    finish(salon, visit(salon, lale, laser));
    pay(receipt(ceren, [cut]), 500);
    pay(receipt(ceren, [cream]), 300);
    const sell = (who: Row, sessions: number): void => {
      const sold = call<{ receipt: string }>("packages.sell", {
        client: who.id,
        name: "Lazer paketi",
        lines: [{ service: laser.id, sessions }],
        amount: tl(6000),
        expiresOn: "2028-12-22",
      });
      pay(sold.receipt, 6000);
    };
    sell(pakize, 3);
    sell(tugce, 1);
    for (const who of [pakize, tugce]) finish(salon, visit(salon, who, laser));
    const late = visit(salon, ertan, cut, { startsAt: "2026-12-23T10:00" });
    call("calendar.appointment.transition", {
      appointment: late,
      transition: "postpone",
      reason: item("postpone-reason", "Müşteri istedi"),
      returnOn: "2027-01-05",
    });
    const lead = add("leads.lead", {
      name: "Selin",
      phone: "0532 555 77 77",
      source_channel: item("source-channel", "Instagram"),
    });
    add("leads.consultation", {
      lead: lead.id,
      consulted_on: DAY,
      recommended: [laser.id],
    });
    call("followups.scan");
    const kinds = (): string[] =>
      calls(salon)
        .rows.map((row) => `${row.kind} ${row.name}`)
        .sort();
    expect(kinds()).toEqual(["package_ending Pakize", "package_ending Tuğçe"]);

    days(3);
    call("followups.scan");
    expect(kinds()).toContain("decision_pending Selin");
    const [asked] = calls(salon, { kinds: ["decision_pending"] }).rows as [
      Call,
    ];
    expect(asked).toMatchObject({
      client: null,
      lead: lead.id,
      detail: "Lazer",
    });

    days(27);
    call("followups.scan");
    expect(kinds()).toEqual([
      "decision_pending Selin",
      "lapsed Ceren",
      "lapsed Lale",
      "lapsed Pakize",
      "lapsed Tuğçe",
      "package_ending Pakize",
      "package_ending Tuğçe",
      "postponement_ended Ertan",
      "product_renewal Ceren",
    ]);
    days(26);
    call("followups.scan");
    expect(kinds()).toContain("interval_due Lale");
    expect(kinds()).toContain("interval_due Pakize");
    // The one whose sessions are finished is asked back for a touch-up, months later.
    expect(kinds()).not.toContain("interval_due Tuğçe");
    const [due] = calls(salon, { kinds: ["interval_due"], client: lale.id })
      .rows as [Call];
    expect(due).toMatchObject({
      detail: "Lazer, 2. seans",
      booking: { service: laser.id, attribute: null },
    });
    days(124);
    call("followups.scan");
    expect(kinds()).toContain("touch_up Tuğçe");

    // Given a time without the list, Lale is not called; the postponed one neither.
    visit(salon, lale, laser);
    visit(salon, ertan, cut, { startsAt: "2027-06-20T15:00" });
    expect(kinds().filter((row) => /Lale|Ertan/u.test(row))).toEqual([
      "postponement_ended Ertan",
    ]);
    call("followups.scan");
    expect(kinds().filter((row) => /Lale|Ertan/u.test(row))).toEqual([]);
    expect(calls(salon, { view: "done", client: lale.id }).rows[0]?.note).toBe(
      "Randevusu listeden değil, doğrudan verildi."
    );
    // Whoever is made passive is not called.
    salon.change("party.client", salon.get("party.client", ceren.id), {
      client_status: "passive",
    });
    call("followups.scan");
    expect(kinds().filter((row) => row.includes("Ceren"))).toEqual([]);
  });

  it("take a call written by hand, put off, given to somebody, closed and opened again", () => {
    const salon = openSalon();
    const { call, client, employee, refusal } = salon;
    const usta = employee("Hakan");
    const who = client("Derya");
    const added = call<Row>("followups.add", {
      client: who.id,
      dueOn: DAY,
      detail: "Doğum günü",
    });
    expect(calls(salon).rows).toMatchObject([
      { kindLabel: "Elle eklenen", detail: "Doğum günü", staff: null },
    ]);
    expect(
      refusal("followups.add", { client: usta.id, dueOn: DAY, detail: "x" })
    ).toBe("NOT_FOUND");
    const given = call<Row>("followups.assign", {
      ...versionOf(added),
      staff: usta.id,
    });
    expect(calls(salon, { staff: usta.id }).total).toBe(1);
    const later = call<Row>("followups.postpone", {
      ...versionOf(given),
      until: "2026-12-30",
    });
    expect(calls(salon).total).toBe(0);
    const closed = call<Row>("followups.close", {
      ...versionOf(later),
      note: "Gerek kalmadı",
    });
    expect(call("followups.reopen", versionOf(closed))).toMatchObject({
      status: "open",
      nextOn: DAY,
    });
    const [rule] = call<Row[]>("followups.rules") as [Row];
    expect(rule).toMatchObject({ kind: "rhythm_late", value: 50 });
    call("followups.rule.save", {
      ...versionOf(rule),
      value: 25,
      maxAttempts: 5,
      retryDays: 2,
    });
    expect(call<Row[]>("followups.rules")[0]).toMatchObject({
      value: 25,
      maxAttempts: 5,
      retryDays: 2,
    });
  });
});

describe("a time that came free (S08)", () => {
  it("is offered on the day it came free, after midnight too", () => {
    const salon = openSalon();
    const usta = salon.employee("Hakan");
    const dye = salon.service("Dip boya", 1500);
    const first = salon.client("Derya Kaya");
    const appointment = visit(salon, first, dye, { staff: usta.id });
    finish(salon, appointment);
    const [due = ""] = writeHistory(salon.engine(), {
      client: first.id,
      appointment,
      count: 1,
      dayOf: (daysAgo) => addDays(DAY, -daysAgo),
      daysOf: () => [28, 58, 88, 118],
    });
    salon.change("party.client", salon.get("party.client", due), {
      preferred_staff: usta.id,
    });
    salon.call("followups.scan");
    const { id } = salon.call<{ id: string }>("calendar.appointment.book", {
      startsAt: `${addDays(DAY, 1)}T14:00`,
      items: [{ service: dye.id, staff: usta.id }],
      client: salon.client("Randevulu").id,
    });
    // Half past midnight in Turkey, still the day before in UTC.
    salon.clock.now = Date.parse(`${DAY}T21:30:00Z`);
    cancel(salon, id);
    expect(
      salon.read(
        "SELECT due_on AS day FROM reminder_followup WHERE trigger_code = 'gap_offer'"
      )
    ).toEqual([{ day: addDays(DAY, 1) }]);
  });

  it("is offered to those who prefer the person and are due, until one takes it", () => {
    const salon = openSalon();
    const { call, client, employee, print, service, text } = salon;
    const usta = employee("Hakan");
    const dye = service("Dip boya", 1500);
    const first = client("Derya Kaya");
    const appointment = visit(salon, first, dye, { staff: usta.id });
    finish(salon, appointment);
    // Due in 2, 12, 22 and 1 days.
    const others = writeHistory(salon.engine(), {
      client: first.id,
      appointment,
      count: 4,
      dayOf: (daysAgo) => addDays(DAY, -daysAgo),
      daysOf: (index) =>
        [0, 30, 60, 90].map((gap) => gap + ([28, 18, 8, 29][index] as number)),
    });
    for (const id of others)
      salon.change("party.client", salon.get("party.client", id), {
        preferred_staff: usta.id,
      });
    call("followups.scan");
    const busy = client("Randevulu");
    const slot = {
      startsAt: `${DAY}T14:00`,
      items: [{ service: dye.id, staff: usta.id }],
    };
    const { id } = call<{ id: string }>("calendar.appointment.book", {
      ...slot,
      client: busy.id,
    });
    cancel(salon, id);
    const offered = calls(salon, { kinds: ["gap_offer"] }).rows;
    expect(offered.map((row) => row.client).sort()).toEqual(
      [others[0], others[1], others[3]].sort()
    );
    expect(
      salon.read<{ client: string }>(
        "SELECT client_id AS client FROM salon_gap_offer ORDER BY rank"
      )
    ).toEqual([
      { client: others[3] },
      { client: others[0] },
      { client: others[1] },
    ]);
    expect(offered[0]).toMatchObject({
      detail: "22.12 14:00 · Hakan",
      booking: { staff: usta.id, startsAt: `${DAY}T14:00` },
    });
    const list = text(print("call-list", "gap_offer").html);
    for (const part of ["Boşalan saat", "Geçmiş 00003", "22.12 14:00 · Hakan"])
      expect(list).toContain(part);
    expect(text(print("call-list", "all").html)).toContain("Boşalan saat");
    expect(text(print("call-list", "lapsed").html)).toContain("Ara veren");

    const taken = offered.find((row) => row.client === others[0]) as Call;
    call("calendar.appointment.book", {
      ...slot,
      client: taken.client,
      followup: taken.id,
    });
    expect(calls(salon, { kinds: ["gap_offer"] }).total).toBe(0);
    call("followups.scan");
    expect(calls(salon, { kinds: ["gap_offer"] }).total).toBe(0);
  });
});
