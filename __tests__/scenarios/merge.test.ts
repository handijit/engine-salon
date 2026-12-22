import {
  auditPartyMerge,
  findPartyReferences,
} from "@handijitcom/domain-party/testing";
import { describe, expect, it } from "vitest";

import { openSalon } from "../support/salon";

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
  "salon_photo.context_id": "the visit or the file the photo is of",
  "salon_receipt_line.source_id": "the appointment or the package it is of",
  "salon_signing.context_id": "the visit or the file it was signed for",
  "scheduling_allocation.owner_id": "the appointment that takes the slot",
  "stock_reservation.source_id": DOCUMENT,
  "treasury_account.owner_id": "a staff member's own till",
  "treasury_deposit.source_id": DOCUMENT,
  "treasury_expected_receipt.source_id": DOCUMENT,
  "treasury_movement.source_id": DOCUMENT,
  "workflow_transition.subject_id": "the file whose stage moved",
} as const;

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
});
