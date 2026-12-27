import { CARD, CARD_TEMPLATE, salonError } from "@handijitcom/engine-salon";
import type { FormFieldRow } from "@handijitcom/engine-salon";
import type { RecordService } from "@handijitcom/engine-kit";
import { operation, operationTable } from "@handijitcom/engine-kit/sqlite";
import type { OperationTable } from "@handijitcom/engine-kit/sqlite";
import { z } from "zod";

import type { Cards } from "../cards";
import type { FormKeeper } from "../form-keeper";
import { id } from "../input";
import { freeName, named } from "../names";
import { replaceChildren, tableRecord } from "@handijitcom/engine-kit/sqlite";
import type { SalonWorld } from "../world";
import { SALON_TABLE } from "../schema";

/** How many cards stand side by side. */
const RECENT = 3;

const templateRecord = (
  { data }: SalonWorld,
  keeper: FormKeeper
): RecordService =>
  tableRecord(data, {
    table: SALON_TABLE.card_template,
    select: `t.name AS name, t.kind AS kind, t.dynamicform_template_id AS template,
      t.has_materials AS has_materials, t.prefill_from_last AS prefill,
      t.reason_on_change AS reason_on_change, t.per_attribute AS per_attribute`,
    booleans: ["has_materials", "prefill", "reason_on_change", "per_attribute"],
    read: (row) => ({
      fields: keeper.rowsOf(row["template"] as string),
      services: (
        data.db
          .prepare(
            `SELECT service_id AS service, required_on_close AS required FROM salon_service_card
           WHERE template_id = ? AND deleted_at IS NULL ORDER BY created_at, id`
          )
          .all(row.id) as Record<string, unknown>[]
      ).map((service) => ({
        ...service,
        required: service["required"] === 1,
      })),
    }),
    write: ({ value, previous }) => {
      const name = value("name") as string;
      freeName(data, "salon_card_template", name, previous);
      return {
        ...named(name),
        kind: value("kind"),
        dynamicform_template_id: keeper.keep(
          (previous?.["template"] ?? null) as string | null,
          name,
          "card",
          value("fields") as readonly FormFieldRow[]
        ).id,
        has_materials: value("has_materials"),
        prefill_from_last: value("prefill"),
        reason_on_change: value("reason_on_change"),
        per_attribute: value("per_attribute"),
      };
    },
    saved: (templateId, { value }) => {
      replaceChildren(
        data,
        SALON_TABLE.service_card,
        { template_id: templateId },
        ["service_id"],
        (
          (value("services") ?? []) as readonly {
            service: string;
            required: boolean;
          }[]
        ).map(({ service, required }) => ({
          service_id: service,
          required_on_close: required,
        }))
      );
    },
    canRemove: ({ id: templateId }) => {
      if (
        data.db
          .prepare(
            `SELECT 1 FROM salon_card c JOIN salon_client s ON s.id = c.client_id AND s.deleted_at IS NULL
             WHERE c.template_id = ? AND c.deleted_at IS NULL`
          )
          .get(templateId) !== undefined
      )
        throw salonError(
          "WRONG_STATUS",
          "Bununla yazılmış kayıtlar var; hizmetlerini çıkarırsanız bir daha açılmaz."
        );
    },
  });

const cardRecord = ({ data }: SalonWorld): RecordService =>
  tableRecord(data, {
    table: SALON_TABLE.card,
    select: `t.card_on AS card_on, t.client_id AS client, t.template_id AS template,
      NULLIF(t.attribute_code, '') AS attribute, t.staff_id AS staff, t.summary AS summary,
      NULLIF(t.change_reason, '') AS change_reason, t.dynamicform_response_id IS NULL AS is_old`,
    booleans: ["is_old"],
    filters: { client: "t.client_id", template: "t.template_id" },
    sorts: { card_on: "t.card_on" },
    name: "t.created_at",
    // A card that was filled is written by `cards.card.write`; this one is words alone.
    write: ({ value, previous }) => {
      if (previous !== null && previous["is_old"] === false)
        throw salonError(
          "WRONG_STATUS",
          "Doldurulmuş kayıt kendi formundan değişir."
        );
      return {
        client_id: value("client"),
        template_id: value("template"),
        card_on: value("card_on"),
        staff_id: value("staff"),
        attribute_code: value("attribute") ?? "",
        materials_json: [],
        summary: value("summary"),
      };
    },
  });

/** `cards`: what was done for a client, opened with the last one's and compared with it. */
const cardsModule = (
  world: SalonWorld,
  keeper: FormKeeper,
  cards: Cards
): OperationTable => {
  const { bridge, data, hooks, lists, operations } = world;
  const codeOf = (attribute: string | null): string =>
    attribute === null ? "" : lists.codeOf(attribute);

  hooks.closeGuards.push((appointmentId) =>
    cards
      .ofAppointment(appointmentId)
      .filter(({ isRequired, card }) => isRequired && card === null)
      .map(({ template, name, region }) => ({
        kind: "card",
        id: template,
        text: `Yazılmadı: ${region === null ? name : `${name} (${region})`}`,
      }))
  );
  hooks.badges.push((appointmentId) => {
    const { client } = data.db
      .prepare("SELECT client_id AS client FROM salon_appointment WHERE id = ?")
      .get(appointmentId) as { client: string | null };
    if (client === null) return [];
    return cards.ofAppointment(appointmentId).flatMap((asked) => {
      const [card] = cards.recent({
        client,
        template: asked.template,
        attribute: asked.attribute,
        limit: 1,
      });
      return card === undefined
        ? []
        : [
            {
              kind: "card",
              text: `Son: ${card["summary"] as string}`,
              tone: "neutral" as const,
            },
          ];
    });
  });
  hooks.clientSummary.push((client) => ({
    cards: cards.recent({ client, limit: RECENT }),
  }));

  const record = lists.named(cardRecord(world), { attribute: "attribute" });
  const attribute = id.nullable().default(null);
  const materials = z
    .array(z.object({ product: id, qty: z.number().int().max(100_000_000) }))
    .max(20)
    .default([]);
  return {
    ...bridge(CARD_TEMPLATE, templateRecord(world, keeper)),
    ...bridge(CARD, {
      ...record,
      remove: (item, previous) => {
        (record.remove as NonNullable<RecordService["remove"]>)(item, previous);
        hooks.events.emit({ type: "salon.card.removed", cardId: item.id });
      },
      restore: (item) => {
        const row = (record.restore as NonNullable<RecordService["restore"]>)(
          item
        );
        hooks.events.emit({ type: "salon.card.saved", cardId: item.id });
        return row;
      },
    }),
    ...operationTable(operations, "cards", {
      "cards.card.start": operation({
        input: z.union([
          z.object({ client: id, template: id, attribute }),
          z.object({ card: id }),
        ]),
        run: (asked) => {
          if (!("card" in asked))
            return cards.start({
              client: asked.client,
              template: asked.template,
              attribute: codeOf(asked.attribute),
            });
          const { card, ...opened } = cards.edit(asked.card);
          return {
            ...opened,
            card: {
              ...card,
              attribute:
                lists.find("attribute", card.attribute_code)?.id ?? null,
            },
          };
        },
      }),
      "cards.card.write": operation({
        input: z.object({
          card: id.nullable().default(null),
          client: id,
          template: id,
          appointment: id.nullable().default(null),
          attribute,
          staff: id.nullable().default(null),
          answers: z.record(z.string(), z.unknown()),
          materials,
          reason: z.string().trim().max(300).default(""),
        }),
        write: true,
        run: (input) => ({
          id: cards.write({ ...input, attribute: codeOf(input.attribute) }),
        }),
      }),
      "cards.card.copyLast": operation({
        input: z.object({
          client: id,
          template: id,
          appointment: id.nullable().default(null),
          attribute,
          staff: id.nullable().default(null),
        }),
        write: true,
        run: (input) => {
          const code = codeOf(input.attribute);
          const {
            answers,
            materials: used,
            last,
          } = cards.start({
            client: input.client,
            template: input.template,
            attribute: code,
          });
          if (last === null)
            throw salonError("WRONG_STATUS", "Daha önce yazılmış kayıt yok.");
          return {
            id: cards.write({
              ...input,
              card: null,
              attribute: code,
              answers,
              materials: used,
              reason: "",
              copiedFrom: last,
            }),
          };
        },
      }),
      "cards.recent": operation({
        input: z.object({
          client: id,
          template: id.optional(),
          attribute: id.nullable().optional(),
          limit: z.number().int().min(1).max(1000).default(RECENT),
        }),
        run: ({ client, template, attribute: region, limit }) =>
          cards.recent({
            client,
            template,
            attribute:
              region === undefined || region === null
                ? undefined
                : codeOf(region),
            limit,
          }),
      }),
      "cards.ofAppointment": operation({
        input: z.object({ appointment: id }),
        run: ({ appointment }) =>
          cards.ofAppointment(appointment).map((row) => ({
            ...row,
            attribute: lists.find("attribute", row.attribute)?.id ?? null,
          })),
      }),
    }),
  };
};

export { cardsModule };
