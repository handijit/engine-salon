// A button that drops its work's promise (`onClick={() => void …}`) stands still until the answer
// and takes a second press. It returns the promise, or says itself that it is at work.
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

import { expect, it } from "vitest";

const ROOT = join(import.meta.dirname, "../../lib/react");
const HANDLER = "on(?:Click|Select|Print|Export|Step|RowActivate)";
const DROPPED = new RegExp(
  [
    // A button's own handler, or the one given to a page's step, menu, list, tile or row.
    `${HANDLER}(?:=\\{|: )(?:\\([^)]*\\)|\\w+) =>\\s*void (?=\\w)`,
    // One in a row, which first keeps the press from opening the row.
    String.raw`stopPropagation\(\);\s*(?:const [^;]*;\s*)?void (?=\w)`,
    // One written apart and given by its name.
    String.raw`\): void =>\s*void (?=(?:act|press|print|excel|call)\()`,
  ].join("|"),
  "g"
);

it("has no button that drops the promise of its work", () => {
  const found = readdirSync(ROOT, { recursive: true, encoding: "utf8" })
    .filter((file) => file.endsWith(".tsx"))
    .flatMap((file) => {
      const text = readFileSync(join(ROOT, file), "utf8");
      return [...text.matchAll(DROPPED)]
        .filter(
          // A message's own action goes with its press.
          ({ index }) =>
            !/action: \{\s*label: [^{}]*$/.test(text.slice(0, index))
        )
        .map(({ index }) => `${file}: ${text.slice(index, index + 60)}`);
    });
  expect(found).toEqual([]);
});
