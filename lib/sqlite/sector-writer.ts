import type { ValueListCode } from "@handijitcom/engine-salon";
import type { SampleCall } from "@handijitcom/engine-kit/sqlite";

/** A saved record, as the next write names it. */
type SectorRow = { readonly id: string; readonly version: number };
type Values = Readonly<Record<string, unknown>>;
/** A step of a service: its name, kind and minutes, then who does it for which share (%). */
type SectorStep = readonly [
  name: string,
  kind: "apply" | "finish" | "wait",
  minutes: number,
  role?: string,
  share?: number,
];
type ReceiptItem = readonly [SectorRow, Values?];

type Payment = readonly ["card" | "cash" | "wire_transfer", number];
type BookedItem = {
  readonly service: SectorRow;
  readonly staff?: SectorRow;
  readonly attribute?: string;
};

/** What `createSectorWriter` answers. */
type SectorWriter = {
  /** Saves a record by its channel. */
  readonly add: (channel: string, values: Values) => SectorRow;
  /** An entry of a value list by its label; written when the list has none. */
  readonly value: (list: ValueListCode, label: string, more?: Values) => string;
  /** A record's row by its name, among those the setup wrote. */
  readonly named: (channel: string, name: string) => SectorRow;
  /** A service with its steps, or one step of whole minutes. */
  readonly service: (
    name: string,
    group: string,
    lira: number,
    steps: number | readonly SectorStep[],
    more?: Values
  ) => SectorRow;
  readonly product: (name: string, lira: number, more?: Values) => SectorRow;
  /** Who works Monday to Saturday, unless `more` says otherwise. */
  readonly employee: (name: string, role: string, more?: Values) => SectorRow;
  readonly client: (name: string, phone: string, more?: Values) => SectorRow;
  /** An open receipt of a client, or of a name that is no client. */
  readonly receipt: (
    who: SectorRow | string,
    services: readonly ReceiptItem[],
    products?: readonly ReceiptItem[]
  ) => string;
  readonly pay: (
    receipt: string,
    payments: readonly Payment[],
    more?: Values
  ) => void;
  readonly book: (
    client: SectorRow,
    day: string,
    hour: string,
    items: readonly BookedItem[],
    more?: Values
  ) => string;
  readonly move: (
    appointment: string,
    ...transitions: readonly string[]
  ) => void;
  /** Writes a card by its fields' labels; a number is written in its own unit. */
  readonly card: (
    client: SectorRow,
    template: SectorRow,
    answers: Values,
    more?: Values
  ) => void;
  /** The receipt of a finished appointment, open. */
  readonly receiptOf: (appointment: string) => string;
  /** Takes all a receipt asks for by one method. */
  readonly settle: (
    receipt: string,
    method?: Payment[0],
    more?: Values
  ) => void;
  /** An appointment from the arrival to the paid receipt; `during` runs before it is finished. */
  readonly visit: (
    client: SectorRow,
    day: string,
    hour: string,
    items: readonly BookedItem[],
    more?: {
      readonly method?: Payment[0];
      readonly during?: (appointment: string) => void;
    }
  ) => string;
  /** Ends the day with the money the tills should hold. */
  readonly closeDay: () => void;
};

/** The scale quantities, a card's numbers and a form's are kept in. */
const QTY = 10_000;
/** Kuruş of a lira amount, and ten-thousandths of a lira for a unit price. */
const kurus = (lira: number): number => Math.round(lira * 100);
const unitPrice = (lira: number): number => Math.round(lira * 10_000);
/** `day` moved by whole days. */
const daysFrom = (day: string, count: number): string =>
  new Date(Date.parse(`${day}T00:00:00Z`) + count * 86_400_000)
    .toISOString()
    .slice(0, 10);

/** The last `count` days before `today` that are no Sunday, the oldest first. */
const workdaysBefore = (today: string, count: number): readonly string[] => {
  const days: string[] = [];
  for (let back = 1; days.length < count; back += 1) {
    const day = daysFrom(today, -back);
    if (new Date(`${day}T00:00:00Z`).getUTCDay() !== 0) days.unshift(day);
  }
  return days;
};

/**
 * How a sector's setup and sample write (engine document section 8): the engine's own operations
 * in liras, minutes and names, so that a sector file reads as its lists do.
 */
const createSectorWriter = (call: SampleCall): SectorWriter => {
  const add = (channel: string, values: Values): SectorRow => {
    const answer = call<SectorRow | { readonly row: SectorRow }>(
      `${channel}:save`,
      values
    );
    return "row" in answer ? answer.row : answer;
  };
  const value = (
    list: ValueListCode,
    label: string,
    more: Values = {}
  ): string => {
    const channel = `core.${list.replace("_", "-")}`;
    const { rows } = call<{ rows: { id: string; label: string }[] }>(
      `${channel}:list`,
      { limit: 200 }
    );
    return (
      rows.find((each) => each.label === label) ??
      add(channel, { label, ...more })
    ).id;
  };
  const named = (channel: string, name: string): SectorRow => {
    const { rows } = call<{ rows: (SectorRow & { name: string })[] }>(
      `${channel}:list`,
      { limit: 200 }
    );
    const row = rows.find((each) => each.name === name);
    if (row === undefined) throw new Error(`${channel}: no "${name}"`);
    return row;
  };
  const pay = (
    receipt: string,
    payments: readonly Payment[],
    more: Values = {}
  ): void => {
    call("billing.receipt.pay", {
      receipt,
      payments: payments.map(([method, lira]) => ({
        method,
        amount: kurus(lira),
      })),
      ...more,
    });
  };
  const book = (
    client: SectorRow,
    day: string,
    hour: string,
    items: readonly BookedItem[],
    more: Values = {}
  ): string =>
    call<{ readonly id: string }>("calendar.appointment.book", {
      client: client.id,
      startsAt: `${day}T${hour}`,
      items: items.map(({ service, staff, attribute }) => ({
        service: service.id,
        ...(staff === undefined ? {} : { staff: staff.id }),
        ...(attribute === undefined ? {} : { attribute }),
      })),
      override: "Örnek",
      ...more,
    }).id;
  const move = (
    appointment: string,
    ...transitions: readonly string[]
  ): void => {
    for (const transition of transitions)
      call("calendar.appointment.transition", {
        appointment,
        transition,
        override: "Örnek",
      });
  };
  const receiptOf = (appointment: string): string =>
    call<SectorRow>("billing.receipt.open", { appointment }).id;
  const settle = (
    receipt: string,
    method: Payment[0] = "card",
    more: Values = {}
  ): void => {
    const { totals } = call<{ totals: { payable: number } }>(
      "billing.receipt.detail",
      { receipt }
    );
    const amount = totals.payable / 100;
    pay(receipt, amount === 0 ? [] : [[method, amount]], more);
  };
  return {
    add,
    value,
    named,
    service: (
      name: string,
      group: string,
      lira: number,
      steps: number | readonly SectorStep[],
      more: Values = {}
    ): SectorRow =>
      add("catalog.service", {
        name,
        service_group: value("service_group", group),
        sale_price: unitPrice(lira),
        vat_rate: 2_000,
        steps: (typeof steps === "number"
          ? [["Uygulama", "apply", steps] as SectorStep]
          : steps
        ).map(([step, kind, minutes, role, share]) => ({
          name: step,
          kind,
          minutes,
          ...(role === undefined ? {} : { role: value("staff_role", role) }),
          ...(share === undefined ? {} : { commission_share: share * 100 }),
        })),
        ...more,
      }),
    product: (name: string, lira: number, more: Values = {}): SectorRow =>
      add("catalog.product", {
        name,
        sale_price: unitPrice(lira),
        vat_rate: 2_000,
        stock_kind: "retail",
        ...more,
      }),
    employee: (name: string, role: string, more: Values = {}): SectorRow =>
      add("staff.employee", {
        name,
        primary_role: value("staff_role", role),
        hours: [1, 2, 3, 4, 5, 6].map((day) => ({
          day: String(day),
          start: "09:00",
          end: "19:00",
        })),
        ...more,
      }),
    client: (name: string, phone: string, more: Values = {}): SectorRow =>
      add("party.client", { name, phone, ...more }),
    receipt: (
      who: SectorRow | string,
      services: readonly ReceiptItem[],
      products: readonly ReceiptItem[] = []
    ): string => {
      const { id } = add(
        "billing.receipt",
        typeof who === "string" ? { walk_in_name: who } : { client: who.id }
      );
      const lines = [
        ...services.map(([item, more]) => ({ kind: "service", item, more })),
        ...products.map(([item, more]) => ({ kind: "product", item, more })),
      ];
      for (const { kind, item, more } of lines)
        call("billing.receipt.addLine", {
          receipt: id,
          kind,
          item: item.id,
          ...more,
        });
      return id;
    },
    pay,
    book,
    move,
    card: (
      client: SectorRow,
      template: SectorRow,
      answers: Values,
      more: Values = {}
    ): void => {
      const { fields } = call<{
        fields: readonly {
          readonly code: string;
          readonly label: string;
          readonly options?: readonly {
            readonly code: string;
            readonly label: string;
          }[];
        }[];
      }>("cards.card.start", { client: client.id, template: template.id });
      const answerOf = (
        field: (typeof fields)[number],
        given: unknown
      ): unknown =>
        typeof given === "number"
          ? Math.round(given * QTY)
          : (field.options?.find(({ label }) => label === given)?.code ??
            given);
      call("cards.card.write", {
        client: client.id,
        template: template.id,
        appointment: null,
        answers: Object.fromEntries(
          fields
            .filter(({ label }) => Object.hasOwn(answers, label))
            .map((field) => [field.code, answerOf(field, answers[field.label])])
        ),
        materials: [],
        ...more,
      });
    },
    receiptOf,
    settle,
    visit: (client, day, hour, items, { method, during } = {}): string => {
      const appointment = book(client, day, hour, items);
      move(appointment, "arrive", "start");
      during?.(appointment);
      move(appointment, "complete");
      const receipt = receiptOf(appointment);
      settle(receipt, method);
      return receipt;
    },
    closeDay: (): void => {
      const { tills } = call<{
        tills: {
          summary: { session: { id: string }; expected: number };
        }[];
      }>("treasury.session.read");
      call("treasury.session.close", {
        counts: tills.map(({ summary }) => ({
          sessionId: summary.session.id,
          counted: summary.expected,
        })),
      });
    },
  };
};

export type { SectorRow, SectorStep, SectorWriter };
export { createSectorWriter, daysFrom, kurus, QTY, unitPrice, workdaysBefore };
