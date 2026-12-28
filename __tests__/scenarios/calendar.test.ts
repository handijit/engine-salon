import { describe, expect, it } from "vitest";

import { openSalon, versionOf } from "../support/salon";
import type { Row, Salon } from "../support/salon";

const TODAY = "2026-12-22";

type Block = Row & {
  appointment: string;
  resource: string;
  startsAt: string;
  endsAt: string;
  steps: string[];
};
type Board = {
  columns: (Row & { name: string; staff: string | null })[];
  blocks: Block[];
  away: Row[];
  opensAt: string | null;
  closed: string[];
};
type Detail = {
  appointment: Row;
  steps: (Row & {
    staff: string | null;
    startsAt: string;
    endsAt: string;
    status: string;
    timerDueAt: string | null;
    resources: { id: string; name: string; kind: string }[];
  })[];
  overrideReason: string | null;
  closeReason: string | null;
  needsDeposit: boolean;
  missing: Row[];
};
type Slots = {
  minutes: number;
  slots: {
    startsAt: string;
    endsAt: string;
    staff: string[];
    preferred: boolean;
  }[];
};

const calendarOf = (salon: Salon) => {
  const { call } = salon;
  return {
    book: (values: Record<string, unknown>) =>
      call<{ id: string; needsDeposit: boolean }>(
        "calendar.appointment.book",
        values
      ),
    detail: (appointment: string) =>
      call<Detail>("calendar.appointment.detail", { appointment }),
    go: (appointment: string, transition: string, more = {}) =>
      call<{ status: string }>("calendar.appointment.transition", {
        appointment,
        transition,
        ...more,
      }).status,
    day: (from = TODAY, axis = "staff", to = from) =>
      call<Board>("calendar.day", { from, to, axis }),
    suggest: (values: Record<string, unknown>) =>
      call<Slots>("calendar.slots.suggest", values),
    move: (values: Record<string, unknown>) =>
      call("calendar.appointment.move", values),
  };
};

/** The colour of S01: at work, waiting, washed by the assistant, blow-dried by a third. */
const colourSalon = () => {
  const salon = openSalon();
  const { add, employee, item, service } = salon;
  const master = item("staff-role", "Usta");
  const assistant = item("staff-role", "Asistan");
  const dryer = add("core.staff-role", { label: "Fönçü" }).id;
  const ayse = employee("Ayşe", { primary_role: master });
  const can = employee("Can", { primary_role: assistant });
  const deniz = employee("Deniz", { primary_role: dryer, roles: [master] });
  const chairs = ["Koltuk 1", "Koltuk 2", "Koltuk 3"].map((name) =>
    add("resources.resource", { name, kind: "chair" })
  );
  const colour = service("Kök boya", 1_800, {
    steps: [
      {
        name: "Uygulama",
        kind: "apply",
        minutes: 40,
        role: master,
        commission_share: 6_000,
      },
      { name: "Bekleme", kind: "wait", minutes: 35 },
      {
        name: "Yıkama",
        kind: "finish",
        minutes: 10,
        role: assistant,
        commission_share: 1_000,
      },
      {
        name: "Fön",
        kind: "finish",
        minutes: 20,
        role: dryer,
        commission_share: 3_000,
      },
    ],
    needs: [
      { step: 1, kind: "chair", qty: 1 },
      { step: 4, kind: "chair", qty: 1, same_as: 1 },
    ],
  });
  const blowDry = service("Fön", 400, {
    steps: [{ name: "Fön", kind: "apply", minutes: 30, role: master }],
    needs: [{ step: 1, kind: "chair", qty: 1 }],
  });
  return {
    salon,
    ayse,
    can,
    deniz,
    chairs,
    colour,
    blowDry,
    cal: calendarOf(salon),
  };
};

describe("calendar", () => {
  it("S01: the colourist takes another client while the colour develops", () => {
    const { salon, cal, ayse, can, deniz, colour, blowDry } = colourSalon();
    const elif = salon.client("Elif Kaya");
    const { id } = cal.book({
      client: elif.id,
      startsAt: `${TODAY}T14:00`,
      items: [{ service: colour.id, staff: ayse.id }],
    });
    const { steps, appointment } = cal.detail(id);
    expect(
      steps.map(({ startsAt, endsAt, staff }) => [
        startsAt.slice(11),
        endsAt.slice(11),
        staff,
      ])
    ).toEqual([
      ["14:00", "14:40", ayse.id],
      ["14:40", "15:15", null],
      ["15:15", "15:25", can.id],
      ["15:25", "15:45", deniz.id],
    ]);
    expect(appointment).toMatchObject({
      date: TODAY,
      time: "14:00",
      ends: "15:45",
      client_name: "Elif Kaya",
      services: "Kök boya",
      status: "planned",
    });
    // The chair is kept while the colour develops and is the same for the blow-dry.
    const chairsOf = (index: number) =>
      steps[index]?.resources
        .filter(({ kind }) => kind === "chair")
        .map(({ id: chair }) => chair);
    expect(chairsOf(1)).toEqual(chairsOf(0));
    expect(chairsOf(3)).toEqual(chairsOf(0));

    const zeynep = salon.client("Zeynep Ak");
    const second = {
      client: zeynep.id,
      items: [{ service: blowDry.id, staff: ayse.id }],
    };
    expect(
      salon.refusal("calendar.appointment.book", {
        ...second,
        startsAt: `${TODAY}T14:20`,
      })
    ).toBe("CONFLICT");
    cal.book({ ...second, startsAt: `${TODAY}T14:40` });

    const board = cal.day();
    expect(board).toMatchObject({ opensAt: "09:00", closed: [] });
    expect(
      board.blocks
        .filter(
          ({ resource }) =>
            resource ===
            board.columns.find(({ staff }) => staff === ayse.id)?.id
        )
        .map(({ startsAt, endsAt }) => [startsAt.slice(11), endsAt.slice(11)])
    ).toEqual(
      expect.arrayContaining([
        ["14:00", "14:40"],
        ["14:40", "15:10"],
      ])
    );
    // By place the colour is one block over the whole visit but the wash, which has no chair.
    const places = cal
      .day(TODAY, "place")
      .blocks.filter((block) => block.appointment === id);
    expect(
      places.map(({ startsAt, endsAt }) => [
        startsAt.slice(11),
        endsAt.slice(11),
      ])
    ).toEqual([
      ["14:00", "15:15"],
      ["15:25", "15:45"],
    ]);
  });

  it("runs an appointment to the till, its waiting on a clock, and takes a step back", () => {
    const { salon, cal, ayse, colour } = colourSalon();
    const elif = salon.client("Elif Kaya");
    const { id } = cal.book({
      client: elif.id,
      startsAt: `${TODAY}T12:00`,
      items: [{ service: colour.id, staff: ayse.id }],
    });
    expect(cal.go(id, "confirm", { method: "message" })).toBe("confirmed");
    expect(cal.go(id, "arrive")).toBe("arrived");
    expect(cal.go(id, "undo")).toBe("confirmed");
    expect(cal.go(id, "undo")).toBe("planned");
    expect(cal.go(id, "arrive")).toBe("arrived");
    expect(cal.go(id, "undo")).toBe("planned");
    expect(cal.go(id, "start")).toBe("in_service");
    const [first] = cal.detail(id).steps;
    expect(salon.refusal("calendar.step.start", { step: first?.id })).toBe(
      "WRONG_STATUS"
    );
    salon.call("calendar.step.finish", { step: first?.id });
    expect(salon.refusal("calendar.step.finish", { step: first?.id })).toBe(
      "WRONG_STATUS"
    );
    expect(salon.refusal("calendar.step.finish", { step: "none" })).toBe(
      "NOT_FOUND"
    );
    expect(cal.detail(id).steps.map(({ status }) => status)).toEqual([
      "done",
      "started",
      "planned",
      "planned",
    ]);
    expect(salon.call<Row[]>("calendar.timers.due")).toEqual([]);
    salon.clock.now += 36 * 60_000;
    expect(salon.call<Row[]>("calendar.timers.due")).toMatchObject([
      { appointment: id, name: "Elif Kaya", stepName: "Bekleme" },
    ]);
    expect(
      cal.day(TODAY, "place").blocks.some((block) => block["isLate"])
    ).toBe(true);
    const today = salon.call<Record<string, Row[]>>("dashboard.today");
    expect(today["inSalon"]).toMatchObject([
      { id, step: "Bekleme", isLate: true },
    ]);
    salon.call("calendar.step.start", { step: cal.detail(id).steps[2]?.id });
    expect(cal.detail(id).steps[1]?.status).toBe("done");
    expect(cal.go(id, "undo")).toBe("arrived");
    expect(cal.go(id, "complete")).toBe("completed");
    expect(salon.call<Row[]>("billing.pending")).toMatchObject([
      { client: elif.id, name: "Elif Kaya", text: "Kök boya" },
    ]);
    const { blockers } = salon.call<{ blockers: Row[] }>(
      "treasury.session.read"
    );
    expect(blockers).toMatchObject([{ action: "appointments" }]);
    expect(salon.get("party.client", elif.id)).toMatchObject({
      visit_count: 1,
      last_visit: TODAY,
    });
    // Counted and listed alike, its receipt still to be opened.
    const visits = () =>
      salon.call<Row[]>("calendar.visits", { client: elif.id });
    expect(visits()).toEqual([
      {
        id: TODAY,
        services: "Kök boya",
        staff: "Ayşe, Can, Deniz",
        appointment: id,
        receipts: [],
        total: 0,
      },
    ]);
    // Completed without being started: back to arrived, its steps with it.
    expect(cal.go(id, "undo")).toBe("arrived");
    expect(
      cal.detail(id).steps.every((each) => each.status === "planned")
    ).toBe(true);
    expect(cal.go(id, "start")).toBe("in_service");
    expect(salon.get("party.client", elif.id)).toMatchObject({
      visit_count: 0,
      last_visit: null,
    });
    expect(
      salon.refusal("calendar.appointment.transition", {
        appointment: id,
        transition: "arrive",
      })
    ).toBe("WRONG_STATUS");
    expect(
      salon.refusal("calendar.appointment.move", {
        appointment: id,
        startsAt: `${TODAY}T18:00`,
      })
    ).toBe("WRONG_STATUS");
  });

  it("S02: suggests only who may do it on a suitable, free device", () => {
    const salon = openSalon();
    const { add, call, client, employee, engine, item, service } = salon;
    const cal = calendarOf(salon);
    const laser = add("staff.skill", { name: "Lazer" });
    const [light, dark] = ["Fototip 2", "Fototip 4"].map((label) =>
      add("core.eligibility-tag", { label })
    ) as [Row, Row];
    const room = add("resources.resource", {
      name: "Lazer odası",
      kind: "room",
      prep_min: 10,
    });
    const other = add("resources.resource", {
      name: "Bakım odası",
      kind: "room",
    });
    const fits = add("resources.resource", {
      name: "Diyot",
      kind: "device",
      room: room.id,
      tags: [dark.id],
    });
    add("resources.resource", {
      name: "Aleksandrit",
      kind: "device",
      room: room.id,
      tags: [light.id],
    });
    const role = item("staff-role", "Usta");
    employee("Uzman Bir", {
      primary_role: role,
      skills: [laser.id],
      devices: [fits.id],
    });
    const izinli = employee("Uzman İki", {
      primary_role: role,
      skills: [laser.id],
      devices: [fits.id],
    });
    employee("Yeni Uzman", { primary_role: role });
    const tercih = employee("Uzman Üç", {
      primary_role: role,
      skills: [laser.id],
      devices: [fits.id],
    });
    const leg = service("Lazer bacak", 900, {
      skill: laser.id,
      steps: [{ name: "Atış", kind: "apply", minutes: 45, role }],
      needs: [
        { step: 1, kind: "room", qty: 1 },
        { step: 1, kind: "device", qty: 1 },
      ],
    });
    call("staff.absence.add", {
      staff: izinli.id,
      from: "2026-12-23",
      to: "2026-12-24",
      note: "İzin",
    });
    expect(
      call<Row[]>("staff.absence.list", { staff: izinli.id })
    ).toMatchObject([{ from: "2026-12-23", to: "2026-12-24", note: "İzin" }]);
    const danisan = client("Danışan", { preferred_staff: tercih.id });
    engine().hooks.clientTags.push(() => [engine().lists.codeOf(dark.id)]);

    const ask = {
      client: danisan.id,
      items: [{ service: leg.id }],
      from: "2026-12-23",
    };
    const { slots, minutes } = cal.suggest(ask);
    expect(minutes).toBe(45);
    expect(slots).toHaveLength(10);
    expect(slots[0]).toMatchObject({
      startsAt: "2026-12-23T09:00",
      preferred: true,
      staff: ["Uzman Üç"],
    });
    expect(
      slots.every(({ startsAt }) => Number(startsAt.slice(14)) % 5 === 0)
    ).toBe(true);
    expect(slots.flatMap(({ staff }) => staff)).not.toContain("Uzman İki");

    const { id } = cal.book({ ...ask, startsAt: "2026-12-23T09:00" });
    expect(
      cal
        .detail(id)
        .steps[0]?.resources.map(({ name }) => name)
        .sort()
    ).toEqual(["Diyot", "Lazer odası", "Uzman Üç"]);
    // The room is aired for ten minutes, and the client is not in two places.
    const next = cal.suggest({
      items: [{ service: leg.id }],
      from: "2026-12-23",
    });
    expect(next.slots[0]?.startsAt).toBe("2026-12-23T09:55");
    const clash = salon.answer<{ message: string }>(
      "calendar.appointment.book",
      {
        ...ask,
        startsAt: "2026-12-23T09:30",
      }
    );
    expect(clash.message).toContain("Bu saatte başka bir randevusu var.");
    // A person without the skill, away, or whose device is elsewhere: refused, or with a reason.
    expect(
      salon.refusal("calendar.appointment.book", {
        ...ask,
        startsAt: "2026-12-23T12:00",
        items: [{ service: leg.id, staff: izinli.id }],
      })
    ).toBe("CONFLICT");
    salon.change(
      "resources.resource",
      salon.get("resources.resource", fits.id),
      { room: other.id }
    );
    const forced = cal.book({
      ...ask,
      startsAt: "2026-12-23T12:00",
      items: [{ service: leg.id, staff: izinli.id }],
      override: "Danışan ısrar etti",
    });
    expect(cal.detail(forced.id)).toMatchObject({
      overrideReason: "Danışan ısrar etti",
    });
    // The device is in another room now: with the other room taken it does not serve.
    const inOther = cal.book({
      ...ask,
      client: null,
      walkInName: "Biri",
      startsAt: "2026-12-23T15:00",
    });
    expect(
      cal.detail(inOther.id).steps[0]?.resources.map(({ name }) => name)
    ).toContain("Bakım odası");
    // Changed in its cells: the days it had give way to the new ones, all or nothing.
    const [written] = call<{ ids: string[] }[]>("staff.absence.list", {
      staff: izinli.id,
    });
    const away = { staff: izinli.id, ids: written?.ids, from: "2026-12-24" };
    expect(
      call("staff.absence.save", { ...away, to: "2026-12-25", note: "Rapor" })
    ).toEqual({ appointments: 0 });
    const kept = [{ from: "2026-12-24", to: "2026-12-25", note: "Rapor" }];
    expect(
      call<Row[]>("staff.absence.list", { staff: izinli.id })
    ).toMatchObject(kept);
    const [absence] = call<{ ids: string[] }[]>("staff.absence.list", {
      staff: izinli.id,
    });
    salon.refusal("staff.absence.save", {
      ...away,
      ids: absence?.ids,
      to: "2026-12-20",
    });
    expect(
      call<Row[]>("staff.absence.list", { staff: izinli.id })
    ).toMatchObject(kept);
    call("staff.absence.remove", { staff: izinli.id, ids: absence?.ids });
    expect(call<Row[]>("staff.absence.list", { staff: izinli.id })).toEqual([]);
  });

  it("S04: a session before its day asks for a reason", () => {
    const salon = openSalon();
    const { add, client, employee, service } = salon;
    const cal = calendarOf(salon);
    employee("Uzman");
    const region = add("core.attribute", { label: "Koltuk altı", minutes: 20 });
    const laser = service("Lazer", 500, { is_regional: true });
    add("catalog.interval-rule", {
      name: "Koltuk altı",
      service: laser.id,
      attribute: region.id,
      wait_days: 56,
      steps: [{ from: 1, to: 3, days: 42 }],
    });
    const danisan = client("Danışan");
    const booking = {
      client: danisan.id,
      items: [{ service: laser.id, attribute: region.id }],
    };
    const first = cal.book({ ...booking, startsAt: `${TODAY}T13:00` });
    expect(cal.detail(first.id).steps[0]).toMatchObject({
      endsAt: `${TODAY}T13:20`,
      attribute: "Koltuk altı",
    });
    const early = { ...booking, startsAt: "2027-01-19T13:00" };
    const refused = salon.answer<{ code: string; message: string }>(
      "calendar.appointment.book",
      early
    );
    expect(refused).toMatchObject({ code: "CONFLICT" });
    expect(refused.message).toContain("2 hafta erken");
    const { id } = cal.book({ ...early, override: "Tatile gidecek" });
    expect(cal.detail(id).overrideReason).toBe("Tatile gidecek");
    expect(
      salon.read<{ reason: string }>(
        "SELECT reason FROM data_journal WHERE reason = 'Tatile gidecek' LIMIT 1"
      )
    ).toHaveLength(1);
    expect(
      salon.answer<{ message: string }>("calendar.appointment.book", {
        ...booking,
        startsAt: "2027-02-25T13:00",
      }).message
    ).toContain("5 gün erken");
  });

  it("S13: a walk-in goes to the first who is free", () => {
    const salon = openSalon();
    const { call, employee, service } = salon;
    const cal = calendarOf(salon);
    const ali = employee("Ali");
    const veli = employee("Veli");
    const cut = service("Saç kesimi", 300);
    // 12:00 in Istanbul; Ali is busy for 40 minutes, Veli for 10.
    cal.book({
      walkInName: "Bir",
      startsAt: `${TODAY}T11:40`,
      items: [{ service: cut.id, staff: veli.id }],
    });
    cal.book({
      walkInName: "İki",
      startsAt: `${TODAY}T12:10`,
      items: [{ service: cut.id, staff: ali.id }],
    });
    cal.book({
      walkInName: "Üç",
      startsAt: `${TODAY}T11:40`,
      items: [{ service: cut.id, staff: ali.id }],
    });
    const walk = call<{ id: string; startsAt: string; staff: string }>(
      "calendar.walkIn",
      {
        name: "Kapıdan Bey",
        items: [{ service: cut.id }],
      }
    );
    expect(walk).toMatchObject({ startsAt: `${TODAY}T12:10`, staff: "Veli" });
    expect(cal.detail(walk.id).appointment).toMatchObject({
      status: "arrived",
      client_name: "Kapıdan Bey",
    });
    expect(salon.refusal("calendar.walkIn", { name: "Boş" })).toBe("INVALID");
    expect(
      salon.refusal("calendar.walkIn", { items: [{ service: cut.id }] })
    ).toBe("INVALID");
    salon.clock.now += 9 * 3_600_000;
    expect(
      salon.refusal("calendar.walkIn", {
        name: "Geç",
        items: [{ service: cut.id }],
      })
    ).toBe("CONFLICT");
    // The salon is closed, the client is at the door: written down from now all the same.
    const late = call<{ id: string; startsAt: string; staff: string }>(
      "calendar.walkIn",
      {
        name: "Geç",
        items: [{ service: cut.id }],
        override: "Kapıdan geldi.",
      }
    );
    expect(late.startsAt).toBe(`${TODAY}T21:00`);
    expect(late.staff).not.toBeNull();
    expect(cal.detail(late.id).appointment).toMatchObject({
      status: "arrived",
      client_name: "Geç",
    });
    salon.clock.now += 60_000;
    expect(
      cal.suggest({ items: [{ service: cut.id }], from: TODAY }).slots
    ).toEqual([]);
    expect(cal.suggest({ items: [], from: TODAY })).toEqual({
      minutes: 0,
      slots: [],
    });
  });

  it("moves an appointment to another hour and person, and changes what is done", () => {
    const { salon, cal, ayse, deniz, chairs, colour, blowDry } = colourSalon();
    const elif = salon.client("Elif Kaya");
    const { id } = cal.book({
      client: elif.id,
      startsAt: `${TODAY}T14:00`,
      items: [{ service: blowDry.id, staff: ayse.id }],
      note: "Kısa",
      sourceChannel: salon.item("source-channel", "Instagram"),
    });
    const board = cal.day();
    const columnOf = (staff: Row) =>
      board.columns.find((column) => column.staff === staff.id)?.id;
    cal.move({
      appointment: id,
      startsAt: `${TODAY}T15:00`,
      replace: { from: columnOf(ayse), to: columnOf(deniz) },
    });
    expect(cal.detail(id).steps).toMatchObject([
      { staff: deniz.id, startsAt: `${TODAY}T15:00`, endsAt: `${TODAY}T15:30` },
    ]);
    const chair = cal
      .detail(id)
      .steps[0]?.resources.find(({ kind }) => kind === "chair")?.id;
    const free = chairs.find((each) => each.id !== chair) as Row;
    cal.move({
      appointment: id,
      startsAt: `${TODAY}T15:00`,
      replace: { from: chair, to: free.id },
    });
    expect(cal.detail(id).steps[0]?.resources.map((each) => each.id)).toContain(
      free.id
    );

    cal.book({
      appointment: id,
      client: elif.id,
      startsAt: `${TODAY}T16:00`,
      items: [{ service: colour.id }, { service: blowDry.id, staff: ayse.id }],
    });
    const changed = cal.detail(id);
    expect(changed.steps).toHaveLength(5);
    expect(changed.appointment).toMatchObject({
      services: "Kök boya, Fön",
      note: "Kısa",
      time: "16:00",
      ends: "18:15",
    });
    // The moved steps keep what was between them.
    cal.move({
      appointment: id,
      startsAt: `${TODAY}T10:00`,
      override: "Müşteri istedi",
    });
    expect(cal.detail(id).steps.at(-1)).toMatchObject({
      endsAt: `${TODAY}T12:15`,
    });

    const row = salon.get("calendar.appointment", id);
    expect(
      salon.change("calendar.appointment", row, { note: "Uzun" })
    ).toMatchObject({ note: "Uzun" });
    expect(salon.refusal("calendar.appointment:save", { note: "Yeni" })).toBe(
      "INVALID"
    );
    expect(
      salon.refusal(
        "calendar.appointment:remove",
        versionOf(salon.get("calendar.appointment", id))
      )
    ).toBe("WRONG_STATUS");
    for (const filters of [
      { date: { from: TODAY, to: TODAY } },
      { status: ["planned"] },
      { client: [elif.id] },
      { date: {} },
    ])
      expect(salon.list("calendar.appointment", { filters }).total).toBe(1);
    expect(salon.list("calendar.appointment", { search: "elif" }).total).toBe(
      1
    );
    expect(
      salon.refusal("calendar.appointment.detail", { appointment: "none" })
    ).toBe("NOT_FOUND");
  });

  it("cancels, postpones and marks a no-show, frees the time and takes it back", () => {
    const { salon, cal, ayse, colour, blowDry } = colourSalon();
    const { call, client, item } = salon;
    const elif = client("Elif Kaya");
    const book = (startsAt: string) =>
      cal.book({
        client: elif.id,
        startsAt,
        items: [{ service: colour.id, staff: ayse.id }],
      }).id;
    const id = book(`${TODAY}T14:00`);
    // Why is for who wants to say it.
    expect(cal.go(id, "cancel")).toBe("cancelled");
    expect(cal.go(id, "undo")).toBe("planned");
    const reason = item("cancel-reason", "Müşteri istedi");
    expect(cal.go(id, "cancel", { reason })).toBe("cancelled");
    expect(cal.detail(id)).toMatchObject({ closeReason: "Müşteri istedi" });
    expect(cal.day().blocks).toEqual([]);
    expect(cal.go(id, "undo")).toBe("planned");
    expect(
      cal.detail(id).steps[0]?.resources.some(({ kind }) => kind === "chair")
    ).toBe(true);

    const later = item("postpone-reason", "Sağlık nedeniyle");
    expect(
      cal.go(id, "postpone", {
        reason: later,
        returnOn: "2027-01-10",
        note: "Grip",
      })
    ).toBe("postponed");
    expect(
      salon.read(
        "SELECT return_on, note FROM salon_postponement WHERE deleted_at IS NULL"
      )
    ).toEqual([{ return_on: "2027-01-10", note: "Grip" }]);
    // Someone took the time meanwhile: it comes back with a reason only.
    const other = client("Zeynep Ak");
    cal.book({
      client: other.id,
      startsAt: `${TODAY}T14:00`,
      items: [{ service: blowDry.id, staff: ayse.id }],
    });
    const back = { appointment: id, transition: "undo" };
    expect(salon.refusal("calendar.appointment.transition", back)).toBe(
      "CONFLICT"
    );
    expect(cal.go(id, "undo", { override: "İkisi de gelecek" })).toBe(
      "planned"
    );
    expect(
      salon.read("SELECT 1 FROM salon_postponement WHERE deleted_at IS NULL")
    ).toEqual([]);

    expect(cal.go(id, "no_show")).toBe("no_show");
    const walk = cal.book({
      walkInName: "Adsız",
      startsAt: "2026-12-24T14:00",
      items: [{ service: blowDry.id }],
    }).id;
    cal.go(walk, "postpone", { reason: later });
    cal.go(walk, "undo");
    cal.go(walk, "no_show");
    expect(cal.go(id, "undo", { override: "Geç geldi" })).toBe("planned");
    cal.go(id, "no_show");
    const second = book("2026-12-23T14:00");
    cal.go(second, "no_show");
    const third = cal.book({
      client: elif.id,
      startsAt: "2026-12-24T10:00",
      items: [{ service: blowDry.id }],
    });
    expect(third.needsDeposit).toBe(true);
    expect(cal.detail(third.id).needsDeposit).toBe(true);
    expect(call("party.client.summary", { client: elif.id })).toMatchObject({
      noShows: 2,
      needsDeposit: true,
      visits: [{ id: third.id }],
    });
  });

  it("refuses who gets no appointment, a minor's massage and work nobody can do", () => {
    const salon = openSalon();
    const { add, client, employee, refusal, service } = salon;
    const at = `${TODAY}T14:00`;
    const massage = service("Masaj", 900, { adults_only: true });
    const book = (values: Record<string, unknown>) =>
      refusal("calendar.appointment.book", {
        startsAt: at,
        items: [{ service: massage.id }],
        ...values,
      });
    expect(book({ walkInName: "Biri" })).toBe("INVALID");
    const usta = employee("Usta", {
      skills: [add("staff.skill", { name: "Masör" }).id],
    });
    expect(book({ walkInName: "Biri", items: [] })).toBe("INVALID");
    expect(book({})).toBe("INVALID");
    expect(book({ client: "none" })).toBe("NOT_FOUND");
    expect(
      book({
        walkInName: "Biri",
        items: [{ service: massage.id, staff: "none" }],
      })
    ).toBe("NOT_FOUND");
    expect(book({ walkInName: "Biri", set: "none" })).toBe("NOT_FOUND");
    expect(
      book({ client: client("Engelli", { client_status: "blocked" }).id })
    ).toBe("BLOCKED");
    const young = client("Genç", { birth_date: "2009-12-23" });
    expect(book({ client: young.id, override: "Annesi izin verdi" })).toBe(
      "BLOCKED"
    );
    expect(
      book({ client: young.id, startsAt: "2027-12-23T14:00" })
    ).toBeUndefined();
    expect(
      book({ client: client("Yetişkin", { birth_date: "1990-05-01" }).id })
    ).toBeUndefined();
    expect(
      book({
        client: young.id,
        items: [{ service: service("Kesim", 200).id }],
        startsAt: `${TODAY}T16:00`,
      })
    ).toBeUndefined();
    const room = service("Oda ister", 100, {
      needs: [{ step: 1, kind: "room", qty: 1 }],
    });
    const device = service("Cihaz ister", 100, {
      needs: [{ step: 1, kind: "device", qty: 1 }],
    });
    for (const each of [room, device])
      expect(book({ walkInName: "Biri", items: [{ service: each.id }] })).toBe(
        "INVALID"
      );
    const skill = add("staff.skill", { name: "Manikür" });
    const nails = service("Manikür", 100, { skill: skill.id });
    expect(book({ walkInName: "Biri", items: [{ service: nails.id }] })).toBe(
      "INVALID"
    );
    const refused = salon.answer<{ message: string }>(
      "calendar.appointment.book",
      {
        walkInName: "Biri",
        startsAt: `${TODAY}T18:00`,
        items: [{ service: nails.id, staff: usta.id }],
      }
    );
    expect(refused.message).toContain("yetkinliği işaretli değil");
  });

  it("books a set as one visit with its pauses", () => {
    const salon = openSalon();
    const { add, employee, service } = salon;
    const cal = calendarOf(salon);
    employee("Terapist");
    add("resources.resource", { name: "Hamam", kind: "wet_area", capacity: 3 });
    add("resources.resource", { name: "Kabin", kind: "cabin" });
    const hammam = service("Hamam", 500);
    const massage = service("Masaj", 900, {
      needs: [{ step: 1, kind: "cabin", qty: 1 }],
    });
    const set = add("catalog.service-set", {
      name: "Ritüel",
      transition_min: 5,
      steps: [
        { service: hammam.id, minutes: 45, kind: "wet_area" },
        { service: massage.id, minutes: null, kind: "cabin" },
      ],
    });
    const { id } = cal.book({
      walkInName: "Misafir",
      startsAt: "2026-12-23T10:00",
      set: set.id,
    });
    expect(
      cal
        .detail(id)
        .steps.map(({ startsAt, endsAt, resources }) => [
          startsAt.slice(11),
          endsAt.slice(11),
          resources.at(-1)?.name,
        ])
    ).toEqual([
      ["10:00", "10:45", "Hamam"],
      ["10:50", "11:20", "Kabin"],
    ]);
    expect(cal.suggest({ set: set.id, from: "2026-12-23" }).minutes).toBe(80);
    cal.move({ appointment: id, startsAt: "2026-12-23T12:00" });
    expect(cal.detail(id).steps[1]).toMatchObject({
      startsAt: "2026-12-23T12:50",
    });
  });

  it("keeps the salon's hours, its closed days and tomorrow's reminders", () => {
    const { salon, cal, ayse, deniz, blowDry } = colourSalon();
    const { call } = salon;
    const hours = () =>
      call<{ hours: Row[]; closedDays: Row[] }>("calendar.hours.get");
    expect(hours().hours).toHaveLength(6);
    call("calendar.hours.save", {
      hours: [
        { day: "2", start: "10:00", end: "14:00" },
        { day: "2", start: "15:00", end: "19:00" },
        { day: "3", start: "10:00", end: "19:00" },
        { day: "4", start: "10:00", end: "19:00" },
      ],
    });
    expect(
      salon.refusal("calendar.hours.save", {
        hours: [{ day: "2", start: "10:00", end: "09:00" }],
      })
    ).toBe("INVALID");
    expect(hours().hours).toHaveLength(4);
    expect(cal.day("2026-12-25").closed).toEqual(["2026-12-25"]);
    expect(cal.day("2026-12-25")).toMatchObject({
      opensAt: null,
      closesAt: null,
    });
    call("calendar.closedDays.save", {
      date: "2026-12-24",
      name: "Yılbaşı hazırlığı",
      start: "10:00",
      end: "13:00",
    });
    call("calendar.closedDays.save", { date: "2026-12-31", name: "Yılbaşı" });
    const [half] = hours().closedDays;
    expect(half).toMatchObject({ date: "2026-12-24", start: "10:00" });
    expect(cal.day("2026-12-31").closed).toEqual(["2026-12-31"]);
    call("calendar.closedDays.remove", versionOf(half as Row));
    expect(hours().closedDays).toHaveLength(1);

    salon.change("staff.employee", salon.get("staff.employee", deniz.id), {
      hours: [
        { day: "3", start: "11:00", end: "13:00" },
        { day: "3", start: "14:00", end: "18:00" },
      ],
    });
    const column = cal
      .day("2026-12-23")
      .columns.find(({ staff }) => staff === deniz.id)?.id;
    expect(
      cal.day("2026-12-23").away.filter((gap) => gap["resource"] === column)
    ).toMatchObject([
      { startsAt: "2026-12-23T10:00", endsAt: "2026-12-23T11:00" },
      { startsAt: "2026-12-23T13:00", endsAt: "2026-12-23T14:00" },
      { startsAt: "2026-12-23T18:00", endsAt: "2026-12-23T19:00" },
    ]);
    expect(cal.day(TODAY, "staff", "2026-12-28").away).toEqual([]);

    const elif = salon.client("Elif Kaya", { birth_date: "1990-12-22" });
    const { id } = cal.book({
      client: elif.id,
      startsAt: "2026-12-23T12:00",
      items: [{ service: blowDry.id, staff: ayse.id }],
    });
    const list = () => call<Row[]>("calendar.reminders.list", {});
    expect(list()).toMatchObject([
      { id, name: "Elif Kaya", services: "Fön", staff: "Ayşe" },
    ]);
    expect(call("dashboard.today")).toMatchObject({
      reminders: 1,
      birthdays: [{ name: "Elif Kaya" }],
    });
    call("calendar.appointment.reminded", { appointment: id });
    expect(list()).toEqual([]);
    expect(
      call<Row[]>("calendar.reminders.list", { on: "2026-12-24" })
    ).toEqual([]);
  });

  it("hands a leaving person's appointments over and shows them until they are done", () => {
    const { salon, cal, ayse, deniz, blowDry } = colourSalon();
    const elif = salon.client("Elif Kaya");
    const { id } = cal.book({
      client: elif.id,
      startsAt: "2026-12-23T12:00",
      items: [{ service: blowDry.id, staff: ayse.id }],
    });
    cal.book({
      walkInName: "Bugünkü",
      startsAt: `${TODAY}T18:00`,
      items: [{ service: blowDry.id, staff: ayse.id }],
    });
    const leave = { staff: ayse.id, leftOn: "2026-12-23" };
    expect(
      salon.call<{ work: Row[] }>("staff.leave.preview", leave).work
    ).toContainEqual({
      key: "appointments",
      label: "Gelecek randevu",
      count: 1,
    });
    expect(
      salon.refusal("staff.leave.handover", { ...leave, target: null })
    ).toBe("INVALID");
    salon.call("staff.leave.handover", { ...leave, target: deniz.id });
    expect(cal.detail(id).steps[0]?.staff).toBe(deniz.id);
    expect(cal.day().columns.map(({ name }) => name)).toContain("Ayşe");
    expect(cal.day("2026-12-23").columns.map(({ name }) => name)).not.toContain(
      "Ayşe"
    );
  });
});
