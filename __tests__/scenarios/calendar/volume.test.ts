import { addDays } from "@handijitcom/date";
import { expect, it } from "vitest";

import { writeHistory } from "../../support/history";
import { DAY, openSalon } from "../../support/salon";

/**
 * The calendar over ten years of a busy salon: a day, a week and a month are read by the days
 * asked, however many years the file holds. Runs only when asked:
 * `VOLUME=1 npx vitest run __tests__/scenarios/calendar/volume.test.ts`.
 */
const SIZES = [100_000, 400_000];
const CLIENTS = 20_000;
/** What an answer may take, in milliseconds, whatever the number of years. */
const LIMITS = { day: 50, week: 100, month: 300 };

it.runIf(process.env["VOLUME"] === "1").each(SIZES)(
  "%i appointments: a day, a week and a month answer at once",
  { timeout: 900_000 },
  (size) => {
    const salon = openSalon();
    const staff = ["Elif", "Murat", "Zeynep", "Can"].map((name) =>
      salon.employee(name)
    );
    const cut = salon.service("Kesim", 500);
    const first = salon.client("Derya Kaya");
    const { id: appointment } = salon.call<{ id: string }>(
      "calendar.appointment.book",
      {
        client: first.id,
        items: [{ service: cut.id, staff: staff[0]?.id }],
        startsAt: `${DAY}T13:00`,
      }
    );
    for (const transition of ["start", "complete"])
      salon.call("calendar.appointment.transition", {
        appointment,
        transition,
      });
    const visits = size / CLIENTS;
    writeHistory(salon.engine(), {
      client: first.id,
      appointment,
      count: CLIENTS,
      status: "invoiced",
      dayOf: (daysAgo) => addDays(DAY, -daysAgo),
      daysOf: (index) =>
        Array.from(
          { length: visits },
          (_, nth) => (index + Math.floor((nth * 3650) / visits)) % 3650
        ),
    });
    // A file nobody has measured yet, then one SQLite knows the numbers of.
    let state = "new file";
    // The days the salon works: no Sunday.
    const open = Array.from({ length: 20 }, (_, index) =>
      addDays(DAY, index + 1)
    ).filter((day) => new Date(day).getUTCDay() !== 0);
    const measure = (name: string, limit: number, ask: () => unknown): void => {
      const taken = Array.from({ length: 6 }, () => {
        const start = performance.now();
        ask();
        return performance.now() - start;
      });
      const [cold = 0, ...warm] = taken;
      const middle = warm.sort((a, b) => a - b)[2] as number;
      process.stderr.write(
        `${String(size)}, ${state}, ${name}: ${middle.toFixed(1)} ms (first ${cold.toFixed(1)})\n`
      );
      expect.soft(middle, name).toBeLessThanOrEqual(limit);
    };
    const all = (): void => {
      const spans = { day: 0, week: 6, month: 41 } as const;
      for (const [name, days] of Object.entries(spans))
        for (const back of [0, 1_800]) {
          const from = addDays(DAY, -back - days);
          const to = addDays(DAY, -back);
          const { blocks } = salon.call<{ blocks: unknown[] }>("calendar.day", {
            from,
            to,
            axis: "staff",
          });
          measure(
            `${name} ${back === 0 ? "now" : "years ago"} (${String(blocks.length)} blocks)`,
            LIMITS[name as keyof typeof LIMITS],
            () => salon.call("calendar.day", { from, to, axis: "staff" })
          );
        }
      measure("slots", 300, () =>
        salon.call("calendar.slots.suggest", {
          items: [{ service: cut.id }],
          client: first.id,
          from: addDays(DAY, 1),
        })
      );
      // Each on a day of its own, so none meets another; the person's whole past stands behind them.
      measure("booking", 100, () => {
        salon.call("calendar.appointment.book", {
          client: first.id,
          items: [{ service: cut.id, staff: staff[0]?.id }],
          startsAt: `${String(open.shift())}T11:00`,
        });
      });
      measure("today", 300, () => salon.call("dashboard.today"));
      measure("reminders", 100, () =>
        salon.call("calendar.reminders.list", {})
      );
      measure("appointments of a day", 100, () =>
        salon.list("calendar.appointment", {
          filters: { date: { from: DAY, to: DAY } },
          limit: 50,
        })
      );
    };
    all();
    state = "analyzed";
    salon.engine().data.db.exec("ANALYZE");
    all();
  }
);
