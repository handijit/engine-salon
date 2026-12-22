// What a record keeps, a screen asks for: a field no dialog names could only be written by an
// import. A record's dialog without `fields` draws them all, but its lists of rows.
import { ALL_RECORDS } from "@handijitcom/engine-salon";
import { expect, it } from "vitest";

const SOURCES = Object.values(
  import.meta.glob<string>("../lib/react/**/*.{ts,tsx}", {
    query: "?raw",
    import: "default",
    eager: true,
  })
);
/** Written by the screen's own act, not in a form. */
const NOT_ASKED: readonly string[] = [
  // The list of the kind it is added from.
  "card.template",
];

it("asks for every field a record keeps", () => {
  const isNamed = (field: string): boolean =>
    SOURCES.some((source) => source.includes(`"${field}"`));
  const drawsAll = (record: string): boolean =>
    SOURCES.some((source) =>
      (
        source.match(
          new RegExp(`record="${record}"[^]*?(?:/>|fields=)`, "gu")
        ) ?? []
      ).some((tag) => tag.endsWith("/>"))
    );
  const missing = ALL_RECORDS.flatMap((record) =>
    Object.entries(record.fields)
      .filter(
        ([name, field]) =>
          field.readOnly !== true &&
          !isNamed(name) &&
          (field.kind === "rows" || !drawsAll(record.id))
      )
      .map(([name]) => `${record.id}.${name}`)
  );
  expect(missing.filter((field) => !NOT_ASKED.includes(field))).toEqual([]);
});
