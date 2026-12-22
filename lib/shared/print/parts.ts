import type { TemplateDefinition } from "@handijitcom/doc-template";

import { OUTPUT_NAMES } from "../outputs";

/** An output's template between the company's head and foot. */
const page = (
  code: string,
  source: string,
  {
    paper = "A4",
    kind = "letter",
  }: {
    readonly paper?: TemplateDefinition["paper"];
    readonly kind?: string;
  } = {}
): TemplateDefinition => ({
  key: `salon.${code}${paper === "A4" ? "" : `-${String(paper).toLowerCase()}`}`,
  name: OUTPUT_NAMES[code] as string,
  kind,
  paper,
  source: `{{> letterhead}}\n${source}\n{{> footer}}`,
});

const box = (label: string, value: string, columns = 1): string =>
  `<div class="hd-field${columns === 1 ? "" : ` hd-field--${String(columns)}`}"><div class="hd-field__label">${label}</div><div class="hd-field__value">${value}</div></div>`;

const sign = (title: string, name = ""): string =>
  `<div><span class="hd-sign__title">${title}</span>${name}</div>`;

/** Tables under each other, every cell already in words. */
const SECTIONS = `{{#each sections as section}}
<div class="hd-section">{{section.title}}</div>
<table class="hd-table">
<thead><tr>{{#each section.columns as column}}<th>{{column}}</th>{{/each}}</tr></thead>
<tbody>
{{#each section.rows as row}}
<tr>{{#each row.cells as cell}}<td class="hd-text">{{cell}}</td>{{/each}}</tr>
{{else}}
<tr><td colspan="{{section.span}}">Kayıt yok.</td></tr>
{{/each}}
</tbody>
</table>
{{/each}}`;

/** A document a consumer signs is in 12 points at least (6502 art. 4/1). */
const readable = (source: string): string =>
  `<div style="font-size:12pt;line-height:1.4">${source}</div>`;

export { box, page, readable, SECTIONS, sign };
