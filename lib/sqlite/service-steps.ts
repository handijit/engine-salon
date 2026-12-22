import { addDays } from "@handijitcom/date";
import { createStore } from "@handijitcom/data/sqlite";

import { SALON_TABLE } from "./schema";
import type { SalonWorld } from "./world";

/** A step of a service as the calendar lays it out. */
type PlannedStep = {
  readonly service: string;
  readonly step: string;
  readonly name: string;
  readonly kind: "apply" | "wait" | "finish";
  readonly minutes: number;
  readonly needsStaff: boolean;
  readonly role: string | null;
};

/** The sessions of a service and region a client had, and when the next is due. */
type SessionDue = {
  /** The number of the next session. */
  readonly session: number;
  readonly lastOn: string | null;
  readonly dueOn: string | null;
  /** The days the rule waits after the last session; null without a rule. */
  readonly days: number | null;
};

/** What the services say of their steps and their sessions, by the codes the tables keep. */
type ServiceSteps = {
  readonly planOf: (
    serviceId: string,
    attributeCode: string,
    minutes?: number | null
  ) => readonly PlannedStep[];
  /**
   * The session after those done or booked before `before` (a day), leaving out the appointment
   * that is being moved.
   */
  readonly dueOf: (query: {
    readonly client: string;
    readonly service: string;
    readonly attribute: string;
    readonly before?: string;
    readonly except?: string | null;
  }) => SessionDue;
};

const createServiceSteps = ({
  data,
  lists,
}: Pick<SalonWorld, "data" | "lists">): ServiceSteps => {
  const { db } = data;

  /**
   * The steps of a service in order. A region's own time, or the time a set gives the service, is
   * that of its first step at work; the waits and the finish stay.
   */
  const planOf: ServiceSteps["planOf"] = (
    serviceId,
    attributeCode,
    minutes = null
  ) => {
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
    const others = steps.reduce(
      (sum, step, index) => (index === first ? sum : sum + step.minutes),
      0
    );
    const own =
      minutes === null
        ? attributeCode === ""
          ? null
          : (lists.find("attribute", attributeCode)?.minutes ?? null)
        : Math.max(1, minutes - others);
    return steps.map((step, index): PlannedStep => ({
      ...step,
      needsStaff: step.needsStaff === 1,
      minutes: index === first && own !== null ? own : step.minutes,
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

  const dueOf: ServiceSteps["dueOf"] = ({
    client,
    service,
    attribute,
    before = "9999-12-31",
    except = null,
  }) => {
    const had = db
      .prepare(
        `SELECT COUNT(DISTINCT p.appointment_id) AS sessions,
           MAX(substr(p.starts_local, 1, 10)) AS lastOn
         FROM salon_appointment a JOIN salon_appointment_step p ON p.appointment_id = a.id
         WHERE a.client_id = ? AND a.deleted_at IS NULL AND p.deleted_at IS NULL
           AND a.status NOT IN ('no_show', 'cancelled', 'postponed')
           AND p.service_id = ? AND p.attribute_code = ? AND p.starts_local < ? AND a.id <> ?`
      )
      .get(client, service, attribute, before, except ?? "") as {
      sessions: number;
      lastOn: string | null;
    };
    const rule = ruleOf(service, attribute);
    const step =
      rule === undefined
        ? undefined
        : (db
            .prepare(
              `SELECT wait_days AS days FROM salon_interval_step
               WHERE rule_id = ? AND deleted_at IS NULL AND from_seq <= ?2
                 AND (to_seq IS NULL OR to_seq >= ?2)`
            )
            .get(rule.id, had.sessions) as { days: number } | undefined);
    const days =
      step?.days ??
      rule?.days ??
      (createStore(data, SALON_TABLE.service).require(service)[
        "recommended_interval_days"
      ] as number | null);
    return {
      session: had.sessions + 1,
      lastOn: had.lastOn,
      dueOn:
        had.lastOn === null || days === null ? null : addDays(had.lastOn, days),
      days,
    };
  };

  return { dueOf, planOf };
};

export type { PlannedStep, ServiceSteps, SessionDue };
export { createServiceSteps };
