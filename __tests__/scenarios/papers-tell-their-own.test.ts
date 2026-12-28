// A paper tells its own job: what the client owed before it is on the account statement only.
import { COMPANY_CHANNELS } from "@handijitcom/engine-kit";
import { describe, expect, it } from "vitest";

import { SAMPLE } from "../../host/sample";
import { openSalon } from "../support/salon";
import type { Row } from "../support/salon";
import { asKeptBefore } from "../support/kept-print";

/** Every record of each paper a client is given, with the client it is for. */
const PAPERS: Readonly<Record<string, string>> = {
  receipt: "SELECT id FROM salon_receipt WHERE deleted_at IS NULL",
  payment: "SELECT id FROM treasury_movement WHERE number IS NOT NULL",
  invoice:
    "SELECT id FROM commercialdocument_document WHERE type LIKE '%invoice'",
  "package-contract": "SELECT id FROM salon_package WHERE deleted_at IS NULL",
  "sessions-left": "SELECT id FROM salon_package WHERE deleted_at IS NULL",
  "event-contract": "SELECT id FROM salon_event_file WHERE deleted_at IS NULL",
  "event-plan": "SELECT id FROM salon_event_file WHERE deleted_at IS NULL",
  "color-card": "SELECT id FROM salon_card WHERE deleted_at IS NULL",
};
const LAYOUTS: Readonly<Record<string, readonly string[]>> = {
  receipt: ["receipt-80", "A5"],
  payment: ["receipt-80", "A5-landscape"],
};
/** An amount no sample has, so that it is found wherever it is printed. */
const OLD = 77_777;
const OLD_TEXT = "77.777,00";

describe("a client with an old debt", () => {
  it("finds it on no paper of another job", () => {
    const salon = openSalon({ sector: { sample: SAMPLE } });
    salon.call("sample.load");
    // What a contract in instalments cannot be printed without.
    salon.call(COMPANY_CHANNELS.save, {
      name: "Işıl Güzellik",
      address: "Gül Sok. 4",
      phone: "+902125550000",
      email: "bilgi@isil.example",
    });
    salon
      .read<{ id: string }>(
        "SELECT DISTINCT client_id AS id FROM salon_package"
      )
      .forEach(({ id }, n) =>
        salon.change("party.client", salon.get("party.client", id), {
          tax_number: `${String(n + 1).repeat(10)}0`,
          address: "Lale Cad. 7",
          city: "İstanbul",
        })
      );
    const old = salon.service("Eski iş", OLD);
    const clients = salon.read<Row>(
      "SELECT id FROM salon_client WHERE deleted_at IS NULL"
    );
    const oldReceipts = new Set(
      clients.map((client) => {
        const id = salon.receipt(client, [old]);
        salon.pay(id, 0);
        return id;
      })
    );
    // One more job of each kind after it, for a client who owes.
    const [client] = clients as [Row];
    const cut = salon.service("Kesim", 300);
    const receipt = salon.receipt(client, [cut]);
    salon.pay(receipt, 100);
    const draft = salon.call<Row>("billing.invoice.draft", { receipt });
    salon.call("billing.invoice.issue", {
      invoice: draft.id,
      version: draft.version,
    });
    salon.call("billing.collect", {
      client: client.id,
      amount: 5000,
      method: "cash",
    });
    const told: string[] = [];
    let printed = 0;
    for (const [output, sql] of Object.entries(PAPERS)) {
      const records = salon
        .read<{ id: string }>(sql)
        .filter(({ id }) => !oldReceipts.has(id));
      expect(records.length, output).toBeGreaterThan(0);
      for (const { id } of records)
        for (const layout of LAYOUTS[output] ?? [undefined]) {
          const text = salon.text(salon.print(output, id, layout).html);
          printed += 1;
          // The debt itself, or a sum it is in.
          if (/7[78]\.\d{3},\d\d/u.test(text))
            told.push(`${output} ${id}: ${text}`);
        }
    }
    expect(printed).toBeGreaterThan(20);
    expect(told).toEqual([]);
    // The statement is where it is told.
    expect(
      salon.text(salon.print("account-statement", client.id).html)
    ).toContain(OLD_TEXT);
  });

  it("is on a paper an earlier version printed with it, printed again as it was", () => {
    const salon = openSalon();
    const veli = salon.client("Veli");
    const id = salon.receipt(veli, [salon.service("Kesim", 400)]);
    salon.pay(id, 100);
    const draft = salon.call<Row>("billing.invoice.draft", { receipt: id });
    salon.call("billing.invoice.issue", {
      invoice: draft.id,
      version: draft.version,
    });
    for (const [output, record] of [
      ["receipt", id],
      ["invoice", draft.id],
    ] as const) {
      const now = salon.text(salon.print(output, record).html);
      expect(now, output).not.toContain("Önceki borcunuz");
      asKeptBefore(salon.engine().data.db, output, record);
      const again = salon.text(salon.print(output, record).html);
      expect(again, output).toContain("Önceki borcunuz 1.250,00");
      expect(again, output).toContain("Toplam borcunuz 1.550,00");
    }
  });

  it("is told of a movement three years old on a statement no period was chosen for", () => {
    const salon = openSalon();
    const veli = salon.client("Veli Eski");
    salon.pay(salon.receipt(veli, [salon.service("Kesim", 400)]), 100);
    salon.days(3 * 365);
    const all = salon.statement(veli);
    expect(all.rows.length).toBeGreaterThan(0);
    expect(all.closing).toBe(30_000);
    // With a period chosen it is what is carried in, and ends the same.
    const late = salon.call<{ opening: number; rows: Row[]; closing: number }>(
      "party.account.statement",
      { client: veli.id, from: "2029-01-01" }
    );
    expect(late).toMatchObject({ opening: 30_000, rows: [], closing: 30_000 });
  });
});
