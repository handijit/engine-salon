import { createTestWorld } from "@handijitcom/engine-salon/testing";
import type {
  TestWorld,
  TestWorldOptions,
} from "@handijitcom/engine-salon/testing";
import type { SalonWorld } from "@handijitcom/engine-salon/sqlite";
import { onTestFinished } from "vitest";

type Row = Readonly<Record<string, unknown>> & {
  readonly id: string;
  readonly version: number;
};
type Values = Readonly<Record<string, unknown>>;

const DAY = "2026-12-22";
const DAY_MS = 86_400_000;

/** A till's amount in kuruş. */
const tl = (lira: number): number => Math.round(lira * 100);
/** A unit price, in ten-thousandths. */
const price = (lira: number): number => Math.round(lira * 10_000);

/** What names a row's version to a write. */
const versionOf = ({ id, version }: Row) => ({ id, version });

/** A salon to test: the engine over a file, a clock to move and short ways to its records. */
const openSalon = (options: TestWorldOptions = {}) => {
  const clock = { now: Date.parse(`${DAY}T09:00:00Z`) };
  let engine: SalonWorld | undefined;
  const world: TestWorld = createTestWorld({
    now: () => clock.now,
    ...options,
    sector: {
      ...options.sector,
      operations: (opened) => {
        engine = opened;
        return options.sector?.operations?.(opened) ?? {};
      },
    },
  });
  onTestFinished(world.close);
  const { call } = world;

  const add = (channel: string, values: Values): Row =>
    call<Row>(`${channel}:save`, { ...values });
  const change = (channel: string, row: Row, values: Values): Row =>
    call<Row>(`${channel}:save`, {
      id: row.id,
      version: row.version,
      ...values,
    });
  const get = (channel: string, id: string): Row =>
    call<Row>(`${channel}:get`, id);
  const list = (channel: string, query: Values = {}) =>
    call<{ rows: Row[]; total: number }>(`${channel}:list`, query);
  /** An entry of a value list by its label. */
  const item = (listName: string, label: string): string => {
    const row = list(`core.${listName}`, { limit: 200 }).rows.find(
      (each) => each["label"] === label
    );
    if (row === undefined) throw new Error(`${listName}: no "${label}"`);
    return row.id;
  };
  const firstItem = (listName: string): string =>
    (list(`core.${listName}`).rows[0] as Row).id;

  const client = (name: string, more: Values = {}): Row =>
    add("party.client", {
      name,
      phone: `0532 ${String(1000000 + Math.floor(clock.now % 1) + ++phones).replace(/^(\d{3})(\d{2})(\d{2})$/, "$1 $2 $3")}`,
      ...more,
    });
  let phones = 0;
  const service = (name: string, lira: number, more: Values = {}): Row =>
    add("catalog.service", {
      name,
      service_group: firstItem("service-group"),
      sale_price: price(lira),
      steps: [{ name, kind: "apply", minutes: 30 }],
      ...more,
    });
  const product = (name: string, lira: number, more: Values = {}): Row =>
    add("catalog.product", {
      name,
      sale_price: price(lira),
      stock_kind: "retail",
      ...more,
    });
  const employee = (name: string, more: Values = {}): Row =>
    add("staff.employee", {
      name,
      primary_role: firstItem("staff-role"),
      ...more,
    });

  /** An open receipt with these lines, for a client or a name. */
  const receipt = (
    who: Row | string,
    ...lines: readonly (readonly [Row, Values?])[]
  ): string => {
    const { id } = add(
      "billing.receipt",
      typeof who === "string" ? { walk_in_name: who } : { client: who.id }
    );
    for (const [card, more] of lines)
      call("billing.receipt.addLine", {
        receipt: id,
        kind: "stock_kind" in card ? "product" : "service",
        item: card.id,
        ...more,
      });
    return id;
  };
  const pay = (id: string, cash: number, more: Values = {}): Row =>
    call<Row>("billing.receipt.pay", {
      receipt: id,
      payments: cash === 0 ? [] : [{ method: "cash", amount: tl(cash) }],
      ...more,
    });
  const detail = (id: string) =>
    call<{
      receipt: Row;
      lines: (Row & { left: number; total: number })[];
      totals: Record<string, number>;
      payments: Row[];
      tips: Row[];
      deposits: Row[];
      heldDeposits: Row[];
      refunds: Row[];
      refundOf: Row | null;
      invoice: { id: string; number: string | null; isDraft: boolean } | null;
      dueOn: string | null;
      reason: string | null;
    }>("billing.receipt.detail", { receipt: id });
  const account = (who: Row) =>
    call<{
      balance: number;
      overdueAmount: number;
      dueDate: string | null;
      debts: Row[];
    }>("party.account.state", { client: who.id });
  const statement = (who: Row) =>
    call<{ rows: Row[]; closing: number }>("party.account.statement", {
      client: who.id,
    });
  const print = (output: string, record: string, layout?: string) =>
    call<{
      html: string;
      title?: string;
      fileName?: {
        of?: string | null;
        document: string;
        detail?: string | null;
      };
    }>("outputs.render", {
      output,
      record,
      ...(layout === undefined ? {} : { layout }),
    });
  /** The text of a printout, its spaces as one. */
  const text = (html: string): string =>
    html
      .replace(/<style[\s\S]*?<\/style>/gu, "")
      .replace(/<[^>]+>/gu, " ")
      .replace(/\s+/gu, " ")
      .trim();

  return {
    ...world,
    world,
    account,
    add,
    change,
    client,
    clock,
    days: (count: number) => {
      clock.now += count * DAY_MS;
    },
    detail,
    employee,
    firstItem,
    /** The open file's services, for what only a later module does. */
    engine: () => engine as SalonWorld,
    get,
    item,
    list,
    pay,
    print,
    product,
    receipt,
    service,
    statement,
    text,
  };
};

type Salon = ReturnType<typeof openSalon>;

export type { Row, Salon, Values };
export { DAY, openSalon, price, tl, versionOf };
