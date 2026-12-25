import {
  auditPartyMerge,
  findPartyReferences,
} from "@handijitcom/domain-party/testing";
import type { DataContext } from "@handijitcom/data/sqlite";
import { describe, expect, it } from "vitest";

import { openSalon, tl, versionOf } from "../support/salon";
import type { Row, Salon } from "../support/salon";

/** Columns that by their name could be a card and never are (ORTAK section 17). */
const DOCUMENT = "the record the money or the paper came from, never a card";
const EXEMPT = {
  "access_scope_assignment.value_id": "no program has users or their scopes",
  "billingschedule_accrual.source_id": DOCUMENT,
  "billingschedule_charge.base_id": DOCUMENT,
  "billingschedule_due_override.source_id": DOCUMENT,
  "billingschedule_plan.source_id": DOCUMENT,
  "billingschedule_schedule.source_id": DOCUMENT,
  "commercialdocument_document.origin_id": DOCUMENT,
  "commercialdocument_line.origin_id": DOCUMENT,
  "print_job.source_id": DOCUMENT,
  "salon_booking_group.origin_id": "a package, a receipt or an event file",
  "salon_client_alert.source_id": "the card or the visit the alert came from",
  "salon_deposit.target_id": "the appointment or the file it is taken for",
  "salon_receipt_line.source_id": "the appointment or the package it is of",
  "salon_visit_rhythm.last_id": "the visit the rhythm is counted from",
  "scheduling_allocation.owner_id": "the appointment that takes the slot",
  "stock_reservation.source_id": DOCUMENT,
  "treasury_account.owner_id": "a staff member's own till",
  "treasury_deposit.source_id": DOCUMENT,
  "treasury_expected_receipt.source_id": DOCUMENT,
  "treasury_movement.source_id": DOCUMENT,
  "workflow_transition.subject_id": "the file whose stage moved",
} as const;

/** Kept by the merge itself: the journal, who became whom, and a ledger that is only added to. */
const OWN_ROWS =
  /^(data_|sqlite_|party_(movement|allocation|account_balance|open_item))/;
/**
 * Worked out from the records: the stats are asked through the client, and the reminders' inbox
 * is filled from the tasks (a client has no task of their own here).
 */
const DERIVED = /^(salon_(client_stats|visit_rhythm)|reminder_item)$/;

/** What a row says, but for how often and when it was written. */
const contentOf = (row: Row): string =>
  JSON.stringify({ ...row, version: null, updated_at: null });

/** Every row of the file with its table. */
const rowsOf = ({ db }: Pick<DataContext, "db">): readonly string[] =>
  (
    db
      .prepare(
        "SELECT name FROM sqlite_master WHERE type = 'table' AND sql NOT LIKE 'CREATE VIRTUAL%'"
      )
      .all() as { name: string }[]
  ).flatMap(({ name }) =>
    OWN_ROWS.test(name) || DERIVED.test(name) || name.includes("_fts")
      ? []
      : (db.prepare(`SELECT * FROM ${name}`).all() as Row[]).map(
          (row) => `${name} ${contentOf(row)}`
        )
  );

/** The rows that are not as they were. */
const changedRows = (
  before: readonly string[],
  after: readonly string[]
): string[] => {
  const [was, is] = [new Set(before), new Set(after)];
  return [
    ...before.filter((row) => !is.has(row)).map((row) => `- ${row}`),
    ...after.filter((row) => !was.has(row)).map((row) => `+ ${row}`),
  ];
};

const mergeInto = (salon: Salon, keep: Row, going: Row): void => {
  salon.call("party.duplicates.merge", {
    keep: keep.id,
    merge: going.id,
    version: salon.get("party.client", going.id).version,
  });
};
const mergedInto = (salon: Salon, keep: Row) =>
  salon.call("party.duplicates.merged", { client: keep.id });
const takeBack = (salon: Salon, going: Row) =>
  salon.call<Row>("party.duplicates.unmerge", { merge: going.id });

describe("a merge of two cards", () => {
  // Every table of the chain, a later module's too: a package without its face in
  // `services.ts` `moveCard`, or a new column that names a client, fails here.
  it("moves every column that names a client", () => {
    const salon = openSalon();
    const { data, services } = salon.engine();
    const { checked, problems } = auditPartyMerge({
      data,
      party: services.party,
      newCard: () => {
        const client = salon.client("Veli Can");
        return {
          "party.contact": client["contact_id"] as string,
          "party.account": client["account_id"] as string,
          "salon.client": client.id,
        };
      },
      exempt: EXEMPT,
    });
    expect(problems).toEqual([]);
    expect(checked).toEqual(
      expect.arrayContaining([
        "salon_receipt.client_id (salon.client)",
        "casefile_file.party_id (party.contact)",
      ])
    );
  }, 60_000); // one merge for every column of every package

  it("moves an open case file with its flow", () => {
    const salon = openSalon();
    const { data, services } = salon.engine();
    const { caseFiles } = services;
    caseFiles.fileTypes.define("lead", {
      label: "Başvuru",
      closeReasonRequired: false,
      stages: [
        { key: "new", label: "Yeni" },
        { key: "won", label: "Kazanıldı", state: "done" },
      ],
    });
    const [keep, going] = [salon.client("Veli Can"), salon.client("Veli C.")];
    const file = caseFiles.files.save({
      type: "lead",
      title: "Gelin paketi",
      party: {
        type: "party.contact",
        id: going["contact_id"] as string,
        name: "Veli C.",
      },
    });
    salon.call("party.duplicates.merge", {
      keep: keep.id,
      merge: going.id,
      version: going.version,
    });
    expect(caseFiles.files.get(file.id)?.party?.id).toBe(keep["contact_id"]);
    expect(findPartyReferences(data.db, going["contact_id"] as string)).toEqual(
      []
    );
  });

  // The audit's own merges, each taken back and made again: whatever row of whatever table the
  // merge moved without a word in the journal is not as it was, and is named here.
  it("puts back every column it moved", () => {
    const salon = openSalon();
    const { data, services } = salon.engine();
    const { contacts } = services.party;
    const left: string[] = [];
    const { checked, problems } = auditPartyMerge({
      data,
      party: {
        ...services.party,
        contacts: {
          ...contacts,
          merge: (input) => {
            // The scan an undone merge runs again has found all there is before.
            salon.call("followups.scan", {});
            const before = rowsOf(data);
            contacts.merge(input);
            contacts.unmerge({ mergeId: input.mergeId });
            left.push(...changedRows(before, rowsOf(data)));
            const { version } = contacts.get(input.mergeId) as {
              version: number;
            };
            return contacts.merge({ ...input, mergeVersion: version });
          },
        },
      },
      newCard: () => {
        const client = salon.client("Veli Can");
        return {
          "party.contact": client["contact_id"] as string,
          "party.account": client["account_id"] as string,
          "salon.client": client.id,
        };
      },
      exempt: {
        ...EXEMPT,
        "salon_visit_rhythm.client_id": "counted again when a merge is undone",
      },
    });
    expect(problems).toEqual([]);
    expect(left).toEqual([]);
    expect(checked).toEqual(
      expect.arrayContaining([
        "salon_appointment.client_id (salon.client)",
        "salon_package.client_id (salon.client)",
        "salon_signing.client_id (salon.client)",
        "attachment_document.entity_id (salon.client)",
      ])
    );
  }, 120_000); // three merges for every column of every package

  it("gives both people their visits, packages, papers and debts again", () => {
    const salon = openSalon();
    const cut = salon.service("Saç kesimi", 100);
    const [ada, ece] = [salon.employee("Ada Er"), salon.employee("Ece Su")];
    const people = [
      salon.client("Veli Can", { preferred_staff: ada.id }),
      salon.client("Veli C.", { preferred_staff: ece.id }),
    ] as const;
    const [keep, going] = people;
    for (const [index, who] of people.entries()) {
      const paid = salon.receipt(who, [cut, { staff: ada.id }]);
      salon.pay(paid, 40, { confirmDebt: true });
      salon.receipt(who, [cut]);
      salon.call("calendar.appointment.book", {
        client: who.id,
        items: [{ service: cut.id, staff: ada.id }],
        startsAt: `2026-12-23T1${String(index)}:00`,
      });
      const sold = salon.call<{ receipt: string }>("packages.sell", {
        client: who.id,
        name: "Beş kesim",
        amount: tl(500),
        lines: [{ service: cut.id, sessions: 5 }],
      });
      salon.pay(sold.receipt, 100, { confirmDebt: true });
      salon.call("billing.deposit.take", {
        client: who.id,
        amount: tl(20 + index),
        method: "cash",
      });
      salon.add("party.alert", {
        client: who.id,
        alert_kind: salon.firstItem("alert-kind"),
        body: "Boyaya alerjisi var",
      });
    }
    const { data } = salon.engine();
    const seen = () =>
      people.map((who) => {
        const card = contentOf(salon.get("party.client", who.id));
        const { balance, overdueAmount, dueDate, debts } = salon.account(who);
        return {
          card,
          balance,
          overdueAmount,
          dueDate,
          debts: debts.map((debt) => debt["left"] ?? debt["amount"]),
          closing: salon.statement(who).closing,
        };
      });
    const [rows, before] = [rowsOf(data), seen()];
    expect(mergedInto(salon, keep)).toBeNull();
    expect(salon.refusal("party.duplicates.unmerge", { merge: going.id })).toBe(
      "WRONG_STATUS"
    );
    mergeInto(salon, keep, going);
    expect(mergedInto(salon, keep)).toEqual({ id: going.id, name: "Veli C." });
    expect(takeBack(salon, going)).toMatchObject({
      id: going.id,
      name: "Veli C.",
    });
    expect(mergedInto(salon, keep)).toBeNull();
    expect(changedRows(rows, rowsOf(data))).toEqual([]);
    expect(seen()).toEqual(before);
  });

  it("stays once something new is written for the one that stayed", () => {
    const salon = openSalon();
    const cut = salon.service("Saç kesimi", 100);
    const [keep, going, third] = [
      salon.client("Veli Can"),
      salon.client("Veli C."),
      salon.client("V. Can"),
    ] as const;
    mergeInto(salon, keep, going);
    // Another one merged and taken back since is nothing new.
    mergeInto(salon, keep, third);
    expect(mergedInto(salon, keep)).toMatchObject({ id: third.id });
    takeBack(salon, third);
    expect(mergedInto(salon, keep)).toMatchObject({ id: going.id });
    takeBack(salon, going);

    mergeInto(salon, keep, going);
    const refusal = () => {
      try {
        takeBack(salon, going);
        return null;
      } catch (error) {
        return (error as Error).message;
      }
    };
    salon.add("party.alert", {
      client: keep.id,
      alert_kind: salon.firstItem("alert-kind"),
      body: "Boyaya alerjisi var",
    });
    expect(refusal()).toMatch(/bu kayda yeni kayıt yazıldı/);
    expect(salon.list("party.client").total).toBe(2);
    mergeInto(salon, third, keep);
    salon.receipt(third, [cut]);
    expect(salon.refusal("party.duplicates.unmerge", { merge: keep.id })).toBe(
      "BLOCKED"
    );
  });

  /** Two who have not come for long, made one, and the day's scan after it. */
  const scannedMerge = () => {
    const salon = openSalon();
    const { data } = salon.engine();
    const cut = salon.service("Saç kesimi", 100);
    const [keep, going] = [salon.client("Veli Can"), salon.client("Veli C.")];
    for (const who of [keep, going]) salon.pay(salon.receipt(who, [cut]), 100);
    const calls = () =>
      data.db
        .prepare(
          `SELECT id, version, subject_id AS subject FROM reminder_followup
           WHERE deleted_at IS NULL AND status = 'open' ORDER BY subject_id`
        )
        .all() as (Row & { subject: string })[];
    mergeInto(salon, keep, going);
    salon.days(60);
    salon.call("followups.scan", {});
    expect(calls().map(({ subject }) => subject)).toEqual([keep["account_id"]]);
    return { salon, keep, going, calls };
  };

  it("comes apart after the day's scan, which finds both again", () => {
    const { salon, keep, going, calls } = scannedMerge();
    takeBack(salon, going);
    expect(calls().map(({ subject }) => subject)).toEqual(
      [keep["account_id"], going["account_id"]].sort()
    );
  });

  it("stays once a call the scan asked for has its result", () => {
    const { salon, going, calls } = scannedMerge();
    salon.call("followups.result", {
      ...versionOf(calls()[0] as Row),
      outcome: "unreachable",
    });
    expect(salon.refusal("party.duplicates.unmerge", { merge: going.id })).toBe(
      "BLOCKED"
    );
  });

  it("is not offered back when an older version made it", () => {
    const salon = openSalon();
    const [keep, going] = [salon.client("Veli Can"), salon.client("Veli C.")];
    const { data } = salon.engine();
    // Versions before 1.1.0 wrote no word of a merge in the journal.
    const { event } = data.journal;
    data.journal.event = ((entry: Parameters<typeof event>[0]) =>
      entry.type === "party.contact.merged"
        ? undefined
        : event(entry)) as typeof event;
    mergeInto(salon, keep, going);
    data.journal.event = event;
    expect(mergedInto(salon, keep)).toBeNull();
    expect(
      salon.refusal("party.duplicates.unmerge", { merge: going.id })
    ).toBeDefined();
    expect(salon.list("party.client").total).toBe(1);
  });
});
