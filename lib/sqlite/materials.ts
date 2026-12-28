import { newId } from "@handijitcom/data";
import { createStore } from "@handijitcom/data/sqlite";
import type { Qty4 } from "@handijitcom/decimal";
import type { VariantId } from "@handijitcom/domain-product";
import { stockItem } from "@handijitcom/domain-stock/sqlite";
import type { StockItem } from "@handijitcom/domain-stock/sqlite";
import type { WarehouseId } from "@handijitcom/domain-stock";
import { addDays } from "@handijitcom/date";
import { salonError } from "@handijitcom/engine-salon";

import type { Material } from "./cards";
import { SALON_TABLE } from "./schema";
import type { SalonWorld } from "./world";

const ONE = 10_000;
const USE = "salon.material_use";
/** The sources of the stock's movements, as the product's page names them. */
const STOCK_SOURCES: Readonly<Record<string, string>> = Object.freeze({
  [USE]: "Hizmette kullanıldı",
  "salon.receipt_line": "Satış",
  "salon.goods": "Mal kabul",
  "salon.opening": "Açılış stoğu",
  "salon.count": "Sayım",
});

/** A product with what the stock is counted and used in. */
type Stocked = {
  readonly product: string;
  readonly variant: VariantId;
  readonly name: string;
  /** The grams or millilitres of one piece; null: it is used by the piece. */
  readonly content: number | null;
  readonly usageDays: number | null;
};

/** What the salon has and uses (`createMaterials`). */
type Materials = {
  readonly warehouse: () => WarehouseId;
  readonly item: StockItem;
  readonly stocked: (productId: string, field?: string) => Stocked;
  /**
   * The products of an open receipt the stock has fewer of, as a question; null when there is
   * enough. A product whose stock was never entered is not counted by the salon: none is asked.
   */
  readonly shortage: (receiptId: string) => string | null;
};

/** A quantity (`Qty4`) as a sentence says it. */
const piecesText = (quantity: number): string =>
  (quantity / ONE).toLocaleString("tr-TR", { maximumFractionDigits: 4 });

/** Money of a quantity (`Qty4`) at a unit cost (`Price4`), in kuruş. */
const costOf = (quantity: number, unitCost: number): number =>
  Math.round((quantity * unitCost) / ONE / 100);

/**
 * The stock's own part of the day (engine document section 5.2, stock): a finished service uses
 * its recipe, a card the grams written on it in place of the recipe's, a closed receipt gives the
 * products sold; what is undone comes back. A sale never waits for the stock: a product nobody
 * entered goes below zero and is on the order list.
 */
const createMaterials = (world: SalonWorld): Materials => {
  const { clock, data, hooks, operations, services } = world;
  const { products, stock } = services;
  const { db } = data;
  const uses = createStore(data, SALON_TABLE.material_use);
  const lines = createStore(data, SALON_TABLE.receipt_line);
  const costChanges = createStore(data, SALON_TABLE.cost_change);
  const recommendations = createStore(data, SALON_TABLE.product_recommendation);

  operations.transaction(() => {
    if (stock.warehouses.list().length === 0)
      stock.warehouses.save({ id: null, code: "SALON", name: "Salon" });
  });
  const warehouse = (): WarehouseId =>
    (stock.warehouses.list()[0] as { id: WarehouseId }).id;

  const STOCKED = `SELECT f.product_id AS product, v.id AS variant, p.name AS name,
      f.content_qty AS content, f.avg_usage_days AS usageDays
    FROM salon_product_profile f JOIN product_product p ON p.id = f.product_id
    JOIN product_variant v ON v.product_id = p.id AND v.deleted_at IS NULL`;
  const stocked: Materials["stocked"] = (productId, field = "product") => {
    const row = db
      .prepare(
        `${STOCKED} WHERE p.id = ? AND p.deleted_at IS NULL AND f.deleted_at IS NULL`
      )
      .get(productId) as Stocked | undefined;
    if (row === undefined)
      throw salonError("NOT_FOUND", "Ürün bulunamadı.", field);
    return row;
  };
  const byVariant = (variant: string): Stocked =>
    db.prepare(`${STOCKED} WHERE v.id = ?`).get(variant) as Stocked;
  /** Grams or millilitres as pieces of the product. */
  const pieces = ({ content }: Stocked, amount: number): Qty4 =>
    (content === null
      ? amount
      : Math.max(1, Math.round((amount * ONE) / content))) as Qty4;

  type UseOf = {
    readonly appointment: string | null;
    readonly card: string | null;
    readonly line: string | null;
    readonly service: string | null;
    readonly source: "recipe" | "card";
  };
  const consume = (item: Stocked, amount: number, of: UseOf): void => {
    const id = newId();
    const quantity = pieces(item, amount);
    const unitCost = stock.averageCost(item.variant);
    const [movement] = stock.post({ type: USE, id }, [
      {
        variantId: item.variant,
        warehouseId: warehouse(),
        direction: -1,
        quantity,
        kind: "consumption",
        date: clock.today(),
      },
    ]);
    uses.insert({
      id,
      appointment_id: of.appointment,
      card_id: of.card,
      receipt_line_id: of.line,
      service_id: of.service,
      variant_id: item.variant,
      qty: quantity,
      unit_cost: unitCost,
      amount: costOf(quantity, unitCost),
      source: of.source,
      stock_movement_id: movement,
    });
  };
  type UseRow = { readonly id: string; readonly variant_id: string };
  const live = (where: string, id: string): readonly UseRow[] =>
    uses.list({
      where: `${where} = ? AND reversed_by IS NULL`,
      params: [id],
    }) as unknown as UseRow[];
  const giveBack = (rows: readonly UseRow[]): void => {
    for (const { id } of rows) {
      const [back] = stock.reverse({ type: USE, id });
      uses.link(id, "reversed_by", back as string);
    }
  };

  const recipeOf = (service: string) =>
    db
      .prepare(
        `SELECT variant_id AS variant, qty FROM salon_service_recipe
         WHERE service_id = ? AND deleted_at IS NULL ORDER BY created_at, id`
      )
      .all(service) as { variant: string; qty: number }[];

  /**
   * Each closed receipt line of an appointment says what its service cost. The day of the sale keeps
   * what it cost by then: a card written, put right or removed later is a cost of its own day.
   */
  const writeCosts = (appointment: string): void => {
    const rows = db
      .prepare(
        `SELECT l.id AS id, p.service_id AS service, d.date AS soldOn FROM salon_receipt_line l
         JOIN salon_receipt r ON r.id = l.receipt_id AND r.kind = 'sale' AND r.status = 'closed'
         JOIN commercialdocument_document d ON d.id = r.document_id
         JOIN salon_appointment_step p ON p.id = l.appointment_step_id
         WHERE p.appointment_id = ? AND l.deleted_at IS NULL ORDER BY p.seq`
      )
      .all(appointment) as { id: string; service: string; soldOn: string }[];
    const spent = db
      .prepare(
        `SELECT service_id AS service, SUM(amount) AS amount FROM salon_material_use
         WHERE appointment_id = ? AND reversed_by IS NULL GROUP BY service_id`
      )
      .all(appointment) as { service: string; amount: number }[];
    const left = new Map(spent.map((row) => [row.service, row.amount]));
    for (const { id, service, soldOn } of rows) {
      // One service twice in a visit: its whole cost is on the first line.
      const cost = left.get(service) ?? 0;
      left.delete(service);
      const line = lines.require(id);
      const difference = cost - (line["material_cost"] as number);
      if (difference === 0) continue;
      lines.update(id, line["version"] as number, { material_cost: cost });
      if (soldOn < clock.today())
        costChanges.insert({
          receipt_line_id: id,
          changed_on: clock.today(),
          amount: difference,
        });
    }
  };

  /** The recipes of a finished appointment, without what its cards already say. */
  const useRecipes = (appointment: string): void => {
    giveBack(live("card_id IS NULL AND appointment_id", appointment));
    const { status } = db
      .prepare("SELECT status FROM salon_appointment WHERE id = ?")
      .get(appointment) as { status: string };
    if (status === "completed" || status === "invoiced") {
      const written = new Set(
        live("card_id IS NOT NULL AND appointment_id", appointment).map(
          (row) => row.variant_id
        )
      );
      const asked = db
        .prepare(
          `SELECT DISTINCT service_id AS service, attribute_code FROM salon_appointment_step
           WHERE appointment_id = ? AND deleted_at IS NULL`
        )
        .all(appointment) as { service: string }[];
      for (const { service } of asked)
        for (const { variant, qty } of recipeOf(service))
          if (!written.has(variant))
            consume(byVariant(variant), qty, {
              appointment,
              card: null,
              line: null,
              service,
              source: "recipe",
            });
    }
    writeCosts(appointment);
  };
  hooks.events.on("salon.appointment.completed", ({ appointmentId }) => {
    useRecipes(appointmentId);
  });
  hooks.events.on("salon.appointment.reopened", ({ appointmentId }) => {
    useRecipes(appointmentId);
  });

  type CardUse = {
    readonly appointment: string | null;
    readonly materials: string;
    readonly service: string | null;
  };
  const cardOf = (cardId: string): CardUse =>
    db
      .prepare(
        `SELECT c.appointment_id AS appointment, c.materials_json AS materials,
           (SELECT p.service_id FROM salon_appointment_step p
             JOIN salon_service_card w ON w.service_id = p.service_id
               AND w.template_id = c.template_id AND w.deleted_at IS NULL
             WHERE p.appointment_id = c.appointment_id AND p.deleted_at IS NULL
             ORDER BY p.seq LIMIT 1) AS service
         FROM salon_card c WHERE c.id = ?`
      )
      .get(cardId) as CardUse;
  hooks.events.on("salon.card.saved", ({ cardId }) => {
    const { appointment, materials, service } = cardOf(cardId);
    for (const { product, qty } of JSON.parse(materials) as Material[])
      consume(stocked(product), qty, {
        appointment,
        card: cardId,
        line: null,
        service,
        source: "card",
      });
    if (appointment !== null) useRecipes(appointment);
  });
  hooks.events.on("salon.card.removed", ({ cardId }) => {
    giveBack(live("card_id", cardId));
    const { appointment } = cardOf(cardId);
    if (appointment !== null) useRecipes(appointment);
  });

  // --- What was sold -----------------------------------------------------------------------------
  type SoldLine = {
    readonly id: string;
    readonly kind: string;
    readonly item: string;
    readonly step: string | null;
    readonly quantity: Qty4;
    readonly seller: string | null;
    readonly client: string | null;
    readonly appointment: string | null;
  };
  const soldOf = (receiptId: string): readonly SoldLine[] =>
    db
      .prepare(
        `SELECT l.id AS id, l.line_kind AS kind, l.source_id AS item, l.appointment_step_id AS step,
           n.quantity AS quantity, l.seller_staff_id AS seller, r.client_id AS client,
           p.appointment_id AS appointment
         FROM salon_receipt_line l JOIN salon_receipt r ON r.id = l.receipt_id
         JOIN commercialdocument_line n ON n.id = l.document_line_id
         LEFT JOIN salon_appointment_step p ON p.id = l.appointment_step_id
         WHERE l.receipt_id = ? AND l.deleted_at IS NULL ORDER BY l.created_at, l.id`
      )
      .all(receiptId) as SoldLine[];
  /** The products of a receipt out of the stock, or a refund's back into it. */
  const move = (line: SoldLine, item: Stocked, direction: 1 | -1): void => {
    stock.post({ type: "salon.receipt_line", id: line.id }, [
      {
        variantId: item.variant,
        warehouseId: warehouse(),
        direction,
        quantity: line.quantity,
        kind: direction === 1 ? "sales_return" : "issue",
        date: clock.today(),
      },
    ]);
  };
  const costLine = (lineId: string, cost: number): void => {
    const row = lines.require(lineId);
    lines.update(lineId, row["version"] as number, { material_cost: cost });
  };
  /** A product with a usual time of use is asked about when that time is over. */
  const remember = (line: SoldLine, item: Stocked): void => {
    if (line.client === null) return;
    const open = recommendations.list({
      where: "client_id = ? AND variant_id = ? AND status = 'open'",
      params: [line.client, item.variant],
    })[0];
    if (open === undefined && item.usageDays === null) return;
    const today = clock.today();
    const values = {
      status: "sold",
      sold_on: today,
      renew_on:
        item.usageDays === null
          ? null
          : addDays(
              today,
              Math.max(1, Math.round((item.usageDays * line.quantity) / ONE))
            ),
      receipt_line_id: line.id,
    };
    if (open === undefined)
      recommendations.insert({
        client_id: line.client,
        variant_id: item.variant,
        staff_id: line.seller,
        recommended_on: today,
        ...values,
      });
    else
      recommendations.update(
        open["id"] as string,
        open["version"] as number,
        values
      );
  };
  hooks.events.on("salon.receipt.closed", ({ receiptId }) => {
    const appointments = new Set<string>();
    for (const line of soldOf(receiptId))
      if (line.kind === "product") {
        const item = stocked(line.item);
        const cost = stock.averageCost(item.variant);
        move(line, item, -1);
        costLine(line.id, costOf(line.quantity, cost));
        remember(line, item);
      } else if (line.appointment !== null) appointments.add(line.appointment);
      else if (line.kind === "service") {
        for (const { variant, qty } of recipeOf(line.item))
          consume(byVariant(variant), Math.round((qty * line.quantity) / ONE), {
            appointment: null,
            card: null,
            line: line.id,
            service: line.item,
            source: "recipe",
          });
        const [{ cost }] = db
          .prepare(
            "SELECT COALESCE(SUM(amount), 0) AS cost FROM salon_material_use WHERE receipt_line_id = ?"
          )
          .all(line.id) as [{ cost: number }];
        costLine(line.id, cost);
      }
    for (const appointment of appointments) writeCosts(appointment);
  });
  hooks.events.on("salon.receipt.refunded", ({ refundId }) => {
    // A service cannot be taken back; a product goes to its shelf again.
    for (const line of soldOf(refundId))
      if (line.kind === "product") {
        const item = stocked(line.item);
        move(line, item, 1);
        costLine(
          line.id,
          0 - costOf(line.quantity, stock.averageCost(item.variant))
        );
        for (const row of recommendations.list({
          where: "client_id = ? AND variant_id = ? AND status = 'sold'",
          params: [line.client ?? "", item.variant],
        }))
          recommendations.update(
            row["id"] as string,
            row["version"] as number,
            {
              status: "dismissed",
              renew_on: null,
            }
          );
      }
  });

  const shortage: Materials["shortage"] = (receiptId) => {
    const short = (
      db
        .prepare(
          `SELECT l.source_id AS product, SUM(n.quantity) AS wanted
             FROM salon_receipt_line l JOIN commercialdocument_line n ON n.id = l.document_line_id
            WHERE l.receipt_id = ? AND l.line_kind = 'product' AND l.deleted_at IS NULL
            GROUP BY l.source_id`
        )
        .all(receiptId) as { product: string; wanted: number }[]
    ).flatMap(({ product, wanted }) => {
      const { name, variant } = stocked(product);
      const { held, isCounted } = db
        .prepare(
          `SELECT COALESCE((SELECT SUM(quantity) FROM stock_item_total WHERE variant_id = ?1), 0) AS held,
             EXISTS (SELECT 1 FROM stock_movement WHERE variant_id = ?1 AND direction = 1
               AND kind <> 'sales_return') AS isCounted`
        )
        .get(variant) as { held: number; isCounted: number };
      return isCounted === 1 && held < wanted
        ? [
            `${name}: stokta ${piecesText(held)} var, ${piecesText(wanted)} satılıyor.`,
          ]
        : [];
    });
    return short.length === 0
      ? null
      : `${short.join(" ")} Yine de satılsın mı?`;
  };

  return {
    warehouse,
    stocked,
    shortage,
    item: stockItem(data, products, stock, {
      warehouse,
      labelCode: "barcode",
      documentOf: (movements) =>
        new Map(
          movements.map(({ movementId, source }) => [
            movementId,
            {
              label: STOCK_SOURCES[source.type] as string,
              type: source.type,
              id: source.id,
            },
          ])
        ),
    }),
  };
};

export type { Materials, Stocked };
export { costOf, createMaterials, STOCK_SOURCES };
