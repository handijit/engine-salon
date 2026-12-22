import { addDays, daysBetween } from "@handijitcom/date";
import { uniqueKey } from "@handijitcom/data";
import { createStore } from "@handijitcom/data/sqlite";
import type { ProductId } from "@handijitcom/domain-product";
import { productRecord } from "@handijitcom/domain-product/sqlite";
import type { RecordService, RecordServiceRow } from "@handijitcom/engine-kit";
import {
  INTERVAL_RULE,
  PACKAGE_TEMPLATE,
  PRODUCT,
  salonError,
  SERVICE,
  SERVICE_SET,
} from "@handijitcom/engine-salon";
import { operation, operationTable } from "@handijitcom/engine-kit/sqlite";
import type { OperationTable } from "@handijitcom/engine-kit/sqlite";
import { sortKeyTr } from "@handijitcom/tr";
import { z } from "zod";

import { id } from "../input";
import { SALON_TABLE } from "../schema";
import { replaceChildren, tableRecord } from "../table-record";
import type { SalonWorld } from "../world";

type StepRow = {
  readonly name: string;
  readonly kind: string;
  readonly minutes: number;
  readonly role: string | null;
  readonly commission_share: number | null;
};
type NeedRow = {
  readonly step: number;
  readonly kind: string;
  readonly qty: number;
  readonly same_as: number | null;
};

/** The time of a service nobody wrote one for. */
const DEFAULT_MINUTES = 30;

/** The columns a name is kept in, unique among the live records of its table. */
const named = (name: string): Readonly<Record<string, string>> => ({
  name,
  name_sort: sortKeyTr(name),
  code_key: uniqueKey(name),
});

/**
 * A service's steps after a save: those written, or one step of the service's own time. A time
 * written beside one step is that step's; more steps say their time themselves.
 */
const stepsOf = (
  steps: readonly StepRow[] | null,
  duration: number | null | undefined,
  name: string,
  areWritten: boolean
): readonly StepRow[] => {
  const [first, ...others] = steps ?? [];
  if (first === undefined)
    return [
      {
        name,
        kind: "apply",
        minutes: duration ?? DEFAULT_MINUTES,
        role: null,
        commission_share: null,
      },
    ];
  if (areWritten || duration === null || duration === undefined)
    return [first, ...others];
  if (others.length > 0)
    throw salonError(
      "INVALID",
      "Bu hizmetin birden çok adımı var; süresini adımlarından değiştirin.",
      "duration"
    );
  return [{ ...first, minutes: duration }];
};

/** Refuses a name another live record of the table has. */
const freeName = (
  { data }: SalonWorld,
  table: string,
  name: string,
  own: RecordServiceRow | null
): void => {
  if (
    data.db
      .prepare(
        `SELECT 1 FROM ${table} WHERE code_key = ? AND id <> ? AND deleted_at IS NULL`
      )
      .get(uniqueKey(name), own?.id ?? "") !== undefined
  )
    throw salonError("CONFLICT", "Bu ad kullanılıyor.", "name");
};

/** The services' steps, needs, region prices and materials, and their row beside the card. */
const serviceRecord = (world: SalonWorld): RecordService => {
  const {
    data,
    services: { products },
  } = world;
  const { db } = data;
  const store = createStore(data, SALON_TABLE.service);
  const all = <Row>(sql: string, ...params: string[]): Row[] =>
    db.prepare(sql).all(...params) as Row[];

  const variantOf = (productId: string): string =>
    (
      db
        .prepare(
          "SELECT id FROM product_variant WHERE product_id = ? AND deleted_at IS NULL ORDER BY created_at, id LIMIT 1"
        )
        .get(productId) as { id: string }
    ).id;

  const record = productRecord(data, products, {
    kinds: ["service"],
    codePrefix: "H-",
    extra: {
      read: (card) => {
        const row = store.require(card.id);
        const steps = all<StepRow>(
          `SELECT name, kind, duration_min AS minutes, NULLIF(default_role_code, '') AS role,
             NULLIF(commission_share_pct, 0) AS commission_share
           FROM salon_service_step WHERE service_id = ? AND deleted_at IS NULL ORDER BY seq`,
          card.id
        );
        return {
          service_group: row["group_code"],
          interval_days: row["recommended_interval_days"],
          interval_rule: row["interval_rule_id"],
          skill: row["skill_id"],
          is_regional: row["attribute_list_code"] !== "",
          duration: steps.reduce((sum, step) => sum + step.minutes, 0),
          steps,
          needs: all<NeedRow>(
            `SELECT s.seq AS step, r.resource_kind_code AS kind, r.qty AS qty,
               r.same_as_seq AS same_as
             FROM salon_step_requirement r JOIN salon_service_step s ON s.id = r.step_id
             WHERE s.service_id = ? AND s.deleted_at IS NULL AND r.deleted_at IS NULL
             ORDER BY s.seq, r.created_at, r.id`,
            card.id
          ),
          prices: all(
            `SELECT attribute_code AS attribute, price FROM salon_service_price
             WHERE service_id = ? AND deleted_at IS NULL ORDER BY created_at, id`,
            card.id
          ),
          recipe: all<{ product: string; qty: number; disposable: number }>(
            `SELECT v.product_id AS product, r.qty AS qty, r.disposable AS disposable
             FROM salon_service_recipe r JOIN product_variant v ON v.id = r.variant_id
             WHERE r.service_id = ? AND r.deleted_at IS NULL ORDER BY r.created_at, r.id`,
            card.id
          ).map((line) => ({ ...line, disposable: line.disposable === 1 })),
        };
      },
      filter: ({ "service-group": group }) =>
        Array.isArray(group)
          ? all<{ id: ProductId }>(
              `SELECT id FROM salon_service WHERE deleted_at IS NULL AND group_code IN (${group.map(() => "?").join(",")})`,
              ...(group as string[])
            ).map((row) => row.id)
          : null,
      save: (serviceId, { value, values, card }) => {
        const row = {
          product_id: serviceId,
          group_code: value("service_group"),
          recommended_interval_days: value("interval_days"),
          interval_rule_id: value("interval_rule"),
          skill_id: value("skill"),
          attribute_list_code: value("is_regional") === true ? "attribute" : "",
        };
        if (card === null) store.insert({ id: serviceId, ...row });
        else
          store.update(
            serviceId,
            store.require(serviceId)["version"] as number,
            row
          );
        if (
          card === null ||
          ["steps", "needs", "duration"].some(
            (field) => values[field] !== undefined
          )
        ) {
          const steps = stepsOf(
            value("steps") as readonly StepRow[] | null,
            values["duration"] as number | null | undefined,
            value("name") as string,
            values["steps"] !== undefined
          );
          const ids = replaceChildren(
            data,
            "service_step",
            { service_id: serviceId },
            ["seq"],
            steps.map((step, index) => ({
              seq: index + 1,
              name: step.name,
              kind: step.kind,
              duration_min: step.minutes,
              staff_required: step.kind !== "wait",
              default_role_code: step.role ?? "",
              commission_share_pct: step.commission_share ?? 0,
            }))
          );
          const needs = (value("needs") ?? []) as readonly NeedRow[];
          ids.forEach((stepId, index) => {
            replaceChildren(
              data,
              "step_requirement",
              { step_id: stepId },
              ["resource_kind_code"],
              needs
                .filter((need) => need.step === index + 1)
                .map((need) => ({
                  resource_kind_code: need.kind,
                  qty: need.qty,
                  eligibility_tags_json: [],
                  same_as_seq: need.same_as,
                  staff_competence_required: need.kind === "device",
                }))
            );
          });
        }
        if (values["prices"] !== undefined)
          replaceChildren(
            data,
            "service_price",
            { service_id: serviceId },
            ["attribute_code"],
            (
              values["prices"] as readonly {
                attribute: string;
                price: number;
              }[]
            ).map(({ attribute, price }) => ({
              attribute_code: attribute,
              price,
            }))
          );
        if (values["recipe"] !== undefined)
          replaceChildren(
            data,
            "service_recipe",
            { service_id: serviceId },
            ["variant_id"],
            (
              values["recipe"] as readonly {
                product: string;
                qty: number;
                disposable: boolean;
              }[]
            ).map(({ product, qty, disposable }) => ({
              variant_id: variantOf(product),
              qty,
              disposable,
            }))
          );
      },
    },
  });

  const USES: readonly (readonly [string, string])[] = [
    [
      "SELECT s.name FROM salon_service_set_step x JOIN salon_service_set s ON s.id = x.set_id AND s.deleted_at IS NULL WHERE x.service_id = ? AND x.deleted_at IS NULL",
      "serviceSet",
    ],
    [
      "SELECT s.name FROM salon_package_template_line x JOIN salon_package_template s ON s.id = x.template_id AND s.deleted_at IS NULL WHERE x.service_id = ? AND x.deleted_at IS NULL",
      "packageTemplate",
    ],
    [
      "SELECT s.name FROM salon_interval_rule s WHERE s.service_id = ? AND s.deleted_at IS NULL",
      "intervalRule",
    ],
  ];
  const remove: RecordService["remove"] = (item) => {
    for (const [sql, term] of USES) {
      const user = db.prepare(sql).get(item.id) as { name: string } | undefined;
      if (user !== undefined)
        throw salonError(
          "CONFLICT",
          `${world.program.term(term)} “${user.name}” bunu kullanıyor; önce oradan çıkarın.`
        );
    }
    record.remove(item);
    store.remove(item.id, store.require(item.id)["version"] as number);
  };
  /** A row twice in a list the engine keeps once: the form says which list. */
  const twice = (
    values: Readonly<Record<string, unknown>>,
    field: string,
    keys: readonly string[],
    message: string
  ): void => {
    const rows = (values[field] ?? []) as readonly Record<string, unknown>[];
    const seen = new Set(rows.map((row) => keys.map((k) => row[k]).join("|")));
    if (seen.size < rows.length) throw salonError("INVALID", message, field);
  };
  return {
    ...record,
    save: (save, previous) => {
      twice(
        save.values,
        "prices",
        ["attribute"],
        "Bir bölge iki kez yazılmış."
      );
      twice(save.values, "recipe", ["product"], "Bir ürün iki kez yazılmış.");
      twice(
        save.values,
        "needs",
        ["step", "kind"],
        "Bir adımda aynı yer iki kez yazılmış; adedini artırın."
      );
      return record.save(save, previous);
    },
    remove,
    undoInsert: (item, previous) => remove(item, previous),
  };
};

const productCards = ({
  data,
  services: { products },
}: SalonWorld): RecordService => {
  const profiles = createStore(data, SALON_TABLE.product_profile);
  const profileOf = (productId: string) =>
    profiles.list({
      where: "product_id = ?",
      params: [productId],
    })[0] as Readonly<Record<string, unknown>>;
  const record = productRecord(data, products, {
    kinds: ["stock", "consumable"],
    codePrefix: "U-",
    priceIncludesVat: true,
    extra: {
      read: (card) => {
        const row = profileOf(card.id);
        return {
          stock_kind: row["stock_kind"],
          content_qty: row["content_qty"],
          usage_days: row["avg_usage_days"],
          recommendable: row["recommendable"] === 1,
        };
      },
      filter: (filters) => {
        const kinds = filters["stock-kind"];
        return Array.isArray(kinds)
          ? (
              data.db
                .prepare(
                  `SELECT product_id AS id FROM salon_product_profile WHERE deleted_at IS NULL AND stock_kind IN (${kinds.map(() => "?").join(",")})`
                )
                .all(...(kinds as string[])) as { id: ProductId }[]
            ).map((row) => row.id)
          : null;
      },
      save: (productId, { value, card }) => {
        const row = {
          product_id: productId,
          stock_kind: value("stock_kind"),
          content_qty: value("content_qty"),
          avg_usage_days: value("usage_days"),
          recommendable: value("recommendable"),
        };
        if (card === null) profiles.insert(row);
        else {
          const stored = profileOf(productId);
          profiles.update(
            stored["id"] as string,
            stored["version"] as number,
            row
          );
        }
      },
    },
  });
  const remove: RecordService["remove"] = (item) => {
    const user = data.db
      .prepare(
        `SELECT p.name AS name FROM salon_service_recipe r
         JOIN product_variant v ON v.id = r.variant_id
         JOIN product_product p ON p.id = r.service_id AND p.deleted_at IS NULL
         WHERE v.product_id = ? AND r.deleted_at IS NULL`
      )
      .get(item.id) as { name: string } | undefined;
    if (user !== undefined)
      throw salonError(
        "CONFLICT",
        `“${user.name}” bu ürünü kullanıyor; önce oradan çıkarın.`
      );
    const profile = profileOf(item.id);
    profiles.remove(profile["id"] as string, profile["version"] as number);
    record.remove(item);
  };
  return {
    ...record,
    remove,
    undoInsert: (item, previous) => remove(item, previous),
  };
};

const SERVICE_MINUTES = `(SELECT COALESCE(SUM(st.duration_min), 0) FROM salon_service_step st
  WHERE st.service_id = x.service_id AND st.deleted_at IS NULL)`;

const setRecord = (world: SalonWorld): RecordService => {
  const { data } = world;
  return tableRecord(data, {
    table: "service_set",
    select: `t.name AS name, t.transition_min AS transition_min, t.price AS price,
      t.active AS active,
      (SELECT SUM(COALESCE(x.duration_min, ${SERVICE_MINUTES})) + (COUNT(*) - 1) * t.transition_min
        FROM salon_service_set_step x WHERE x.set_id = t.id AND x.deleted_at IS NULL) AS duration,
      COALESCE(t.price, (SELECT SUM(CAST(ROUND(v.sale_price / 100.0) AS INTEGER))
        FROM salon_service_set_step x JOIN product_variant v ON v.product_id = x.service_id
          AND v.deleted_at IS NULL
        WHERE x.set_id = t.id AND x.deleted_at IS NULL)) AS total`,
    booleans: ["active"],
    filters: { active: "t.active" },
    read: (row) => ({
      steps: data.db
        .prepare(
          `SELECT service_id AS service, duration_min AS minutes,
             NULLIF(resource_kind_code, '') AS kind
           FROM salon_service_set_step WHERE set_id = ? AND deleted_at IS NULL ORDER BY seq`
        )
        .all(row.id),
    }),
    write: ({ value, previous }) => {
      const name = value("name") as string;
      freeName(world, "salon_service_set", name, previous);
      return {
        ...named(name),
        transition_min: value("transition_min"),
        price: value("price"),
        active: value("active"),
      };
    },
    saved: (setId, { value }) => {
      replaceChildren(
        data,
        "service_set_step",
        { set_id: setId },
        ["seq"],
        (
          value("steps") as readonly {
            service: string;
            minutes: number | null;
            kind: string | null;
          }[]
        ).map((step, index) => ({
          seq: index + 1,
          service_id: step.service,
          duration_min: step.minutes,
          resource_kind_code: step.kind ?? "",
        }))
      );
    },
  });
};

const ruleRecord = (world: SalonWorld): RecordService => {
  const { data } = world;
  return tableRecord(data, {
    table: "interval_rule",
    select: `t.name AS name, t.service_id AS service, NULLIF(t.attribute_code, '') AS attribute,
      t.default_wait_days AS wait_days, t.followup_grace_days AS grace_days`,
    sorts: { wait_days: "t.default_wait_days" },
    read: (row) => ({
      steps: data.db
        .prepare(
          `SELECT from_seq AS "from", to_seq AS "to", wait_days AS days
           FROM salon_interval_step WHERE rule_id = ? AND deleted_at IS NULL ORDER BY from_seq`
        )
        .all(row.id),
    }),
    write: ({ value, previous }) => {
      const name = value("name") as string;
      freeName(world, "salon_interval_rule", name, previous);
      return {
        ...named(name),
        service_id: value("service"),
        attribute_code: value("attribute") ?? "",
        default_wait_days: value("wait_days"),
        followup_grace_days: value("grace_days"),
      };
    },
    saved: (ruleId, { value }) => {
      replaceChildren(
        data,
        "interval_step",
        { rule_id: ruleId },
        ["from_seq"],
        (
          (value("steps") ?? []) as readonly {
            from: number;
            to: number | null;
            days: number;
          }[]
        ).map((step) => ({
          from_seq: step.from,
          to_seq: step.to,
          wait_days: step.days,
        }))
      );
    },
    canRemove: (row) => {
      const user = data.db
        .prepare(
          `SELECT p.name AS name FROM salon_service s JOIN product_product p ON p.id = s.product_id
           WHERE s.interval_rule_id = ? AND s.deleted_at IS NULL`
        )
        .get(row.id) as { name: string } | undefined;
      if (user !== undefined)
        throw salonError(
          "CONFLICT",
          `“${user.name}” bu aralığı kullanıyor; önce oradan çıkarın.`
        );
    },
  });
};

const packageRecord = (world: SalonWorld): RecordService => {
  const { data } = world;
  return tableRecord(data, {
    table: "package_template",
    select: `t.name AS name, t.price AS price, t.validity_days AS validity_days,
      t.max_installments AS max_installments, t.active AS active,
      (SELECT SUM(l.sessions) FROM salon_package_template_line l
        WHERE l.template_id = t.id AND l.deleted_at IS NULL) AS sessions`,
    booleans: ["active"],
    filters: { active: "t.active" },
    sorts: { price: "t.price" },
    read: (row) => ({
      lines: data.db
        .prepare(
          `SELECT service_id AS service, NULLIF(attribute_code, '') AS attribute, sessions
           FROM salon_package_template_line WHERE template_id = ? AND deleted_at IS NULL
           ORDER BY created_at, id`
        )
        .all(row.id),
    }),
    write: ({ value, previous }) => {
      const name = value("name") as string;
      freeName(world, "salon_package_template", name, previous);
      return {
        ...named(name),
        price: value("price"),
        validity_days: value("validity_days"),
        max_installments: value("max_installments"),
        active: value("active"),
      };
    },
    saved: (templateId, { value }) => {
      const lines = (
        value("lines") as readonly {
          service: string;
          attribute: string | null;
          sessions: number;
        }[]
      ).map((line) => ({
        service_id: line.service,
        attribute_code: line.attribute ?? "",
        sessions: line.sessions,
      }));
      const keys = new Set(
        lines.map((line) => `${line.service_id}|${line.attribute_code}`)
      );
      if (keys.size < lines.length)
        throw salonError(
          "INVALID",
          "Bir hizmet aynı bölgeyle iki kez yazılmış; seansını artırın.",
          "lines"
        );
      replaceChildren(
        data,
        "package_template_line",
        { template_id: templateId },
        ["service_id", "attribute_code"],
        lines
      );
    },
  });
};

/** A step of a service as the calendar will lay it out. */
type PlannedStep = {
  readonly service: string;
  readonly step: string;
  readonly name: string;
  readonly kind: string;
  readonly minutes: number;
  readonly needsStaff: boolean;
  readonly role: string | null;
};

/** `catalog`: services with their steps, sets, session intervals, products and packages. */
const catalogModule = (world: SalonWorld): OperationTable => {
  const { bridge, clock, data, lists, operations } = world;
  const { db } = data;

  /**
   * The steps of a service in order. A region's own time is the time of its first step at work;
   * the waits and the finish stay.
   */
  const planOf = (serviceId: string, attributeId: string | null) => {
    const minutes =
      attributeId === null
        ? null
        : (world.record("attribute").get(attributeId)?.["minutes"] as
            number | null);
    const steps = db
      .prepare(
        `SELECT service_id AS service, id AS step, name, kind, duration_min AS minutes,
           staff_required AS needsStaff, NULLIF(default_role_code, '') AS role
         FROM salon_service_step WHERE service_id = ? AND deleted_at IS NULL ORDER BY seq`
      )
      .all(serviceId) as (Omit<PlannedStep, "needsStaff"> & {
      needsStaff: number;
    })[];
    const first = steps.findIndex((step) => step.kind === "apply");
    return steps.map((step, index): PlannedStep => ({
      ...step,
      needsStaff: step.needsStaff === 1,
      minutes:
        index === first && typeof minutes === "number" ? minutes : step.minutes,
    }));
  };

  /** The interval of a service and region: the rule named by the service, else the closest. */
  const ruleOf = (serviceId: string, attribute: string) =>
    db
      .prepare(
        `SELECT r.id AS id, r.default_wait_days AS days FROM salon_interval_rule r
         LEFT JOIN salon_service s ON s.interval_rule_id = r.id AND s.id = ?1
         WHERE r.deleted_at IS NULL AND (s.id IS NOT NULL OR r.service_id = ?1)
           AND r.attribute_code IN ('', ?2)
         ORDER BY r.attribute_code = '', s.id IS NULL, r.created_at LIMIT 1`
      )
      .get(serviceId, attribute) as { id: string; days: number } | undefined;

  return {
    ...bridge(PRODUCT, productCards(world)),
    ...bridge(
      SERVICE,
      lists.named(
        serviceRecord(world),
        {
          service_group: "service_group",
          steps: { role: "staff_role" },
          prices: { attribute: "attribute" },
        },
        { "service-group": "service_group" }
      )
    ),
    ...bridge(SERVICE_SET, setRecord(world)),
    ...bridge(
      INTERVAL_RULE,
      lists.named(ruleRecord(world), { attribute: "attribute" })
    ),
    ...bridge(
      PACKAGE_TEMPLATE,
      lists.named(packageRecord(world), { lines: { attribute: "attribute" } })
    ),
    ...operationTable(operations, "catalog", {
      "catalog.service.duration": operation({
        input: z.object({
          items: z
            .array(z.object({ service: id, attribute: id.nullable() }))
            .min(1),
        }),
        run: ({ items }) => {
          const steps = items.flatMap(({ service, attribute }) =>
            planOf(service, attribute)
          );
          return {
            steps,
            minutes: steps.reduce((sum, step) => sum + step.minutes, 0),
          };
        },
      }),
      "catalog.interval.nextDue": operation({
        input: z.object({
          client: id,
          service: id,
          attribute: id.nullable().default(null),
        }),
        run: ({ client, service, attribute }) => {
          const code = attribute === null ? "" : lists.codeOf(attribute);
          const done = db
            .prepare(
              `SELECT COUNT(DISTINCT p.appointment_id) AS sessions,
                 MAX(substr(p.starts_local, 1, 10)) AS lastOn
               FROM salon_appointment_step p JOIN salon_appointment a ON a.id = p.appointment_id
               WHERE a.client_id = ? AND p.service_id = ? AND p.attribute_code = ?
                 AND p.status = 'done' AND p.deleted_at IS NULL AND a.deleted_at IS NULL`
            )
            .get(client, service, code) as {
            sessions: number;
            lastOn: string | null;
          };
          const session = done.sessions + 1;
          const rule = ruleOf(service, code);
          const step =
            rule === undefined
              ? undefined
              : (db
                  .prepare(
                    `SELECT wait_days AS days FROM salon_interval_step
                     WHERE rule_id = ? AND deleted_at IS NULL AND from_seq <= ?2
                       AND (to_seq IS NULL OR to_seq >= ?2)`
                  )
                  .get(rule.id, done.sessions) as { days: number } | undefined);
          const days =
            step?.days ??
            rule?.days ??
            (createStore(data, SALON_TABLE.service).require(service)[
              "recommended_interval_days"
            ] as number | null);
          if (done.lastOn === null || days === null)
            return {
              session,
              lastOn: done.lastOn,
              dueOn: null,
              daysLeft: null,
            };
          const dueOn = addDays(done.lastOn, days);
          return {
            session,
            lastOn: done.lastOn,
            dueOn,
            daysLeft: daysBetween(clock.today(), dueOn),
          };
        },
      }),
    }),
  };
};

export type { PlannedStep };
export { catalogModule };
