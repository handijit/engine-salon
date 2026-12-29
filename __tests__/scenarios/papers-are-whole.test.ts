// Every paper of the sample, read as the client reads it: it has a name, and nothing of the program's own.
import { expect, it } from "vitest";

import { SAMPLE } from "../../host/sample";
import { openSalon } from "../support/salon";
import type { Row, Salon } from "../support/salon";

const PAPERS: Readonly<Record<string, string>> = {
  receipt: "SELECT id FROM salon_receipt WHERE status = 'closed'",
  payment: "SELECT id FROM treasury_movement WHERE number IS NOT NULL",
  invoice:
    "SELECT id FROM commercialdocument_document WHERE type LIKE '%invoice'",
  "cash-close": "SELECT id FROM treasury_session",
  "account-statement": "SELECT id FROM salon_client WHERE deleted_at IS NULL",
  "sessions-left": "SELECT id FROM salon_package",
  "event-plan": "SELECT id FROM salon_event_file",
  "color-card": "SELECT id FROM salon_card",
};

const openSample = (): Salon => {
  const salon = openSalon({ sector: { sample: SAMPLE } });
  salon.call("sample.load");
  return salon;
};

it("has a name and no word of the program's own", () => {
  const salon = openSample();
  for (const [output, sql] of Object.entries(PAPERS)) {
    const records = salon.read<{ id: string }>(sql);
    expect(records.length, output).toBeGreaterThan(0);
    for (const { id } of records) {
      const { fileName, html, title } = salon.print(output, id);
      expect(title, output).toBeTruthy();
      expect(fileName?.document, output).toBeTruthy();
      // The file says whose it is and which one, but for the day's end, which is nobody's.
      expect(fileName?.detail, output).toBeTruthy();
      expect(Boolean(fileName?.of), output).toBe(output !== "cash-close");
      expect(salon.text(html), output).not.toMatch(
        /undefined|NaN|\[object|\bnull\b/u
      );
    }
  }
});

it("adds up: a statement's totals are those of its rows", () => {
  const salon = openSample();
  for (const client of salon.read<Row>(PAPERS["account-statement"] as string)) {
    const { creditTotal, debitTotal, rows } = salon.statement(
      client
    ) as unknown as {
      rows: { debit: number; credit: number }[];
      debitTotal: number;
      creditTotal: number;
    };
    expect({ creditTotal, debitTotal }).toEqual({
      debitTotal: rows.reduce((sum, { debit }) => sum + debit, 0),
      creditTotal: rows.reduce((sum, { credit }) => sum + credit, 0),
    });
  }
});

it("a session of a package says so beside its empty price", () => {
  const salon = openSample();
  const [line] = salon.read<{ receipt: string }>(
    `SELECT l.receipt_id AS receipt FROM salon_receipt_line l JOIN salon_receipt r ON r.id = l.receipt_id
      WHERE l.coverage = 'package' AND l.deleted_at IS NULL AND r.status = 'closed'`
  );
  expect(
    salon.text(salon.print("receipt", line?.receipt as string).html)
  ).toContain("paketinden");
});

it("a card's paper has the amounts, and no row for what was left empty", () => {
  const salon = openSample();
  const papers = salon
    .read<{ id: string }>(PAPERS["color-card"] as string)
    .map(({ id }) => salon.text(salon.print("color-card", id).html));
  expect(papers.join("\n")).toMatch(/Boya 7\.3 60 ml/u);
  for (const paper of papers) expect(paper).not.toContain("–");
});

it("says where to pay on what is left of a package, while there is something to pay", () => {
  const salon = openSample();
  const packages = salon.read<{ id: string }>(
    PAPERS["sessions-left"] as string
  );
  const naming = (): readonly string[] =>
    packages.flatMap(({ id }) =>
      salon.print("sessions-left", id).html.includes("Örnek Bank") ? [id] : []
    );
  expect(naming()).toEqual([]);
  salon.call("core.settings.save", {
    key: "company.bank_accounts",
    value: [
      {
        bank: "Örnek Bank",
        iban: "TR330006100519786457841326",
        holder: "",
        isShown: true,
      },
    ],
  });
  expect(naming().length).toBeGreaterThan(0);
  for (const id of naming())
    expect(salon.text(salon.print("sessions-left", id).html)).toContain(
      "Kalan"
    );
});

it("names the statement's spreadsheet after whose it is, as its paper", () => {
  const salon = openSalon();
  const asked = {
    output: "account-statement",
    record: salon.client("Veli Can").id,
    params: { from: "2026-12-01", to: "2026-12-22" },
  };
  const nameOf = (channel: string): unknown =>
    salon.call<{ fileName: unknown }>(channel, asked).fileName;
  expect(nameOf("outputs.excel")).toMatchObject({ of: "Veli Can" });
  expect(nameOf("outputs.excel")).toEqual(nameOf("outputs.render"));
});
