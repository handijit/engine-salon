import { openItemsOnSql } from "@handijitcom/domain-party";
import { countedMovementSql, takesBackSql } from "@handijitcom/domain-treasury";
import { checkWorlds, runWorld } from "@handijitcom/engine-kit/testing";
import type { Invariant, WorldStep } from "@handijitcom/engine-kit/testing";
import { createTestWorld } from "@handijitcom/engine-salon/testing";
import type { TestWorld } from "@handijitcom/engine-salon/testing";
import type { SalonWorld } from "@handijitcom/engine-salon/sqlite";
import { describe, expect, it } from "vitest";

type Detail = {
  receipt: {
    status: string;
    kind: string;
    total: number;
    client: string | null;
  };
  lines: { id: string; left: number }[];
  totals: { payable: number };
};
type World = {
  readonly host: TestWorld;
  readonly engine: SalonWorld;
  readonly clock: { now: number };
  readonly clients: string[];
  readonly staff: readonly string[];
  readonly items: readonly { kind: string; item: string }[];
  readonly receipts: string[];
  readonly cancelReason: string;
  /** The accounts' days that were closed, as they were then (invariant 6). */
  readonly closed: Map<string, string>;
  /** What the reports said of each day as it last stood on that day. */
  readonly stood: Map<string, string>;
  /** What the closings compared with the card machine. */
  readonly counted: { card: number };
  /** The lines of finished receipts as they were first seen. */
  readonly sold: Map<string, string>;
  /** Refusals no till should give. */
  readonly refused: string[];
};

const START = Date.parse("2026-11-02T09:00:00Z");
const DAY_MS = 86_400_000;
const METHODS = ["cash", "card", "wire_transfer"] as const;

const setup = (): World => {
  const clock = { now: START };
  let engine: SalonWorld | undefined;
  const host = createTestWorld({
    now: () => clock.now,
    sector: {
      operations: (opened) => {
        engine = opened;
        return {};
      },
    },
  });
  const save = (channel: string, values: object): string =>
    host.call<{ id: string }>(`${channel}:save`, values).id;
  const first = (list: string): string =>
    (
      host.call<{ rows: { id: string }[] }>(`core.${list}:list`, {})
        .rows[0] as {
        id: string;
      }
    ).id;
  save("commission.rule", {
    name: "Hizmet primi",
    applies_to: "service",
    method: "percent",
    rate: 1_333,
  });
  const role = first("staff-role");
  const group = first("service-group");
  return {
    host,
    engine: engine as SalonWorld,
    clock,
    clients: ["Ayşe", "Veli", "Can"].map((name, index) =>
      save("party.client", {
        name,
        phone: `0532 111 22 3${String(index)}`,
        opening_balance: index * 10_000,
      })
    ),
    staff: ["Ali", "Ece"].map((name) =>
      save("staff.employee", { name, primary_role: role })
    ),
    items: [
      ...[33_333, 40_000_00].map((sale_price, index) => ({
        kind: "service",
        item: save("catalog.service", {
          name: `Hizmet ${String(index)}`,
          service_group: group,
          sale_price: sale_price * 100,
          steps: [{ name: "Adım", kind: "apply", minutes: 30 }],
        }),
      })),
      {
        kind: "product",
        item: save("catalog.product", {
          name: "Ürün",
          sale_price: 1_999_900,
          vat_rate: 1_000,
        }),
      },
    ],
    receipts: [],
    cancelReason: first("cancel-reason"),
    closed: new Map(),
    stood: new Map(),
    counted: { card: 0 },
    sold: new Map(),
    refused: [],
  };
};

const pick = <T>(rows: readonly T[], draw: number): T | undefined =>
  rows[Math.floor(draw * rows.length)];

/** What succeeded at least once: a world that only refuses proves nothing. */
const done = new Set<string>();

/** Asks for an operation; a refusal is an answer, a fault breaks the world. */
const ask = (world: World, channel: string, input: unknown): unknown => {
  const { host } = world;
  const before = shortOf(world);
  const answer = host.answer<{ ok: boolean; code?: string }>(channel, input);
  if (answer.ok) done.add(channel);
  // No world says yes to a question: only a wrong record taken back, which moved no money, may
  // leave the till below nothing.
  if (channel !== "billing.collect.reverse" && shortOf(world) < before)
    throw new Error(`${channel} left the till short without asking`);
  return answer.ok ? "ok" : answer.code;
};
/** How far below nothing the till is; 0 while it is not. */
const shortOf = ({ engine }: World): number =>
  (
    engine.data.db
      .prepare(
        `SELECT COALESCE(SUM(MIN(b.balance, 0)), 0) AS short FROM treasury_balance b
          JOIN treasury_account a ON a.id = b.account_id WHERE a.kind = 'cash'`
      )
      .get() as { short: number }
  ).short;
const detailOf = ({ host }: World, receipt: string): Detail =>
  host.call<Detail>("billing.receipt.detail", { receipt });
const all = <Row>({ engine }: World, sql: string, ...params: string[]): Row[] =>
  engine.data.db.prepare(sql).all(...params) as Row[];

type Till = {
  summary: { session: { id: string }; expected: number };
  comparisons: { label: string; expected: number }[];
};
const readTill = ({ host }: World): Till =>
  host.call<{ tills: Till[] }>("treasury.session.read").tills[0] as Till;
const cardOf = (rows: Till["comparisons"]): number =>
  rows.reduce((sum, row) => sum + row.expected, 0);

const STEPS: Readonly<
  Record<string, (world: World, draws: readonly number[]) => unknown>
> = {
  open: (world, [who = 0]) => {
    const client = who < 0.8 ? pick(world.clients, who / 0.8) : undefined;
    const { id } = world.host.call<{ id: string }>("billing.receipt:save", {
      ...(client === undefined ? { walk_in_name: "Kapıdan" } : { client }),
    });
    world.receipts.push(id);
    return id;
  },
  line: (world, [which = 0, what = 0, many = 0, staff = 0]) => {
    const receipt = pick(world.receipts, which);
    return (
      receipt &&
      ask(world, "billing.receipt.addLine", {
        receipt,
        ...pick(world.items, what),
        quantity: 10_000 * (1 + Math.floor(many * 3)),
        performer: pick(world.staff, staff),
      })
    );
  },
  discount: (world, [which = 0, share = 0, how = 0]) => {
    const receipt = pick(world.receipts, which);
    return (
      receipt &&
      ask(world, "billing.receipt.discount", {
        receipt,
        discount:
          how < 0.5
            ? { amount: 1 + Math.floor(share * 5_000) }
            : { rate: 1 + Math.floor(share * 5_000) },
      })
    );
  },
  pay: (world, [which = 0, share = 0, how = 0, tip = 0, held = 0]) => {
    const receipt = pick(world.receipts, which);
    if (receipt === undefined) return "none";
    const { totals, receipt: row } = detailOf(world, receipt);
    const paid = Math.floor(
      totals.payable * (row.client === null || share > 0.6 ? 1 : share)
    );
    const half = Math.floor(paid / 2);
    const deposits = all<{ id: string }>(
      world,
      "SELECT id FROM salon_deposit WHERE status = 'held' AND client_id = ?",
      row.client ?? ""
    );
    return ask(world, "billing.receipt.pay", {
      receipt,
      payments: [
        { method: pick(METHODS, how), amount: paid - half },
        { method: "cash", amount: half },
      ].filter((line) => line.amount > 0),
      deposits: held > 0.5 ? deposits.map((deposit) => deposit.id) : [],
      tips:
        tip > 0.6
          ? [
              {
                staff: held > 0.5 ? null : pick(world.staff, how),
                amount: 500,
                method: "cash",
              },
            ]
          : [],
      discountReason: "Deneme",
    });
  },
  /** A whole sale at once: most worlds need finished ones for what comes after them. */
  sale: (world, [who = 0, what = 0, many = 0, share = 0, how = 0]) => {
    const client = who < 0.7 ? pick(world.clients, who / 0.7) : undefined;
    const { id: receipt } = world.host.call<{ id: string }>(
      "billing.receipt:save",
      client === undefined ? { walk_in_name: "Kapıdan" } : { client }
    );
    world.receipts.push(receipt);
    ask(world, "billing.receipt.addLine", {
      receipt,
      ...pick(world.items, what),
      quantity: 10_000 * (1 + Math.floor(many * 3)),
    });
    const { payable } = detailOf(world, receipt).totals;
    const amount =
      client === undefined || share > 0.6
        ? payable
        : Math.floor(payable * share);
    return ask(world, "billing.receipt.pay", {
      receipt,
      payments: amount === 0 ? [] : [{ method: pick(METHODS, how), amount }],
    });
  },
  refund: (world, [which = 0, many = 0, how = 0]) => {
    const sold = pick(
      all<{ id: string; receipt: string }>(
        world,
        `SELECT l.id AS id, l.receipt_id AS receipt FROM salon_receipt_line l
         JOIN salon_receipt r ON r.id = l.receipt_id AND r.kind = 'sale' AND r.status = 'closed'
         WHERE l.deleted_at IS NULL ORDER BY l.id`
      ),
      which
    );
    if (sold === undefined) return "none";
    const { left } = detailOf(world, sold.receipt).lines.find(
      ({ id }) => id === sold.id
    ) as { left: number };
    return ask(world, "billing.refund", {
      receipt: sold.receipt,
      lines: [
        {
          line: sold.id,
          quantity: Math.min(left, 10_000 * (1 + Math.floor(many * 3))) || 1,
        },
      ],
      ...(how > 0.7
        ? { keep: true }
        : how > 0.4
          ? {}
          : { method: pick(METHODS, how) }),
      reason: "Deneme",
    });
  },
  collect: (world, [who = 0, amount = 0, how = 0]) =>
    ask(world, "billing.collect", {
      client: pick(world.clients, who),
      amount: 1 + Math.floor(amount * 50_000),
      method: pick(METHODS, how),
    }),
  deposit: (world, [who = 0, amount = 0]) =>
    ask(world, "billing.deposit.take", {
      client: pick(world.clients, who),
      amount: 1 + Math.floor(amount * 30_000),
      method: "cash",
    }),
  forfeit: (world, [which = 0]) =>
    ask(world, "billing.deposit.forfeit", {
      deposit:
        pick(
          all<{ id: string }>(
            world,
            "SELECT id FROM salon_deposit ORDER BY id"
          ),
          which
        )?.id ?? "x",
      reason: "Gelmedi",
    }),
  reverse: (world, [which = 0]) => {
    const movement = pick(
      all<{ id: string }>(
        world,
        "SELECT id FROM treasury_movement ORDER BY id"
      ),
      which
    );
    return (
      movement &&
      ask(world, "billing.collect.reverse", {
        movement: movement.id,
        reason: "Yanlış",
      })
    );
  },
  invoice: (world, [which = 0]) => {
    const receipt = pick(world.receipts, which);
    const answer = world.host.answer<{
      ok: boolean;
      code?: string;
      value?: { id: string; version: number };
    }>("billing.invoice.draft", { receipt: receipt ?? "x" });
    return answer.value === undefined
      ? answer.code
      : ask(world, "billing.invoice.issue", {
          invoice: answer.value.id,
          version: answer.value.version,
        });
  },
  tips: (world) =>
    ask(world, "billing.tips.distribute", {
      day: new Date(world.clock.now).toISOString().slice(0, 10),
      rule: "equal",
      staff: world.staff,
    }),
  merge: (world, [keep = 0, going = 0]) => {
    if (world.clients.length < 3) return "few";
    const [kept, merged] = [
      pick(world.clients, keep),
      pick(world.clients, going),
    ];
    const { version } = world.host.call<{ version: number }>(
      "party.client:get",
      merged
    );
    const answer = ask(world, "party.duplicates.merge", {
      keep: kept,
      merge: merged,
      version,
    });
    if (answer === "ok")
      world.clients.splice(world.clients.indexOf(merged as string), 1);
    return answer;
  },
  close: (world) => {
    const { comparisons, summary } = readTill(world);
    const { session, expected } = summary;
    const answer = ask(world, "treasury.session.close", {
      counts: [
        {
          sessionId: session.id,
          // Of a till below nothing the drawer is counted empty.
          counted: Math.max(0, expected),
          note: expected < 0 ? "Yanlış tahsilat" : null,
          comparisons: comparisons.map((row) => ({
            ...row,
            reported: row.expected,
          })),
        },
      ],
    });
    if (answer === "ok") {
      world.counted.card += cardOf(comparisons);
      world.closed.set(session.id, sessionTotal(world, session.id));
      world.clock.now += DAY_MS;
    } else if (answer !== "BLOCKED")
      world.refused.push(`${session.id}: ${String(answer)}`);
    return answer;
  },
  day: (world) => {
    world.clock.now += DAY_MS;
  },
};

/** A step of the packages, the calendar or the prim: what a till's day does not reach alone. */
const today = ({ clock }: World): string =>
  new Date(clock.now).toISOString().slice(0, 10);
const packageOf = (world: World, draw: number): string =>
  pick(
    all<{ id: string }>(world, "SELECT id FROM salon_package ORDER BY id"),
    draw
  )?.id ?? "x";
Object.assign(STEPS, {
  sell: (world, [who = 0, many = 0, plan = 0]) => {
    const answer = world.host.answer<{
      ok: boolean;
      code?: string;
      value?: { receipt: string };
    }>("packages.sell", {
      client: pick(world.clients, who),
      name: "Paket",
      lines: world.items
        .filter(({ kind }) => kind === "service")
        .map(({ item }) => ({
          service: item,
          sessions: 1 + Math.floor(many * 5),
        })),
      amount: 100_001 + Math.floor(plan * 100_000),
      ...(plan < 0.5
        ? {}
        : {
            cashPrice: 100_000,
            plan: {
              downPayment: 10_000,
              count: 3,
              firstDue: new Date(world.clock.now + 30 * DAY_MS)
                .toISOString()
                .slice(0, 10),
            },
          }),
    });
    if (answer.value === undefined) return answer.code;
    done.add("packages.sell");
    world.receipts.push(answer.value.receipt);
    return "ok";
  },
  session: (world, [which = 0, staff = 0]) => {
    const line = pick(
      all<{ id: string }>(
        world,
        "SELECT id FROM salon_package_line ORDER BY id"
      ),
      which
    );
    const answer = world.host.answer<{
      ok: boolean;
      code?: string;
      value?: { id: string };
    }>("billing.receipt.useSession", {
      packageLine: line?.id ?? "x",
      performer: pick(world.staff, staff),
    });
    if (answer.value === undefined) return answer.code;
    done.add("billing.receipt.useSession");
    if (!world.receipts.includes(answer.value.id))
      world.receipts.push(answer.value.id);
    return "ok";
  },
  freeze: (world, [which = 0, days = 0]) =>
    ask(world, "packages.freeze", {
      package: packageOf(world, which),
      from: today(world),
      until: new Date(world.clock.now + Math.floor(days * 30) * DAY_MS)
        .toISOString()
        .slice(0, 10),
      reason: "Deneme",
    }),
  unfreeze: (world, [which = 0]) =>
    ask(world, "packages.unfreeze", { package: packageOf(world, which) }),
  giveBack: (world, [which = 0, how = 0]) =>
    ask(world, "packages.refund", {
      package: packageOf(world, which),
      ...(how > 0.6 ? { keep: true } : how > 0.3 ? {} : { method: "cash" }),
    }),
  undoSession: (world, [which = 0]) =>
    ask(world, "packages.session.undo", {
      use:
        pick(
          all<{ id: string }>(
            world,
            "SELECT id FROM salon_session_use WHERE reversed_by IS NULL ORDER BY id"
          ),
          which
        )?.id ?? "x",
    }),
  book: (world, [who = 0, what = 0, staff = 0, hour = 0]) =>
    ask(world, "calendar.appointment.book", {
      client: pick(world.clients, who),
      items: [
        {
          service: pick(
            world.items.filter(({ kind }) => kind === "service"),
            what
          )?.item,
          staff: pick(world.staff, staff),
        },
      ],
      startsAt: `${today(world)}T${String(9 + Math.floor(hour * 8)).padStart(2, "0")}:${hour * 8 - Math.floor(hour * 8) < 0.5 ? "00" : "15"}`,
    }),
  visit: (world, [which = 0, what = 0]) => {
    const transition = pick(
      ["arrive", "start", "complete", "complete", "cancel", "no_show"],
      what
    );
    return ask(world, "calendar.appointment.transition", {
      appointment:
        pick(
          all<{ id: string }>(
            world,
            "SELECT id FROM salon_appointment ORDER BY id"
          ),
          which
        )?.id ?? "x",
      transition,
      ...(transition === "cancel" ? { reason: world.cancelReason } : {}),
    });
  },
  count: (world, [many = 0]) =>
    ask(world, "stock.count", {
      lines: world.items
        .filter(({ kind }) => kind === "product")
        .map(({ item }) => ({
          product: item,
          counted: Math.floor(many * 20) * 10_000,
        })),
    }),
  prim: (world) =>
    ask(world, "commission.period.compute", {
      startsOn: `${today(world).slice(0, 7)}-01`,
      endsOn: `${today(world).slice(0, 7)}-28`,
    }),
} satisfies typeof STEPS);

const sessionTotal = (world: World, id: string): string =>
  JSON.stringify(
    all(
      world,
      "SELECT COUNT(*) AS n, COALESCE(SUM(amount), 0) AS total FROM treasury_movement WHERE session_id = ?",
      id
    )
  );

type Rows = readonly Record<string, unknown>[];
const reportOf = ({ host }: World, id: string, request: object): Rows =>
  host
    .call<{ rows: { values: Rows[number] }[] }>("dashboard.report.page", {
      id,
      request: { ...request, limit: 500 },
    })
    .rows.map(({ values }) => values);

/** What the clients owed at the end of a day, by the ledger. */
const owedOn = (world: World, day: string): number =>
  (
    all<{ owed: number }>(
      world,
      `SELECT COALESCE(SUM(CASE o.side WHEN 'debit' THEN o.open_amount ELSE -o.open_amount END), 0) AS owed
       FROM ${openItemsOnSql(`'${day}'`)} o`
    )[0] as { owed: number }
  ).owed;

const amountOf = (world: World, id: string, day: string): number =>
  reportOf(world, id, { filters: { period: { from: day, to: day } } }).reduce(
    (total, row) => total + (row["amount"] as number),
    0
  );

/** The days whose tips are not what the till's own reports would count of them. */
const wrongTips = (world: World): string[] =>
  all<{ day: string; amount: number }>(
    world,
    `SELECT m.date AS day, SUM(CASE WHEN ${countedMovementSql("m")} THEN m.amount ELSE 0 END) AS amount
     FROM treasury_movement m LEFT JOIN treasury_movement o ON o.id = ${takesBackSql("m")}
     WHERE COALESCE(o.kind, m.kind) = 'tip' GROUP BY m.date`
  )
    .filter(({ day, amount }) => amountOf(world, "tips", day) !== amount)
    .map(({ day }) => `tips of ${day}`);

/** What the reports and the ledgers say of a day. */
const dayOf = (world: World, day: string): string =>
  JSON.stringify({
    cash: amountOf(world, "cash-day", day),
    tips: amountOf(world, "tips", day),
    staffTips: all(
      world,
      `SELECT staff_id, SUM(amount) AS amount FROM employee_ledger_entry
       WHERE kind = 'tip' AND date = ? AND deleted_at IS NULL GROUP BY staff_id ORDER BY staff_id`,
      day
    ),
    materials: amountOf(world, "materials", day),
    // The debts less the money no debt has taken: what a merge nets is the same sum.
    owed: owedOn(world, day),
  });

const INVARIANTS: readonly Invariant<World>[] = [
  {
    // 3: total = payments + deposits set off + credit + money kept on account; a tip is in none of them.
    name: "a receipt's total is what paid it",
    check: (world) =>
      all<{ id: string; gap: number }>(
        world,
        `SELECT r.id AS id, d.payable_amount - r.credit_amount
           - COALESCE((SELECT SUM(ABS(m.amount)) FROM treasury_movement m
               WHERE m.source_type = 'salon.receipt' AND m.source_id = r.id
                 AND m.kind IN ('collection', 'refund') AND m.kind = CASE r.kind WHEN 'sale' THEN 'collection' ELSE 'refund' END
                 AND m.reversal_of IS NULL AND m.reversed_by IS NULL AND NOT EXISTS (SELECT 1 FROM treasury_movement b
                   WHERE b.document_ref_id = m.id AND b.kind IN ('refund', 'adjustment'))), 0)
           - COALESCE((SELECT SUM(p.amount) FROM party_movement p JOIN salon_deposit s ON s.id = p.source_id
               WHERE p.source_type = 'salon.deposit' AND s.receipt_id = r.id), 0)
           -- What a refund left on the client's account instead of handing it over.
           - COALESCE((SELECT SUM(p.amount) FROM party_movement p WHERE r.kind = 'refund'
               AND p.source_type = 'salon.receipt' AND p.source_id = r.id AND p.side = 'credit'), 0) AS gap
         FROM salon_receipt r JOIN commercialdocument_document d ON d.id = r.document_id
         WHERE r.status = 'closed'`
      )
        .filter((row) => row.gap !== 0)
        .map((row) => `${row.id}: ${String(row.gap)}`),
  },
  {
    // 5: the ledger, the open items and the balance the screens show are one.
    name: "the accounts add up",
    check: (world) =>
      world.clients.flatMap((client) => {
        const state = world.host.call<{
          balance: number;
          debts: { open: number }[];
        }>("party.account.state", { client });
        const { closing, rows } = world.host.call<{
          closing: number;
          rows: { balance: number }[];
        }>("party.account.statement", { client });
        const last = rows.at(-1)?.balance ?? 0;
        const open = state.debts.reduce((sum, debt) => sum + debt.open, 0);
        return [
          ...(closing === state.balance
            ? []
            : [
                `${client}: statement ${String(closing)} balance ${String(state.balance)}`,
              ]),
          // Told receipt by receipt, it still ends where the ledger does.
          ...(last === closing
            ? []
            : [
                `${client}: rows end at ${String(last)}, not ${String(closing)}`,
              ]),
          ...(open >= state.balance
            ? []
            : [
                `${client}: open ${String(open)} below ${String(state.balance)}`,
              ]),
        ];
      }),
  },
  {
    // 7: a closed sale's credit is one debt, a refund's kept money one credit; an invoice posts nothing.
    name: "a receipt owes once",
    check: (world) => [
      ...all<{ id: string }>(
        world,
        `SELECT p.source_id AS id FROM party_movement p JOIN salon_receipt r ON r.id = p.source_id
         WHERE p.source_type = 'salon.receipt' GROUP BY p.source_id, r.kind
         HAVING SUM(CASE p.side WHEN 'debit' THEN 1 ELSE -1 END) NOT IN (0, CASE r.kind WHEN 'sale' THEN 1 ELSE -1 END)`
      ).map((row) => row.id),
      ...all<{ id: string }>(
        world,
        "SELECT id FROM party_movement WHERE source_type LIKE 'commercialdocument%'"
      ).map((row) => row.id),
    ],
  },
  {
    // 1: what is left of a package is what was sold less what was used, and never below nothing.
    name: "a package's sessions add up",
    check: (world) =>
      all<{ id: string }>(
        world,
        `SELECT p.id AS id FROM salon_package p JOIN salon_package_state s ON s.package_id = p.id
         WHERE p.status = 'active' AND (s.sessions_left < 0 OR s.sessions_left <> s.sessions_total - s.sessions_used
           OR s.sessions_total <> (SELECT SUM(l.sessions) FROM salon_package_line l WHERE l.package_id = p.id)
           OR s.sessions_used <> (SELECT COUNT(*) FROM salon_session_use u JOIN salon_package_line l ON l.id = u.package_line_id
             WHERE l.package_id = p.id AND u.reversed_by IS NULL
               AND NOT EXISTS (SELECT 1 FROM salon_session_use r WHERE r.reversed_by = u.id)))`
      ).map((row) => row.id),
  },
  {
    // 2: nobody is in two places in the same minute.
    name: "a person is held once",
    check: (world) =>
      all<{ id: string }>(
        world,
        `SELECT a.id AS id FROM salon_appointment_step a
         JOIN salon_appointment_step b ON b.staff_id = a.staff_id AND b.id > a.id
           AND b.starts_local < a.ends_local AND a.starts_local < b.ends_local
         JOIN salon_appointment x ON x.id = a.appointment_id AND x.status NOT IN ('cancelled', 'postponed', 'no_show')
         JOIN salon_appointment y ON y.id = b.appointment_id AND y.status NOT IN ('cancelled', 'postponed', 'no_show')
         WHERE a.deleted_at IS NULL AND b.deleted_at IS NULL AND x.id <> y.id
           AND x.deleted_at IS NULL AND y.deleted_at IS NULL
           AND x.override_reason IS NULL AND y.override_reason IS NULL`
      ).map((row) => row.id),
  },
  {
    // 4: the shares of a line are its whole.
    name: "a line's prim is shared out whole",
    check: (world) =>
      all<{ id: string; share: number }>(
        world,
        `SELECT receipt_line_id AS id, SUM(share_pct) AS share FROM salon_commission_split
         GROUP BY receipt_line_id HAVING SUM(share_pct) NOT IN (0, 10000)`
      ).map((row) => `${row.id}: ${String(row.share)}`),
  },
  {
    // The shelf is what came in less what went out.
    name: "the stock is its movements",
    check: (world) =>
      all<{ id: string }>(
        world,
        `SELECT m.variant_id AS id FROM stock_movement m GROUP BY m.variant_id
         HAVING SUM(m.direction * m.quantity) <>
           COALESCE((SELECT SUM(b.quantity) FROM stock_balance b WHERE b.variant_id = m.variant_id), 0)`
      ).map((row) => row.id),
  },
  {
    name: "the day end takes the count the program itself expects",
    check: (world) => world.refused,
  },
  {
    // Whatever day the till is counted on, once and only once.
    name: "every card payment is in one day end",
    check: (world) => {
      const [{ taken } = { taken: 0 }] = all<{ taken: number }>(
        world,
        `SELECT COALESCE(SUM(m.amount), 0) AS taken FROM treasury_movement m
         JOIN treasury_account a ON a.id = m.account_id WHERE a.kind = 'pos'`
      );
      const seen = world.counted.card + cardOf(readTill(world).comparisons);
      return seen === taken ? [] : [`${String(seen)} of ${String(taken)}`];
    },
  },
  {
    // That no step leaves the till short unasked is seen at every step (`ask`).
    name: "an account holds the sum of its movements",
    check: (world) =>
      all<{ id: string; balance: number }>(
        world,
        `SELECT b.account_id AS id, b.balance AS balance FROM treasury_balance b
         WHERE b.balance <> COALESCE((SELECT SUM(m.amount) FROM treasury_movement m WHERE m.account_id = b.account_id), 0)`
      ).map((row) => `${row.id}: ${String(row.balance)}`),
  },
  {
    name: "no more comes back than was sold, in goods and in money",
    check: (world) =>
      all<{ id: string }>(
        world,
        `SELECT s.id AS id FROM salon_receipt_line r
         JOIN commercialdocument_line b ON b.id = r.document_line_id
         JOIN salon_receipt x ON x.id = r.receipt_id AND x.kind = 'refund'
         JOIN commercialdocument_line s ON s.id = b.source_line_id
         GROUP BY s.id HAVING SUM(b.quantity) > s.quantity OR SUM(b.payable_amount) > s.payable_amount
           OR (SUM(b.quantity) = s.quantity AND SUM(b.payable_amount) <> s.payable_amount)`
      ).map((row) => row.id),
  },
  {
    name: "a sale's debt is its credit less what its refunds took off",
    check: (world) =>
      all<{ id: string }>(
        world,
        `SELECT r.id AS id FROM salon_receipt r WHERE r.kind = 'sale' AND r.status = 'closed' AND r.client_id IS NOT NULL
           AND r.credit_amount - COALESCE((SELECT SUM(b.credit_amount) FROM salon_receipt b WHERE b.refund_of_id = r.id), 0)
             <> COALESCE((SELECT SUM(CASE p.side WHEN 'debit' THEN p.amount ELSE -p.amount END) FROM party_movement p
               WHERE p.source_type = 'salon.receipt' AND p.source_id = r.id), 0)`
      ).map((row) => row.id),
  },
  {
    name: "a finished receipt never changes",
    check: (world) =>
      all<{ id: string }>(
        world,
        `SELECT l.id AS id, l.quantity AS quantity, l.unit_price AS price, l.payable_amount AS total
         FROM commercialdocument_line l JOIN salon_receipt r ON r.document_id = l.document_id
         WHERE r.status = 'closed' AND l.deleted_at IS NULL`
      ).flatMap((row) => {
        const text = JSON.stringify(row);
        const first = world.sold.get(row.id) ?? text;
        world.sold.set(row.id, first);
        return first === text ? [] : [row.id];
      }),
  },
  {
    // The report of a past day is the report of a file whose later rows were never written.
    name: "a past day's reports stay as they stood",
    check: (world) => {
      const now = today(world);
      const days = [...world.stood.keys()];
      const isNewDay = !world.stood.has(now);
      world.stood.set(now, dayOf(world, now));
      // What a day wrote is looked for in the days before it once it is over.
      return isNewDay
        ? [
            ...wrongTips(world),
            ...days.filter((day) => dayOf(world, day) !== world.stood.get(day)),
          ]
        : [];
    },
  },
  {
    // 6: a day that was closed keeps its cash.
    name: "a closed day does not change",
    check: (world) =>
      [...world.closed].flatMap(([id, total]) =>
        sessionTotal(world, id) === total ? [] : [id]
      ),
  },
];

const run = (steps: readonly WorldStep[], log?: (line: string) => void) =>
  runWorld<World>({
    steps,
    setup,
    exec: (world, step) =>
      (STEPS[step.op] as (typeof STEPS)[string])(world, step.draws),
    invariants: INVARIANTS,
    teardown: ({ host }) => {
      host.close();
    },
    ...(log === undefined ? {} : { log }),
  });

/** Two hundred worlds, in eight parts so that none of them holds the run for long. */
const SEEDS = Array.from(
  { length: Number(process.env["WORLDS"] ?? 200) },
  (_, index) => index + 1
);
const PARTS = [0, 1, 2, 3, 4, 5, 6, 7];

// S17: the receipts, the tills, the accounts, the packages, the calendar, the prim and the stock.
describe("S17: random worlds keep section 3.4's promises", () => {
  it.each(PARTS)(
    "keeps every invariant, part %i",
    (part) => {
      expect(
        checkWorlds({
          seeds: SEEDS.filter((seed) => seed % PARTS.length === part),
          length: 40,
          ops: [
            "line",
            "line",
            "pay",
            "pay",
            "sale",
            "sale",
            "refund",
            ...Object.keys(STEPS),
          ],
          run,
        })
      ).toEqual([]);
    },
    300_000
  );

  // A shorter run asked for by hand meets fewer of the writes.
  it.skipIf(process.env["WORLDS"] !== undefined)(
    "does every write in some world",
    () => {
      expect([...done].sort()).toEqual([
        "billing.collect",
        "billing.collect.reverse",
        "billing.deposit.forfeit",
        "billing.deposit.take",
        "billing.invoice.issue",
        "billing.receipt.addLine",
        "billing.receipt.discount",
        "billing.receipt.pay",
        "billing.receipt.useSession",
        "billing.refund",
        "billing.tips.distribute",
        "calendar.appointment.book",
        "calendar.appointment.transition",
        "commission.period.compute",
        "packages.freeze",
        "packages.refund",
        "packages.sell",
        "packages.session.undo",
        "packages.unfreeze",
        "party.duplicates.merge",
        "stock.count",
        "treasury.session.close",
      ]);
    }
  );
});
