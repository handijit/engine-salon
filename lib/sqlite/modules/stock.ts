import { newId } from "@handijitcom/data";
import { createStore } from "@handijitcom/data/sqlite";
import type { Pct2, Price4, Qty4 } from "@handijitcom/decimal";
import type { VatCorrection } from "@handijitcom/domain-commercial-document";
import { goodsPaper, goodsSums } from "@handijitcom/domain-commercial-document";
import { salonError } from "@handijitcom/engine-salon";
import {
  operation,
  operationTable,
  searchClause,
} from "@handijitcom/engine-kit/sqlite";
import type { OperationTable } from "@handijitcom/engine-kit/sqlite";
import { z } from "zod";
import { needClient } from "../client-row";

import { day, id, nothing } from "../input";
import { costOf } from "../materials";
import type { Materials } from "../materials";
import { SALON_TABLE } from "../schema";
import type { SalonWorld } from "../world";

const GOODS = "salon.goods";
const COUNT = "salon.count";
const WHOLE = 10_000;
/** One of a unit, in the four digits of a quantity. */
const ONE = 10_000;
/** A kuruş in the four digits of a price. */
const KURUS = 100;
type GoodsAmounts = ReturnType<typeof goodsSums>["lines"][number];
const quantity = z
  .number()
  .int()
  .min(1, "Miktar sıfırdan büyük olmalı.")
  .max(10_000_000_000)
  .transform((value) => value as Qty4);

/** `stock`: the goods in, the counts, what to order, what the services used and what is advised. */
const stockModule = (
  world: SalonWorld,
  materials: Materials
): OperationTable => {
  const { clock, data, hooks, operations, services } = world;
  const { stock } = services;
  const { item, stocked, warehouse } = materials;
  const { db } = data;
  const recommendations = createStore(data, SALON_TABLE.product_recommendation);
  const product = z.object({ product: id });
  const asProduct = <T extends { readonly product: string }>(input: T) =>
    input as unknown as Omit<T, "product"> & { readonly product: never };

  /** The rate a purchase of a card takes: its own, else the company's. A removed card has one too. */
  const rateOf = (productId: string): number => {
    const { rate } = db
      .prepare("SELECT vat_rate AS rate FROM product_product WHERE id = ?")
      .get(productId) as { rate: Pct2 | null };
    return services.products.vat.resolve(
      {
        id: productId as never,
        groupId: null,
        vatRate: rate,
        exemptionCode: null,
      },
      "purchase"
    ).rate;
  };
  const goodsLines = createStore(data, SALON_TABLE.goods_line);

  /**
   * What the goods of one delivery were; its id is its movements' source. A delivery written before
   * its VAT was kept (`salon_goods_line`) is told by its cost and the card's rate.
   */
  const goodsOf = (goods: string) =>
    (
      db
        .prepare(
          `SELECT p.id AS product, p.name AS name, m.quantity AS quantity, m.unit_cost AS unitCost,
           g.unit_price AS unitPrice, g.vat AS vat, g.vat_rate AS vatRate,
           m.date AS date, m.note AS note,
           EXISTS (SELECT 1 FROM stock_movement b WHERE b.reverses_id = m.id) AS isBack
         FROM stock_movement m JOIN product_variant v ON v.id = m.variant_id
         JOIN product_product p ON p.id = v.product_id
         LEFT JOIN salon_goods_line g ON g.stock_movement_id = m.id AND g.deleted_at IS NULL
         WHERE m.source_type = '${GOODS}' AND m.source_id = ? AND m.reverses_id IS NULL
         ORDER BY m.created_at, m.id`
        )
        .all(goods) as {
        product: string;
        name: string;
        quantity: number;
        unitCost: number;
        unitPrice: number | null;
        vat: number | null;
        vatRate: number | null;
        date: string;
        note: string;
        isBack: number;
      }[]
    ).map(({ unitCost: cost, unitPrice, vat, ...row }) => {
      const line = { ...row, vatRate: row.vatRate ?? rateOf(row.product) };
      const price =
        unitPrice ?? Math.round((cost * (WHOLE + line.vatRate)) / WHOLE);
      return {
        ...line,
        /** With its VAT, as it was entered; the shelf's cost is kept without. */
        unitPrice: price,
        vat: vat ?? costOf(line.quantity, price) - costOf(line.quantity, cost),
      };
    });
  const valueOf = (rows: ReturnType<typeof goodsOf>): number =>
    rows.reduce((sum, line) => sum + costOf(line.quantity, line.unitPrice), 0);
  /** The VAT in a delivery's prices, a rate each. */
  const vatOf = (rows: ReturnType<typeof goodsOf>) =>
    [...new Set(rows.map(({ vatRate }) => vatRate))]
      .sort((one, other) => other - one)
      .map((rate) => ({
        rate,
        amount: rows.reduce(
          (sum, line) => sum + (line.vatRate === rate ? line.vat : 0),
          0
        ),
      }))
      .filter(({ amount }) => amount > 0);
  /** The card says what the last delivery that stands cost, with its VAT. */
  const rememberPrice = (variant: string): void => {
    const last = db
      .prepare(
        `SELECT m.unit_cost AS cost, g.unit_price AS price, v.product_id AS product
         FROM stock_movement m
         JOIN product_variant v ON v.id = m.variant_id
         LEFT JOIN salon_goods_line g ON g.stock_movement_id = m.id AND g.deleted_at IS NULL
         WHERE m.variant_id = ? AND m.source_type = '${GOODS}' AND m.reverses_id IS NULL
           AND m.unit_cost IS NOT NULL
           AND NOT EXISTS (SELECT 1 FROM stock_movement b WHERE b.reverses_id = m.id)
         ORDER BY m.date DESC, m.created_at DESC, m.id DESC LIMIT 1`
      )
      .get(variant) as
      { cost: number; price: number | null; product: string } | undefined;
    if (last === undefined) return;
    // An older delivery is kept without its VAT, to four digits: back to the kuruş it was written in.
    const price = (last.cost * (WHOLE + rateOf(last.product))) / WHOLE;
    services.products.variants.setPurchasePrice(
      variant as never,
      (last.price ?? Math.round(price / KURUS) * KURUS) as Price4
    );
  };
  const needGoods = (goods: string) => {
    const rows = goodsOf(goods);
    if (rows.length === 0)
      throw salonError("NOT_FOUND", "Mal kabul bulunamadı.");
    return rows;
  };

  hooks.today.push(() => ({ critical: item.belowCritical().length }));
  hooks.clientSummary.push((client) => ({ advised: advisedOf(client) }));
  const advisedOf = (client: string) =>
    db
      .prepare(
        `SELECT r.id AS id, r.version AS version, p.name AS name, p.id AS product,
           r.recommended_on AS "on", r.status AS status, r.sold_on AS soldOn,
           r.renew_on AS renewOn, e.name AS staff
         FROM salon_product_recommendation r JOIN product_variant v ON v.id = r.variant_id
         JOIN product_product p ON p.id = v.product_id
         LEFT JOIN employee_staff e ON e.id = r.staff_id
         WHERE r.client_id = ? AND r.deleted_at IS NULL AND r.status <> 'dismissed'
         ORDER BY r.recommended_on DESC, r.id DESC LIMIT 20`
      )
      .all(client);

  return operationTable(operations, "stock", {
    "stock.item.view": operation({
      input: product,
      run: (input) => item.view(asProduct(input)),
    }),
    "stock.item.movements": operation({
      input: product.extend({
        offset: z.number().int().min(0).default(0),
        limit: z.number().int().min(1).max(500).default(200),
      }),
      run: (input) => item.movements(asProduct(input)),
    }),
    "stock.item.enter": operation({
      input: product.extend({
        quantity,
        shelf: z.string().max(40).optional(),
        note: z.string().max(200).optional(),
      }),
      write: true,
      run: ({ shelf, note, ...input }) =>
        item.enter({
          ...asProduct(input),
          ...(shelf === undefined ? {} : { shelf }),
          ...(note === undefined ? {} : { note }),
        }),
    }),
    "stock.item.settings": operation({
      input: product.extend({
        shelf: z.string().max(40).nullable().optional(),
        critical: z.number().int().min(0).nullable().optional(),
      }),
      write: true,
      run: ({ shelf, critical, ...input }) => {
        item.settings({
          ...asProduct(input),
          ...(shelf === undefined ? {} : { shelf }),
          ...(critical === undefined
            ? {}
            : { critical: critical as Qty4 | null }),
        });
      },
    }),
    "stock.item.itemLabel": operation({
      input: product.extend({
        count: z.number().int().min(1).max(500).default(1),
        size: z.string().optional(),
      }),
      run: ({ size, ...input }) =>
        item.itemLabel({
          ...asProduct(input),
          ...(size === undefined ? {} : { size: size as "40x30" }),
        }),
    }),
    "stock.item.shelfLabel": operation({
      input: product.extend({ size: z.string().optional() }),
      run: ({ size, ...input }) =>
        item.shelfLabel({
          ...asProduct(input),
          ...(size === undefined ? {} : { size: size as "100x50" }),
        }),
    }),
    "stock.receive": operation({
      input: z.object({
        date: day.optional(),
        note: z.string().trim().max(200).default(""),
        lines: z
          .array(
            z.object({
              product: id,
              quantity,
              /** With its VAT, as the supplier's receipt says it; null: the card's. */
              unitPrice: z.number().int().min(0).nullable().default(null),
              /** The rate on the supplier's paper; null: the card's. */
              vatRate: z
                .number()
                .int()
                .min(0)
                .max(WHOLE)
                .nullable()
                .default(null),
            })
          )
          .min(1, "En az bir ürün ekleyin.")
          .max(500),
        /** Where the supplier's VAT is not the one worked out. */
        vatCorrections: z
          .array(
            z.object({
              rate: z.number().int().min(0).max(WHOLE),
              difference: z.number().int(),
              base: z.number().int(),
            })
          )
          .default([]),
      }),
      write: true,
      run: ({ date, note, lines, vatCorrections }) => {
        const goods = newId();
        const on = date ?? clock.today();
        if (on > clock.today())
          throw salonError("INVALID", "Gelecek bir gün yazılmaz.", "date");
        const arrived = lines.map((line) => {
          const { variant } = stocked(line.product, "lines");
          const known = db
            .prepare(
              "SELECT purchase_price AS price FROM product_variant WHERE id = ?"
            )
            .get(variant) as { price: number | null };
          return {
            product: line.product,
            quantity: line.quantity,
            variant,
            price: line.unitPrice ?? known.price,
            vatRate: line.vatRate ?? rateOf(line.product),
          };
        });
        const paper = (corrections: readonly VatCorrection[]) =>
          goodsSums(
            goodsPaper({
              date: on,
              lines: arrived.map((line) => ({
                ...line,
                unitPrice: line.price ?? 0,
              })),
              vatCorrections: corrections,
              itemType: "product",
            })
          ).lines;
        const plain = paper([]);
        const written = paper(vatCorrections as unknown as VatCorrection[]);
        const movements = stock.post(
          { type: GOODS, id: goods },
          arrived.map(({ variant, price, quantity: count, vatRate }, index) => {
            const { base, vat } = written[index] as GoodsAmounts;
            const isCorrected = vat !== (plain[index] as GoodsAmounts).vat;
            const cost =
              price === null
                ? null
                : isCorrected
                  ? // The supplier's kuruş are in what the goods cost.
                    (base * KURUS * ONE) / count
                  : (price * WHOLE) / (WHOLE + vatRate);
            return {
              variantId: variant,
              warehouseId: warehouse(),
              direction: 1 as const,
              quantity: count,
              kind: "receipt",
              unitCost: cost === null ? null : (Math.round(cost) as Price4),
              date: on,
              note,
            };
          })
        );
        for (const [index, { price, vatRate }] of arrived.entries())
          if (price !== null)
            goodsLines.insert({
              stock_movement_id: movements[index],
              unit_price: price,
              vat_rate: vatRate,
              vat: (written[index] as GoodsAmounts).vat,
            });
        for (const line of lines)
          if (line.unitPrice !== null)
            rememberPrice(stocked(line.product, "lines").variant);
        return { id: goods };
      },
    }),
    "stock.receive.list": operation({
      input: z.object({
        offset: z.number().int().min(0).default(0),
        limit: z.number().int().min(1).max(200).default(50),
      }),
      run: ({ offset, limit }) => ({
        total: (
          db
            .prepare(
              `SELECT COUNT(DISTINCT source_id) AS n FROM stock_movement WHERE source_type = '${GOODS}' AND source_id IS NOT NULL`
            )
            .get() as { n: number }
        ).n,
        rows: (
          db
            .prepare(
              `SELECT m.source_id AS id, m.date AS date, m.note AS note, COUNT(*) AS lines,
                 MAX(EXISTS (SELECT 1 FROM stock_movement b WHERE b.reverses_id = m.id)) AS isBack
               FROM stock_movement m
               WHERE m.source_type = '${GOODS}' AND m.source_id IS NOT NULL AND m.reverses_id IS NULL
               GROUP BY m.source_id ORDER BY m.date DESC, m.source_id DESC LIMIT ? OFFSET ?`
            )
            .all(limit, offset) as { id: string; isBack: number }[]
        ).map((row) => ({
          ...row,
          isBack: row.isBack === 1,
          value: valueOf(goodsOf(row.id)),
        })),
      }),
    }),
    "stock.receive.detail": operation({
      input: z.object({ goods: id }),
      run: ({ goods }) => {
        const rows = needGoods(goods);
        const { date, note, isBack } = rows[0] as (typeof rows)[number];
        return {
          id: goods,
          date,
          note,
          isBack: isBack === 1,
          lines: rows,
          value: valueOf(rows),
          vatRates: vatOf(rows),
        };
      },
    }),
    "stock.receive.reverse": operation({
      input: z.object({ goods: id }),
      write: true,
      run: ({ goods }) => {
        const lines = needGoods(goods);
        if (lines.some(({ isBack }) => isBack === 1))
          throw salonError("WRONG_STATUS", "Bu mal kabul zaten geri alınmış.");
        stock.reverse({ type: GOODS, id: goods });
        for (const { product: productId } of lines)
          rememberPrice(stocked(productId, "lines").variant);
      },
    }),
    "stock.count": operation({
      input: z.object({
        lines: z
          .array(z.object({ product: id, counted: z.number().int().min(0) }))
          .min(1, "En az bir ürün sayın.")
          .max(2000),
      }),
      write: true,
      run: ({ lines }) => {
        const count = newId();
        const differences = lines.flatMap(({ product: productId, counted }) => {
          const { variant, name } = stocked(productId, "lines");
          const difference = counted - stock.onHand(variant);
          return difference === 0
            ? []
            : [{ product: productId, variant, name, difference }];
        });
        if (differences.length > 0)
          stock.post(
            { type: COUNT, id: count },
            differences.map(({ variant, difference }) => ({
              variantId: variant,
              warehouseId: warehouse(),
              direction: difference > 0 ? (1 as const) : (-1 as const),
              quantity: Math.abs(difference) as Qty4,
              kind: difference > 0 ? "count_surplus" : "count_shortage",
              date: clock.today(),
            }))
          );
        return {
          counted: lines.length,
          differences: differences.map(
            ({ product: productId, name, difference }) => ({
              product: productId,
              name,
              difference,
            })
          ),
        };
      },
    }),
    "stock.toOrder": operation({
      input: nothing,
      run: () =>
        item.belowCritical().map((productId) => {
          const {
            name,
            unit,
            stock: held,
            critical,
          } = item.view({
            product: productId,
          });
          return {
            id: productId,
            name,
            unit,
            onHand: held.onHand,
            critical,
            missing: (critical as number) - held.onHand,
          };
        }),
    }),
    "stock.used": operation({
      input: z.object({
        search: z.string().default(""),
        offset: z.number().int().min(0).default(0),
        limit: z.number().int().min(1).max(200).default(50),
      }),
      run: ({ search, offset, limit }) => {
        const { sql, params } = searchClause(
          "p.search || ' ' || COALESCE(k.search, '')",
          search
        );
        const from = `FROM salon_material_use u JOIN product_variant v ON v.id = u.variant_id
          JOIN product_product p ON p.id = v.product_id
          LEFT JOIN product_product q ON q.id = u.service_id
          LEFT JOIN salon_card c ON c.id = u.card_id
          LEFT JOIN salon_appointment a ON a.id = u.appointment_id
          LEFT JOIN salon_receipt_line l ON l.id = u.receipt_line_id
          LEFT JOIN salon_receipt r ON r.id = l.receipt_id
          LEFT JOIN salon_client s ON s.id = COALESCE(a.client_id, c.client_id, r.client_id)
          LEFT JOIN party_contact k ON k.id = s.contact_id
          JOIN stock_movement m ON m.id = u.stock_movement_id
          WHERE u.reversed_by IS NULL${sql === "" ? "" : ` AND ${sql}`}`;
        return {
          total: (
            db.prepare(`SELECT COUNT(*) AS n ${from}`).get(...params) as {
              n: number;
            }
          ).n,
          rows: db
            .prepare(
              `SELECT u.id AS id, m.date AS date, p.name AS product, p.id AS productId,
                 u.qty AS quantity, u.amount AS amount, q.name AS service, k.name AS client,
                 u.source AS source ${from}
               ORDER BY u.created_at DESC, u.id LIMIT ? OFFSET ?`
            )
            .all(...params, limit, offset),
        };
      },
    }),
    "stock.recommend": operation({
      input: z.object({
        client: id,
        product: id,
        staff: id.nullable().default(null),
      }),
      write: true,
      run: ({ client, product: productId, staff }) => {
        const { variant } = stocked(productId);
        needClient(world, client);
        const [open] = recommendations.list({
          where: "client_id = ? AND variant_id = ? AND status = 'open'",
          params: [client, variant],
        });
        return {
          id: (open ??
            recommendations.insert({
              client_id: client,
              variant_id: variant,
              staff_id: staff,
              recommended_on: clock.today(),
              status: "open",
            }))["id"],
        };
      },
    }),
    "stock.recommend.dismiss": operation({
      input: z.object({ recommendation: id }),
      write: true,
      run: ({ recommendation }) => {
        const row = recommendations.require(recommendation);
        recommendations.update(recommendation, row["version"] as number, {
          status: "dismissed",
          renew_on: null,
        });
      },
    }),
    "stock.recommend.list": operation({
      input: z.object({ client: id }),
      run: ({ client }) => advisedOf(client),
    }),
  });
};

export { stockModule };
