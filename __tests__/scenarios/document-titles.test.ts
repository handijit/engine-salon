// Every document says its name in the letterhead, and a contract the day it is drawn up.
import { expect, it } from "vitest";

import { SAMPLE } from "../../host/sample";
import { DAY, openSalon } from "../support/salon";

/** One record of each output in the sample; a list is of a day or of a kind. */
const RECORDS: Readonly<Record<string, string>> = {
  receipt: "SELECT id FROM salon_receipt WHERE status = 'closed'",
  payment: "SELECT id FROM treasury_movement WHERE number IS NOT NULL",
  "cash-close": "SELECT id FROM treasury_session WHERE status = 'closed'",
  "account-statement": "SELECT id FROM salon_client",
  "package-contract": "SELECT id FROM salon_package",
  "sessions-left": "SELECT id FROM salon_package",
  "color-card": "SELECT id FROM salon_card",
  "staff-statement": "SELECT id FROM employee_staff",
  "event-contract": "SELECT id FROM salon_event_file",
  "event-plan": "SELECT id FROM salon_event_file",
  invoice:
    "SELECT id FROM commercialdocument_document WHERE type = 'sales_invoice'",
  "day-schedule": `SELECT '${DAY}' AS id`,
  "call-list": "SELECT 'all' AS id",
};

const headOf = (html: string, part: "title" | "subtitle"): string =>
  new RegExp(`class="hd-letterhead__${part}">([^<]*)<`, "u").exec(html)?.[1] ??
  "";

it("every document has its name at its head, a contract the day it is drawn up", () => {
  const salon = openSalon({ sector: { sample: SAMPLE } });
  salon.call("sample.load");
  const items = Object.entries(RECORDS).map(([output, sql]) => ({
    output,
    record: salon.read<{ id: string }>(sql)[0]?.id as string,
  }));
  expect(
    items.filter(
      ({ output, record }) =>
        headOf(salon.print(output, record).html, "title") === ""
    )
  ).toEqual([]);
  const event = items.find(({ output }) => output === "event-contract");
  expect(
    headOf(
      salon.print("event-contract", event?.record as string).html,
      "subtitle"
    )
  ).toBe("Düzenlenme günü: 22.12.2026");
});
