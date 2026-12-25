import { createStore } from "@handijitcom/data/sqlite";
import { addDays, daysBetween, getIsoWeekday } from "@handijitcom/date";
import type { LedgerEntry, StaffAccount } from "@handijitcom/domain-employee";
import { createStaffAccount } from "@handijitcom/domain-employee/sqlite";
import { SALON_RECORD_TYPES } from "@handijitcom/engine-salon";

import { SALON_TABLE } from "./schema";
import type { SalonWorld } from "./world";

/** The days of a rent: the month or the week (Monday first) a day is in. */
const periodOf = (
  day: string,
  period: string
): { readonly from: string; readonly to: string } => {
  if (period === "weekly") {
    const from = addDays(day, 1 - getIsoWeekday(day));
    return { from, to: addDays(from, 6) };
  }
  const from = `${day.slice(0, 7)}-01`;
  return { from, to: addDays(`${addDays(from, 31).slice(0, 7)}-01`, -1) };
};

type RentRow = {
  readonly id: string;
  readonly staff: string;
  readonly amount: number;
  readonly period: string;
  readonly from: string;
  readonly to: string | null;
  readonly left: string | null;
  /** Whether the person rented on other terms the day before: that period is charged already. */
  readonly isNext: number;
};

type StaffLedger = {
  readonly account: StaffAccount;
  /** Charges the rent of every period that began up to today, each once; how many were new. */
  readonly accrueRent: () => number;
};

/**
 * Each person's one account (engine document section 3.5) over domain-employee's ledger: their
 * payments go through the till or the bank, their tips and their rent are posted once by the
 * record they come from.
 */
const createStaffLedger = (world: SalonWorld): StaffLedger => {
  const { clock, data, hooks, services } = world;
  const { employee, party, plan, treasury } = services;
  const charges = createStore(data, SALON_TABLE.rent_charge);

  const account = createStaffAccount({ ...data, now: clock.now }, employee, {
    contacts: party.contacts,
    planning: plan,
    money: {
      post: ({ direction, method, sourceType, sourceId, ...movement }) => {
        const by = method === "cash" ? "cash" : "wire_transfer";
        return treasury.recordMovement({
          ...movement,
          // Rent paid in has its receipt, as a collection has.
          kind: direction === "in" ? "collection" : "expense",
          accountId: treasury.accountFor({ method: by }).id,
          amount: movement.amount as never,
          method: by,
          sourceType,
          sourceId,
        }).id;
      },
      reverse: (movementId, { reason }) => {
        treasury.takeBack(movementId as never, { reason });
      },
    },
  });

  hooks.events.on("salon.tip.posted", ({ tipId, staffId, amount }) => {
    const source = SALON_RECORD_TYPES.tip;
    const today = clock.today();
    if (amount < 0) {
      // Taken back on a later day, it stays on its own and comes off on this one.
      const { date } = employee.ledger.bySource(source, tipId) as LedgerEntry;
      if (date === today) account.unpost(source, tipId);
      else
        account.post({
          staffId,
          kind: "adjustment",
          date: today,
          amount,
          description: "Bahşiş geri alındı",
          sourceType: source,
          sourceId: `${tipId}:back`,
        });
    } else
      account.post({
        staffId,
        kind: "tip",
        date: today,
        amount,
        sourceType: source,
        sourceId: tipId,
      });
  });

  const accrueRent = (): number => {
    const today = clock.today();
    const models = data.db
      .prepare(
        `SELECT m.id AS id, m.staff_id AS staff, m.rent_amount AS amount, m.rent_period AS period,
           m.valid_from_on AS "from", m.valid_to_on AS "to", s.left_on AS left,
           EXISTS (SELECT 1 FROM salon_earning_model p WHERE p.staff_id = m.staff_id
             AND p.deleted_at IS NULL AND p.model <> 'commission'
             AND p.valid_from_on < m.valid_from_on) AS isNext
         FROM salon_earning_model m JOIN employee_staff s ON s.id = m.staff_id
         WHERE m.deleted_at IS NULL AND m.model <> 'commission' AND m.valid_from_on <= ?
         ORDER BY m.staff_id, m.valid_from_on`
      )
      .all(today) as RentRow[];
    let count = 0;
    for (const model of models) {
      const last = [today, model.to, model.left]
        .filter((day): day is string => day !== null)
        .sort()[0] as string;
      for (
        let days = periodOf(model.from, model.period);
        days.from <= last;
        days = periodOf(addDays(days.to, 1), model.period)
      ) {
        const isPart = days.from < model.from;
        // The period the terms changed in is charged by the terms it began with.
        if (isPart && model.isNext === 1) continue;
        // Weekly by its Monday, monthly by its month: one charge a person and period.
        const period =
          model.period === "weekly" ? days.from : days.from.slice(0, 7);
        const known = charges.count({
          where: "staff_id = ? AND period = ? AND reversed_by IS NULL",
          params: [model.staff, period],
        });
        if (known > 0) continue;
        const whole = daysBetween(days.from, days.to) + 1;
        const amount = isPart
          ? Math.round(
              (model.amount * (daysBetween(model.from, days.to) + 1)) / whole
            )
          : model.amount;
        const charge = charges.insert({
          staff_id: model.staff,
          period,
          model_id: model.id,
          amount,
        });
        account.post({
          staffId: model.staff,
          kind: "rent_charge",
          date: isPart ? model.from : days.from,
          amount,
          sourceType: SALON_RECORD_TYPES.rent,
          sourceId: charge["id"] as string,
        });
        count += 1;
      }
    }
    return count;
  };

  return { account, accrueRent };
};

export type { StaffLedger };
export { createStaffLedger };
