import { createStore } from "@handijitcom/data/sqlite";
import { allocate } from "@handijitcom/decimal";
import type { Kurus } from "@handijitcom/decimal";
import type {
  CommissionPeriods,
  CommissionSource,
  Line,
  PeriodDays,
  PeriodFacts,
  RefundFact,
  RuleReader,
  WorkFact,
} from "@handijitcom/domain-commission";
import { commissionPeriods } from "@handijitcom/domain-commission/sqlite";
import type { StaffAccount } from "@handijitcom/domain-employee";
import { SALON_RECORD_TYPES } from "@handijitcom/engine-salon";

import { SALON_TABLE } from "./schema";
import type { SalonWorld } from "./world";

/** The whole of a share, in hundredths of a percent, and one piece as a quantity. */
const WHOLE = 10_000;

/** A line as its people share it. */
type LineRow = {
  readonly id: string;
  readonly kind: string;
  readonly coverage: string;
  readonly amount: number;
  readonly quantity: number;
  readonly source: string;
  readonly step: string | null;
  readonly performer: string | null;
  readonly seller: string | null;
  /** One session's part of the package's price, when the package paid the line. */
  readonly session: number | null;
  /** Whose sale the package was. */
  readonly packageSeller: string | null;
};
type StepRow = {
  readonly id: string;
  readonly staff: string;
  readonly step: string | null;
  readonly share: number;
};

/** A person's part of a line in a period, with what the rules look at. */
type SplitRow = {
  readonly id: string;
  readonly line: string;
  readonly staff: string;
  readonly share: number;
  readonly base: number;
  readonly date: string;
  readonly receipt: string;
  readonly kind: string;
  readonly coverage: string;
  readonly group: string | null;
  readonly role: string;
  readonly quantity: number;
  readonly cost: number;
  readonly credit: number;
  readonly total: number;
};
/** The row as the file has it: a service's group and a person's role are few, and read apart. */
type StoredSplit = Omit<SplitRow, "group" | "role"> & {
  readonly service: string;
  group?: string | null;
  role?: string;
};
type RefundRow = {
  readonly id: string;
  readonly date: string;
  readonly taken: number;
  readonly of: number;
};

/** `standing`'s answer. */
type Standing = {
  readonly id: string;
  readonly later: number;
  readonly refunded: number;
  readonly back: number;
  readonly kept: number;
};

/**
 * One row per person and step, joined to its line and its receipt. Read from the receipts `from`
 * gives (CROSS JOIN: in this order, each by its index), never all the years'.
 */
const splitsOf = (
  from: string
): string => `SELECT p.id AS id, p.receipt_line_id AS line, p.staff_id AS staff,
    p.share_pct AS share, p.base_amount AS base, d.date AS date, r.id AS receipt,
    l.line_kind AS kind, l.coverage AS coverage, l.source_id AS service, n.quantity AS quantity,
    l.material_cost AS cost, r.credit_amount AS credit, d.payable_amount AS total
  FROM ${from}
  CROSS JOIN commercialdocument_line n ON n.id = l.document_line_id
  WHERE r.kind = 'sale'`;

const LINES_OF_RECEIPT = `CROSS JOIN salon_receipt_line l ON l.receipt_id = r.id
  CROSS JOIN salon_commission_split p ON p.receipt_line_id = l.id`;
/** The receipts of the days. A receipt that is closed is never deleted, nor its document. */
const RECEIPTS_IN_DAYS = `commercialdocument_document d
  CROSS JOIN salon_receipt r ON r.document_id = d.id AND r.deleted_at IS NULL AND d.deleted_at IS NULL`;

/** Whether an approved period paid a part with its sale, by a rule that did not wait for the money. */
const paidWithSaleSql = (split: string): string =>
  `EXISTS (SELECT 1 FROM commission_line w CROSS JOIN commission_period y ON y.id = w.period_id
    WHERE w.source_type = '${SALON_RECORD_TYPES.split}' AND w.source_id = ${split}
      AND w.deleted_at IS NULL AND y.deleted_at IS NULL AND y.status IN ('approved', 'paid'))`;

/**
 * Prim (`commission`): when a receipt closes, each line's amount is shared by the people who did
 * it, by the shares its service's steps have that day; a period pays those shares by the rules.
 */
const createCommission = (
  world: SalonWorld,
  account: StaffAccount
): CommissionPeriods => {
  const { clock, data, hooks, services } = world;
  const { db } = data;
  const splits = createStore(data, SALON_TABLE.commission_split);

  const linesOf = db.prepare(
    `SELECT l.id AS id, l.line_kind AS kind, l.coverage AS coverage, l.source_id AS source,
       n.payable_amount AS amount, n.quantity AS quantity, l.appointment_step_id AS step,
       l.performer_staff_id AS performer, l.seller_staff_id AS seller,
       (SELECT CAST(ROUND(1.0 * k.line_amount / k.sessions) AS INTEGER) FROM salon_session_use u
          JOIN salon_package_line k ON k.id = u.package_line_id WHERE u.id = l.session_use_id) AS session,
       (SELECT q.seller_staff_id FROM salon_package_line k JOIN salon_package q ON q.id = k.package_id
          WHERE l.line_kind = 'package_sale' AND k.id = l.source_id) AS packageSeller
     FROM salon_receipt_line l JOIN commercialdocument_line n ON n.id = l.document_line_id
     WHERE l.receipt_id = ? AND l.deleted_at IS NULL ORDER BY l.created_at, l.id`
  );
  /** Who did the line's service: the steps of its visit that ask for somebody. */
  const stepsOf = db.prepare(
    `SELECT s.id AS id, s.staff_id AS staff, s.service_step_id AS step,
       COALESCE(k.commission_share_pct, 0) AS share
     FROM salon_appointment_step o
     JOIN salon_appointment_step s ON s.appointment_id = o.appointment_id
       AND s.service_id = o.service_id AND s.attribute_code = o.attribute_code
       AND s.deleted_at IS NULL AND s.staff_id IS NOT NULL
     LEFT JOIN salon_service_step k ON k.id = s.service_step_id
     WHERE o.id = ? ORDER BY s.seq`
  );

  /** The people of a line with their weights. */
  const peopleOf = (
    line: LineRow
  ): readonly { staff: string; step: string | null; weight: number }[] => {
    if (line.kind !== "service") {
      const seller = line.packageSeller ?? line.seller ?? line.performer;
      return seller === null ? [] : [{ staff: seller, step: null, weight: 1 }];
    }
    const steps =
      line.step === null ? [] : (stepsOf.all(line.step) as StepRow[]);
    const [first] = steps;
    const shared = steps.filter((step) => step.share > 0);
    if (first === undefined || shared.length === 0) {
      const staff = line.performer ?? first?.staff ?? null;
      return staff === null ? [] : [{ staff, step: null, weight: 1 }];
    }
    // Somebody else named on the receipt did what the visit's first person was to do.
    return shared.map(({ staff, step, share }) => ({
      staff: staff === first.staff ? (line.performer ?? staff) : staff,
      step,
      weight: share,
    }));
  };

  hooks.events.on("salon.receipt.closed", ({ receiptId }) => {
    for (const line of linesOf.all(receiptId) as LineRow[]) {
      const people = peopleOf(line);
      if (people.length === 0) continue;
      const base =
        line.coverage === "package" ? (line.session as number) : line.amount;
      const weights = people.map((person) => person.weight);
      const shares = allocate(WHOLE as Kurus, weights, "largestShare");
      const amounts = allocate(base as Kurus, weights, "largestShare");
      people.forEach(({ staff, step }, index) => {
        splits.insert({
          receipt_line_id: line.id,
          staff_id: staff,
          service_step_id: step,
          share_pct: shares[index],
          base_amount: amounts[index],
        });
      });
    }
  });

  // --- A period's facts ------------------------------------------------------------------------
  const inDays = db.prepare(
    `${splitsOf(`${RECEIPTS_IN_DAYS} ${LINES_OF_RECEIPT}`)} AND d.date BETWEEN ? AND ? ORDER BY d.date, p.created_at, p.id`
  );
  /**
   * Sales of the days before whose collection a period may change: owed for, or refunded in it, and
   * not paid with the sale already. Only the kinds of line a rule waits for the money of (`?3`).
   */
  const owing = db.prepare(
    `${splitsOf(`salon_receipt r
     CROSS JOIN commercialdocument_document d ON d.id = r.document_id ${LINES_OF_RECEIPT}`)}
       AND d.date < ?1 AND (r.credit_amount > 0 OR r.id IN (
         SELECT r.refund_of_id FROM ${RECEIPTS_IN_DAYS}
         WHERE d.date BETWEEN ?1 AND ?2 AND r.refund_of_id IS NOT NULL))
       AND l.line_kind IN (SELECT value FROM json_each(?3))
       AND NOT ${paidWithSaleSql("p.id")}
     ORDER BY d.date, p.created_at, p.id`
  );
  const refundsIn = db.prepare(
    `SELECT l.id AS id, d.date AS date, n.quantity AS taken, o.quantity AS "of",
       x.id AS line
     FROM ${RECEIPTS_IN_DAYS}
     CROSS JOIN salon_receipt_line l ON l.receipt_id = r.id AND l.deleted_at IS NULL
     CROSS JOIN commercialdocument_line n ON n.id = l.document_line_id
     CROSS JOIN commercialdocument_line o ON o.id = n.source_line_id
     CROSS JOIN salon_receipt_line x ON x.document_line_id = o.id AND x.deleted_at IS NULL
     WHERE r.kind = 'refund' AND d.date BETWEEN ? AND ? ORDER BY d.date, l.created_at, l.id`
  );
  const splitsOfLine = db.prepare(
    `${splitsOf(`salon_commission_split p
    CROSS JOIN salon_receipt_line l ON l.id = p.receipt_line_id
    CROSS JOIN salon_receipt r ON r.id = l.receipt_id
    CROSS JOIN commercialdocument_document d ON d.id = r.document_id`)} AND p.receipt_line_id = ?`
  );
  /**
   * What came in for each sale up to a day, what its refunds had taken off it by then, and what it
   * was paid with that was taken back only after that day. One question for the whole list.
   */
  const standing = db.prepare(
    `SELECT asked.value AS id,
       COALESCE((SELECT SUM(CASE WHEN a.reversal_of IS NULL THEN a.amount ELSE -a.amount END)
         FROM party_allocation a JOIN party_movement m ON m.id = a.debit_id
         WHERE m.source_type = '${SALON_RECORD_TYPES.receipt}' AND m.source_id = asked.value AND a.date <= ?2), 0) AS later,
       COALESCE((SELECT SUM(d.payable_amount) FROM salon_receipt r
         JOIN commercialdocument_document d ON d.id = r.document_id
         WHERE r.refund_of_id = asked.value AND d.date <= ?2), 0) AS refunded,
       COALESCE((SELECT SUM(d.payable_amount - r.credit_amount) FROM salon_receipt r
         JOIN commercialdocument_document d ON d.id = r.document_id
         WHERE r.refund_of_id = asked.value AND d.date <= ?2), 0) AS back,
       COALESCE((SELECT SUM(m.amount) FROM treasury_movement m
         JOIN treasury_movement b ON b.source_type = m.source_type AND b.source_id = m.source_id
           AND (b.id = m.reversed_by OR (b.document_ref_id = m.id AND b.kind IN ('refund', 'adjustment')))
         WHERE m.source_type = '${SALON_RECORD_TYPES.receipt}' AND m.source_id = asked.value
           AND m.kind = 'collection' AND m.reversal_of IS NULL AND b.date > ?2), 0) AS kept
     FROM json_each(?1) asked`
  );
  const refundedOfLine = db.prepare(
    `SELECT COALESCE(SUM(n.quantity), 0) AS quantity FROM commercialdocument_line o
     JOIN salon_receipt_line x ON x.document_line_id = o.id AND x.deleted_at IS NULL
     JOIN commercialdocument_line n ON n.source_line_id = o.id
     JOIN salon_receipt_line l ON l.document_line_id = n.id AND l.deleted_at IS NULL
     JOIN salon_receipt r ON r.id = l.receipt_id AND r.kind = 'refund' AND r.deleted_at IS NULL
     JOIN commercialdocument_document d ON d.id = r.document_id
     WHERE x.id = ? AND d.date <= ?`
  );
  /** The sales something was ever taken back of. */
  const refundedSales = db.prepare(
    "SELECT DISTINCT refund_of_id AS id FROM salon_receipt WHERE refund_of_id IS NOT NULL"
  );
  /**
   * What approved periods counted of each person's part as collected; the last day they counted.
   * One question for the whole list, each part found by the line's source index.
   */
  const counted = db.prepare(
    `SELECT asked.value AS id, SUM(l.base_amount) AS amount, MAX(p.ends_on) AS lastDay
     FROM json_each(?1) asked
     CROSS JOIN commission_line l ON l.source_type = '${SALON_RECORD_TYPES.collected}'
       AND l.source_id >= asked.value || '@' AND l.source_id < asked.value || 'A'
     CROSS JOIN commission_period p ON p.id = l.period_id
     WHERE l.deleted_at IS NULL AND l.source_id IS NOT NULL AND p.deleted_at IS NULL
       AND p.status IN ('approved', 'paid')
     GROUP BY asked.value`
  );

  /** The parts of a list that were paid with their sale. */
  const paidWithSale = db.prepare(
    `SELECT asked.value AS id FROM json_each(?1) asked WHERE ${paidWithSaleSql("asked.value")}`
  );

  const groups = db.prepare(
    "SELECT id, group_code AS code FROM salon_service WHERE group_code IS NOT NULL"
  );
  const roles = db.prepare(
    "SELECT staff_id AS id, primary_role_code AS code FROM salon_staff_profile WHERE deleted_at IS NULL"
  );
  const chairs = db.prepare(
    `SELECT staff_id AS staff, valid_from_on AS startsOn, COALESCE(valid_to_on, '9999') AS endsOn
     FROM salon_earning_model WHERE deleted_at IS NULL AND model = 'chair_rent'`
  );
  const codesOf = (rows: readonly unknown[]): ReadonlyMap<string, string> =>
    new Map(
      (rows as { id: string; code: string }[]).map(({ id, code }) => [id, code])
    );
  /** The stored rows with their group and role; who rented a chair on the day earns no prim. */
  const reader = (): ((rows: readonly unknown[]) => SplitRow[]) => {
    const groupOf = codesOf(groups.all());
    const roleOf = codesOf(roles.all());
    const rents = chairs.all() as {
      staff: string;
      startsOn: string;
      endsOn: string;
    }[];
    return (rows) =>
      (rows as StoredSplit[]).filter((row): row is StoredSplit & SplitRow => {
        const role = roleOf.get(row.staff);
        if (
          role === undefined ||
          rents.some(
            ({ staff, startsOn, endsOn }) =>
              staff === row.staff && startsOn <= row.date && endsOn >= row.date
          )
        )
          return false;
        // Written on the row itself: a copy of each of the thousands costs more than reading them.
        row.role = role;
        row.group = groupOf.get(row.service) ?? null;
        return true;
      });
  };

  /** The person who had the most of each line: a rule of a piece pays them alone. */
  const mainOf = (rows: readonly SplitRow[]): ReadonlySet<string> => {
    const main = new Map<string, SplitRow>();
    for (const row of rows) {
      const best = main.get(row.line);
      if (best === undefined || row.share > best.share) main.set(row.line, row);
    }
    return new Set([...main.values()].map((row) => row.id));
  };

  const factOf = (row: SplitRow): WorkFact => ({
    staffId: row.staff,
    date: row.date,
    sourceType: SALON_RECORD_TYPES.split,
    sourceId: row.id,
    jobType: SALON_RECORD_TYPES.receipt,
    jobId: row.receipt,
    amount: row.base,
    sessions: Math.round(row.quantity / WHOLE),
    attributes: {
      kind: row.kind,
      role: row.role,
      ...(row.group === null ? {} : { group: row.group }),
    },
  });

  /**
   * What of a person's share is collected as its sale stands at the end of the days; `quantity` is
   * what had come back of the line by then.
   */
  const collectedOf = (
    row: SplitRow,
    { later, refunded, back, kept }: Standing,
    quantity: number
  ): number => {
    const base = (row.base * (row.quantity - quantity)) / row.quantity;
    const total = row.total - refunded;
    // What a package paid was collected with the package.
    return row.coverage === "package" || total <= 0
      ? base
      : (base * Math.min(total, row.total - row.credit + kept + later - back)) /
          total;
  };

  /** What a period adds to the collected part of each person's share, or takes off it. */
  const collectedIn = (
    rows: readonly SplitRow[],
    { startsOn, endsOn }: PeriodDays
  ): WorkFact[] => {
    const refunded = new Set(
      (refundedSales.all() as { id: string }[]).map(({ id }) => id)
    );
    const known = new Map(
      (
        counted.all(JSON.stringify(rows.map(({ id }) => id))) as {
          id: string;
          amount: number;
          lastDay: string;
        }[]
      ).map((row) => [row.id, row])
    );
    // A sale paid in full at the till that nothing came back of is collected as it stands.
    const isSettled = (row: SplitRow): boolean =>
      row.credit === 0 && !refunded.has(row.receipt);
    const open = rows.filter((row) => !isSettled(row));
    const stands = new Map(
      (
        standing.all(
          JSON.stringify([...new Set(open.map((row) => row.receipt))]),
          endsOn
        ) as Standing[]
      ).map((row) => [row.id, row])
    );
    const quantityOf = ({ line, receipt }: SplitRow): number =>
      refunded.has(receipt)
        ? (refundedOfLine.get(line, endsOn) as { quantity: number }).quantity
        : 0;
    return rows.flatMap((row): WorkFact[] => {
      const collected = isSettled(row)
        ? row.base
        : collectedOf(
            row,
            stands.get(row.receipt) as Standing,
            quantityOf(row)
          );
      const before = known.get(row.id);
      const amount = Math.round(collected) - (before?.amount ?? 0);
      // A period approved after this one has counted it already.
      if (amount === 0 || (before !== undefined && before.lastDay > endsOn))
        return [];
      return [
        {
          ...factOf(row),
          date: row.date >= startsOn ? row.date : endsOn,
          sourceType: SALON_RECORD_TYPES.collected,
          sourceId: `${row.id}@${startsOn}`,
          amount,
        },
      ];
    });
  };

  const facts = (days: PeriodDays, rules: RuleReader): PeriodFacts => {
    const waits = (row: SplitRow): boolean =>
      rules.ruleOf(factOf(row))?.basis === "collected";
    const rowsOf = reader();
    const { startsOn, endsOn } = days;
    // A rule is of one kind of line, kept as a list.
    const kinds = rules.active
      .filter((rule) => rule.basis === "collected")
      .flatMap((rule) => rule.scope["kind"] as string[]);
    const read = [
      ...(kinds.length === 0
        ? []
        : rowsOf(owing.all(startsOn, endsOn, JSON.stringify(kinds)))),
      ...rowsOf(inDays.all(startsOn, endsOn)),
    ];
    const main = rules.active.some((rule) => rule.method === "per_session")
      ? mainOf(read)
      : new Set<string>();
    const waiting: SplitRow[] = [];
    const own = read.flatMap((row): WorkFact[] => {
      const fact = factOf(row);
      const rule = rules.ruleOf(fact);
      if (rule?.basis === "collected") {
        waiting.push(row);
        return [];
      }
      if (row.date < startsOn) return [];
      if (rule?.method === "per_session" && !main.has(row.id)) return [];
      return [
        rule?.basis === "less_cost"
          ? {
              ...fact,
              discount: Math.min(
                row.base,
                Math.round((row.cost * row.share) / WHOLE)
              ),
            }
          : fact,
      ];
    });
    const returned = (
      refundsIn.all(startsOn, endsOn) as (RefundRow & { line: string })[]
    ).map((refund) => ({
      refund,
      rows: rowsOf(splitsOfLine.all(refund.line)),
    }));
    // The rule may have been changed since: what was paid with its sale is not paid again as its
    // money comes in, and is taken back as it was paid.
    const paid = new Set(
      (
        paidWithSale.all(
          JSON.stringify(
            [...waiting, ...returned.flatMap(({ rows }) => rows)].map(
              ({ id }) => id
            )
          )
        ) as { id: string }[]
      ).map(({ id }) => id)
    );
    const collected = collectedIn(
      waiting.filter(({ id }) => !paid.has(id)),
      days
    );
    const refunds = returned.flatMap(({ refund, rows }): RefundFact[] =>
      rows
        .filter((row) => paid.has(row.id) || !waits(row))
        .map((row) => ({
          sourceType: SALON_RECORD_TYPES.split,
          sourceId: row.id,
          refundType: SALON_RECORD_TYPES.receiptLine,
          refundId: refund.id,
          date: refund.date,
          part: { taken: refund.taken, of: refund.of },
        }))
    );
    return { facts: [...own, ...collected], refunds };
  };

  const NAMED =
    "r.id AS id, d.number AS number, COALESCE(d.party_name, '') AS name";
  const receiptOf = db.prepare(
    `SELECT ${NAMED} FROM salon_receipt r
     JOIN commercialdocument_document d ON d.id = r.document_id WHERE r.id = ?`
  );
  const receiptsIn = db.prepare(
    `SELECT ${NAMED} FROM ${RECEIPTS_IN_DAYS} WHERE d.date BETWEEN ? AND ?`
  );
  /** How many rows the open file was ever written: names read before a write are read again. */
  const written = db.prepare("SELECT total_changes() AS count");
  type Named = { id: string; number: string; name: string };
  const names = new Map<string, string>();
  let namesAt = -1;
  const keep = ({ id, number, name }: Named): string => {
    const reference = [number, name].filter((part) => part !== "").join(" · ");
    names.set(id, reference);
    return reference;
  };
  /** Empties the names when the file was written since they were read. */
  const freshen = (): void => {
    const { count } = written.get() as { count: number };
    if (count !== namesAt) names.clear();
    namesAt = count;
  };
  const referenceOf = (receipt: string): string => {
    freshen();
    return names.get(receipt) ?? keep(receiptOf.get(receipt) as Named);
  };
  /** A month's facts are about to be named one by one: their receipts are read in one question. */
  const factsNamed: typeof facts = (days, rules) => {
    freshen();
    for (const row of receiptsIn.all(days.startsOn, days.endsOn) as Named[])
      keep(row);
    return facts(days, rules);
  };
  const noteOf = db.prepare(
    `SELECT n.description AS note FROM salon_commission_split p
     JOIN salon_receipt_line l ON l.id = p.receipt_line_id
     JOIN commercialdocument_line n ON n.id = l.document_line_id WHERE p.id = ?`
  );
  const sourceOf = (line: Line): CommissionSource | null => {
    if (line.jobId === null) return null;
    const split = (
      line.kind === "clawback" ? line.refId : line.sourceId
    ) as string;
    return {
      reference: referenceOf(line.jobId),
      recordId: line.jobId,
      // Read for the printed statement only.
      get note() {
        return (noteOf.get(split.split("@")[0] as string) as { note: string })
          .note;
      },
    };
  };

  return commissionPeriods({ ...data, now: clock.now }, services.commissions, {
    facts: factsNamed,
    sourceOf,
    account,
  });
};

export { createCommission };
