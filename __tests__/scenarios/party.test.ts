import {
  createSqliteReminderStore,
  createTaskService,
} from "@handijitcom/domain-reminder/sqlite";
import { defineSalonProgram } from "@handijitcom/engine-salon";
import { describe, expect, it } from "vitest";

import { openSalon, tl, versionOf } from "../support/salon";
import type { Row, Salon } from "../support/salon";

describe("a client", () => {
  it("keeps the salon's own fields and whom they prefer", () => {
    const salon = openSalon();
    const ali = salon.employee("Ali Usta");
    const ece = salon.employee("Ece Usta");
    const channel = salon.item("source-channel", "Instagram");
    const veli = salon.client("Veli Can", {
      gender: "male",
      source_channel: channel,
      campaign_code: "YAZ26",
      warning_note: "Amonyağa duyarlı",
      deposit_required: true,
      preferred_staff: ali.id,
    });
    expect(veli).toMatchObject({
      client_no: "M00001",
      source_channel: channel,
      campaign_code: "YAZ26",
      deposit_required: true,
      preferred_staff: ali.id,
      client_status: "active",
      visit_count: 0,
    });
    const same = salon.change("party.client", veli, {
      preferred_staff: ali.id,
    });
    const moved = salon.change("party.client", same, {
      preferred_staff: ece.id,
      campaign_code: null,
      warning_note: null,
      source_channel: null,
    });
    expect(moved).toMatchObject({
      preferred_staff: ece.id,
      campaign_code: null,
      warning_note: null,
      source_channel: null,
    });
    expect(
      salon.call("party.client.summary", { client: veli.id })
    ).toMatchObject({ preferredStaff: "Ece Usta" });
    const nobody = salon.change("party.client", moved, {
      preferred_staff: null,
      client_status: "passive",
    });
    expect(nobody["preferred_staff"]).toBeNull();
    salon.client("Ayşe Kaya", {
      preferred_staff: ali.id,
      source_channel: channel,
    });
    const names = (filters: object) =>
      salon.list("party.client", { filters }).rows.map((row) => row["name"]);
    expect(names({ staff: [ali.id] })).toEqual(["Ayşe Kaya"]);
    expect(names({ status: ["passive"] })).toEqual(["Veli Can"]);
    expect(names({ source: [channel] })).toEqual(["Ayşe Kaya"]);
    expect(names({ status: [] })).toHaveLength(2);
    expect(
      salon.call("party.client.summary", { client: veli.id })
    ).toMatchObject({ preferredStaff: null });
    expect(
      salon.list("party.client", {
        sort: { field: "visit_count", direction: "desc" },
      }).total
    ).toBe(2);

    const gone = salon.call<Row>("party.client:remove", versionOf(nobody));
    expect(salon.list("party.client").total).toBe(1);
    salon.call("party.client:restore", versionOf(gone));
    expect(salon.list("party.client").total).toBe(2);
  });

  it("with a receipt is not removed", () => {
    const salon = openSalon();
    const veli = salon.client("Veli Can");
    salon.receipt(veli, [salon.service("Saç kesimi", 400)]);
    expect(
      salon.refusal("party.client:remove", {
        id: veli.id,
        version: veli.version,
      })
    ).toBe("BLOCKED");
  });

  it("is found when written twice", () => {
    const salon = openSalon();
    const veli = salon.client("Veli Can", { email: "veli@ornek.com" });
    const find = (input: object) =>
      salon.call<{ id: string }[]>("party.duplicates.find", input);
    expect(find({ phone: veli["phone"] })).toEqual([
      expect.objectContaining({ id: veli.id, client_no: "M00001" }),
    ]);
    expect(find({ phone: veli["phone"], exclude: veli.id })).toEqual([]);
    expect(find({ name: "Veli Can" })).toHaveLength(1);
    expect(find({ email: "veli@ornek.com" })).toHaveLength(1);
    // A person of the staff is no client.
    salon.employee("Ali Usta", { phone: "0533 444 55 66" });
    expect(find({ phone: "0533 444 55 66" })).toEqual([]);
  });

  it("has alerts that open, are seen and close", () => {
    const salon = openSalon();
    const veli = salon.client("Veli Can");
    const kind = salon.item("alert-kind", "Alerji");
    const alert = salon.add("party.alert", {
      client: veli.id,
      alert_kind: kind,
      body: "Amonyak",
      requires_ack: true,
    });
    const summary = () =>
      salon.call<{ alerts: Row[]; preferredStaff: string | null }>(
        "party.client.summary",
        { client: veli.id }
      );
    expect(summary()).toMatchObject({
      preferredStaff: null,
      alerts: [{ kind: "Alerji", body: "Amonyak", requiresAck: true }],
    });
    salon.call("party.alert.ack", { alert: alert.id });
    const edited = salon.change("party.alert", alert, {
      body: "Amonyak, peroksit",
    });
    salon.call("party.alert.close", { alert: alert.id, reason: "Test temiz" });
    expect(
      salon.refusal("party.alert.close", { alert: alert.id, reason: "Yine" })
    ).toBe("WRONG_STATUS");
    expect(
      salon.refusal("party.alert:save", {
        id: alert.id,
        version: edited.version + 1,
        body: "Başka",
      })
    ).toBe("WRONG_STATUS");
    expect(summary().alerts).toEqual([]);
    expect(
      salon.list("party.alert", { filters: { client: [veli.id], open: false } })
        .rows
    ).toEqual([expect.objectContaining({ close_reason: "Test temiz" })]);
    // A kind removed from its list since is back with the alert that has it.
    const other = salon.item("alert-kind", "Diğer");
    const old = salon.add("party.alert", {
      client: veli.id,
      alert_kind: other,
      body: "Eski",
    });
    const gone = salon.call<Row>("party.alert:remove", versionOf(old));
    salon.call(
      "core.alert-kind:remove",
      versionOf(salon.get("core.alert-kind", other))
    );
    const back = salon.call<Row>("party.alert:restore", versionOf(gone));
    expect(back["alert_kind"]).toBe(other);
    // An older version brought the alert back alone: it opens without its kind.
    salon
      .engine()
      .data.db.prepare(
        "UPDATE salon_value_item SET deleted_at = updated_at WHERE id = ?"
      )
      .run(other);
    expect(salon.get("party.alert", old.id)["alert_kind"]).toBeNull();
    salon.call("party.alert:remove", versionOf(back));
    // What a later module knows of the client stands beside them.
    salon.engine().hooks.alertSources.push(() => [
      {
        id: "x",
        kind: "Paket",
        body: "2 seans kaldı",
        requiresAck: false,
        openedOn: "2026-12-22",
      },
    ]);
    salon.engine().hooks.clientSummary.push(() => ({ packages: 1 }));
    expect(summary()).toMatchObject({
      packages: 1,
      alerts: [{ body: "2 seans kaldı" }],
    });
  });

  it("whose record is gone is said to be", () => {
    const salon = openSalon();
    expect(salon.refusal("party.account.state", { client: "yok" })).toBe(
      "NOT_FOUND"
    );
    expect(
      salon.call("party.account.statement", {
        client: salon.client("Veli Can").id,
        from: "2026-12-01",
        to: "2026-12-31",
      })
    ).toMatchObject({ rows: [], closing: 0 });
  });

  it("is called on the statement as the program calls them", () => {
    const salon = openSalon({
      program: defineSalonProgram({
        id: "test",
        name: "Test",
        glyph: "program-frame",
        terms: { client: "Danışan" },
      }),
    });
    const { html } = salon.print("account-statement", salon.client("Veli").id);
    expect(salon.text(html)).toContain("DANIŞAN Danışan Veli");
  });

  it("has a statement on paper and in Excel, and a line in the searches", () => {
    const salon = openSalon();
    const veli = salon.client("Veli Can", { opening_balance: tl(500) });
    const id = salon.receipt(veli, [salon.service("Saç kesimi", 400)]);
    const params = { from: "2026-12-01", to: "2026-12-31" };
    expect(
      salon.text(
        salon.call<{ html: string }>("outputs.render", {
          output: "account-statement",
          record: veli.id,
          params,
        }).html
      )
    ).toContain("Veli Can");
    expect(
      salon.call("outputs.excel", {
        output: "account-statement",
        record: veli.id,
      })
    ).toBeDefined();
    const search = salon.call<unknown>("shell.search", { text: "veli" });
    expect(JSON.stringify(search)).toContain(veli.id);
    expect(JSON.stringify(search)).toContain(id);
    expect(JSON.stringify(search)).toContain("(açık)");
    expect(salon.text(salon.print("receipt", id).html)).toContain("Taslak");
  });
});

/** The columns of live rows that still name one of the ids, whatever table they are in. */
const mentions = (salon: Salon, ids: readonly string[]): string[] => {
  const { raw } = salon.engine().db;
  const tables = raw
    .prepare(
      "SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE '%fts%'"
    )
    .all() as { name: string }[];
  const found = new Set<string>();
  for (const { name } of tables)
    for (const row of raw.prepare(`SELECT * FROM "${name}"`).iterate())
      if ((row["deleted_at"] ?? null) === null)
        for (const [column, value] of Object.entries(row))
          if (typeof value === "string" && ids.some((id) => value.includes(id)))
            found.add(`${name}.${column}`);
  return [...found];
};

describe("two clients made one", () => {
  it("leaves nothing under the one that goes", () => {
    const salon = openSalon();
    const ali = salon.employee("Ali Usta");
    const keep = salon.client("Veli Can", { preferred_staff: ali.id });
    const going = salon.client("Veli C.", {
      preferred_staff: ali.id,
      opening_balance: tl(200),
    });
    const cut = salon.service("Saç kesimi", 400);
    // Everything of this slice that names a client or their account.
    const paid = salon.receipt(going, [cut]);
    salon.pay(paid, 100, { dueOn: "2026-12-30" });
    const draft = salon.call<{ id: string; version: number }>(
      "billing.invoice.draft",
      { receipt: paid }
    );
    salon.call("billing.invoice.issue", {
      invoice: draft.id,
      version: draft.version,
    });
    salon.call("billing.collect", {
      client: going.id,
      amount: tl(50),
      method: "cash",
    });
    salon.call("billing.deposit.take", {
      client: going.id,
      amount: tl(30),
      method: "cash",
    });
    const open = salon.receipt(going, [cut]);
    salon.add("party.alert", {
      client: going.id,
      alert_kind: salon.firstItem("alert-kind"),
      body: "Amonyak",
    });
    const { data } = salon.engine();
    createTaskService({
      store: createSqliteReminderStore({ context: data }),
      taskKinds: [{ id: "call" }],
      now: () => new Date(salon.clock.now),
    } as never).addTask({
      title: "Ara",
      kind: "call",
      target: {
        type: "party.account",
        id: going["account_id"] as string,
        label: "Veli C.",
      },
    } as never);
    const before = [keep, going].reduce(
      (sum, who) => sum + salon.account(who).balance,
      0
    );
    const now = salon.get("party.client", going.id);
    const merge = (more: object = {}) =>
      salon.refusal("party.duplicates.merge", {
        keep: keep.id,
        merge: going.id,
        version: now.version,
        ...more,
      });
    expect(merge({ merge: keep.id })).toBe("INVALID");
    expect(merge({ version: now.version + 5 })).toBe("CONFLICT");
    expect(merge()).toBeUndefined();

    expect(salon.account(keep).balance).toBe(before);
    expect(salon.list("party.client").total).toBe(1);
    expect(salon.detail(open).receipt["client"]).toBe(keep.id);
    expect(
      salon.list("party.alert", { filters: { client: [keep.id] } }).total
    ).toBe(1);
    expect(
      mentions(salon, [
        going.id,
        going["account_id"] as string,
        going["contact_id"] as string,
      ]).filter(
        // The journal and the note of who became whom tell the past.
        (place) => !/journal|audit|merge|undo|log|event/.test(place)
      )
    ).toEqual([]);
    // The one that stays goes on: the open receipt is paid with their deposit.
    const [deposit] = salon.detail(open).heldDeposits;
    expect(salon.pay(open, 370, { deposits: [deposit!.id] })).toMatchObject({
      status: "paid",
    });
  });
});

it("asks before a second card is opened under the same name and number", () => {
  const salon = openSalon();
  const card = { name: "Hasan Yıldız", phone: "0533 111 22 33" };
  salon.add("party.client", card);
  const again = { name: "HASAN YILDIZ", phone: "05331112233" };
  expect(() => salon.call("party.client:save", again)).toThrow("zaten kayıtlı");
  expect(salon.list("party.client").total).toBe(1);
  salon.call("party.client:save", { ...again, accept: ["same_person"] });
  expect(salon.list("party.client").total).toBe(2);
  // One number serves a family: another name is not asked about.
  salon.add("party.client", { ...card, name: "Elif Yıldız" });
});
