import { describe, expect, it } from "vitest";

import { openSalon } from "../support/salon";

describe("old packages and cards from a spreadsheet", () => {
  const packagesFile = {
    fileName: "paketler.csv",
    mapping: { client: 0, name: 1, service: 2, sessions: 3, expires_on: 4 },
    rows: [["Fatma Şahin", "Eski paket", "Manikür", "3", "01.06.2027"]],
  };

  it("adds a package with its sessions left, and takes it back", () => {
    const { call, client, list, service } = openSalon();
    const fatma = client("Fatma Şahin", { phone: "0532 555 02 05" });
    service("Manikür", 350);
    expect(call("packages.package:import-preview", packagesFile)).toMatchObject(
      { createCount: 1, errorCount: 0 }
    );
    expect(list("packages.package").total).toBe(0);

    const { batchId } = call<{ batchId: number }>(
      "packages.package:import-commit",
      packagesFile
    );
    expect(list("packages.package").rows).toMatchObject([
      { name: "Eski paket", sessions: 3, status: "active" },
    ]);
    expect(call("packages.package:import-undo", batchId)).toMatchObject({
      done: 1,
      skipped: [],
    });
    expect(list("packages.package").total).toBe(0);
    expect(call("party.client.summary", { client: fatma.id })).toMatchObject({
      packages: [],
    });
  });

  it("leaves a package whose session was used since", () => {
    const { call, client, employee, get, list, service } = openSalon();
    employee("Seda");
    const fatma = client("Fatma Şahin", { phone: "0532 555 02 05" });
    const manicure = service("Manikür", 350);
    const { batchId } = call<{ batchId: number }>(
      "packages.package:import-commit",
      packagesFile
    );
    const { id } = call<{ id: string }>("calendar.appointment.book", {
      client: fatma.id,
      items: [{ service: manicure.id }],
      startsAt: "2026-12-22T13:00",
    });
    for (const transition of ["start", "complete"])
      call("calendar.appointment.transition", { appointment: id, transition });
    expect(call("packages.package:import-undo", batchId)).toMatchObject({
      done: 0,
      skipped: [{ reason: "Paketten seans kullanılmış." }],
    });
    const [kept] = list("packages.package").rows;
    expect(get("packages.package", kept?.id as string)).toMatchObject({
      sessions: 2,
    });
  });

  it("says which name of the file is not known", () => {
    const { call, service } = openSalon();
    service("Manikür", 350);
    expect(call("packages.package:import-preview", packagesFile)).toMatchObject(
      { createCount: 0, errorCount: 1 }
    );
  });
});
