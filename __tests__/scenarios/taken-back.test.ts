// Every "Geri al" a screen offers is pressed here on real data: it is answered, and what it takes
// back is as it was. (An import's is `imports.test.ts`'s and host/tests/imports.e2e.ts's.)
import { describe, expect, it } from "vitest";

import { DAY, openSalon, price, tl } from "../support/salon";
import type { Row, Salon, Values } from "../support/salon";

const VOLATILE = new Set(["updated_at", "version", "updatedAt"]);
/** What a user reads, without the counters of its writes. */
const seen = (value: unknown): unknown =>
  JSON.parse(
    JSON.stringify(value, (key, each: unknown) =>
      VOLATILE.has(key) ? undefined : each
    )
  );

const shop = () => {
  const salon = openSalon();
  const usta = salon.employee("Ali");
  const veli = salon.client("Veli Can", { opening_balance: tl(50) });
  const cut = salon.service("Saç kesimi", 400);
  const wax = salon.product("Wax", 100);
  salon.call("stock.receive", {
    lines: [{ product: wax.id, quantity: 50_000, unitPrice: price(40) }],
  });
  return { ...salon, cut, usta, veli, wax };
};
type Shop = ReturnType<typeof shop>;

const book = ({ call, cut, usta, veli }: Shop): string =>
  call<{ id: string }>("calendar.appointment.book", {
    client: veli.id,
    startsAt: `${DAY}T14:00`,
    items: [{ service: cut.id, staff: usta.id }],
  }).id;
const visit = ({ call }: Shop, appointment: string) =>
  call<{ appointment: Row; steps: Row[]; receipt: unknown }>(
    "calendar.appointment.detail",
    { appointment }
  );
const go = (
  { call }: Shop,
  appointment: string,
  transition: string,
  more: Values = {}
): string =>
  call<{ status: string }>("calendar.appointment.transition", {
    appointment,
    transition,
    ...more,
  }).status;

describe("a removed record comes back from its notice", () => {
  const back = (salon: Salon, channel: string, id: string): void => {
    const { version } = salon.get(channel, id);
    const gone = salon.call<{ version: number }>(`${channel}:remove`, {
      id,
      version,
    });
    salon.call(`${channel}:restore`, { id, version: gone.version });
  };

  it("a client", () => {
    const salon = shop();
    const derya = salon.client("Derya");
    const read = () =>
      seen([salon.get("party.client", derya.id), salon.account(derya)]);
    const was = read();
    back(salon, "party.client", derya.id);
    expect(read()).toEqual(was);
  });

  it("an employee, who is offered hours again", () => {
    const salon = shop();
    const can = salon.employee("Can");
    const read = () =>
      seen([
        salon.get("staff.employee", can.id),
        salon.call("calendar.slots.suggest", {
          items: [{ service: salon.cut.id, staff: can.id }],
          from: DAY,
        }),
      ]);
    const was = read();
    back(salon, "staff.employee", can.id);
    expect(read()).toEqual(was);
  });

  it("an open receipt with its lines, which is paid after", () => {
    const salon = shop();
    const id = salon.receipt(salon.veli, [salon.cut], [salon.wax]);
    const read = () => seen(salon.detail(id));
    const was = read();
    back(salon, "billing.receipt", id);
    expect(read()).toEqual(was);
    salon.pay(id, 500);
    expect(salon.detail(id).receipt["status"]).toBe("paid");
  });

  it("the receipt a finished visit was sent to the till with", () => {
    const salon = shop();
    const appointment = book(salon);
    go(salon, appointment, "start");
    go(salon, appointment, "complete");
    const { id } = salon.call<{ id: string }>("billing.receipt.open", {
      appointment,
    });
    const read = () => seen([salon.detail(id), visit(salon, appointment)]);
    const was = read();
    back(salon, "billing.receipt", id);
    expect(read()).toEqual(was);
  });
});

describe("Durumu geri al", () => {
  const REASON = (salon: Salon, list: string): string =>
    (salon.list(`core.${list}`).rows[0] as Row).id;
  it.each([
    ["confirm", "planned"],
    ["arrive", "planned"],
    ["start", "arrived"],
    ["complete", "in_service"],
    ["no_show", "planned"],
    ["cancel", "planned"],
    ["postpone", "planned"],
  ])("after %s", (transition, expected) => {
    const salon = shop();
    const id = book(salon);
    const was = visit(salon, id);
    const more =
      transition === "cancel"
        ? { reason: REASON(salon, "cancel-reason") }
        : transition === "postpone"
          ? { reason: REASON(salon, "postpone-reason") }
          : {};
    if (transition === "complete") go(salon, id, "start");
    go(salon, id, transition, more);
    expect(go(salon, id, "undo")).toBe(expected);
    const now = visit(salon, id);
    expect(now.appointment["status"]).toBe(expected);
    expect(now.steps).toHaveLength(was.steps.length);
    // The hour is held again: nobody else is offered it.
    const { slots } = salon.call<{ slots: { startsAt: string }[] }>(
      "calendar.slots.suggest",
      {
        items: [{ service: salon.cut.id, staff: salon.usta.id }],
        from: DAY,
        gridMin: 30,
        limit: 50,
      }
    );
    expect(slots.map(({ startsAt }) => startsAt)).not.toContain(`${DAY}T14:00`);
  });
});

describe("a payment", () => {
  type Payment = { undo: string | null; isTakenBack: boolean };
  /** Takes back what its window offers to, as the window asks it. */
  const takeBack = ({ call }: Salon, movement: string): void => {
    const read = () => call<Payment>("billing.payment.detail", { movement });
    expect(read().undo).not.toBeNull();
    call("billing.collect.reverse", { movement, reason: "Yanlış girildi" });
    expect(read()).toMatchObject({ undo: null, isTakenBack: true });
  };

  const offered = ({ call }: Salon, movement: string): string | null =>
    call<Payment>("billing.payment.detail", { movement }).undo;

  it.each(["cash", "card", "wire_transfer"])(
    "of a receipt, by %s",
    (method) => {
      const salon = shop();
      const before = salon.account(salon.veli).balance;
      const id = salon.receipt(salon.veli, [salon.cut]);
      salon.pay(id, 0, { payments: [{ method, amount: tl(400) }] });
      const paid = salon.detail(id).payments[0] as Row;
      expect(salon.account(salon.veli).balance).toBe(before);
      takeBack(salon, paid.id);
      expect(salon.account(salon.veli).balance).toBe(before + tl(400));
    }
  );

  it.each([0, 1])("of an old debt, %i days after", (days) => {
    const salon = shop();
    const before = salon.account(salon.veli).balance;
    const { id: movement } = salon.call<{ id: string }>("billing.collect", {
      client: salon.veli.id,
      amount: tl(30),
      method: "cash",
    });
    salon.days(days);
    takeBack(salon, movement);
    expect(salon.account(salon.veli).balance).toBe(before);
  });

  it("a deposit still held", () => {
    const salon = shop();
    const { id: movement } = salon.call<{ id: string }>(
      "billing.deposit.take",
      { client: salon.veli.id, amount: tl(100), method: "cash" }
    );
    takeBack(salon, movement);
    expect(
      salon.call<Row[]>("billing.deposit.list", { client: salon.veli.id })[0]
    ).toMatchObject({ status: "refunded" });
  });

  it("of a receipt that spent a deposit", () => {
    const salon = shop();
    const { deposit, id: movement } = salon.call<{
      deposit: string;
      id: string;
    }>("billing.deposit.take", {
      client: salon.veli.id,
      amount: tl(100),
      method: "cash",
    });
    const id = salon.receipt(salon.veli, [salon.cut]);
    salon.pay(id, 300, { deposits: [deposit] });
    takeBack(salon, (salon.detail(id).payments[0] as Row).id);
    expect(offered(salon, movement)).toBeNull();
  });

  it("a tip", () => {
    const salon = shop();
    const id = salon.receipt(salon.veli, [salon.cut]);
    salon.pay(id, 400, {
      tips: [{ staff: salon.usta.id, amount: tl(20), method: "cash" }],
    });
    const tip = salon.detail(id).payments.find(({ kind }) => kind === "tip");
    takeBack(salon, (tip as Row).id);
  });

  it("a tip left for everybody", () => {
    const salon = shop();
    const id = salon.receipt(salon.veli, [salon.cut]);
    salon.pay(id, 400, {
      tips: [{ staff: null, amount: tl(20), method: "cash" }],
    });
    const tip = salon.detail(id).payments.find(({ kind }) => kind === "tip");
    takeBack(salon, (tip as Row).id);
    expect(salon.call("billing.tips.pool", { day: DAY })).toMatchObject({
      amount: 0,
    });
  });

  it("is not offered to be taken back when it would be refused", () => {
    const salon = shop();
    const { cut, veli } = salon;
    // The payment of a receipt without a client: it is refunded whole.
    const guest = salon.receipt("Misafir", [cut]);
    salon.pay(guest, 400);
    // What a refund gave back.
    const sold = salon.receipt(veli, [cut]);
    salon.pay(sold, 400);
    const refund = salon.call<Row>("billing.refund", {
      receipt: sold,
      lines: [{ line: salon.detail(sold).lines[0]?.id, quantity: 1 }],
      reason: "Memnun kalmadı",
    });
    // A deposit forfeited.
    const deposit = salon.call<{ deposit: string; id: string }>(
      "billing.deposit.take",
      { client: veli.id, amount: tl(70), method: "cash" }
    );
    salon.call("billing.deposit.forfeit", {
      deposit: deposit.deposit,
      reason: "Gelmedi",
    });
    for (const movement of [
      (salon.detail(guest).payments[0] as Row).id,
      (salon.detail(refund.id).payments[0] as Row).id,
      deposit.id,
    ]) {
      expect(offered(salon, movement)).toBeNull();
      expect(
        salon.refusal("billing.collect.reverse", { movement, reason: "Yanlış" })
      ).toBe("WRONG_STATUS");
    }
  });
});

it("Mal kabulü geri al, after some of it was sold too", () => {
  const salon = shop();
  const [goods] = salon.call<{ rows: Row[] }>("stock.receive.list", {}).rows;
  const id = salon.receipt(salon.veli, [salon.wax]);
  salon.pay(id, 100);
  salon.call("stock.receive.reverse", { goods: goods?.id });
  expect(
    salon.call<{ isBack: boolean }>("stock.receive.detail", {
      goods: goods?.id,
    }).isBack
  ).toBe(true);
});
