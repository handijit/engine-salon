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
type RefundRow = {
  readonly id: string;
  readonly date: string;
  readonly taken: number;
  readonly of: number;
};

/** One row per person and step; joined to what its line, its service and the person are. */
const SPLITS = `SELECT p.id AS id, p.receipt_line_id AS line, p.staff_id AS staff,
    p.share_pct AS share, p.base_amount AS base, d.date AS date, r.id AS receipt,
    l.line_kind AS kind, l.coverage AS coverage, v.group_code AS "group",
    f.primary_role_code AS role, n.quantity AS quantity, l.material_cost AS cost,
    r.credit_amount AS credit, d.payable_amount AS total
  FROM salon_commission_split p
  JOIN salon_receipt_line l ON l.id = p.receipt_line_id
  JOIN salon_receipt r ON r.id = l.receipt_id
  JOIN commercialdocument_document d ON d.id = r.document_id
  JOIN commercialdocument_line n ON n.id = l.document_line_id
  JOIN salon_staff_profile f ON f.staff_id = p.staff_id AND f.deleted_at IS NULL
  LEFT JOIN salon_service v ON v.id = l.source_id
  WHERE r.kind = 'sale' AND NOT EXISTS (
    SELECT 1 FROM salon_earning_model m WHERE m.staff_id = p.staff_id AND m.deleted_at IS NULL
      AND m.model = 'chair_rent' AND m.valid_from_on <= d.date
      AND (m.valid_to_on IS NULL OR m.valid_to_on >= d.date))`;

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
    `${SPLITS} AND d.date BETWEEN ? AND ? ORDER BY d.date, p.created_at, p.id`
  );
  /** Sales of any day whose collection a period may change. */
  const owing = db.prepare(
    `${SPLITS} AND d.date <= ?2 AND (d.date >= ?1 OR r.credit_amount > 0 OR EXISTS (
       SELECT 1 FROM salon_receipt b JOIN commercialdocument_document e ON e.id = b.document_id
       WHERE b.refund_of_id = r.id AND e.date BETWEEN ?1 AND ?2))
     ORDER BY d.date, p.created_at, p.id`
  );
  const refundsIn = db.prepare(
    `SELECT l.id AS id, d.date AS date, n.quantity AS taken, o.quantity AS "of",
       x.id AS line
     FROM salon_receipt r JOIN commercialdocument_document d ON d.id = r.document_id
     JOIN salon_receipt_line l ON l.receipt_id = r.id AND l.deleted_at IS NULL
     JOIN commercialdocument_line n ON n.id = l.document_line_id
     JOIN commercialdocument_line o ON o.id = n.source_line_id
     JOIN salon_receipt_line x ON x.document_line_id = o.id AND x.deleted_at IS NULL
     WHERE r.kind = 'refund' AND r.deleted_at IS NULL AND d.date BETWEEN ? AND ? ORDER BY d.date, l.created_at, l.id`
  );
  const splitsOfLine = db.prepare(`${SPLITS} AND p.receipt_line_id = ?`);
  /**
   * What came in for a sale up to a day, what its refunds had taken off it by then, and what it was
   * paid with that was taken back only after that day.
   */
  const standing = db.prepare(
    `SELECT
       COALESCE((SELECT SUM(CASE WHEN a.reversal_of IS NULL THEN a.amount ELSE -a.amount END)
         FROM party_allocation a JOIN party_movement m ON m.id = a.debit_id
         WHERE m.source_type = '${SALON_RECORD_TYPES.receipt}' AND m.source_id = ?1 AND a.date <= ?2), 0) AS later,
       COALESCE((SELECT SUM(d.payable_amount) FROM salon_receipt r
         JOIN commercialdocument_document d ON d.id = r.document_id
         WHERE r.refund_of_id = ?1 AND d.date <= ?2), 0) AS refunded,
       COALESCE((SELECT SUM(d.payable_amount - r.credit_amount) FROM salon_receipt r
         JOIN commercialdocument_document d ON d.id = r.document_id
         WHERE r.refund_of_id = ?1 AND d.date <= ?2), 0) AS back,
       COALESCE((SELECT SUM(m.amount) FROM treasury_movement m
         JOIN treasury_movement b ON b.source_type = m.source_type AND b.source_id = m.source_id
           AND (b.id = m.reversed_by OR (b.document_ref_id = m.id AND b.kind IN ('refund', 'adjustment')))
         WHERE m.source_type = '${SALON_RECORD_TYPES.receipt}' AND m.source_id = ?1
           AND m.kind = 'collection' AND m.reversal_of IS NULL AND b.date > ?2), 0) AS kept`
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
  /** What approved periods counted of a person's part as collected; whether a later one did. */
  const counted = db.prepare(
    `SELECT COALESCE(SUM(l.base_amount), 0) AS amount, MAX(p.ends_on) AS lastDay
     FROM commission_line l JOIN commission_period p ON p.id = l.period_id
     WHERE l.deleted_at IS NULL AND p.deleted_at IS NULL AND p.status IN ('approved', 'paid')
       AND l.source_type = '${SALON_RECORD_TYPES.collected}' AND l.source_id >= ?1 || '@'
       AND l.source_id < ?1 || 'A'`
  );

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

  /** What a period adds to the collected part of a person's share, or takes off it. */
  const collectedIn = (
    row: SplitRow,
    { startsOn, endsOn }: PeriodDays
  ): WorkFact[] => {
    const { later, refunded, back, kept } = standing.get(
      row.receipt,
      endsOn
    ) as {
      later: number;
      refunded: number;
      back: number;
      kept: number;
    };
    const { quantity } = refundedOfLine.get(row.line, endsOn) as {
      quantity: number;
    };
    const base = (row.base * (row.quantity - quantity)) / row.quantity;
    const total = row.total - refunded;
    // What a package paid was collected with the package.
    const collected =
      row.coverage === "package" || total <= 0
        ? base
        : (base *
            Math.min(total, row.total - row.credit + kept + later - back)) /
          total;
    const { amount: known, lastDay } = counted.get(row.id) as {
      amount: number;
      lastDay: string | null;
    };
    const amount = Math.round(collected) - known;
    // A period approved after this one has counted it already.
    if (amount === 0 || (lastDay !== null && lastDay > endsOn)) return [];
    return [
      {
        ...factOf(row),
        date: row.date >= startsOn ? row.date : endsOn,
        sourceType: SALON_RECORD_TYPES.collected,
        sourceId: `${row.id}@${startsOn}`,
        amount,
      },
    ];
  };

  const facts = (days: PeriodDays, rules: RuleReader): PeriodFacts => {
    const isCollected = (row: SplitRow): boolean =>
      rules.ruleOf(factOf(row))?.basis === "collected";
    const rows = inDays.all(days.startsOn, days.endsOn) as SplitRow[];
    const main = mainOf(rows);
    const own = rows.flatMap((row): WorkFact[] => {
      const fact = factOf(row);
      const rule = rules.ruleOf(fact);
      if (rule?.basis === "collected") return [];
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
    const collected = rules.active.some((rule) => rule.basis === "collected")
      ? (owing.all(days.startsOn, days.endsOn) as SplitRow[])
          .filter(isCollected)
          .flatMap((row) => collectedIn(row, days))
      : [];
    const refunds = (
      refundsIn.all(days.startsOn, days.endsOn) as (RefundRow & {
        line: string;
      })[]
    ).flatMap((refund): RefundFact[] =>
      (splitsOfLine.all(refund.line) as SplitRow[])
        .filter((row) => !isCollected(row))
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

  const receiptOf = db.prepare(
    `SELECT d.number AS number, COALESCE(d.party_name, '') AS name FROM salon_receipt r
     JOIN commercialdocument_document d ON d.id = r.document_id WHERE r.id = ?`
  );
  const noteOf = db.prepare(
    `SELECT n.description AS note FROM salon_commission_split p
     JOIN salon_receipt_line l ON l.id = p.receipt_line_id
     JOIN commercialdocument_line n ON n.id = l.document_line_id WHERE p.id = ?`
  );
  const sourceOf = (line: Line): CommissionSource | null => {
    if (line.jobId === null) return null;
    const { number, name } = receiptOf.get(line.jobId) as {
      number: string;
      name: string;
    };
    const split = (
      line.kind === "clawback" ? line.refId : line.sourceId
    ) as string;
    return {
      reference: [number, name].filter((part) => part !== "").join(" · "),
      recordId: line.jobId,
      note: (noteOf.get(split.split("@")[0] as string) as { note: string })
        .note,
    };
  };

  return commissionPeriods({ ...data, now: clock.now }, services.commissions, {
    facts,
    sourceOf,
    account,
  });
};

export { createCommission };
