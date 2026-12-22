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
  /** The accounts' days that were closed, as they were then (invariant 6). */
  readonly closed: Map<string, string>;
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
          vat_rate: 2_000,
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
    closed: new Map(),
  };
};

const pick = <T>(rows: readonly T[], draw: number): T | undefined =>
  rows[Math.floor(draw * rows.length)];

/** What succeeded at least once: a world that only refuses proves nothing. */
const done = new Set<string>();

/** Asks for an operation; a refusal is an answer, a fault breaks the world. */
const ask = ({ host }: World, channel: string, input: unknown): unknown => {
  const answer = host.answer<{ ok: boolean; code?: string }>(channel, input);
  if (answer.ok) done.add(channel);
  return answer.ok ? "ok" : answer.code;
};
const detailOf = ({ host }: World, receipt: string): Detail =>
  host.call<Detail>("billing.receipt.detail", { receipt });
const all = <Row>({ engine }: World, sql: string, ...params: string[]): Row[] =>
  engine.data.db.prepare(sql).all(...params) as Row[];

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
  discount: (world, [which = 0, share = 0]) => {
    const receipt = pick(world.receipts, which);
    return (
      receipt &&
      ask(world, "billing.receipt.discount", {
        receipt,
        amount: Math.floor(share * 5_000),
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
  refund: (world, [which = 0, line = 0, many = 0]) => {
    const receipt = pick(world.receipts, which);
    if (receipt === undefined) return "none";
    const sold = pick(detailOf(world, receipt).lines, line);
    return ask(world, "billing.refund", {
      receipt,
      lines: [
        {
          line: sold?.id ?? "x",
          quantity: 10_000 * (1 + Math.floor(many * 2)),
        },
      ],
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
    const { tills } = world.host.call<{
      tills: { summary: { session: { id: string }; expected: number } }[];
    }>("treasury.session.read");
    const { session, expected } = (tills[0] as (typeof tills)[number]).summary;
    const answer = ask(world, "treasury.session.close", {
      counts: [{ sessionId: session.id, counted: expected }],
    });
    if (answer === "ok") {
      world.closed.set(session.id, sessionTotal(world, session.id));
      world.clock.now += DAY_MS;
    }
    return answer;
  },
  day: (world) => {
    world.clock.now += DAY_MS;
  },
};

const sessionTotal = (world: World, id: string): string =>
  JSON.stringify(
    all(
      world,
      "SELECT COUNT(*) AS n, COALESCE(SUM(amount), 0) AS total FROM treasury_movement WHERE session_id = ?",
      id
    )
  );

const INVARIANTS: readonly Invariant<World>[] = [
  {
    // 3: total = payments + deposits set off + credit; a tip is in none of them.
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
               WHERE p.source_type = 'salon.deposit' AND s.receipt_id = r.id), 0) AS gap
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
        const { closing } = world.host.call<{ closing: number }>(
          "party.account.statement",
          { client }
        );
        const open = state.debts.reduce((sum, debt) => sum + debt.open, 0);
        return [
          ...(closing === state.balance
            ? []
            : [
                `${client}: statement ${String(closing)} balance ${String(state.balance)}`,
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
    // 7: a closed sale's credit is one debt; an invoice posts nothing.
    name: "a receipt owes once",
    check: (world) => [
      ...all<{ id: string }>(
        world,
        `SELECT source_id AS id FROM party_movement WHERE source_type = 'salon.receipt'
         GROUP BY source_id HAVING SUM(CASE side WHEN 'debit' THEN 1 ELSE -1 END) NOT IN (0, 1)`
      ).map((row) => row.id),
      ...all<{ id: string }>(
        world,
        "SELECT id FROM party_movement WHERE source_type LIKE 'commercialdocument%'"
      ).map((row) => row.id),
    ],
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

// S17 over what this version has: the receipts, the tills, the accounts and the merges.
describe("S17: random worlds keep section 3.4's promises", () => {
  it("keeps every invariant over 200 seeds", () => {
    expect(
      checkWorlds({
        seeds: Array.from({ length: 200 }, (_, index) => index + 1),
        length: 40,
        ops: ["line", "line", "pay", "pay", ...Object.keys(STEPS)],
        run,
      })
    ).toEqual([]);
    expect([...done].sort()).toEqual([
      "billing.collect",
      "billing.collect.reverse",
      "billing.deposit.forfeit",
      "billing.deposit.take",
      "billing.invoice.issue",
      "billing.receipt.addLine",
      "billing.receipt.discount",
      "billing.receipt.pay",
      "billing.refund",
      "billing.tips.distribute",
      "party.duplicates.merge",
      "treasury.session.close",
    ]);
  }, 600_000);
});
