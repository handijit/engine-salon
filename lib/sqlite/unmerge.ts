import type { DataContext, JournalEntry } from "@handijitcom/data/sqlite";
import { salonError } from "@handijitcom/engine-salon";

import { SALON_TABLE } from "./schema";

/** The audit events domain-party writes on the card that went. */
const MERGED = "party.contact.merged";
const UNMERGED = "party.contact.unmerged";
const DERIVED = "party.contact.derived";

/** What a refusal calls a row written after the merge. */
const WRITTEN: Readonly<Record<string, string>> = {
  [SALON_TABLE.appointment.name]: "yeni randevu",
  [SALON_TABLE.receipt.name]: "yeni fiş",
  [SALON_TABLE.package.name]: "yeni paket",
  reminder_followup: "yeni takip",
};

type Span = { readonly first: number; readonly last: number };

/**
 * The journal's place of the merge a contact went with, null when it was made by a version that
 * did not write it: what moved is not known, so it cannot be taken back.
 */
const mergePlace = (
  { journal }: Pick<DataContext, "journal">,
  contactId: string
): number | null =>
  journal
    .read({
      table: "party_contact",
      rowId: contactId,
      limit: Number.MAX_SAFE_INTEGER,
    })
    .findLast(({ changes }) => changes["event"] === MERGED)?.seq ?? null;

/**
 * Refuses once the engine wrote anything for the client that stayed: its rows name the client,
 * which domain-party, looking for the contact and its accounts, does not know. A later merge into
 * the same client that was taken back since left nothing behind, and what a scan of the program
 * opened (`contacts.derived`) is domain-party's to take back.
 */
const refuseLaterWrites = (
  { journal }: Pick<DataContext, "journal">,
  place: number,
  clientId: string
): void => {
  const passed: Span[] = [];
  const named: JournalEntry[] = [];
  for (const entry of journal.read({
    after: place,
    limit: Number.MAX_SAFE_INTEGER,
  })) {
    const { changes, op, seq } = entry;
    if (op !== "event") {
      if (
        Object.values(changes).some(
          (pair) => Array.isArray(pair) && pair.includes(clientId)
        )
      )
        named.push(entry);
    } else if (changes["event"] === UNMERGED || changes["event"] === DERIVED)
      passed.push({ first: changes["first"] as number, last: seq });
    if (changes["event"] === UNMERGED)
      passed.push(changes["merge"] as unknown as Span);
  }
  const later = named.find(
    ({ seq }) => !passed.some(({ first, last }) => seq >= first && seq <= last)
  );
  if (later !== undefined)
    throw salonError(
      "BLOCKED",
      `Birleştirmeden sonra bu kayda ${WRITTEN[later.table] ?? "yeni kayıt"} yazıldı; hangi kişiye ait olduğu bilinemez, birleştirme geri alınamaz.`
    );
};

export { mergePlace, refuseLaterWrites };
