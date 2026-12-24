import { expect, it } from "vitest";

import { DAY, openSalon } from "../support/salon";

/**
 * How SQLite reads the calendar on a file it has no numbers of, as a user's file is: from the days
 * asked, by their index. Times are measured by calendar/volume.test.ts.
 */
it("reads a day of the calendar and of the appointments from the days asked", () => {
  const salon = openSalon();
  const { db } = salon.engine().data;
  const plans: string[] = [];
  const prepare = db.prepare.bind(db);
  const plansOf = (table: string, ask: () => unknown): string[] => {
    plans.length = 0;
    db.prepare = (sql) => {
      if (sql.includes(`FROM ${table}`)) {
        const marks = (sql.match(/\?/g) ?? []).map(() => null);
        const rows = prepare(`EXPLAIN QUERY PLAN ${sql}`).all(...marks) as {
          detail: string;
        }[];
        plans.push(rows.map(({ detail }) => detail).join("\n"));
      }
      return prepare(sql);
    };
    ask();
    db.prepare = prepare;
    return [...plans];
  };

  const [board] = plansOf("salon_appointment_step p\n", () =>
    salon.call("calendar.day", { from: DAY, to: DAY, axis: "staff" })
  );
  expect(board?.split("\n")[0]).toMatch(
    /^SEARCH p USING INDEX \S+ \(starts_local>\? AND starts_local<\?\)$/
  );

  const lists = plansOf("scheduling_appointment\n", () =>
    salon.list("calendar.appointment", {
      filters: { date: { from: DAY, to: DAY } },
    })
  );
  expect(lists).not.toEqual([]);
  for (const plan of lists) {
    expect(plan).toContain("scheduling_appointment_start_idx (starts_at>?");
    expect(plan).not.toMatch(/^SCAN t\b/m);
  }
});
