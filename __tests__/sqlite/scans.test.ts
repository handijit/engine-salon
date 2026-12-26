import { watchScans } from "@handijitcom/engine-kit/testing";
import { expect, it } from "vitest";

import { DAY, openSalon, tl, versionOf } from "../support/salon";
import type { Row } from "../support/salon";

/** The tables a salon of some years has ten thousands of rows in. */
const GROWING = [
  "billingschedule_installment",
  "billingschedule_plan",
  "casefile_file",
  "commercialdocument_document",
  "commercialdocument_line",
  "party_allocation",
  "party_contact",
  "party_movement",
  "party_open_item",
  "salon_appointment",
  "salon_appointment_step",
  "salon_card",
  "salon_client",
  "salon_goods_line",
  "salon_material_use",
  "salon_package",
  "salon_package_line",
  "salon_receipt",
  "salon_receipt_line",
  "salon_session_use",
  "scheduling_allocation",
  "scheduling_appointment",
  "stock_movement",
  "treasury_movement",
];

it("reads no growing table whole in a day's work", () => {
  const salon = openSalon();
  const elif = salon.employee("Elif Usta");
  const cut = salon.service("Saç kesimi", 400);
  const wax = salon.product("Şekillendirici", 250);
  const veli = salon.client("Veli Can");
  const watch = watchScans(salon.engine().data.db, GROWING);

  salon.call("stock.receive", {
    lines: [{ product: wax.id, quantity: 50_000 }],
  });
  const booked = salon.call<Row>("calendar.appointment.book", {
    client: veli.id,
    items: [{ service: cut.id, staff: elif.id }],
    startsAt: `${DAY}T13:00`,
  });
  for (const transition of ["arrive", "start", "complete"])
    salon.call("calendar.appointment.transition", {
      appointment: booked.id,
      transition,
    });
  const visit = salon.call<Row>("billing.receipt.open", {
    appointment: booked.id,
  });
  salon.pay(visit.id, 400);
  const receipt = salon.receipt(veli, [cut], [wax]);
  salon.pay(receipt, 500, { dueDate: "2027-01-05" });
  salon.call("packages.sell", {
    client: veli.id,
    name: "Kesim 5",
    lines: [{ service: cut.id, sessions: 5 }],
    amount: tl(1_500),
    expiresOn: "2027-12-22",
    plan: { downPayment: 0, count: 3, firstDue: "2027-01-22" },
  });
  const draft = salon.call<Row>("billing.invoice.draft", { receipt });
  salon.call("billing.invoice.issue", {
    invoice: draft.id,
    version: versionOf(draft).version,
  });
  salon.call("billing.invoice.cancel", { invoice: draft.id });

  const client = { client: veli.id };
  salon.call("dashboard.today");
  salon.call("calendar.day", { from: DAY, to: DAY });
  salon.call("calendar.appointment.detail", { appointment: booked.id });
  salon.call("calendar.reminders.list", {});
  salon.call("calendar.visits", client);
  salon.call("billing.pending");
  salon.call("billing.items.find", { search: "saç" });
  salon.call("party.account.state", client);
  salon.call("party.account.statement", client);
  salon.call("party.account.debtors", {});
  salon.call("party.client.summary", client);
  salon.call("packages.usable", client);
  salon.call("packages.installments.due", {});
  salon.call("stock.item.view", { product: wax.id });
  salon.call("stock.toOrder");
  salon.call("stock.used", {});
  salon.call("stock.receive.list", {});
  salon.call("followups.list", {});
  salon.call("treasury.session.read");
  salon.call("treasury.session.list", {});
  for (const channel of [
    "party.client",
    "billing.receipt",
    "billing.invoice",
    "packages.package",
    "calendar.appointment",
    "catalog.product",
    "leads.lead",
    "leads.event",
  ]) {
    salon.list(channel);
    salon.list(channel, { search: "veli" });
  }

  expect(watch.findings()).toEqual([]);
});
