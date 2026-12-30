import { describe, expect, it } from "vitest";

import { openSalon, tl } from "../support/salon";
import type { Row, Values } from "../support/salon";

const ONE = 10_000;

describe("a receipt closed by hand", () => {
  it("writes what is left to the client chosen as it is paid", () => {
    const salon = openSalon();
    const cut = salon.service("Kesim", 700);
    const ali = salon.client("Ali Er");
    const id = salon.receipt("Yoldan geçen", [cut]);
    expect(
      salon.refusal("billing.receipt.pay", { receipt: id, payments: [] })
    ).toBe("INVALID");
    salon.pay(id, 200, { client: ali.id });
    expect(salon.account(ali).balance).toBe(tl(500));
    expect(salon.detail(id).receipt).toMatchObject({
      client: ali.id,
      client_name: "Ali Er",
    });
  });

  it("names who did the work as it is paid, and still after", () => {
    const salon = openSalon();
    const cut = salon.service("Kesim", 700);
    const usta = salon.employee("Usta Can");
    const other = salon.employee("Ece Su");
    const id = salon.receipt("Yoldan geçen", [cut]);
    const [line] = salon.detail(id).lines as unknown as [Row];
    const parts = () =>
      salon
        .engine()
        .data.db.prepare(
          "SELECT staff_id AS staff, base_amount AS amount FROM salon_commission_split WHERE reversed_by IS NULL"
        )
        .all();
    salon.pay(id, 700, {
      performers: [{ line: line.id, performer: usta.id }],
    });
    expect(parts()).toEqual([{ staff: usta.id, amount: tl(700) }]);
    salon.call("billing.receipt.updateLine", {
      receipt: id,
      line: line.id,
      performer: other.id,
    });
    expect(parts()).toEqual([{ staff: other.id, amount: tl(700) }]);
    // What was sold and paid stays as it was.
    expect(
      salon.refusal("billing.receipt.updateLine", {
        receipt: id,
        line: line.id,
        unitPrice: 1,
      })
    ).toBe("WRONG_STATUS");
  });

  it("has its people put right after: nobody at all, or who sold it", () => {
    const salon = openSalon();
    const usta = salon.employee("Usta Can");
    const wax = salon.product("Wax", 100);
    const id = salon.receipt(
      "Yoldan geçen",
      [salon.service("Kesim", 700), { performer: usta.id }],
      [wax]
    );
    salon.pay(id, 800);
    const [cut, sold] = salon.detail(id).lines as unknown as [Row, Row];
    const change = (line: Row, more: Values): unknown =>
      salon.call("billing.receipt.updateLine", {
        receipt: id,
        line: line.id,
        ...more,
      });
    const staff = () =>
      salon
        .engine()
        .data.db.prepare(
          "SELECT staff_id AS staff FROM salon_commission_split WHERE reversed_by IS NULL"
        )
        .all();
    expect(staff()).toEqual([{ staff: usta.id }]);
    change(cut, { performer: null });
    expect(staff()).toEqual([]);
    change(sold, { seller: usta.id });
    expect(staff()).toEqual([{ staff: usta.id }]);
  });

  it("asks what a refund comes to: nothing for no line, and none for a refund", () => {
    const salon = openSalon();
    const id = salon.receipt("Yoldan geçen", [salon.service("Kesim", 700)]);
    salon.pay(id, 700);
    const comesTo = { receipt: id, lines: [] };
    expect(salon.call("billing.refund.preview", comesTo)).toMatchObject({
      amount: 0,
      money: 0,
    });
    const lines = [{ line: salon.detail(id).lines[0]?.id, quantity: ONE }];
    const back = salon.call<Row>("billing.refund", { receipt: id, lines });
    expect(
      salon.refusal("billing.refund.preview", { receipt: back.id, lines })
    ).toBe("WRONG_STATUS");
  });

  it("given back is not told as paid, on its invoice neither", () => {
    const salon = openSalon();
    const cut = salon.service("Kesim", 700);
    const dye = salon.service("Boya", 1800);
    const ali = salon.client("Ali Er", {
      tax_number: "10000000146",
      address: "Lale Sokak 1",
    });
    const id = salon.receipt(ali, [cut], [dye]);
    salon.pay(id, 1500);
    const draft = salon.call<Row>("billing.invoice.draft", { receipt: id });
    salon.call("billing.invoice.issue", {
      invoice: draft.id,
      version: draft.version,
    });
    const back = (index: number): void => {
      salon.call("billing.refund", {
        receipt: id,
        lines: [{ line: salon.detail(id).lines[index]?.id, quantity: ONE }],
      });
    };
    back(1);
    expect(salon.get("billing.receipt", id)["status"]).toBe("partly_returned");
    expect(salon.get("billing.invoice", draft.id)["return_state"]).toBe(
      "partial"
    );
    back(0);
    expect(salon.get("billing.receipt", id)["status"]).toBe("returned");
    expect(salon.get("billing.invoice", draft.id)["return_state"]).toBe("full");
  });

  it("leaves no debt in the day end that was given back the same day", () => {
    const salon = openSalon();
    const cut = salon.service("Kesim", 1000);
    const ali = salon.client("Ali Er");
    const id = salon.receipt(ali, [cut, { quantity: 3 * ONE }]);
    salon.pay(id, 0);
    salon.call("billing.refund", {
      receipt: id,
      lines: [{ line: salon.detail(id).lines[0]?.id, quantity: 2 * ONE }],
    });
    const [till] = salon.call<{
      tills: { lines: { label: string; amount: number }[] }[];
    }>("treasury.session.read").tills;
    expect(till?.lines).toContainEqual({
      label: "Veresiye bırakılan",
      amount: tl(1000),
    });
  });
});

describe("a visit given up with money taken for it", () => {
  const booked = () => {
    const salon = openSalon();
    const cut = salon.service("Kesim", 700);
    const usta = salon.employee("Usta Can");
    const ali = salon.client("Ali Er");
    const visit = salon.call<Row>("calendar.appointment.book", {
      client: ali.id,
      items: [{ service: cut.id, staff: usta.id }],
      startsAt: "2026-12-22T15:00",
    });
    salon.call("billing.deposit.take", {
      client: ali.id,
      target: { type: "salon.appointment", id: visit.id },
      amount: tl(300),
      method: "cash",
    });
    const cancel = (more: Values = {}) =>
      [
        "calendar.appointment.transition",
        {
          appointment: visit.id,
          transition: "cancel",
          ...more,
        },
      ] as const;
    const deposit = () =>
      salon.call<Row[]>("billing.deposit.list", { client: ali.id })[0]?.[
        "status"
      ];
    return { ...salon, ali, cancel, deposit };
  };

  it("asks what becomes of it, and needs no reason", () => {
    const { ali, account, call, cancel, deposit, refusal } = booked();
    expect(refusal(...cancel())).toBe("INVALID");
    expect(deposit()).toBe("held");
    call(...cancel({ deposit: "returned" }));
    expect(deposit()).toBe("refunded");
    expect(account(ali).balance).toBe(0);
  });

  it("asks before it is handed back from a till that holds less", () => {
    const { answer, call, cancel, deposit } = booked();
    call("personnel.payment.record", {
      staff: call<{ rows: Row[] }>("staff.employee:list", {}).rows[0]?.id,
      kind: "advance",
      amount: tl(200),
      date: "2026-12-22",
      method: "cash",
    });
    expect(answer(...cancel({ deposit: "returned" }))).toMatchObject({
      ok: false,
      details: { accept: "insufficient_balance" },
    });
    // The visit still stands, and its money with it.
    expect(deposit()).toBe("held");
    call(...cancel({ deposit: "returned", accept: ["insufficient_balance"] }));
    expect(deposit()).toBe("refunded");
  });

  it("keeps it on the account, or as the salon's", () => {
    const kept = booked();
    kept.call(...kept.cancel({ deposit: "kept" }));
    expect(kept.deposit()).toBe("held");
    expect(kept.account(kept.ali).balance).toBe(-tl(300));
    const burnt = booked();
    burnt.call(...burnt.cancel({ deposit: "forfeited" }));
    expect(burnt.deposit()).toBe("forfeited");
    expect(burnt.account(burnt.ali).balance).toBe(0);
  });
});

describe("what is unusual is asked, and pressing again is the yes", () => {
  type Refused = { message: string; details: { accept?: string } };
  const refused = (
    salon: ReturnType<typeof openSalon>,
    channel: string,
    input: Values
  ): Refused => {
    try {
      salon.call(channel, input);
    } catch (error) {
      return error as Refused;
    }
    throw new Error(`${channel} was not refused`);
  };

  it("more collected than is owed", () => {
    const salon = openSalon();
    const ali = salon.client("Ali Er");
    salon.pay(salon.receipt(ali, [salon.service("Kesim", 550)]), 0);
    const input = { client: ali.id, amount: tl(9_999), method: "cash" };
    expect(refused(salon, "billing.collect", input).message).toContain(
      "alacağı olarak yazılsın mı?"
    );
    expect(salon.account(ali).balance).toBe(tl(550));
    salon.call("billing.collect", { ...input, accept: ["over_debt"] });
    expect(salon.account(ali).balance).toBe(tl(550 - 9_999));
  });

  it("a refund out of a till that does not hold it", () => {
    const salon = openSalon();
    const id = salon.receipt("Yoldan geçen", [salon.service("Kesim", 700)]);
    salon.call("billing.receipt.pay", {
      receipt: id,
      payments: [{ method: "card", amount: tl(700) }],
    });
    const input = {
      receipt: id,
      lines: [{ line: salon.detail(id).lines[0]?.id, quantity: ONE }],
      method: "cash",
    };
    expect(refused(salon, "billing.refund", input).message).toContain(
      "eksiye düşer"
    );
    salon.call("billing.refund", {
      ...input,
      accept: ["insufficient_balance"],
    });
    expect(salon.get("billing.receipt", id)["status"]).toBe("returned");
  });

  it("more of a product than the stock has, once its stock is kept", () => {
    const salon = openSalon();
    const cream = salon.product("Krem", 200);
    const sell = () =>
      salon.receipt("Yoldan geçen", [cream, { quantity: 10 * ONE }]);
    // Never entered: this salon does not count it.
    salon.pay(sell(), 2_000);
    salon.call("stock.item.enter", { product: cream.id, quantity: 15 * ONE });
    const id = sell();
    const input = {
      receipt: id,
      payments: [{ method: "cash", amount: tl(2_000) }],
    };
    expect(refused(salon, "billing.receipt.pay", input).message).toContain(
      "Krem: stokta 5 var, 10 satılıyor. Yine de satılsın mı?"
    );
    salon.call("billing.receipt.pay", { ...input, accept: ["over_stock"] });
    expect(salon.get("billing.receipt", id)["status"]).toBe("paid");
  });
});
