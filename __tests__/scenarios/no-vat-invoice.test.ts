// A sale without VAT is invoiced with the reason its writer chooses; the sale itself never waits for it.
import { expect, it } from "vitest";

import { openSalon } from "../support/salon";
import type { Row, Salon } from "../support/salon";

const CODE = "335";
const draftOf = (salon: Salon, receipt: string): Row =>
  salon.call<Row>("billing.invoice.draft", { receipt });
const linesOf = (salon: Salon, invoice: string) =>
  salon
    .engine()
    .services.documents.get(invoice as never)
    ?.lines.map(({ exemptionCode, vatRate }) => [vatRate, exemptionCode]);

it.each(["card", "company"])("invoices goods whose %s has no VAT", (whose) => {
  const salon = openSalon();
  if (whose === "company")
    salon.call("core.settings.save", { key: "company.vat_rate", value: 0 });
  const free = salon.product(
    "Kitap",
    100,
    whose === "card" ? { vat_rate: 0 } : {}
  );
  const taxed = salon.product("Şampuan", 120, { vat_rate: 2_000 });
  const id = salon.receipt(salon.client("Elif Kara"), [free], [taxed]);
  salon.pay(id, 220);
  expect(salon.detail(id).receipt["status"]).toBe("paid");

  const draft = draftOf(salon, id);
  const asked = { invoice: draft.id, version: draft.version };
  // Without a reason it stays a draft, and the sale as it was.
  expect(salon.refusal("billing.invoice.issue", asked)).toBe("INVALID");
  expect(salon.detail(id)).toMatchObject({
    receipt: { status: "paid" },
    invoice: { isDraft: true },
  });
  salon.call("billing.invoice.issue", { ...asked, exemption: CODE });
  expect(salon.detail(id).invoice).toMatchObject({ isDraft: false });
  expect(linesOf(salon, draft.id)).toEqual([
    [0, CODE],
    [2_000, null],
  ]);
});

it("asks no more when the cards say why, a package's too", () => {
  const salon = openSalon();
  const said = { vat_rate: 0, exemption: CODE };
  const free = salon.product("Kitap", 100, said);
  const service = salon.service("Eğitim", 50, said);
  const id = salon.receipt(salon.client("Elif Kara"), [free], [service]);
  salon.pay(id, 150);
  expect(salon.detail(id)).toMatchObject({ untaxed: { count: 2, unsaid: 0 } });
  const { id: invoice, version } = draftOf(salon, id);
  salon.call("billing.invoice.issue", { invoice, version });
  expect(linesOf(salon, invoice)).toEqual([
    [0, CODE],
    [0, CODE],
  ]);

  // A card that sells with VAT again keeps no reason.
  salon.change("catalog.product", free, { vat_rate: 1_000 });
  expect(
    salon.call<Row>("catalog.product:get", free.id)["exemption"]
  ).toBeNull();
});

it("writes the reason of a draft's line beforehand", () => {
  const salon = openSalon();
  const free = salon.product("Kitap", 100, { vat_rate: 0 });
  const id = salon.receipt(salon.client("Elif Kara"), [free]);
  salon.pay(id, 100);
  expect(salon.detail(id)).toMatchObject({ untaxed: { count: 1, unsaid: 1 } });
  const { id: invoice, version } = draftOf(salon, id);
  const next = salon.call<Row>("billing.invoice.exemption", {
    invoice,
    version,
    exemption: CODE,
  });
  salon.call("billing.invoice.issue", { invoice, version: next.version });
  expect(linesOf(salon, invoice)).toEqual([[0, CODE]]);
});
