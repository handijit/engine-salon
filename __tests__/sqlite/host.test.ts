import {
  defineSectorModule,
  migrateModules,
} from "@handijitcom/engine-kit/sqlite";
import {
  MODULE_LIST,
  defineSalonProgram,
  salonError,
} from "@handijitcom/engine-salon";
import {
  SALON_MIGRATION_CHAIN,
  SALON_TABLES,
} from "@handijitcom/engine-salon/sqlite";
import { createTestWorld } from "@handijitcom/engine-salon/testing";
import type { TestWorldOptions } from "@handijitcom/engine-salon/testing";
import { DatabaseSync } from "node:sqlite";
import { describe, expect, it, onTestFinished } from "vitest";

import { openSalon } from "../support/salon";

const open = (options: TestWorldOptions = {}) => {
  const world = createTestWorld(options);
  onTestFinished(world.close);
  return world;
};

describe("the migration chain", () => {
  it("makes every declared table and changes nothing the second time", () => {
    const db = new DatabaseSync(":memory:");
    migrateModules(db, SALON_MIGRATION_CHAIN);
    const made = db
      .prepare(
        "SELECT name FROM sqlite_master WHERE type = 'table' AND name GLOB 'salon_*'"
      )
      .all()
      .map((row) => String(row["name"]));
    expect(made.sort()).toEqual(
      [...SALON_TABLES.map(({ name }) => name), "salon_schema"].sort()
    );
    // The document's 56 tables, each with the columns its declaration names.
    expect(SALON_TABLES).toHaveLength(56);
    for (const { columns, name } of SALON_TABLES)
      expect(
        db
          .prepare(`PRAGMA table_info(${name})`)
          .all()
          .map((row) => row["name"])
      ).toEqual(expect.arrayContaining(Object.keys(columns)));
    expect(db.prepare("PRAGMA foreign_key_check").all()).toEqual([]);
    expect(
      migrateModules(db, SALON_MIGRATION_CHAIN).every(
        ({ from, to }) => from === to
      )
    ).toBe(true);
  });

  it("brings a file of the step before to a new file's tables, its rows as they were", () => {
    const schemaOf = (db: DatabaseSync) =>
      db
        .prepare(
          "SELECT type, name, sql FROM sqlite_master WHERE name NOT GLOB 'sqlite_*' ORDER BY type, name"
        )
        .all();
    const fresh = new DatabaseSync(":memory:");
    migrateModules(fresh, SALON_MIGRATION_CHAIN);

    const older = new DatabaseSync(":memory:");
    migrateModules(
      older,
      SALON_MIGRATION_CHAIN.map((module) =>
        module.name === "scheduling"
          ? { ...module, steps: module.steps.slice(0, -1) }
          : module.name === "salon"
            ? { ...module, steps: module.steps.slice(0, 3) }
            : module
      )
    );
    const added = (db: DatabaseSync) =>
      db
        .prepare(
          "SELECT COUNT(*) AS n FROM sqlite_master WHERE name IN ('scheduling_calendar_hours', 'salon_cost_change')"
        )
        .get();
    expect(added(older)).toEqual({ n: 0 });
    older.exec(
      `INSERT INTO scheduling_allocation (owner_type, owner_id, resource_id, units, starts_at, ends_at, title, status, prep_min)
       SELECT 'scheduling.plan', 'p1', 'r1', 1, '2026-12-23T10:00', '2026-12-23T11:00', 'Kesim', 'planned', 0`
    );
    const rows = () =>
      older.prepare("SELECT * FROM scheduling_allocation").all();
    const before = rows();
    const moved = migrateModules(older, SALON_MIGRATION_CHAIN).filter(
      ({ from, to }) => from !== to
    );
    expect(moved.map(({ name }) => name)).toEqual(["scheduling", "salon"]);
    expect(added(older)).toEqual({ n: 2 });
    expect(rows()).toEqual(before);
    expect(schemaOf(older)).toEqual(schemaOf(fresh));
    expect(older.prepare("PRAGMA integrity_check").all()).toEqual([
      { integrity_check: "ok" },
    ]);
  });
});

describe("the colour nothing ever wrote", () => {
  it("leaves the tables of a shipped file, its rows staying as they were", () => {
    const db = new DatabaseSync(":memory:");
    migrateModules(
      db,
      SALON_MIGRATION_CHAIN.map((module) =>
        module.name === "salon"
          ? { ...module, steps: module.steps.slice(0, 1) }
          : module
      )
    );
    const coloured = () =>
      db
        .prepare(
          `SELECT t.name AS name FROM sqlite_master t, pragma_table_info(t.name) c
           WHERE t.name GLOB 'salon_*' AND c.name = 'color_role' ORDER BY t.name`
        )
        .all()
        .map(({ name }) => String(name));
    const tables = coloured();
    expect(tables).toHaveLength(3);
    db.exec("PRAGMA foreign_keys = OFF; PRAGMA ignore_check_constraints = ON");
    // One row in each, every column that must be there filled with something.
    for (const table of tables) {
      const needed = db
        .prepare(`PRAGMA table_info(${table})`)
        .all()
        .filter(
          (column) => column["notnull"] === 1 && column["dflt_value"] === null
        )
        .map(({ name }) => String(name));
      db.prepare(
        `INSERT INTO ${table} (${needed.join(", ")}) VALUES (${needed.map(() => "?").join(", ")})`
      ).run(...needed.map((name) => `${name}-1`));
    }
    const rows = () =>
      tables.map((table) =>
        db
          .prepare(`SELECT * FROM ${table}`)
          .all()
          .map((row) =>
            Object.fromEntries(
              Object.entries(row).filter(([name]) => name !== "color_role")
            )
          )
      );
    const before = rows();
    migrateModules(db, SALON_MIGRATION_CHAIN);
    expect(coloured()).toEqual([]);
    expect(rows()).toEqual(before);
  });
});

/** What every row says of itself, taken from one the package made. */
const COMMON = "created_at, updated_at";

describe("the cards of a file made when each had to have a rate", () => {
  it("lose the company's own and keep another", () => {
    const db = new DatabaseSync(":memory:");
    migrateModules(
      db,
      SALON_MIGRATION_CHAIN.map((module) =>
        module.name === "salon"
          ? { ...module, steps: module.steps.slice(0, 1) }
          : module
      )
    );
    const add = db.prepare(
      `INSERT INTO product_product (id, code, code_key, name, base_unit_id, vat_rate, ${COMMON})
       SELECT ?, ?, ?, ?, id, ?, ${COMMON} FROM product_unit LIMIT 1`
    );
    add.run("a".repeat(36), "A", "a", "Krem", 2_000);
    add.run("b".repeat(36), "B", "b", "Kitap", 1_000);
    migrateModules(db, SALON_MIGRATION_CHAIN);
    expect(
      db
        .prepare("SELECT vat_rate AS rate FROM product_product ORDER BY id")
        .all()
    ).toEqual([{ rate: null }, { rate: 1_000 }]);
  });
});

describe("the data process", () => {
  it("asks for the first start once and keeps its answer over a restart", () => {
    const world = open();
    expect(world.call("shell.firstRun")).toMatchObject({
      due: true,
      company: { name: "Örnek İşletme" },
    });
    world.call("shell.firstRun.done");
    world.restart();
    expect(world.call("shell.firstRun")).toMatchObject({ due: false });
  });

  it("keeps a setting under its version", () => {
    const world = open();
    world.call("core.settings.save", { key: "shell.zoom", value: 2 });
    expect(world.call("core.settings.get", { keys: ["shell.zoom"] })).toEqual({
      "shell.zoom": { value: 2, version: 1 },
    });
    expect(
      world.refusal("core.settings.save", {
        key: "shell.zoom",
        value: 3,
        version: 7,
      })
    ).toBe("VERSION_CONFLICT");
  });

  it("loads and removes the sector's sample", () => {
    const world = open({
      sector: {
        sample: (call) => {
          call("core.settings.save", { key: "sample.note", value: "örnek" });
        },
      },
    });
    const note = (): unknown =>
      world.call<Record<string, { value: unknown }>>("core.settings.get", {
        keys: ["sample.note"],
      })["sample.note"]?.value;
    // A setting is no record: it is not counted, and goes with the sample all the same.
    expect(world.call("sample.load")).toEqual({ rows: 0 });
    expect(note()).toBe("örnek");
    world.call("sample.clear");
    expect(note()).toBeNull();
    expect(open().call("sample.load")).toEqual({ rows: 0 });
  });

  it("answers the reports, the search and the transfer", () => {
    const world = open({ now: () => Date.parse("2026-12-22T09:00:00Z") });
    expect(world.call("dashboard.report.list")).toBeInstanceOf(Array);
    expect(world.call("shell.search", { text: "yok" })).toEqual([]);
    // Marks alone are no words to look for.
    expect(world.call("shell.search", { text: "-" })).toEqual([]);
    expect(world.call("transfer.export.tables")).toBeInstanceOf(Array);
    expect(
      world.refusal("outputs.render", { output: "yok", record: "1" })
    ).toBe("NOT_FOUND");
    expect(world.refusal("outputs.merge", { items: [] })).toBe("INVALID");
    expect(
      world.refusal("outputs.merge", {
        items: [{ output: "yok", record: "1" }],
      })
    ).toBe("NOT_FOUND");
  });

  it("refuses the operations of a module the program lacks", () => {
    const world = open({
      program: defineSalonProgram({
        id: "az",
        name: "Az",
        glyph: "program-frame",
        modules: MODULE_LIST.filter((module) => module !== "dashboard"),
      }),
    });
    expect(world.refusal("dashboard.report.list")).toBe("ENGINE_MODULE_OFF");
  });

  it("is set up once as the kind of business it is, with its words and its lists", () => {
    const program = defineSalonProgram({
      id: "kuafor",
      name: "Kuafor",
      glyph: "program-frame",
      setup: {
        label: "İşletmenin türü",
        options: [
          { value: "women", label: "Kadın kuaförü" },
          {
            value: "barber",
            label: "Berber",
            menu: ["today", "clients", "reports"],
            primary: "walkIn",
            terms: { client: "Misafir" },
          },
        ],
      },
    });
    const told: unknown[] = [];
    const world = open({
      program,
      now: () => Date.parse("2026-12-22T09:00:00Z"),
      sector: {
        operations: (opened) => ({
          "sector.word": () => opened.program.term("client"),
          "sector.text": () => opened.program.text({ term: "client" }),
          "sector.fails": () => ({ ok: false, message: "olmadı" }),
        }),
        setup: (call, context) => {
          told.push(context, call("sector.word"));
          call("core.staff-role:save", { label: "Sakal ustası" });
          if (context.chosen.includes("women")) call("sector.fails");
        },
        sample: (_, { chosen }) => {
          told.push(chosen);
        },
      },
    });
    expect(world.refusal("shell.setup", { chosen: ["spa"] })).toBe("INVALID");
    // What the sector could not write undoes the choice with it.
    expect(world.refusal("shell.setup", { chosen: ["women"] })).toBe("INVALID");
    told.length = 0;
    expect(world.call("shell.setup", { chosen: ["barber"] })).toEqual({
      done: true,
      chosen: ["barber"],
    });
    expect(world.call("shell.setup", { chosen: ["women"] })).toEqual({
      done: false,
      chosen: ["barber"],
    });
    expect(world.call("sector.text")).toBe("Misafir");
    world.call("sample.load");
    expect(told).toEqual([
      { chosen: ["barber"], today: "2026-12-22" },
      "Misafir",
      ["barber"],
    ]);
    expect(open().call("shell.setup", { chosen: [] })).toEqual({
      done: true,
      chosen: [],
    });
    expect(program.as(["barber"])).toMatchObject({
      menu: ["today", "clients", "reports"],
      primary: "walkIn",
    });
    expect(program.as([])).toBe(program);
  });

  it("takes a sector's tables and operations", () => {
    const world = open({
      sector: {
        modules: [
          defineSectorModule("deneme", {
            tables: [],
            steps: ["CREATE TABLE paket_deneme_not (id TEXT PRIMARY KEY);"],
          }),
        ],
        operations: ({ clock }) => ({ "sector.today": () => clock.today() }),
      },
    });
    expect(world.call("sector.today")).toMatch(/^\d{4}-\d\d-\d\d$/);
    expect(world.read("SELECT id FROM paket_deneme_not")).toEqual([]);
  });

  it("S18: takes the whole write back when a sector's hook refuses it", () => {
    const salon = openSalon({
      sector: {
        operations: ({ hooks }) => {
          hooks.events.on("salon.receipt.closed", () => {
            throw salonError("CONFLICT", "Seri numarası yazılmadan kapanmaz.");
          });
          return {};
        },
      },
    });
    const receipt = salon.receipt(salon.client("Derya Kaya"), [
      salon.service("Kesim", 500),
    ]);
    const written = () => [
      salon.read("SELECT * FROM salon_receipt"),
      salon.read("SELECT * FROM treasury_movement"),
      salon.read("SELECT * FROM commercialdocument_document"),
      salon.read("SELECT * FROM party_movement"),
    ];
    const before = written();
    expect(
      salon.refusal("billing.receipt.pay", {
        receipt,
        payments: [{ method: "cash", amount: 50_000 }],
      })
    ).toBe("CONFLICT");
    expect(written()).toEqual(before);
  });

  it("never keeps an empty message text", () => {
    const world = open();
    const key = "messaging.text.deneme";
    expect(world.refusal("core.settings.save", { key, value: " " })).toBe(
      "INVALID"
    );
  });

  it("prints an output under the company's letterhead", () => {
    const world = open({
      company: "Demir Ticaret",
      sector: {
        operations: ({ outputs }) => {
          outputs.register({
            code: "deneme",
            layouts: {
              A5: {
                key: "deneme",
                name: "Deneme",
                kind: "receipt",
                paper: "A5",
                source: "{{> letterhead}}<p>{{note}}</p>",
              },
            },
            title: () => "Deneme",
            data: (record, company) => ({
              company,
              document: { title: "DENEME", subtitle: "" },
              note: `Kayıt ${record}`,
            }),
          });
          return {
            "sector.saved": () => ({ ok: true, row: { id: "7" } }),
            "sector.none": () => null,
            "sector.count": () => ({ ok: true, rows: 2 }),
          };
        },
      },
    });
    const { html } = world.call<{ html: string }>("outputs.render", {
      output: "deneme",
      record: "12",
    });
    expect(html).toContain("Demir Ticaret");
    expect(html).toContain("Kayıt 12");
    // A record's save answers its row, a value of its own is answered as it is.
    expect(world.call("sector.saved")).toEqual({ id: "7" });
    expect(world.call("sector.none")).toBeNull();
    expect(world.call("sector.count")).toEqual({ ok: true, rows: 2 });
    expect(world.refusal("sector.none")).toBeUndefined();
  });

  it("says why a file does not open", () => {
    const broken = defineSectorModule("deneme", {
      tables: [],
      steps: ["BU SQL DEĞİL"],
    });
    expect(() => createTestWorld({ sector: { modules: [broken] } })).toThrow();
  });

  it("opens a program without a till", () => {
    const world = open({
      program: defineSalonProgram({
        id: "deneme",
        name: "Deneme",
        glyph: "program-frame",
        modules: ["core", "shell"],
      }),
    });
    expect(world.refusal("billing.pending")).toBe("ENGINE_MODULE_OFF");
    // Its day has nothing to prepare.
    world.call("shell.day.start");
  });

  it("throws a fault with its code", () => {
    const world = open();
    expect(() => world.call("no.such.operation")).toThrow();
    world.call("core.settings.save", { key: "a", value: 1 });
    expect(() =>
      world.call("core.settings.save", { key: "a", value: 1, version: 9 })
    ).toThrow(/core\.settings\.save/);
    // A refusal of a field names it.
    expect(() => world.call("party.client:save", { name: "" })).toThrow(
      /name: /
    );
    // A number alone names nobody it could be the same person as.
    expect(() =>
      world.call("party.client:save", { phone: "0532 111 22 33" })
    ).toThrow(/name: /);
  });
});
