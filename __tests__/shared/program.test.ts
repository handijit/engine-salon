import {
  defineSalonProgram,
  isExported,
  isImported,
  MENU_ITEMS,
  MESSAGE_TEXTS,
  MODULE_LIST,
  OUTPUT_NAMES,
  RECORDS,
  salonReports,
  SERVICE_RECORDS,
  SETTING_DEFAULTS,
  SALON_CHANNELS,
} from "@handijitcom/engine-salon";
import { describe, expect, it } from "vitest";

const SPEC = { id: "deneme", name: "Deneme", glyph: "program-frame" };

describe("a program on the engine", () => {
  it("has the engine's whole menu and every module unless its sector names fewer", () => {
    const program = defineSalonProgram(SPEC);
    expect(program.menu).toEqual(MENU_ITEMS);
    expect(program.modules).toEqual(MODULE_LIST);
    expect(program.isModuleOn("core")).toBe(true);
    expect(program.isModuleOn("unknown")).toBe(false);
  });

  it("refuses a module set that lacks what one of its modules needs", () => {
    expect(() =>
      defineSalonProgram({
        ...SPEC,
        modules: MODULE_LIST.filter((module) => module !== "core"),
      })
    ).toThrow(TypeError);
  });

  it("refuses a value list the engine does not know", () => {
    expect(() =>
      defineSalonProgram({ ...SPEC, lists: { colours: [] } as never })
    ).toThrow(/colours/);
  });

  it("takes the sector's settings and refuses one the engine does not know", () => {
    expect(
      defineSalonProgram({
        ...SPEC,
        settings: { "packages.refundDays": 7 },
      }).settings
    ).toMatchObject({ "packages.refundDays": 7, "calendar.cancelHours": 24 });
    expect(() =>
      defineSalonProgram({ ...SPEC, settings: { "color.theme": "x" } })
    ).toThrow(/color.theme/);
  });

  it("says the engine's words the sector's way", () => {
    const program = defineSalonProgram({
      ...SPEC,
      terms: {
        client: "Danışan",
        "client.plural": "Danışanlar",
        "client.acc": "danışanı",
        "client.dat": "danışana",
      },
    });
    expect(program.term("client")).toBe("Danışan");
    expect(program.lookup("client.plural")).toBe("Danışanlar");
    expect(program.lookup("unknown")).toBeUndefined();
    expect(program.text({ term: "client" })).toBe("Danışan");
    expect(program.text("Ad")).toBe("Ad");
    expect(program.terms["client.acc"]).toBe("danışanı");
    expect(program.term("client.dat")).toBe("danışana");
  });

  it("shows only the parts of the business it was set up as", () => {
    const whole = defineSalonProgram(SPEC);
    expect(whole.shows("packages")).toBe(true);
    expect(whole.shows("regions")).toBe(true);
    const base = defineSalonProgram({
      ...SPEC,
      parts: [],
      setup: {
        label: "Hizmet alanları",
        multiple: true,
        options: [
          { value: "laser", label: "Lazer", parts: ["regions", "skinTypes"] },
          { value: "spa", label: "Spa" },
          {
            value: "barber",
            label: "Berber",
            menu: ["today", "till", "reports"],
          },
        ],
      },
    });
    expect(base.shows("regions")).toBe(false);
    expect(base.as(["spa"]).shows("skinTypes")).toBe(false);
    expect(base.as(["spa", "laser"]).shows("skinTypes")).toBe(true);
    expect(base.as(["spa"]).shows("packages")).toBe(true);
    expect(base.as(["barber"]).shows("packages")).toBe(false);
  });
});

describe("the engine's lists", () => {
  it("keeps the outputs to main and guards every write", () => {
    expect(SALON_CHANNELS.all).toContain("core.settings.get");
    expect(SALON_CHANNELS.all).not.toContain("outputs.render");
    expect(SALON_CHANNELS.internal).toContain("outputs.render");
    expect(SALON_CHANNELS.writes).toContain("core.settings.save");
    expect(SALON_CHANNELS.writes).not.toContain("dashboard.report.page");
  });

  it("puts every record and report in a module of the engine", () => {
    for (const { module } of [...RECORDS, ...SERVICE_RECORDS])
      expect(MODULE_LIST).toContain(module);
    for (const { group } of salonReports(
      (key) => key,
      () => "2026-12-22"
    ))
      expect(MODULE_LIST).toContain(group);
  });

  it("has a default for every message text, with only the marks the text fills", () => {
    for (const { setting, marks } of MESSAGE_TEXTS) {
      const known = new Set([...marks, "müşteri", "firma", "telefon"]);
      const used = [
        ...String(SETTING_DEFAULTS[setting]).matchAll(/\{([^}]+)\}/gu),
      ].map((match) => match[1] as string);
      expect(used.filter((mark) => !known.has(mark))).toEqual([]);
    }
  });

  it("exports and imports the records that say how", () => {
    expect(isExported({ export: { columns: ["name"] } })).toBe(true);
    expect(isExported({})).toBe(false);
    expect(isExported({ export: false })).toBe(false);
    expect(isImported({ import: {} })).toBe(true);
    expect(isImported({})).toBe(false);
    expect(isImported({ import: false })).toBe(false);
  });

  it("names every output", () => {
    for (const name of Object.values(OUTPUT_NAMES)) expect(name).not.toBe("");
  });
});
