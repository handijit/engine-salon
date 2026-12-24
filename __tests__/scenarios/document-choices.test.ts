// ORTAK section 15: the company's document choices reach what is printed from then on, never what the
// law wants there, and they are in the file: a restart and a restored backup keep them.
import { COMPANY_CHANNELS } from "@handijitcom/engine-kit";
import { describe, expect, it } from "vitest";

import { openSalon, tl } from "../support/salon";
import type { Salon, Values } from "../support/salon";

const LOGO =
  "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==";
const PHONE = "+902125550000";
const SHOWN = /0212 555 00 00/u;
const NOTE = "Teşekkür ederiz, yine bekleriz.";

type Answer = { choices: Values; offered: string[] };

const open = (): Salon => {
  const salon = openSalon();
  salon.call(COMPANY_CHANNELS.save, {
    name: "Işıl Kuaför",
    address: "Gül Sok. 4",
    phone: PHONE,
    email: "bilgi@isil.example",
  });
  salon.call(COMPANY_CHANNELS.saveLogo, { logo: LOGO });
  salon.employee("Seda");
  return salon;
};
const read = (salon: Salon): Answer =>
  salon.call<Answer>("core.document.choices");
const choose = (salon: Salon, more: Values): Answer =>
  salon.call<Answer>("core.document.choices.save", {
    ...read(salon).choices,
    ...more,
  });
/** A paid receipt, kept as it was printed when it was closed. */
const paid = (salon: Salon): string => {
  const cut =
    salon.list("catalog.service").rows.find(({ name }) => name === "Kesim") ??
    salon.service("Kesim", 600);
  const id = salon.receipt("Kapıdan", [cut]);
  salon.pay(id, 600);
  return id;
};
/** What a printout shows of the choices. */
const seen = (salon: Salon, output: string, record: string) => {
  const { html } = salon.print(output, record);
  return {
    logo: html.includes(LOGO),
    phone: SHOWN.test(salon.text(html)),
    note: html.includes(NOTE),
  };
};
const ALL_LEFT_OUT = { logo: false, phone: false, note: NOTE };

describe("the company's document choices", () => {
  it("offers only what a salon's document may leave out", () => {
    const salon = open();
    expect(read(salon)).toEqual({
      offered: ["logo", "phone", "note"],
      choices: expect.objectContaining({ logo: true, phone: true, note: "" }),
    });
  });

  it("changes what is issued from then on, never what was issued", () => {
    const salon = open();
    const before = paid(salon);
    const kept = salon.print("receipt", before).html;
    expect(seen(salon, "receipt", before)).toEqual({
      logo: true,
      phone: true,
      note: false,
    });
    choose(salon, ALL_LEFT_OUT);
    expect(seen(salon, "receipt", paid(salon))).toEqual({
      logo: false,
      phone: false,
      note: true,
    });
    expect(salon.print("receipt", before).html).toBe(kept);
  });

  it("leaves what is signed whole: its phone, its signatures and nothing added", () => {
    const salon = open();
    const derya = salon.client("Derya Kaya");
    const cut = salon.service("Lazer", 2500);
    const sell = () =>
      salon.call<{ id: string }>("packages.sell", {
        client: derya.id,
        name: "6 seans",
        lines: [{ service: cut.id, sessions: 6 }],
        amount: tl(12_000),
        expiresOn: "2027-12-22",
      }).id;
    choose(salon, { ...ALL_LEFT_OUT, signs: false, vat: false });
    const contract = sell();
    expect(seen(salon, "package-contract", contract)).toEqual({
      logo: false,
      phone: true,
      note: false,
    });
    const { html } = salon.print("package-contract", contract);
    expect(html).not.toMatch(/class="[^"]*hd-without-signs/u);
    expect(salon.text(html)).toContain("Sözleşmenin bir örneğini aldım");
  });

  it("keeps a contract when it is printed, not when it is looked at", () => {
    const salon = open();
    const cut = salon.service("Lazer", 2500);
    const { id } = salon.call<{ id: string }>("packages.sell", {
      client: salon.client("Derya Kaya").id,
      name: "6 seans",
      lines: [{ service: cut.id, sessions: 6 }],
      amount: tl(12_000),
      expiresOn: "2027-12-22",
    });
    const item = { output: "package-contract", record: id };
    const kept = () =>
      salon.read("SELECT 1 FROM doctemplate_print WHERE record_id = ?", id)
        .length;
    const rename = (name: string) =>
      salon.call(COMPANY_CHANNELS.save, {
        version: salon.call<Values>(COMPANY_CHANNELS.get)["version"],
        name,
      });
    const looked = () => salon.text(salon.print(item.output, id).html);
    expect(looked()).toContain("Işıl Kuaför");
    salon.call("outputs.merge", { items: [item, item] });
    expect(kept()).toBe(0);
    rename("Demir Kuaför");
    expect(looked()).toContain("Demir Kuaför");

    // Printed, or saved as a PDF: from then on it is what was given.
    salon.call("outputs.keep", { items: [item] });
    expect(kept()).toBe(1);
    rename("Başka Kuaför");
    expect(looked()).toContain("Demir Kuaför");
    expect(looked()).not.toContain("Başka Kuaför");
  });

  it("puts no note on the salon's own papers", () => {
    const salon = open();
    choose(salon, ALL_LEFT_OUT);
    expect(seen(salon, "day-schedule", "2026-12-22")).toEqual({
      logo: false,
      phone: false,
      note: false,
    });
  });

  it("stays after the program is closed and opened, and comes back with a backup", async () => {
    const salon = open();
    choose(salon, ALL_LEFT_OUT);
    const chosen = read(salon).choices;
    salon.world.restart();
    expect(read(salon).choices).toEqual(chosen);

    const taken = await salon.world.backups.create("manual");
    choose(salon, { logo: true, phone: true, note: "" });
    expect(seen(salon, "receipt", paid(salon)).logo).toBe(true);
    await salon.world.backups.restore(taken.path);
    expect(read(salon).choices).toEqual(chosen);
    expect(seen(salon, "receipt", paid(salon))).toEqual({
      logo: false,
      phone: false,
      note: true,
    });
  });
});
