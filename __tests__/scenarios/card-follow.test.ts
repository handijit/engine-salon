// What still waits for a client carries their card: a draft, a visit to come, an open file.
import type { ContactId } from "@handijitcom/domain-party";
import { describe, expect, it } from "vitest";

import { openSalon } from "../support/salon";
import type { Row, Salon } from "../support/salon";

const VELI = {
  name: "Veli Can",
  phone: "+905321112233",
  email: "veli@example.com",
  address: "Lale Sok. 2",
  tax_number: "1234567890",
};
const HAKAN = {
  name: "Hakan Uslu",
  phone: "+905334445566",
  email: "hakan@example.com",
  address: "Çınar Sok. 5",
  tax_number: "10000000146",
};
type Card = typeof VELI;
const eventOf = (name: string) => ({ title: name, party: name, day: name });
const says = ({ name, phone, email, address, tax_number }: Card) => ({
  name,
  phone,
  email,
  address,
  taxNumber: tax_number,
});

/** Every row of the file, its search text too, but for how often and when it was written. */
const rowsOf = (salon: Salon): string[] => {
  const { db } = salon.engine().data;
  return (
    db
      .prepare(
        "SELECT name FROM sqlite_master WHERE type = 'table' AND sql NOT LIKE 'CREATE VIRTUAL%'"
      )
      .all() as { name: string }[]
  ).flatMap(({ name }) =>
    /^(data_|sqlite_|party_(movement|allocation|account_balance|open_item)|salon_(client_stats|visit_rhythm)$|reminder_item$)|_fts/.test(
      name
    )
      ? []
      : (db.prepare(`SELECT * FROM ${name}`).all() as Row[]).map(
          (row) =>
            `${name} ${JSON.stringify({ ...row, version: null, updated_at: null })}`
        )
  );
};

/** Two clients, each with a slip, an invoice's draft, a visit to come, an event and an application. */
const openDesk = () => {
  const salon = openSalon();
  const { services, data } = salon.engine();
  const shampoo = salon.product("Şampuan", 100);
  const cut = salon.service("Fön", 80);
  const staff = salon.employee("Usta");
  const [keep, going] = [VELI, HAKAN].map((card) =>
    salon.client(card.name, card)
  ) as [Row, Row];
  let hour = 9;
  const waitFor = (client: Row) => {
    const paid = salon.receipt(client, [shampoo]);
    salon.pay(paid, 100);
    const draft = salon.call<Row>("billing.invoice.draft", { receipt: paid });
    const slip = salon.receipt(client, [shampoo]);
    hour += 1;
    const visit = salon.call<Row>("calendar.appointment.book", {
      client: client.id,
      items: [{ service: cut.id, staff: staff.id }],
      startsAt: `2027-01-11T${String(hour)}:00`,
    });
    const file = services.caseFiles.files.save({
      type: "salon_lead",
      title: client["name"] as string,
      reference: client["phone"] as string,
      party: {
        type: "party.contact",
        id: client["contact_id"] as string,
        name: client["name"] as string,
      },
    });
    return { draft: draft.id, slip, visit: visit.id, file: file.id };
  };
  const event = salon.add("leads.event", {
    client: going.id,
    event_kind: salon.firstItem("event-kind"),
    event_on: "2027-02-01",
    amount: 100_000,
    people: [
      { name: "Gelin", service: cut.id, staff: staff.id, time: "10:00" },
    ],
  });
  salon.call("leads.event.plan", { event: event.id });
  const one = <T>(sql: string, id: string) =>
    salon.engine().data.db.prepare(sql).get(id) as T;
  const saidOf = ({
    draft,
    file,
    slip,
    visit,
  }: ReturnType<typeof waitFor>) => ({
    draft: salon.engine().services.documents.get(draft as never)?.party,
    slip: one<{ name: string }>(
      `SELECT d.party_name AS name FROM salon_receipt r
        JOIN commercialdocument_document d ON d.id = r.document_id WHERE r.id = ?`,
      slip
    ).name,
    visit: one<{ title: string }>(
      `SELECT p.title AS title FROM salon_appointment a
        JOIN scheduling_appointment p ON p.id = a.scheduling_appointment_id WHERE a.id = ?`,
      visit
    ).title,
    file: one<object>(
      "SELECT title, reference, party_name AS party FROM casefile_file WHERE id = ?",
      file
    ),
  });
  const all = (card: Card) => ({
    draft: expect.objectContaining(says(card)) as unknown,
    slip: card.name,
    visit: card.name,
    file: { title: card.name, reference: card.phone, party: card.name },
  });
  return {
    salon,
    services,
    data,
    keep,
    going,
    event,
    waitFor,
    saidOf,
    all,
    eventFile: () =>
      one<object>(
        `SELECT f.title AS title, f.party_name AS party, g.title AS day FROM salon_event_file e
          JOIN casefile_file f ON f.id = e.casefile_file_id
          JOIN salon_booking_group g ON g.id = e.booking_group_id WHERE e.id = ?`,
        event.id
      ),
    rename: (client: Row, card: Partial<Card>) =>
      salon.change("party.client", salon.get("party.client", client.id), card),
    merge: () =>
      salon.call("party.duplicates.merge", {
        keep: keep.id,
        merge: going.id,
        version: salon.get("party.client", going.id).version,
      }),
    unmerge: () => salon.call("party.duplicates.unmerge", { merge: going.id }),
  };
};
const NEXT: Card = {
  name: "Hakan Uslu Ltd.",
  phone: "+905359990011",
  email: "yeni@example.com",
  address: "Gül Cad. 1",
  tax_number: "9876543217",
};

describe("what waits for a client", () => {
  it("takes the card's new values as it is saved, and what was issued stays", () => {
    const desk = openDesk();
    const [issued, own, byHand] = [1, 2, 3].map(() =>
      desk.waitFor(desk.going)
    ) as ReturnType<typeof desk.waitFor>[] as [never, never, never];
    const { documents } = desk.services;
    const versionOf = (id: string) =>
      (documents.get(id as never) as { version: number }).version;
    const { draft: paper } = issued as { draft: string };
    desk.salon.call("billing.invoice.issue", {
      invoice: paper,
      version: versionOf(paper),
    });
    const { draft: written } = byHand as { draft: string };
    documents.updateDraft(written, versionOf(written), {
      party: {
        ...documents.get(written as never)?.party,
        address: "Depo Yolu 9",
      } as never,
    });
    const stamp = JSON.stringify(documents.get(paper as never));

    desk.rename(desk.going, NEXT);
    expect(desk.saidOf(own)).toEqual(desk.all(NEXT));
    expect(desk.saidOf(byHand).draft).toMatchObject({
      name: NEXT.name,
      address: "Depo Yolu 9",
    });
    expect(JSON.stringify(documents.get(paper as never))).toBe(stamp);
    expect(desk.eventFile()).toEqual(eventOf(NEXT.name));

    desk.rename(desk.going, HAKAN);
    expect(desk.saidOf(own)).toEqual(desk.all(HAKAN));
    expect(desk.eventFile()).toEqual(eventOf(HAKAN.name));
  });

  it("goes with two cards made one, and every row comes back with each", () => {
    const desk = openDesk();
    const [stayed, moved] = [desk.waitFor(desk.keep), desk.waitFor(desk.going)];
    const before = rowsOf(desk.salon);
    desk.merge();
    expect([stayed, moved].map(desk.saidOf)).toEqual([
      desk.all(VELI),
      desk.all(VELI),
    ]);
    expect(desk.eventFile()).toEqual(eventOf(VELI.name));
    desk.unmerge();
    expect(rowsOf(desk.salon)).toEqual(before);
    desk.salon.call("billing.invoice.issue", {
      invoice: moved.draft,
      version: desk.services.documents.get(moved.draft as never)?.version,
    });
    expect(desk.saidOf(moved)).toEqual(desk.all(HAKAN));
  });

  it("comes back with each, the one that stayed renamed meanwhile", () => {
    const desk = openDesk();
    const [stayed, moved] = [desk.waitFor(desk.keep), desk.waitFor(desk.going)];
    desk.merge();
    desk.rename(desk.keep, { name: "Veli Yeni" });
    desk.unmerge();
    expect(desk.saidOf(stayed)).toEqual(
      desk.all({ ...VELI, name: "Veli Yeni" })
    );
    expect(desk.saidOf(moved)).toEqual(desk.all(HAKAN));
  });

  it("learns and forgets with the card, and never under a name written by hand", () => {
    const desk = openDesk();
    const [own, other] = [1, 2].map(() => desk.waitFor(desk.going).draft) as [
      string,
      string,
    ];
    const partyOf = (id: string) =>
      desk.services.documents.get(id as never)?.party;
    const { version } = desk.services.documents.get(
      other as never
    ) as unknown as {
      version: number;
    };
    desk.services.documents.updateDraft(other as never, version, {
      party: { name: "Uslu İnşaat" } as never,
    });
    const written = partyOf(other);
    desk.rename(desk.going, { email: null, tax_number: null } as never);
    expect(partyOf(own)).toMatchObject({ email: null, taxNumber: null });
    desk.rename(desk.going, {
      email: "yeni@example.com",
      tax_number: "9876543217",
    });
    expect(partyOf(own)).toMatchObject({
      email: "yeni@example.com",
      taxNumber: "9876543217",
    });
    expect(partyOf(other)).toEqual(written);
  });

  it("is made out to the card of the day when a draft is made of an older paper", () => {
    const desk = openDesk();
    const { salon } = desk;
    const sold = salon.receipt(desk.going, [salon.product("Tarak", 50)]);
    salon.pay(sold, 50);
    const removed = salon.receipt(desk.going);
    salon.call("billing.receipt:remove", {
      id: removed,
      version: salon.get("billing.receipt", removed).version,
    });
    desk.rename(desk.going, NEXT);
    const draft = salon.call<Row>("billing.invoice.draft", { receipt: sold });
    expect(desk.services.documents.get(draft.id as never)?.party).toMatchObject(
      says(NEXT)
    );
    salon.call("billing.receipt:restore", {
      id: removed,
      version: (
        desk.data.db
          .prepare("SELECT version FROM salon_receipt WHERE id = ?")
          .get(removed) as { version: number }
      ).version,
    });
    expect(salon.detail(removed).receipt["client_name"]).toBe(NEXT.name);
  });

  it("is put right once in a file an earlier version left behind", () => {
    const desk = openDesk();
    const { salon, services } = desk;
    const { contacts } = services.party;
    const [own, moved, byHand] = [
      desk.waitFor(desk.keep),
      desk.waitFor(desk.going),
      desk.waitFor(desk.going),
    ];
    const { version } = services.documents.get(byHand.draft as never) as Row;
    services.documents.updateDraft(byHand.draft as never, version, {
      party: { name: "Uslu İnşaat" } as never,
    });
    const written = desk.saidOf(byHand).draft;
    const versionOf = (id: ContactId) =>
      (contacts.get(id) as { version: number }).version;
    const [keepId, mergeId] = [desk.keep, desk.going].map(
      (client) => client["contact_id"] as ContactId
    ) as [ContactId, ContactId];
    // As 1.1.7 did it: what waits is left as it was.
    contacts.merge({ keepId, mergeId, mergeVersion: versionOf(mergeId) });
    contacts.save({
      id: keepId,
      version: versionOf(keepId),
      kind: "customer",
      name: "Veli Yeni",
    });
    expect(desk.saidOf(moved)).toEqual(desk.all(HAKAN));

    desk.data.db
      .prepare("DELETE FROM salon_setting WHERE key = ?")
      .run("party.cardsFollowed");
    salon.restart();
    const now = { ...VELI, name: "Veli Yeni" };
    expect(desk.saidOf(own)).toEqual(desk.all(now));
    expect(desk.saidOf(moved)).toEqual(desk.all(now));
    expect(desk.eventFile()).toEqual(eventOf(now.name));
    // The journal knows no card that was called so.
    expect(desk.saidOf(byHand).draft).toEqual(written);

    const last = salon.engine().data.journal.lastSeq();
    salon.restart();
    expect(salon.engine().data.journal.lastSeq()).toBe(last);
    desk.unmerge();
    expect(desk.saidOf(moved)).toEqual(desk.all(HAKAN));
  });
});
