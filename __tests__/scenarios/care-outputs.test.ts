import { COMPANY_CHANNELS } from "@handijitcom/engine-kit";
import { describe, expect, it } from "vitest";

import { DAY, openSalon, tl } from "../support/salon";
import type { Row, Salon, Values } from "../support/salon";

const FIRM = {
  name: "Işıl Güzellik",
  legal_name: "Işıl Güzellik Ltd. Şti.",
  address: "Gül Sok. 4",
  phone: "+902125550000",
  email: "bilgi@isil.example",
};
const firm = (salon: Salon, values: Values = FIRM): void => {
  salon.call(COMPANY_CHANNELS.save, values);
};
const setting = (salon: Salon, key: string, value: unknown): void => {
  salon.call("core.settings.save", { key, value });
};
const book = (salon: Salon, values: Values): string =>
  salon.call<{ id: string }>("calendar.appointment.book", {
    startsAt: `${DAY}T13:00`,
    ...values,
  }).id;
const paper = (
  salon: Salon,
  output: string,
  record: string,
  params?: Values
): string =>
  salon.text(
    salon.call<{ html: string }>("outputs.render", {
      output,
      record,
      ...(params === undefined ? {} : { params }),
    }).html
  );

describe("the package's papers", () => {
  const sell = (salon: Salon, client: Row, service: Row, more: Values = {}) =>
    salon.call<{ id: string; receipt: string }>("packages.sell", {
      client: client.id,
      name: "6 seans lazer",
      lines: [{ service: service.id, sessions: 6 }],
      amount: tl(12_000),
      expiresOn: "2027-12-22",
      ...more,
    });
  const plan = { downPayment: tl(3000), count: 3, firstDue: "2027-01-22" };

  it("a contract in instalments names what is missing, then says the charge and its rate", () => {
    const salon = openSalon();
    salon.employee("Seda");
    const laser = salon.service("Lazer", 2500);
    const derya = salon.client("Derya Kaya");
    const sold = sell(salon, derya, laser, { cashPrice: tl(11_400), plan });
    expect(() => paper(salon, "package-contract", sold.id)).toThrow(
      /firma adresi.*alıcının kimlik numarası/u
    );
    firm(salon);
    salon.change("party.client", salon.get("party.client", derya.id), {
      tax_number: "10000000146",
      address: "Lale Cad. 7",
      district: "Kadıköy",
      city: "İstanbul",
    });
    book(salon, { client: derya.id, items: [{ service: laser.id }] });
    const text = paper(salon, "package-contract", sold.id);
    expect(text).toContain("Işıl Güzellik Ltd. Şti.");
    expect(text).toContain("Lale Cad. 7, Kadıköy, İstanbul");
    expect(text).toMatch(/Vade farkı: 600,00 TL \(yıllık %42,37\)/u);
    expect(text).toContain("Cayma hakkı");
    expect(text).toContain("yalnız yasal gecikme faizi");

    // The late interest is never above 1,3 times the contract's own.
    setting(salon, "packages.lateRatePct", 90_000);
    const other = sell(salon, derya, laser, { cashPrice: tl(11_400), plan });
    expect(paper(salon, "package-contract", other.id)).toMatch(
      /Geciken taksite yıllık %55,08/u
    );
  });

  it("paid at once it asks for nothing more, and the note tells what is left", () => {
    const salon = openSalon();
    salon.employee("Seda");
    const laser = salon.service("Lazer", 2500);
    const derya = salon.client("Derya Kaya");
    const sold = sell(salon, derya, laser);
    const contract = paper(salon, "package-contract", sold.id);
    expect(contract).not.toContain("Cayma hakkı");
    expect(contract).toContain("Örnek İşletme");
    expect(
      salon.call("billing.receipt.detail", { receipt: sold.receipt })
    ).toMatchObject({ package: { id: sold.id, downPayment: null } });

    expect(paper(salon, "sessions-left", sold.id)).toContain("Derya Kaya");
    book(salon, { client: derya.id, items: [{ service: laser.id }] });
    expect(paper(salon, "sessions-left", sold.id)).toMatch(
      /Sıradaki randevunuz: \d{2}\.\d{2}\.\d{4} \d{2}:\d{2}/u
    );
    salon.pay(sold.receipt, 12_000);
    salon.call("packages.freeze", {
      package: sold.id,
      from: DAY,
      until: "2027-01-10",
      reason: "Tatil",
    });
    expect(paper(salon, "sessions-left", sold.id)).toContain("10.01.2027");
  });
});

describe("the cards' and the day's papers", () => {
  const salonWithRegion = () => {
    const salon = openSalon();
    const seda = salon.employee("Seda");
    const leg = salon.add("core.attribute", { label: "Bacak", minutes: 40 });
    const arm = salon.add("core.attribute", { label: "Kol" });
    const device = salon.add("resources.resource", {
      name: "Lazer 1",
      kind: "device",
    });
    const laser = salon.service("Lazer", 1000, {
      is_regional: true,
      care: "Güneşten korunun.",
      about: "Atış yapılır.",
      effects: "Kızarıklık.",
      prices: [
        { attribute: leg.id, price: 20_000_000 },
        { attribute: arm.id, price: 10_000_000 },
      ],
      needs: [{ step: 1, kind: "device", qty: 1 }],
    });
    return { arm, device, laser, leg, salon, seda };
  };

  it("say the region, the device and the care; a walk-in is called by name", () => {
    const { arm, device, laser, leg, salon, seda } = salonWithRegion();
    const cut = salon.service("Kesim", 300);
    const derya = salon.client("Derya Kaya");
    const visit = book(salon, {
      client: derya.id,
      items: [{ service: laser.id, attribute: leg.id }],
      note: "Kapı 2",
    });
    const walkIn = book(salon, {
      walkInName: "Misafir Can",
      items: [{ service: laser.id, attribute: arm.id }],
      startsAt: `${DAY}T15:00`,
    });
    const plain = book(salon, {
      walkInName: "Ali",
      items: [{ service: cut.id }],
      startsAt: `${DAY}T17:00`,
    });
    expect(paper(salon, "info-note", visit)).toContain("Güneşten korunun.");
    expect(paper(salon, "info-note", walkIn)).toContain("Misafir Can");
    expect(
      salon.refusal("outputs.render", { output: "info-note", record: plain })
    ).toBe("INVALID");

    const day = paper(salon, "day-schedule", DAY);
    expect(day).toContain("Seda");
    expect(day).toContain("Lazer (Bacak)");
    expect(day).toContain("Kesim");
    expect(paper(salon, "day-schedule", DAY, { by: "resource" })).toContain(
      device["name"]
    );
    expect(paper(salon, "day-schedule", "2027-03-01")).toContain("Randevular");

    const consent = salon.add("documents.form", {
      name: "Lazer onayı",
      kind: "info_consent",
    });
    const { id } = salon.call<{ id: string }>("documents.sign", {
      form: consent.id,
      client: derya.id,
      appointment: visit,
      service: laser.id,
      staff: seda.id,
      signerName: "Derya Kaya",
    });
    const signed = paper(salon, "consent", id);
    expect(signed).toContain("Bacak");
    expect(signed).toContain("Lazer 1");
    // Half past midnight in Turkey, still the day before in UTC.
    salon.clock.now = Date.parse(`${DAY}T21:30:00Z`);
    salon.call("documents.withdraw", { signing: id });
    expect(paper(salon, "consent", id)).toContain("23.12.2026");
  });

  it("a card is printed with its region, and one without a region too", () => {
    const { leg, salon } = salonWithRegion();
    const derya = salon.client("Derya Kaya");
    const template = salon.add("cards.template", {
      name: "Lazer kartı",
      kind: "laser_setting",
      fields: [{ label: "Enerji", kind: "text", required: false }],
    });
    const { fields } = salon.call<{ fields: { code: string }[] }>(
      "cards.card.start",
      { client: derya.id, template: template.id }
    );
    const write = (more: Values) =>
      salon.call<{ id: string }>("cards.card.write", {
        client: derya.id,
        template: template.id,
        answers: { [fields[0]?.code as string]: "12 J" },
        ...more,
      }).id;
    expect(paper(salon, "color-card", write({ attribute: leg.id }))).toContain(
      "Bacak"
    );
    expect(paper(salon, "color-card", write({}))).toContain("12 J");
  });
});
