/// <reference types="vite/client" />
// A list asked for by a filter its record does not know is refused every time, and a screen that
// shows only what arrived looks empty: the lists take every filter written in the screens.
import { expect, test } from "vitest";

import { ALL_RECORDS } from "../lib/shared/records";
import { openSalon } from "./support/salon";

const PAGES = import.meta.glob<string>("../lib/react/**/*.tsx", {
  query: "?raw",
  import: "default",
  eager: true,
});
/** The filters kept in a constant or made by a tab, as their screens send them. */
const namedOf = (client: string): readonly (readonly [string, object])[] => [
  ["leads.lead", { stage: ["new"] }],
  ["leads.event", { status: ["open"] }],
  ["packages.package", { status: ["active"] }],
  ["packages.package", { client: [client] }],
  ["catalog.product", { "stock-kind": ["retail", "both"] }],
  ["billing.receipt", { status: ["open"] }],
  ["billing.receipt", { client: [client] }],
  ["billing.receipt", { date: { from: "2026-12-01", to: "2026-12-31" } }],
  ["staff.employee", { active: false }],
];
const WRITTEN =
  /"([\w.-]+):list",\s*\{\s*(?:\/\/[^\n]*\s*)?filters: \{\s*"?([\w-]+)"?/gu;

test("the lists take every filter the screens send", () => {
  const known = new Map(
    ALL_RECORDS.map(({ channel, list }) => [
      channel,
      (list.filters ?? []).map(({ id }) => id),
    ])
  );
  const asked = Object.values(PAGES).flatMap((text) =>
    [...text.matchAll(WRITTEN)].map(
      ([, channel, name]) => [channel, name] as [string, string]
    )
  );
  expect(asked.length).toBeGreaterThan(6);
  expect(
    asked.filter(([channel, name]) => !known.get(channel)?.includes(name))
  ).toEqual([]);

  const salon = openSalon();
  for (const [channel, filters] of namedOf(salon.client("Süzülen").id))
    expect(salon.list(channel, { filters }).rows).toBeInstanceOf(Array);
});
