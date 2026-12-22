import { describe, expect, it } from "vitest";

import { DAY, openSalon, tl, versionOf } from "../support/salon";
import type { Row, Salon, Values } from "../support/salon";

const rule = (salon: Salon, values: Values): Row =>
  salon.add("commission.rule", {
    name: "Hizmet primi",
    applies_to: "service",
    method: "percent",
    rate: 2_000,
    ...values,
  });

describe("prim", () => {
  it("per piece is the main performer's alone; a line without a name stays its step's", () => {
    const salon = openSalon();
    const role = (label: string): string => salon.item("staff-role", label);
    const usta = salon.employee("Usta", { primary_role: role("Usta") });
    const asistan = salon.employee("Asistan", {
      primary_role: role("Asistan"),
    });
    const boya = salon.service("Boya", 1000, {
      steps: [
        {
          name: "Uygulama",
          kind: "apply",
          minutes: 40,
          commission_share: 7_000,
        },
        {
          name: "Yıkama",
          kind: "finish",
          minutes: 10,
          role: role("Asistan"),
          commission_share: 3_000,
        },
      ],
    });
    const piece = rule(salon, {
      method: "per_session",
      rate: null,
      amount: tl(50),
    });
    expect(salon.get("commission.rule", piece.id)["applies_to"]).toBe(
      "service"
    );
    salon.call("commission.rule:remove", versionOf(piece));
    expect(
      salon.refusal("commission.rule:save", {
        id: piece.id,
        version: piece.version,
        name: "Yok",
      })
    ).toBe("NOT_FOUND");
    rule(salon, { method: "per_session", rate: null, amount: tl(50) });
    const { id } = salon.call<{ id: string }>("calendar.appointment.book", {
      walkInName: "Ali",
      items: [{ service: boya.id, staff: usta.id }],
      startsAt: `${DAY}T13:00`,
    });
    for (const transition of ["start", "complete"])
      salon.call("calendar.appointment.transition", {
        appointment: id,
        transition,
      });
    const receipt = salon.call<Row>("billing.receipt.open", {
      appointment: id,
    });
    const [line] = salon.detail(receipt.id).lines;
    salon.call("billing.receipt.updateLine", {
      receipt: receipt.id,
      line: line?.id,
      performer: null,
    });
    salon.pay(receipt.id, 1000);
    salon.call("commission.period.compute", {
      startsOn: "2026-12-01",
      endsOn: "2026-12-31",
    });
    const { entries } = salon.call<{
      entries: { staffId: string; payableAmount: number }[];
    }>("commission.month", { month: "2026-12" });
    const paid = (who: Row): number =>
      entries.find(({ staffId }) => staffId === who.id)?.payableAmount ?? 0;
    expect([paid(usta), paid(asistan)]).toEqual([tl(50), 0]);
  });
});

describe("the catalogue and the clients", () => {
  it("an imported product goes back out with its opening stock", () => {
    const salon = openSalon();
    const batch = salon.answer<{ ok: boolean; batchId: number }>(
      "catalog.product:import-commit",
      {
        fileName: "liste.xlsx",
        rows: [["Şampuan", "8690000000012", "250,00", "20", "12"]],
        mapping: {
          name: 0,
          barcode: 1,
          sale_price: 2,
          vat_rate: 3,
          opening: 4,
        },
      }
    );
    expect(batch.ok, JSON.stringify(batch)).toBe(true);
    const undone = salon.answer<{ ok: boolean }>(
      "catalog.product:import-undo",
      batch.batchId
    );
    expect(undone.ok, JSON.stringify(undone)).toBe(true);
    expect(salon.list("catalog.product").total).toBe(0);
  });

  it("keep the skin type, and take it back; a room has none", () => {
    const salon = openSalon();
    const tag = salon.add("core.eligibility-tag", { label: "Tip 2" }).id;
    const derya = salon.client("Derya", { skin_type: tag });
    expect(derya["skin_type"]).toBe(tag);
    salon.employee("Seda");
    const laser = salon.service("Lazer", 500);
    expect(
      salon.call<{ slots: Row[] }>("calendar.slots.suggest", {
        client: derya.id,
        items: [{ service: laser.id }],
        from: DAY,
      }).slots
    ).not.toEqual([]);
    expect(
      salon.change("party.client", derya, { skin_type: null })["skin_type"]
    ).toBeNull();
    expect(
      salon.refusal("resources.resource:save", {
        name: "Oda",
        kind: "room",
        tags: [tag],
      })
    ).toBe("INVALID");
  });

  it("a card's material counted by the piece says so", () => {
    const salon = openSalon();
    const derya = salon.client("Derya");
    const mask = salon.product("Maske", 50);
    const template = salon.add("cards.template", {
      name: "Bakım",
      kind: "session_note",
      fields: [{ label: "Not", kind: "text", required: false }],
      has_materials: true,
    });
    salon.call("cards.card.write", {
      client: derya.id,
      template: template.id,
      answers: {},
      materials: [{ product: mask.id, qty: 20_000 }],
    });
    expect(
      JSON.stringify(salon.call("cards.recent", { client: derya.id }))
    ).toContain("Maske 2 adet");
  });

  it("the reports offer the people and the service groups to filter by", () => {
    const salon = openSalon();
    salon.employee("Hakan");
    const group = salon.list("core.service-group").rows[0]?.["label"];
    const shown = JSON.stringify(
      ["missed", "performance", "profit", "sales"].map((id) =>
        salon.answer("dashboard.report.get", { id })
      )
    );
    expect(shown).toContain("Hakan");
    expect(shown).toContain(group);
  });
});

describe("a package's corners", () => {
  it("frozen for some days and opened early ends the freeze yesterday", () => {
    const salon = openSalon();
    const seda = salon.employee("Seda");
    const care = salon.service("Bakım", 500);
    const cut = salon.service("Kesim", 300);
    const derya = salon.client("Derya");
    const sell = (more: Values = {}) =>
      salon.call<{ id: string; receipt: string }>("packages.sell", {
        client: derya.id,
        name: "3 bakım",
        lines: [{ service: care.id, sessions: 3 }],
        amount: tl(900),
        ...more,
      });
    // Two packages in instalments: the open receipt of one waits while the other is paid.
    const plan = { downPayment: tl(300), count: 2, firstDue: "2027-01-22" };
    const sold = sell({ plan, expiresOn: "2027-12-22" });
    sell({ plan });
    salon.pay(sold.receipt, 300);
    salon.call("packages.freeze", {
      package: sold.id,
      from: DAY,
      until: "2027-01-10",
      reason: "Tatil",
    });
    salon.days(3);
    salon.call("packages.unfreeze", { package: sold.id });
    expect(
      salon.call<{ freezes: Row[] }>("packages.detail", { package: sold.id })
        .freezes
    ).toMatchObject([{ until: "2026-12-24" }]);
    expect(
      salon.refusal("packages.sell", {
        client: derya.id,
        name: "Boş",
        amount: tl(100),
      })
    ).toBe("INVALID");

    // A visit with a covered and a paid service; its deleted receipt leaves the session used.
    const { id } = salon.call<{ id: string }>("calendar.appointment.book", {
      client: derya.id,
      items: [
        { service: care.id, staff: seda.id },
        { service: cut.id, staff: seda.id },
      ],
      startsAt: "2026-12-25T15:00",
    });
    for (const transition of ["start", "complete"])
      salon.call("calendar.appointment.transition", {
        appointment: id,
        transition,
      });
    const receipt = salon.call<Row>("billing.receipt.open", {
      appointment: id,
    });
    expect(
      salon
        .detail(receipt.id)
        .lines.map(({ total }) => total)
        .sort((a, b) => a - b)
    ).toEqual([0, tl(300)]);
    salon.call(
      "billing.receipt:remove",
      versionOf(salon.get("billing.receipt", receipt.id))
    );
    expect(
      salon.call<{ lines: { left: number }[] }>("packages.detail", {
        package: sold.id,
      }).lines[0]?.left
    ).toBe(2);
  });

  it("one from before the program has a contract too, and loses its note", () => {
    const salon = openSalon();
    const care = salon.service("Bakım", 500);
    const derya = salon.client("Derya");
    const old = salon.add("packages.package", {
      client: derya.id,
      name: "Eski paket",
      service: care.id,
      sessions: 3,
      note: "Defterden",
    });
    expect(
      salon.change("packages.package", old, { note: null })["note"]
    ).toBeNull();
    expect(salon.text(salon.print("package-contract", old.id).html)).toContain(
      "Bakım"
    );
  });
});
