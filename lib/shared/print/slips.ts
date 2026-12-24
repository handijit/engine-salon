import type { TemplateDefinition } from "@handijitcom/doc-template";

import { box, page, SECTIONS } from "./parts";

const LEFT = `<p><strong>{{client}}</strong><br>{{name}}</p>
<table class="hd-table">
<thead><tr><th>Hizmet</th><th class="num">Kalan</th></tr></thead>
<tbody>{{#each lines as line}}<tr><td>{{line.name}}</td><td class="num">{{line.left}} / {{line.sessions}}</td></tr>{{/each}}</tbody>
</table>
{{#if frozenUntil}}<p>Paket {{frozenUntil | day}} gününe kadar donduruldu.</p>{{/if}}
{{#if expiresOn}}<p>Son kullanma: {{expiresOn | day}}</p>{{/if}}
{{#if nextOn}}<p>Sıradaki randevunuz: {{nextOn}}</p>{{/if}}
{{#if balance}}<p>Toplam borcunuz: {{balance | money}}</p>{{/if}}`;

/** What is left of a package (Kalan seans fişi). */
const SESSIONS_LEFT: Readonly<Record<string, TemplateDefinition>> = {
  "receipt-80": page("sessions-left", LEFT, {
    paper: "receipt-80",
    kind: "slip",
  }),
  A5: page("sessions-left", LEFT, { paper: "A5", kind: "slip" }),
};

/** What was done: a colour's formula, how a cut is liked. */
const COLOR_CARD = page(
  "color-card",
  `<div class="hd-boxes">
${box("{{clientLabel}}", "{{client}}", 2)}
${box("TARİH", "{{on | day}}")}
${box("YAPAN", '{{staff | default:"–"}}')}
</div>
{{#if materials}}<table class="hd-table">
<thead><tr><th>Ürün</th><th class="num">Miktar</th></tr></thead>
<tbody>{{#each materials as material}}<tr><td>{{material.name}}</td><td class="num">{{material.amount}}</td></tr>{{/each}}</tbody>
</table>{{/if}}
{{#if answers}}<table class="hd-table"><tbody>
{{#each answers as answer}}<tr><td>{{answer.label}}</td><td class="hd-text">{{answer.value}}</td></tr>{{/each}}
</tbody></table>{{else}}<p class="hd-text">{{summary}}</p>{{/if}}
{{#if reason}}<p class="hd-note">Değişiklik nedeni: {{reason}}</p>{{/if}}`,
  { paper: "A5", kind: "slip" }
);

/** What to mind before and after (Bilgi notu). */
const INFO_NOTE = page(
  "info-note",
  `<p><strong>{{client}}</strong>{{#if on}} · {{on | day}}{{/if}}</p>
{{#each services as service}}<h3>{{service.name}}</h3><p class="hd-text">{{service.care}}</p>{{/each}}
<p>Beklenmeyen kızarıklık, şişlik, su toplama ya da ağrı olursa bizi arayınız{{#if phone}}: {{phone}}{{/if}}. Belirti sürer ya da artarsa hekime başvurunuz.</p>`,
  { paper: "A5", kind: "slip" }
);

/** The lists for the wall and the telephone. */
const listOf = (code: string): TemplateDefinition =>
  page(code, SECTIONS, { kind: "report" });
const DAY_SCHEDULE = listOf("day-schedule");
const CALL_LIST = listOf("call-list");

/** The day of an event: who works on whom, from when to when. */
const EVENT_PLAN = page(
  "event-plan",
  `<div class="hd-boxes">
${box("{{clientLabel}}", "{{client}}", 2)}
${box("GÜN VE SAAT", "{{eventOn | day}}{{#if eventTime}}, {{eventTime}}{{/if}}")}
${box("YER", '{{venue | default:"–"}}')}
</div>
${SECTIONS}
{{#if note}}<p class="hd-text">{{note}}</p>{{/if}}`,
  { kind: "report" }
);

export {
  CALL_LIST,
  COLOR_CARD,
  DAY_SCHEDULE,
  EVENT_PLAN,
  INFO_NOTE,
  SESSIONS_LEFT,
};
