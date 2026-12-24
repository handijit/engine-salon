import { describe, expect, it } from "vitest";

import { openSalon, tl, versionOf } from "../support/salon";
import type { Row, Salon } from "../support/salon";

const move = (salon: Salon, appointment: string, transition: string): void => {
  salon.call("calendar.appointment.transition", { appointment, transition });
};
const apply = (salon: Salon, name = "Derya Kaya", more = {}): Row =>
  salon.add("leads.lead", {
    name,
    phone: "0532 555 01 01",
    source_channel: salon.item("source-channel", "Instagram"),
    ...more,
  });

describe("from an application to a package (S11)", () => {
  it("takes a spreadsheet's rows once each, and follows one to the package it came to", () => {
    const salon = openSalon();
    const { call, client, get, item, list, service } = salon;
    const laser = service("Lazer koltuk altı", 2500);
    client("Eski Müşteri", { phone: "0532 555 02 05" });
    const rows = Array.from({ length: 20 }, (_, index) => [
      `Aday ${String(index + 1)}`,
      `0532 555 02 ${String(index % 17).padStart(2, "0")}`,
      "Instagram",
      "Yaz kampanyası",
    ]);
    const request = {
      fileName: "basvurular.csv",
      mapping: { name: 0, phone: 1, source_channel: 2, campaign: 3 },
      rows,
    };
    const preview = call("leads.lead:import-preview", request);
    expect(preview).toMatchObject({ createCount: 17, errorCount: 3 });
    // The rows of the same telephone are named; without them the rest goes in.
    call("leads.lead:import-commit", { ...request, rows: rows.slice(0, 17) });
    const all = list("leads.lead", { limit: 100 });
    expect(all.total).toBe(17);
    // The client that was there already is known by the telephone.
    const linked = all.rows.filter((row) => row["client"] !== null);
    expect(linked).toHaveLength(1);

    const [lead] = list("leads.lead", { search: "Aday 12" }).rows as [Row];
    expect(lead["campaign"]).toBe("Yaz kampanyası");
    salon.add("leads.consultation", {
      lead: lead.id,
      consulted_on: "2026-12-22",
      recommended: [laser.id],
      quote: tl(15_000),
      objection: item("objection", "Fiyat"),
      result: "thinking",
      return_on: "2026-12-24",
    });
    expect(get("leads.lead", lead.id)).toMatchObject({
      stage: "waiting",
      return_on: "2026-12-24",
    });
    const made = call<{ client: string }>("leads.lead.client", {
      lead: lead.id,
    });
    // Asked again, the same client answers.
    expect(call("leads.lead.client", { lead: lead.id })).toEqual(made);
    expect(get("party.client", made.client)).toMatchObject({
      name: "Aday 12",
      client_no: "M00002",
    });
    const sold = call<{ id: string }>("packages.sell", {
      client: made.client,
      name: "6 seans lazer",
      lines: [{ service: laser.id, sessions: 6 }],
      amount: tl(12_000),
      expiresOn: "2027-12-22",
    });
    expect(get("leads.lead", lead.id)).toMatchObject({
      stage: "won",
      client: made.client,
    });
    const [talk] = list("leads.consultation").rows as [Row];
    expect(talk).toMatchObject({ result: "package_sold", person: "Aday 12" });
    expect(
      salon.refusal("leads.consultation:save", {
        ...versionOf(talk),
        note: "geç",
      })
    ).toBe("WRONG_STATUS");
    expect(
      salon.refusal("leads.lead:remove", versionOf(get("leads.lead", lead.id)))
    ).toBe("CONFLICT");

    // A package that is taken back leaves the application waiting again.
    call("packages.cancel", { package: sold.id, reason: "Vazgeçti" });
    expect(get("leads.lead", lead.id)["stage"]).toBe("waiting");
    expect(get("leads.consultation", talk.id)["result"]).toBe("pending");
  });

  it("is lost with a reason, by hand or by the consultation, and can be opened again", () => {
    const salon = openSalon();
    const { call, get, item, refusal } = salon;
    const lead = apply(salon);
    expect(lead["stage"]).toBe("new");
    expect(
      refusal("leads.lead:save", {
        name: "Derya",
        phone: "0532 555 01 01",
        source_channel: item("source-channel", "Instagram"),
      })
    ).toBe("CONFLICT");
    const renamed = salon.change("leads.lead", lead, {
      name: "Derya Kaya Ak",
      note: "Akşam arayın",
    });
    expect(renamed).toMatchObject({
      name: "Derya Kaya Ak",
      note: "Akşam arayın",
    });
    call("leads.markLost", {
      lead: lead.id,
      reason: item("lost-reason", "Fiyatı uymadı"),
      note: "Bütçesi yok",
    });
    expect(get("leads.lead", lead.id)).toMatchObject({
      stage: "lost",
      lost_reason: "Fiyatı uymadı: Bütçesi yok",
    });
    expect(
      refusal("leads.markLost", {
        lead: lead.id,
        reason: item("lost-reason", "Fiyatı uymadı"),
      })
    ).toBe("WRONG_STATUS");
    call("leads.reopen", { lead: lead.id, reason: "Geri aradı" });
    expect(refusal("leads.reopen", { lead: lead.id, reason: "x" })).toBe(
      "WRONG_STATUS"
    );
    const talk = (values: Record<string, unknown>): Row =>
      salon.add("leads.consultation", {
        lead: lead.id,
        consulted_on: "2026-12-22",
        ...values,
      });
    talk({ result: "no_answer" });
    expect(get("leads.lead", lead.id)["stage"]).toBe("consulted");
    expect(
      refusal("leads.consultation:save", {
        lead: lead.id,
        consulted_on: "2026-12-22",
        result: "declined",
      })
    ).toBe("INVALID");
    expect(
      refusal("leads.consultation:save", {
        consulted_on: "2026-12-22",
      })
    ).toBe("INVALID");
    expect(
      refusal("leads.consultation:save", {
        lead: lead.id,
        consulted_on: "2026-12-22",
        result: "thinking",
      })
    ).toBe("INVALID");
    expect(
      refusal("leads.consultation:save", {
        lead: lead.id,
        consulted_on: "2026-12-22",
        result: "package_sold",
      })
    ).toBe("INVALID");
    talk({ result: "declined", objection: item("objection", "Fiyat") });
    expect(get("leads.lead", lead.id)["lost_reason"]).toBe("Fiyat");
    // What is written after it closed changes nothing on it.
    talk({ result: "pending" });
    expect(get("leads.lead", lead.id)["stage"]).toBe("lost");
    expect(
      refusal("leads.lead:remove", versionOf(get("leads.lead", lead.id)))
    ).toBe("CONFLICT");
    const other = apply(salon, "Sel", { phone: "0532 555 09 09" });
    call("leads.lead:remove", versionOf(other));
    expect(refusal("leads.lead.client", { lead: other.id })).toBe("NOT_FOUND");
    expect(call("dashboard.today")).toMatchObject({ newLeads: 0 });
  });
});

describe("an event file (S12)", () => {
  const wedding = () => {
    const salon = openSalon();
    const { add, call, client, employee, item, service } = salon;
    const usta = employee("Hakan");
    const makeup = employee("Seda");
    const hair = service("Gelin saçı", 6000);
    const face = service("Gelin makyajı", 4000);
    const bride = client("Elif Demir");
    const values = {
      client: bride.id,
      event_kind: item("event-kind", "Gelin"),
      event_on: "2027-02-20",
      event_time: "18:00",
      venue: "Bahçe Davet",
      trial_on: "2027-02-01",
      amount: tl(12_000),
      deposit: tl(3000),
      remaining_due_on: "2027-02-19",
      people: [
        {
          name: "Elif",
          role: "gelin",
          service: hair.id,
          staff: usta.id,
          time: "09:00",
        },
        {
          name: "Elif",
          role: "gelin",
          service: face.id,
          staff: makeup.id,
          time: "10:00",
        },
        {
          name: "Ayla",
          role: "anne",
          service: hair.id,
          staff: usta.id,
          time: "10:00",
        },
        { name: "Naz", role: null, service: null, staff: null, time: null },
      ],
    };
    const file = add("leads.event", values);
    type Detail = {
      event: Row;
      steps: (Row & {
        title: string;
        dueOn: string;
        isDone: boolean;
        isLate: boolean;
      })[];
      people: {
        name: string;
        appointment: { id: string; status: string } | null;
      }[];
    };
    const detail = () => call<Detail>("leads.event.detail", { event: file.id });
    return { bride, detail, file, salon, values };
  };

  it("has its steps, its team's morning in the calendar, and takes the deposit off what is left", () => {
    const { bride, detail, file, salon, values } = wedding();
    const { call, change, get, pay, print, refusal, text } = salon;
    expect(detail().steps.map(({ dueOn }) => dueOn)).toEqual([
      "2026-12-22",
      "2027-01-21",
      "2027-02-06",
      "2027-02-13",
      "2027-02-20",
    ]);
    expect(file).toMatchObject({
      next_step_on: "2026-12-22",
      remaining: tl(12_000),
    });
    const [first] = detail().steps as unknown as [Row];
    call("leads.event.step", {
      step: first.id,
      version: first.version,
      isDone: true,
    });
    expect(get("leads.event", file.id)["next_step_on"]).toBe("2027-01-21");
    const paid = call<{ deposit: string; id: string }>("billing.deposit.take", {
      client: bride.id,
      target: { type: "salon.event_file", id: file.id },
      amount: tl(3000),
      method: "cash",
    });
    const paper = text(print("payment", paid.id).html);
    expect(paper).toContain("toplam bedelden düşülür. Cayma parası değildir.");
    expect(paper).toMatch(/2027 günkü organizasyon için alınmıştır\./u);
    expect(get("leads.event", file.id)).toMatchObject({
      paid: tl(3000),
      remaining: tl(9000),
    });

    call("leads.event.plan", { event: file.id });
    const booked = detail().people;
    // The table of people is written in its cells: who does what is told by name.
    expect([booked[2], booked[3]]).toMatchObject([
      { role: "anne", serviceName: "Gelin saçı", staffName: "Hakan" },
      { role: null, service: null, serviceName: null, staff: null },
    ]);
    expect(booked.map(({ appointment }) => appointment?.status)).toEqual([
      "planned",
      "planned",
      "planned",
      undefined,
    ]);
    // Said again, nothing is booked twice.
    call("leads.event.plan", { event: file.id });
    expect(detail().people).toEqual(booked);

    // The day moves: what is not done yet and the appointments go with it.
    const moved = change("leads.event", get("leads.event", file.id), {
      event_on: "2027-02-27",
      people: values.people.slice(0, 3),
    });
    call("leads.event.plan", { event: file.id });
    expect(detail().steps.map(({ dueOn }) => dueOn)).toEqual([
      "2026-12-22",
      "2027-01-28",
      "2027-02-13",
      "2027-02-20",
      "2027-02-27",
    ]);
    expect(refusal("leads.event:remove", versionOf(moved))).toBe("CONFLICT");
    const contract = text(print("event-contract", file.id).html);
    for (const part of [
      "Elif Demir",
      "Gelin",
      "27.02.2027",
      "Bahçe Davet",
      "Hakan, Seda",
      "Kişi sayısı: 2",
      "12.000,00",
      "9.000,00",
    ])
      expect(contract).toContain(part);
    const plan = text(print("event-plan", file.id).html);
    for (const part of ["Hakan", "09:00", "Elif (gelin)", "Gelin saçı"])
      expect(plan).toContain(part);

    salon.clock.now = Date.parse("2027-02-27T09:00:00Z");
    const ids = detail().people.map(
      ({ appointment }) => appointment?.id as string
    );
    for (const id of ids) move(salon, id, "start");
    for (const id of ids.slice(0, 2)) move(salon, id, "complete");
    expect(refusal("billing.receipt.open", { appointment: ids[0] })).toBe(
      "WRONG_STATUS"
    );
    // Asked of the one still going on, but another is too: it is not completed either.
    move(salon, ids[1] as string, "undo");
    expect(refusal("billing.receipt.open", { appointment: ids[2] })).toBe(
      "WRONG_STATUS"
    );
    const visit = (id: string | undefined) =>
      call<{ awaitsOthers: boolean; appointment: Row; isPaid: boolean }>(
        "calendar.appointment.detail",
        { appointment: id }
      );
    expect(visit(ids[2])).toMatchObject({
      awaitsOthers: true,
      appointment: { status: "in_service" },
    });
    move(salon, ids[1] as string, "complete");
    expect(visit(ids[2]).awaitsOthers).toBe(false);
    // The last of them is completed with the receipt.
    call("billing.receipt.open", { appointment: ids[2] });
    expect(visit(ids[2])).toMatchObject({
      appointment: { status: "completed" },
      isPaid: false,
    });
    const { id: receipt } = call<{ id: string }>("billing.receipt.open", {
      appointment: ids[1],
    });
    // One receipt for the day, whoever's appointment it is asked for.
    expect(call("billing.receipt.open", { appointment: ids[2] })).toMatchObject(
      {
        id: receipt,
      }
    );
    const shown = salon.detail(receipt);
    expect(shown.lines).toHaveLength(3);
    expect(shown.totals["payable"]).toBe(tl(12_000));
    pay(receipt, 9000, { deposits: [paid.deposit] });
    expect(visit(ids[0])).toMatchObject({ receipt, isPaid: true });
    expect(get("leads.event", file.id)).toMatchObject({
      status: "done",
      remaining: 0,
    });
    expect(refusal("leads.event.plan", { event: file.id })).toBe(
      "WRONG_STATUS"
    );
    expect(salon.account(bride).balance).toBe(0);
  });

  it("frees the day when it is cancelled, and keeps its client", () => {
    const { detail, file, salon, values } = wedding();
    const { add, call, change, client, refusal } = salon;
    expect(
      refusal("leads.event:save", {
        ...versionOf(file),
        client: client("Başka").id,
      })
    ).toBe("INVALID");
    expect(
      refusal("leads.event:save", {
        ...versionOf(file),
        deposit: tl(20_000),
      })
    ).toBe("INVALID");
    call("leads.event.plan", { event: file.id });
    // A person taken off the list is taken off the day.
    const less = change("leads.event", detail().event, {
      people: values.people.slice(0, 1),
    });
    call("leads.event.plan", { event: file.id });
    expect(detail().people).toHaveLength(1);
    expect(
      salon.read(
        "SELECT COUNT(*) AS count FROM salon_appointment WHERE status = 'planned'"
      )
    ).toEqual([{ count: 1 }]);
    const [first] = detail().steps as unknown as [Row];
    const done = call<Row>("leads.event.step", {
      step: first.id,
      version: first.version,
      isDone: true,
    });
    call("leads.event.step", {
      step: first.id,
      version: done.version,
      isDone: false,
    });
    call("leads.event.cancel", { event: file.id, reason: "Düğün ertelendi" });
    expect(detail().event["status"]).toBe("cancelled");
    expect(detail().people[0]?.appointment?.status).toBe("cancelled");
    expect(
      refusal("leads.event:save", { ...versionOf(less), venue: "x" })
    ).toBeDefined();

    const empty = add("leads.event", {
      ...values,
      people: [],
      deposit: null,
    });
    expect(refusal("leads.event.plan", { event: empty.id })).toBe("INVALID");
    call("leads.event:remove", versionOf(empty));
    expect(refusal("leads.event.detail", { event: empty.id })).toBe(
      "NOT_FOUND"
    );
  });
});
