// ORTAK section 9: what a backup must bring back. The file test runs in every engine whose chain has
// the attachments' tables: a stored file is in the backup, and is there again after the restore.
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { join } from "node:path";

import { COMPANY_CHANNELS } from "@handijitcom/engine-kit";
import { SALON_MIGRATION_CHAIN } from "@handijitcom/engine-salon/sqlite";
import { createTestWorld } from "@handijitcom/engine-salon/testing";
import { describe, expect, it, onTestFinished } from "vitest";

const open = () => {
  const world = createTestWorld({ company: "Demir Ticaret" });
  onTestFinished(world.close);
  return world;
};
const keepsFiles = SALON_MIGRATION_CHAIN.some(({ tables }) =>
  tables.some(({ name }) => name === "attachment_file")
);

describe("a backup", () => {
  it("brings the data back as it was", async () => {
    const world = open();
    const company = () => world.call<{ name: string }>(COMPANY_CHANNELS.get);
    const taken = await world.backups.runAutomatic();
    world.call(COMPANY_CHANNELS.save, { name: "Demir Yapı" });
    expect(company().name).toBe("Demir Yapı");
    await world.backups.restore(String(taken?.path));
    expect(company().name).toBe("Demir Ticaret");
  });

  it.runIf(keepsFiles)("brings attached files of every kind back", async () => {
    const world = open();
    const folder = world.attachmentDirectory;
    mkdirSync(folder, { recursive: true });
    const db = new DatabaseSync(join(world.directory, "data", "data.sqlite"));
    const insert = db.prepare(
      `INSERT INTO attachment_file (hash, stored_name, size, mime, extension, kind, created_at)
        VALUES (?, ?, 1, '', ?, 'other', '2026-01-05T09:00:00.000Z')`
    );
    const names = ["pdf", "jpg", "docx", "xlsx", "txt", "xml"].map(
      (extension, index) => {
        const hash = String(index).repeat(64);
        const stored = `${hash}.${extension}`;
        insert.run(hash, stored, extension);
        return stored;
      }
    );
    db.close();
    for (const name of names) writeFileSync(join(folder, name), name);
    const taken = await world.backups.create("manual");
    expect(taken.missing ?? []).toEqual([]);
    rmSync(folder, { recursive: true });
    await world.backups.restore(taken.path);
    expect(
      names.map((name) => readFileSync(join(folder, name), "utf8"))
    ).toEqual(names);
  });
});
