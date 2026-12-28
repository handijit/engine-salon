import type { Answer, Field } from "@handijitcom/domain-dynamic-form";
import { prefillAnswers, printAnswers } from "@handijitcom/domain-dynamic-form";
import { createStore } from "@handijitcom/data/sqlite";
import { CARD_TEMPLATE, salonError } from "@handijitcom/engine-salon";
import { formatQuantity } from "@handijitcom/app-kit";
import { needClient } from "./client-row";

import type { FormKeeper } from "./form-keeper";
import { SALON_TABLE } from "./schema";
import type { SalonWorld } from "./world";

/** A material of a card and how much of it, in grams, millilitres or pieces (qty4). */
type Material = { readonly product: string; readonly qty: number };

type CardRow = {
  readonly id: string;
  readonly version: number;
  readonly client_id: string;
  readonly template_id: string;
  readonly appointment_id: string | null;
  readonly card_on: string;
  readonly staff_id: string | null;
  readonly attribute_code: string;
  readonly dynamicform_response_id: string | null;
  readonly materials_json: readonly Material[];
  readonly summary: string;
  readonly change_reason: string;
};

type CardTemplate = {
  readonly id: string;
  readonly name: string;
  readonly kind: string;
  readonly template: string;
  readonly has_materials: boolean;
  readonly prefill: boolean;
  readonly reason_on_change: boolean;
  readonly per_attribute: boolean;
};

type CardWrite = {
  /** The card being changed; null for a new one. */
  readonly card: string | null;
  readonly client: string;
  readonly template: string;
  readonly appointment: string | null;
  readonly attribute: string;
  readonly staff: string | null;
  readonly answers: Readonly<Record<string, unknown>>;
  readonly materials: readonly Material[];
  readonly reason: string;
  readonly copiedFrom?: string;
};

/** The cards of what was done: opening one with the last one's, writing it, what an appointment needs. */
type Cards = {
  readonly need: (cardId: string) => CardRow;
  readonly template: (templateId: string) => CardTemplate;
  readonly start: (asked: {
    readonly client: string;
    readonly template: string;
    readonly attribute: string;
  }) => {
    readonly template: CardTemplate;
    readonly fields: readonly Field[];
    readonly answers: Readonly<Record<string, unknown>>;
    readonly materials: readonly Material[];
    readonly last: string | null;
  };
  readonly edit: (cardId: string) => {
    readonly template: CardTemplate;
    readonly fields: readonly Field[];
    readonly answers: Readonly<Record<string, unknown>>;
    readonly materials: readonly Material[];
    readonly card: CardRow;
  };
  readonly write: (input: CardWrite) => string;
  /** The last cards of a client, the latest first, each as its reader sees it. */
  readonly recent: (asked: {
    readonly client: string;
    readonly template?: string | undefined;
    readonly attribute?: string | undefined;
    readonly limit: number;
  }) => readonly Readonly<Record<string, unknown>>[];
  /** The cards an appointment's services are written on, each with the one written. */
  readonly ofAppointment: (appointmentId: string) => readonly {
    readonly template: string;
    readonly name: string;
    readonly attribute: string;
    readonly region: string | null;
    readonly isRequired: boolean;
    readonly card: string | null;
  }[];
};

/** One, in the scale a number is kept in. */
const WHOLE = 10_000;

/** A stored card with its materials read. */
const asCard = (row: Readonly<Record<string, unknown>>): CardRow =>
  ({
    ...row,
    materials_json: JSON.parse(row["materials_json"] as string) as Material[],
  }) as unknown as CardRow;

const plain = (
  answers: Readonly<Record<string, Answer>>
): Record<string, unknown> =>
  Object.fromEntries(
    Object.entries(answers).map(([code, { value }]) => [code, value])
  );

/** A number whose unit is this counts on the counter of the visit's device. */
const SHOTS_UNIT = "atış";

/** What a product's content is counted in: by volume when its name says so, else weighed. */
const contentUnit = (name: string): "gr" | "ml" =>
  /(?:^|[\s\d])(?:ml|cl|lt|l|litre)(?![\p{L}\d])/iu.test(name) ? "ml" : "gr";

/** How many shots a card says were given. */
const shotsOf = (
  fields: readonly Field[],
  answers: Readonly<Record<string, Answer>>
): number =>
  fields.reduce((sum, field) => {
    const value = answers[field.code]?.value;
    return field.kind === "number" &&
      field.unit.toLocaleLowerCase("tr-TR") === SHOTS_UNIT &&
      typeof value === "number"
      ? sum + Math.max(0, Math.round(value / WHOLE))
      : sum;
  }, 0);

const createCards = (world: SalonWorld, keeper: FormKeeper): Cards => {
  const { clock, data, hooks, lists } = world;
  const { db } = data;
  const cards = createStore(data, SALON_TABLE.card);

  const need = (cardId: string): CardRow => {
    const row = cards.get(cardId);
    if (row === undefined) throw salonError("NOT_FOUND", "Kayıt bulunamadı.");
    return asCard(row);
  };
  const template: Cards["template"] = (templateId) => {
    const row = world.record(CARD_TEMPLATE.id).get(templateId);
    if (row === null)
      throw salonError("NOT_FOUND", "Hazır kayıt bulunamadı.", "template");
    return row as unknown as CardTemplate;
  };
  const last = (
    client: string,
    templateId: string,
    attribute: string,
    except = ""
  ): CardRow | null => {
    const [row] = cards.list({
      where:
        "client_id = ? AND template_id = ? AND attribute_code = ? AND dynamicform_response_id IS NOT NULL AND id <> ?",
      params: [client, templateId, attribute, except],
      orderBy: "card_on DESC, created_at DESC, id DESC",
      limit: 1,
    });
    return row === undefined ? null : asCard(row);
  };

  const answersOf = (card: CardRow) =>
    keeper.read(card.dynamicform_response_id as string);

  /** The product's name and the word its amount is written with. */
  const materialOf = ({ product, qty }: Material) => {
    const row = db
      .prepare(
        `SELECT p.name AS name, f.content_qty AS content FROM product_product p
         JOIN salon_product_profile f ON f.product_id = p.id WHERE p.id = ?`
      )
      .get(product) as { name: string; content: number | null } | undefined;
    if (row === undefined)
      throw salonError("NOT_FOUND", "Ürün bulunamadı.", "materials");
    const amount = `${formatQuantity(qty as never, 2)} ${row.content === null ? "adet" : contentUnit(row.name)}`;
    return {
      product,
      qty,
      name: row.name,
      amount,
      text: `${row.name} ${amount}`,
    };
  };

  /** The card in one line, for the lists, the calendar's mark and the search. */
  const summaryOf = (
    fields: readonly Field[],
    answers: Readonly<Record<string, Answer>>,
    materials: readonly Material[]
  ): string =>
    [
      ...materials.map((material) => materialOf(material).text),
      ...printAnswers(
        fields.filter(({ code }) => Object.hasOwn(answers, code)),
        answers
      ).map(({ label, value }) => `${label}: ${value}`),
    ]
      .join(" · ")
      .slice(0, 1000);

  const start: Cards["start"] = ({ client, template: wanted, attribute }) => {
    const row = template(wanted);
    const fields = keeper.fieldsOf(row.template);
    const before = row.prefill ? last(client, wanted, attribute) : null;
    const response = before === null ? null : answersOf(before);
    return {
      template: row,
      fields,
      answers:
        response === null
          ? {}
          : prefillAnswers(fields, response.answers, response.revision.fields)
              .answers,
      materials: before?.materials_json ?? [],
      last: before?.id ?? null,
    };
  };

  const write: Cards["write"] = (input) => {
    const kept = input.card === null ? null : need(input.card);
    const row = template(input.template);
    needClient(world, input.client);
    if (kept !== null && kept.dynamicform_response_id === null)
      throw salonError(
        "WRONG_STATUS",
        "Eski kayıt yalnız özetiyle durur; yenisini ekleyin."
      );
    if (input.appointment !== null) {
      const visit = db
        .prepare(
          "SELECT client_id AS client FROM salon_appointment WHERE id = ? AND deleted_at IS NULL"
        )
        .get(input.appointment) as { client: string | null } | undefined;
      if (visit?.client !== input.client)
        throw salonError("INVALID", "Bu randevu başka birinin.", "appointment");
    }
    if (input.materials.some(({ qty }) => qty <= 0))
      throw salonError("INVALID", "Malzemenin miktarını yazın.", "materials");
    const products = new Set(input.materials.map(({ product }) => product));
    if (products.size < input.materials.length)
      throw salonError(
        "INVALID",
        "Bir ürün iki kez yazılmış; miktarını artırın.",
        "materials"
      );
    const materials = row.has_materials
      ? input.materials.map(({ product, qty }) => ({ product, qty }))
      : [];
    const before = last(
      input.client,
      input.template,
      input.attribute,
      kept?.id ?? ""
    );
    const response = keeper.answer({
      template: row.template,
      response: kept?.dynamicform_response_id ?? null,
      client: input.client,
      values: input.answers,
    });
    const { answers, revision } = keeper.read(response);
    if (
      row.reason_on_change &&
      input.reason === "" &&
      before !== null &&
      (JSON.stringify(plain(answersOf(before).answers)) !==
        JSON.stringify(plain(answers)) ||
        JSON.stringify(before.materials_json) !== JSON.stringify(materials))
    )
      throw salonError(
        "INVALID",
        "Son ayardan farklı; değişikliğin nedenini yazın.",
        "reason"
      );
    const values = {
      client_id: input.client,
      template_id: input.template,
      appointment_id: input.appointment,
      staff_id: input.staff,
      attribute_code: input.attribute,
      dynamicform_response_id: response,
      materials_json: materials,
      summary: summaryOf(revision.fields, answers, materials),
      change_reason: input.reason,
      shots: shotsOf(revision.fields, answers),
    };
    if (kept !== null)
      hooks.events.emit({ type: "salon.card.removed", cardId: kept.id });
    const cardId = (
      kept === null
        ? cards.insert({
            ...values,
            card_on: clock.today(),
            copied_from_id: input.copiedFrom ?? null,
          })
        : cards.update(kept.id, kept.version, values)
    )["id"] as string;
    hooks.events.emit({ type: "salon.card.saved", cardId });
    return cardId;
  };

  const recent: Cards["recent"] = ({
    client,
    template: wanted,
    attribute,
    limit,
  }) =>
    db
      .prepare(
        `SELECT c.id AS id, c.version AS version, c.card_on AS "on", c.template_id AS template, t.name AS name, t.kind AS kind,
           c.attribute_code AS attribute, c.summary AS summary, c.change_reason AS reason,
           c.dynamicform_response_id AS response, c.materials_json AS materials, e.name AS staff,
           c.appointment_id AS appointment
         FROM salon_card c JOIN salon_card_template t ON t.id = c.template_id
         LEFT JOIN employee_staff e ON e.id = c.staff_id
         WHERE c.client_id = ?1 AND c.deleted_at IS NULL AND (?2 = '' OR c.template_id = ?2)
           AND (?3 IS NULL OR c.attribute_code = ?3)
         ORDER BY c.card_on DESC, c.created_at DESC, c.id DESC LIMIT ?4`
      )
      .all(client, wanted ?? "", attribute ?? null, limit)
      .map((raw) => {
        const row = raw as {
          response: string | null;
          materials: string;
          attribute: string;
        };
        const response =
          row.response === null ? null : keeper.read(row.response);
        return {
          ...(raw as object),
          region: lists.labelOf("attribute", row.attribute),
          materials: (JSON.parse(row.materials) as Material[]).map(materialOf),
          answers:
            response === null
              ? []
              : printAnswers(response.revision.fields, response.answers),
          isOld: response === null,
        };
      });

  const ofAppointment: Cards["ofAppointment"] = (appointmentId) => {
    const seen = new Map<
      string,
      ReturnType<Cards["ofAppointment"]>[number] & { isRequired: boolean }
    >();
    const rows = db
      .prepare(
        `SELECT t.id AS template, t.name AS name, t.per_attribute AS perAttribute,
           p.attribute_code AS attribute, w.required_on_close AS isRequired
         FROM salon_appointment_step p
         JOIN salon_service_card w ON w.service_id = p.service_id AND w.deleted_at IS NULL
         JOIN salon_card_template t ON t.id = w.template_id AND t.deleted_at IS NULL
         WHERE p.appointment_id = ? AND p.deleted_at IS NULL ORDER BY p.seq, t.name_sort`
      )
      .all(appointmentId) as {
      template: string;
      name: string;
      perAttribute: number;
      attribute: string;
      isRequired: number;
    }[];
    for (const row of rows) {
      const attribute = row.perAttribute === 1 ? row.attribute : "";
      const key = `${row.template} ${attribute}`;
      const isRequired =
        row.isRequired === 1 || seen.get(key)?.isRequired === true;
      const written = cards.list({
        where: "appointment_id = ? AND template_id = ? AND attribute_code = ?",
        params: [appointmentId, row.template, attribute],
        limit: 1,
      })[0];
      seen.set(key, {
        template: row.template,
        name: row.name,
        attribute,
        region: lists.labelOf("attribute", attribute),
        isRequired,
        card: (written?.["id"] ?? null) as string | null,
      });
    }
    return [...seen.values()];
  };

  return {
    need,
    template,
    start,
    edit: (cardId) => {
      const card = need(cardId);
      const row = template(card.template_id);
      if (card.dynamicform_response_id === null)
        throw salonError(
          "WRONG_STATUS",
          "Eski kayıt yalnız özetiyle durur; yenisini ekleyin."
        );
      const { answers, revision } = answersOf(card);
      return {
        template: row,
        fields: revision.fields,
        answers: plain(answers),
        materials: card.materials_json,
        card,
      };
    },
    write,
    recent,
    ofAppointment,
  };
};

export type { CardRow, Cards, CardWrite, Material };
export { createCards };
