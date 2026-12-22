import { expect, it } from "vitest";

import { SAMPLE } from "../../host/sample";
import { openSalon } from "../support/salon";

it("loads the host's sample through the engine's own operations and removes it whole", () => {
  const salon = openSalon({ sector: { sample: SAMPLE } });
  salon.call("sample.load");
  expect(salon.list("party.client").total).toBe(6);
  expect(salon.list("billing.receipt").total).toBe(9);
  expect(salon.call("dashboard.today")).toMatchObject({
    receipts: { count: 2 },
  });
  expect(salon.call("treasury.session.list", {})).toMatchObject({ total: 4 });
  salon.call("sample.clear");
  expect(salon.list("party.client").total).toBe(0);
  expect(salon.list("billing.receipt").total).toBe(0);
});
