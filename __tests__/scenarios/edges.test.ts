import { describe, expect, it } from "vitest";

import { DAY, openSalon, tl, versionOf } from "../support/salon";
import type { Row, Salon, Values } from "../support/salon";

const book = (salon: Salon, values: Values): string =>
  salon.call<{ id: string }>("calendar.appointment.book", {
    startsAt: `${DAY}T13:00`,
    ...values,
  }).id;
const go = (salon: Salon, appointment: string, transition: string, more = {}) =>
  salon.call("calendar.appointment.transition", {
    appointment,
    transition,
    ...more,
  });
type Step = { id: string; staff: string | null; status: string };
const stepsOf = (salon: Salon, appointment: string): Step[] =>
  salon.call<{ steps: Step[] }>("calendar.appointment.detail", { appointment })
    .steps;
type Board = {
  columns: { name: string }[];
  blocks: {
    appointment: string;
    services: string[];
    badges: { kind: string; text: string }[];
  }[];
};
const board = (salon: Salon, axis = "staff", from = DAY, to = from) =>
  salon.call<Board>("calendar.day", { from, to, axis });

describe("an appointment", () => {
  it("whose receipt is open is not taken back; a finished step stays as it ended", () => {
    const salon = openSalon();
    salon.employee("Seda");
    const wash = salon.service("Bakım", 500, {
      steps: [
        { name: "Dinlenme", kind: "wait", minutes: 10 },
        { name: "Bakım", kind: "apply", minutes: 30 },
      ],
    });
    const derya = salon.client("Derya");
    const id = book(salon, { client: derya.id, items: [{ service: wash.id }] });
    go(salon, id, "confirm");
    go(salon, id, "arrive");
    expect(
      salon.call<{ inSalon: Row[] }>("dashboard.today").inSalon
    ).toMatchObject([{ step: null, dueAt: null }]);
    const [first, second] = stepsOf(salon, id) as [Step, Step];
    expect([first.staff, second.staff]).toEqual([null, expect.any(String)]);
    salon.call("calendar.step.start", { step: first.id });
    salon.call("calendar.step.finish", { step: first.id });
    go(salon, id, "complete");
    expect(stepsOf(salon, id).map(({ status }) => status)).toEqual([
      "done",
      "done",
    ]);
    expect(salon.refusal("calendar.step.start", { step: second.id })).toBe(
      "WRONG_STATUS"
    );
    salon.call("billing.receipt.open", { appointment: id });
    expect(
      salon.refusal("calendar.appointment.transition", {
        appointment: id,
        transition: "undo",
      })
    ).toBe("WRONG_STATUS");
  });

  it("moved with the same work stays its set's, and is put off without a day", () => {
    const salon = openSalon();
    const seda = salon.employee("Seda");
    const cut = salon.service("Kesim", 500);
    const derya = salon.client("Derya");
    const id = book(salon, {
      client: derya.id,
      items: [{ service: cut.id }],
      note: "Kısa",
    });
    book(salon, {
      appointment: id,
      client: derya.id,
      items: [{ service: cut.id }],
      startsAt: `${DAY}T15:00`,
      sourceChannel: null,
    });
    const row = salon.get("calendar.appointment", id);
    salon.change("calendar.appointment", row, {
      note: null,
      source_channel: null,
    });
    go(salon, id, "postpone", {
      reason: salon.firstItem("postpone-reason"),
    });
    expect(
      salon.read("SELECT return_on AS day FROM salon_postponement")
    ).toEqual([{ day: null }]);
    // Days off are taken back one by one.
    const away = (from: string) =>
      salon.call<{ appointments: number }>("staff.absence.add", {
        staff: seda.id,
        from,
        to: from,
      });
    const other = book(salon, {
      client: derya.id,
      items: [{ service: cut.id }],
      startsAt: "2026-12-24T10:00",
    });
    expect(other).toBeTruthy();
    expect(away("2026-12-24").appointments).toBe(1);
    away("2026-12-28");
    const [one] = salon.call<{ ids?: string[]; id?: string }[]>(
      "staff.absence.list",
      { staff: seda.id }
    );
    salon.call("staff.absence.remove", {
      staff: seda.id,
      ids: one?.ids ?? [one?.id],
    });
    expect(
      salon.call<Row[]>("staff.absence.list", { staff: seda.id })
    ).toHaveLength(1);
  });

  it("shows on the board what is to be known: the alert, the note, the forms and the last card", () => {
    const salon = openSalon();
    salon.employee("Seda");
    const laser = salon.service("Lazer", 500, {
      about: "a",
      effects: "b",
      care: "c",
    });
    for (const name of ["Onay", "İzin"])
      salon.add("documents.form", {
        name,
        kind: name === "Onay" ? "info_consent" : "other",
        ...(name === "Onay" ? {} : { body: "Metin" }),
        services: [
          { service: laser.id, scope: "first_session", required: true },
        ],
      });
    salon.add("cards.template", {
      name: "Seans",
      kind: "session_note",
      fields: [{ label: "Not", kind: "text", required: false }],
      services: [{ service: laser.id, required: false }],
    });
    const derya = salon.client("Derya", { warning_note: "Kapıyı çalmayın" });
    salon.add("party.alert", {
      client: derya.id,
      alert_kind: salon.firstItem("alert-kind"),
      body: "Lateks",
      requires_ack: true,
    });
    const hers = book(salon, {
      client: derya.id,
      items: [{ service: laser.id }],
    });
    const walkIn = book(salon, {
      walkInName: "Can",
      items: [{ service: laser.id }],
      startsAt: `${DAY}T15:00`,
    });
    const { id: read } = salon.list("party.alert").rows[0] as Row;
    const acknowledge = () =>
      salon.call("party.alert.ack", {
        alert: read,
        appointment: hers,
      });
    const badges = (id: string): string[] =>
      board(salon)
        .blocks.find(({ appointment }) => appointment === id)
        ?.badges.map(({ text }) => text) ?? [];
    expect(badges(hers)).toEqual(
      expect.arrayContaining([
        "Kapıyı çalmayın",
        expect.stringContaining("Lateks"),
        "2 form imzalanmadı",
      ])
    );
    expect(badges(walkIn)).toEqual(["2 form imzalanmadı"]);
    const form = salon
      .list("documents.form")
      .rows.find((row) => row["name"] === "İzin") as Row;
    salon.call("documents.sign", {
      form: form.id,
      client: derya.id,
      signerName: "Derya",
    });
    expect(badges(hers)).toContain("Form imzalanmadı");
    const refused = () =>
      JSON.stringify(
        salon.answer("calendar.appointment.transition", {
          appointment: hers,
          transition: "start",
        })
      );
    expect(refused()).toContain("Lateks");
    acknowledge();
    expect(refused()).not.toContain("Lateks");
    // The unsigned form stops it still; a written reason lets it begin and is kept.
    salon.call("calendar.appointment.transition", {
      appointment: hers,
      transition: "start",
      override: "Kâğıtta imzaladı",
    });
    expect(
      salon.read<{ reason: string }>(
        "SELECT override_reason AS reason FROM salon_appointment WHERE id = ?",
        hers
      )
    ).toEqual([{ reason: "Kâğıtta imzaladı" }]);
  });
});

describe("the search for a time", () => {
  it("is empty for a past day, and looks no further than its furthest day", () => {
    const salon = openSalon();
    salon.employee("Seda");
    const cut = salon.service("Kesim", 500);
    const ask = (from: string, to?: string) =>
      salon.call<{ minutes: number; slots: Row[] }>("calendar.slots.suggest", {
        items: [{ service: cut.id }],
        from,
        ...(to === undefined ? {} : { to }),
      });
    expect(ask("2026-12-20")).toEqual({ minutes: 30, slots: [] });
    expect(ask("2026-12-23", "2028-01-01").slots.length).toBeGreaterThan(0);
  });

  it("asks the devices who may use them and what the trade itself forbids", () => {
    const salon = openSalon();
    const seda = salon.employee("Seda");
    const device = salon.add("resources.resource", {
      name: "Lazer 1",
      kind: "device",
    });
    const laser = salon.service("Lazer", 500, {
      needs: [{ step: 1, kind: "device", qty: 1 }],
    });
    salon.change("staff.employee", salon.get("staff.employee", seda.id), {
      devices: [device.id],
    });
    const can = salon.employee("Can");
    const wanted = { items: [{ service: laser.id, staff: can.id }], from: DAY };
    expect(
      salon.call<{ slots: Row[] }>("calendar.slots.suggest", wanted).slots
    ).toEqual([]);
    expect(
      salon.refusal("calendar.appointment.book", {
        walkInName: "Ali",
        items: wanted.items,
        startsAt: `${DAY}T14:00`,
      })
    ).toBe("CONFLICT");
    const { hooks } = salon.engine();
    let asked = 0;
    let broken = 0;
    hooks.slotEligibility.push((_, { resources }) => {
      asked += 1;
      if (asked === broken) throw new Error("bozuk");
      return resources.map((resourceId) => ({
        resourceId,
        reason: "Bugün olmaz.",
      }));
    });
    const hers = {
      walkInName: "Ali",
      items: [{ service: laser.id, staff: seda.id }],
      startsAt: `${DAY}T14:00`,
    };
    expect(salon.refusal("calendar.appointment.book", hers)).toBe("CONFLICT");
    // What breaks while the time is held is no conflict to pass with a reason.
    broken = asked * 2;
    expect(() =>
      salon.call("calendar.appointment.book", { ...hers, override: "Olsun" })
    ).toThrow();
  });

  it("without any role or person says that nobody can do it", () => {
    const salon = openSalon();
    const cut = salon.service("Kesim", 500);
    for (const role of salon.list("core.staff-role", { limit: 50 }).rows)
      salon.call("core.staff-role:remove", versionOf(role));
    expect(
      salon.refusal("calendar.slots.suggest", {
        items: [{ service: cut.id }],
        from: DAY,
      })
    ).toBe("INVALID");
  });

  it("gives a full hour's two services to two people, when a reason is written", () => {
    const salon = openSalon();
    salon.employee("Seda");
    salon.employee("Can");
    const cut = salon.service("Kesim", 500);
    const wash = salon.service("Bakım", 500);
    const items = [{ service: cut.id }, { service: wash.id }];
    for (const walkInName of ["A", "B"]) book(salon, { walkInName, items });
    const id = book(salon, { walkInName: "C", items, override: "Bekler" });
    expect(new Set(stepsOf(salon, id).map(({ staff }) => staff)).size).toBe(2);
    const own = board(salon, "place");
    expect(own.columns).toEqual([]);
  });

  it("counts a region's own minutes, and a region without any as the service's", () => {
    const salon = openSalon();
    salon.employee("Seda");
    const arm = salon.add("core.attribute", { label: "Kol" });
    const laser = salon.service("Lazer", 500, {
      is_regional: true,
      prices: [{ attribute: arm.id, price: 1_000_000 }],
    });
    expect(
      salon.call("calendar.slots.suggest", {
        items: [{ service: laser.id, attribute: arm.id }],
        from: DAY,
        limit: 1,
      })
    ).toMatchObject({ minutes: 30 });
  });

  it("shows a place out of service only while something is held there", () => {
    const salon = openSalon();
    const room = salon.add("resources.resource", {
      name: "Oda 1",
      kind: "room",
    });
    salon.change("resources.resource", room, { active: false });
    expect(board(salon, "place").columns).toEqual([]);
    expect(
      salon.refusal("resources.resource:save", {
        name: "Oda 2",
        kind: "room",
        room: room.id,
      })
    ).toBe("INVALID");
  });
});

describe("the device's counter", () => {
  it("counts the shots a card says, and gives them back with the card", () => {
    const salon = openSalon();
    salon.employee("Seda");
    const device = salon.add("resources.resource", {
      name: "Lazer 1",
      kind: "device",
    });
    const laser = salon.service("Lazer", 500, {
      needs: [{ step: 1, kind: "device", qty: 1 }],
    });
    const template = salon.add("cards.template", {
      name: "Lazer ayarı",
      kind: "laser_setting",
      fields: [
        {
          label: "Atış sayısı",
          kind: "number",
          detail: "atış",
          required: false,
        },
      ],
      services: [{ service: laser.id, required: false }],
    });
    const derya = salon.client("Derya");
    const visit = book(salon, {
      client: derya.id,
      items: [{ service: laser.id }],
    });
    const { fields } = salon.call<{ fields: { code: string }[] }>(
      "cards.card.start",
      { client: derya.id, template: template.id }
    );
    const write = (appointment: string | null, shots: number) =>
      salon.call<{ id: string }>("cards.card.write", {
        client: derya.id,
        template: template.id,
        appointment,
        answers: { [fields[0]?.code as string]: shots * 10_000 },
      });
    const counter = () => salon.get("resources.resource", device.id)["counter"];
    const card = write(visit, 320);
    expect(counter()).toBe(320);
    // Without a visit no device is known.
    write(null, 50);
    expect(counter()).toBe(320);
    const { version } = salon.read<{ version: number }>(
      `SELECT version FROM salon_card WHERE id = '${card.id}'`
    )[0] as { version: number };
    salon.call("cards.card:remove", { id: card.id, version });
    expect(counter()).toBe(0);
  });
});

describe("the till's corners", () => {
  it("a session written at the till goes back with the deleted receipt", () => {
    const salon = openSalon();
    const seda = salon.employee("Seda");
    const care = salon.service("Bakım", 0);
    const derya = salon.client("Derya");
    const sold = salon.call<{ id: string; receipt: string }>("packages.sell", {
      client: derya.id,
      name: "3 bakım",
      lines: [{ service: care.id, sessions: 3 }],
      amount: tl(900),
    });
    salon.pay(sold.receipt, 900);
    const left = () =>
      salon.call<{ lines: (Row & { left: number })[] }>("packages.detail", {
        package: sold.id,
      }).lines[0] as Row & { left: number };
    // Beside work still to be paid: alone, the session's receipt would close by itself.
    salon.receipt(derya, [salon.service("Yıkama", 100)]);
    const { id } = salon.call<{ id: string }>("billing.receipt.useSession", {
      packageLine: left().id,
      performer: seda.id,
    });
    expect(left().left).toBe(2);
    const line = salon.detail(id).lines.at(-1);
    for (const change of [{ discountRate: 500 }, { quantity: 20_000 }])
      expect(
        salon.refusal("billing.receipt.updateLine", {
          receipt: id,
          line: line?.id,
          ...change,
        })
      ).toBe("WRONG_STATUS");
    salon.call(
      "billing.receipt:remove",
      versionOf(salon.get("billing.receipt", id))
    );
    expect(left().left).toBe(3);
  });

  it("a set of services without prices shares the set's price evenly", () => {
    const salon = openSalon();
    salon.employee("Seda");
    const items = ["Yıkama", "Tarama"].map((name) => salon.service(name, 0));
    const set = salon.add("catalog.service-set", {
      name: "Hazırlık",
      steps: items.map(({ id }) => ({ service: id })),
      price: tl(300),
    });
    const id = book(salon, { walkInName: "Ali", set: set.id });
    go(salon, id, "start");
    go(salon, id, "complete");
    const receipt = salon.call<{ id: string }>("billing.receipt.open", {
      appointment: id,
    });
    expect(salon.detail(receipt.id).lines.map(({ total }) => total)).toEqual([
      tl(150),
      tl(150),
    ]);
  });
});
