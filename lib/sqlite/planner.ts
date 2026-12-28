import { addDays } from "@handijitcom/date";
import { isServiceError } from "@handijitcom/data";
import { addMinutes } from "@handijitcom/domain-scheduling";
import type {
  ResourceUse,
  SlotNeed,
  SlotStep,
  SlotSuggestion,
} from "@handijitcom/domain-scheduling";
import {
  HELD_STATUSES,
  RESOURCE_KINDS,
  salonError,
  SALON_RECORD_TYPES,
} from "@handijitcom/engine-salon";

import type { SlotBooking } from "./hooks";
import type { SalonWorld } from "./world";

/** A service of a booking, by the codes the tables keep. */
type PlanItem = {
  readonly service: string;
  readonly attribute: string;
  /** Who does it, when the client or the desk chose; the steps of another role go to theirs. */
  readonly staff: string | null;
  /** The time a set gives it, in place of its own. */
  readonly minutes: number | null;
  /** The place a set does it in. */
  readonly place: string | null;
};

/** Something one resource serves over one or more steps (`as`). */
type LaidNeed = {
  readonly as: string;
  readonly candidates: readonly string[];
};

/** A step with what it takes, before it has a time. */
type LaidStep = {
  readonly service: string;
  readonly attribute: string;
  readonly step: string | null;
  readonly minutes: number;
  /** The minutes between the step before and this one. */
  readonly gap: number;
  readonly title: string;
  /** Who works in it first, then the places and devices. */
  readonly needs: readonly LaidNeed[];
};

/** A step with its time and its resources. */
type PlacedStep = LaidStep & {
  readonly startsAt: string;
  readonly endsAt: string;
  readonly staff: string | null;
  readonly uses: readonly { resourceId: string; prepMin: number }[];
};

type Placement = {
  readonly steps: readonly PlacedStep[];
  /** What a reason is asked for: the client is taken, the staff cannot do it. */
  readonly warnings: readonly string[];
};

type PlanQuery = {
  readonly steps: readonly LaidStep[];
  readonly client: string | null;
  /** The appointment being moved. */
  readonly appointment: string | null;
};

type Planner = {
  readonly layout: (
    items: readonly PlanItem[],
    transition?: number
  ) => readonly LaidStep[];
  /** The resources a stored appointment holds, as its steps to lay out again. */
  readonly layoutOf: (
    appointment: string,
    replace?: { readonly from: string; readonly to: string } | null
  ) => readonly LaidStep[];
  readonly suggest: (
    query: PlanQuery & {
      readonly from: string;
      readonly to: string;
      readonly gridMin: number;
      readonly limit: number;
    }
  ) => readonly SlotSuggestion[];
  /** The steps at that very start, with the resources that are free or the best there are. */
  readonly place: (
    query: PlanQuery & {
      readonly startsAt: string;
      /** Appointments of the same day's event are for its other people. */
      readonly group: string | null;
    }
  ) => Placement;
  /** Holds the placed steps' resources; what they meet is refused or passed with the reason. */
  readonly hold: (
    appointment: string,
    client: string | null,
    entries: readonly (PlacedStep & { readonly id: string })[],
    override: string | null
  ) => readonly string[];
  readonly release: (appointment: string) => void;
  /** The person whose column a resource is; null for a place. */
  readonly staffOf: (resourceId: string) => string | null;
  readonly resourceOf: (staffId: string) => string;
};

const PLACE_KINDS: ReadonlySet<string> = new Set(
  RESOURCE_KINDS.map(({ value }) => value).filter((kind) => kind !== "device")
);
const HELD = HELD_STATUSES.map((status) => `'${status}'`).join(",");
/** The first times of a day are asked for up to this far ahead. */
const MAX_GAP_DAYS = 1;

type ProfileRow = {
  readonly id: string;
  readonly kind: string;
  readonly prep: number;
  readonly room: string | null;
  readonly tags: readonly string[];
};

/**
 * Lays services out as steps over people and places and finds when they fit (engine document
 * section 5.2, calendar). domain-scheduling keeps what is held and finds the times; which people
 * and places a step may take is the salon's and stands here.
 */
const createPlanner = ({
  data,
  hooks,
  program,
  services: { scheduling },
  steps: serviceSteps,
}: SalonWorld): Planner => {
  const { db } = data;
  const all = <Row>(sql: string, ...params: (string | number)[]): Row[] =>
    db.prepare(sql).all(...params) as Row[];

  // --- Who and where ---------------------------------------------------------------------------
  type StaffRow = {
    readonly id: string;
    readonly resource: string;
    readonly roles: readonly string[];
  };
  const staff = (): readonly StaffRow[] =>
    all<{ id: string; resource: string; role: string; roles: string }>(
      `SELECT e.id AS id, p.resource_id AS resource, p.primary_role_code AS role,
         p.roles_json AS roles
       FROM salon_staff_profile p JOIN employee_staff e ON e.id = p.staff_id
       WHERE p.deleted_at IS NULL AND e.deleted_at IS NULL AND e.status = 'active'
       ORDER BY e.name_sort, e.id`
    ).map(({ id, resource, role, roles }) => ({
      id,
      resource,
      roles: [role, ...(JSON.parse(roles) as string[])],
    }));
  /**
   * The people with the service's skill; everyone when it asks for none. Who has no skill marked at
   * all does every service: a person just written down is one nobody has told anything of.
   */
  const skilled = (service: string): { ids: Set<string> | null } => {
    const { skill } = db
      .prepare("SELECT skill_id AS skill FROM salon_service WHERE id = ?")
      .get(service) as { skill: string | null };
    return {
      ids:
        skill === null
          ? null
          : new Set(
              all<{ id: string }>(
                `SELECT staff_id AS id FROM employee_staff_skill
                 WHERE skill_id = ? AND deleted_at IS NULL
                 UNION SELECT e.id FROM employee_staff e WHERE NOT EXISTS (
                   SELECT 1 FROM employee_staff_skill k WHERE k.staff_id = e.id AND k.deleted_at IS NULL)`,
                skill
              ).map(({ id }) => id)
            ),
    };
  };
  /** The role of a step nobody wrote one for: the first of the list, who does the work. */
  const firstRole = (): string | null =>
    (
      db
        .prepare(
          `SELECT i.code AS code FROM salon_value_item i JOIN salon_value_list l ON l.id = i.list_id
           WHERE l.code = 'staff_role' AND i.deleted_at IS NULL ORDER BY i.sort_order, i.id LIMIT 1`
        )
        .get() as { code: string } | undefined
    )?.code ?? null;
  const profiles = (): Map<string, ProfileRow> =>
    new Map(
      all<Omit<ProfileRow, "tags"> & { tags: string }>(
        `SELECT p.id AS id, p.kind_code AS kind, p.prep_min AS prep, p.room_resource_id AS room,
           p.eligibility_tags_json AS tags
         FROM salon_resource_profile p JOIN scheduling_resource r ON r.id = p.resource_id
         WHERE p.deleted_at IS NULL AND r.status = 'in_service'
         ORDER BY r.sort_order, r.name_sort, r.id`
      ).map((row) => [
        row.id,
        { ...row, tags: JSON.parse(row.tags) as string[] },
      ])
    );
  const nameOf = (table: string, id: string): string =>
    (
      db.prepare(`SELECT name FROM ${table} WHERE id = ?`).get(id) as {
        name: string;
      }
    ).name;
  const staffOf = (resourceId: string): string | null =>
    (
      db
        .prepare(
          "SELECT staff_id AS id FROM salon_staff_profile WHERE resource_id = ? AND deleted_at IS NULL"
        )
        .get(resourceId) as { id: string } | undefined
    )?.id ?? null;
  const resourceOf = (staffId: string): string => {
    const row = db
      .prepare(
        "SELECT resource_id AS id FROM salon_staff_profile WHERE staff_id = ? AND deleted_at IS NULL"
      )
      .get(staffId) as { id: string } | undefined;
    if (row === undefined)
      throw salonError("NOT_FOUND", "Çalışan bulunamadı.", "staff");
    return row.id;
  };

  // --- Laying out ------------------------------------------------------------------------------
  const layout: Planner["layout"] = (items, transition = 0) => {
    const people = staff();
    const places = [...profiles().values()];
    const main = firstRole();
    return items.flatMap((item, index) => {
      const planned = serviceSteps.planOf(
        item.service,
        item.attribute,
        item.minutes
      );
      const service = nameOf("product_product", item.service);
      const { ids } = skilled(item.service);
      const able = people.filter(({ id }) => ids === null || ids.has(id));
      if (item.staff !== null) resourceOf(item.staff);
      const workers = (role: string | null): readonly string[] => {
        const inRole =
          role === null
            ? []
            : able.filter((person) => person.roles.includes(role));
        const chosen = people.find(({ id }) => id === item.staff);
        // Who was chosen does every step of theirs; another role's stay with that role.
        if (
          chosen !== undefined &&
          (inRole.length === 0 ||
            role === main ||
            chosen.roles.includes(role as string))
        )
          return [chosen.resource];
        const found = inRole.length > 0 ? inRole : able;
        if (found.length === 0)
          throw salonError(
            "INVALID",
            people.length === 0
              ? "Önce Personel'den çalışan ekleyin."
              : `“${service}” hizmetini yapabilecek çalışan yok; Personel'den yetkinliğini işaretleyin.`,
            "items"
          );
        return found.map(({ resource }) => resource);
      };
      const wanted = all<{
        seq: number;
        kind: string;
        qty: number;
        sameAs: number | null;
      }>(
        `SELECT s.seq AS seq, r.resource_kind_code AS kind, r.qty AS qty, r.same_as_seq AS sameAs
         FROM salon_step_requirement r JOIN salon_service_step s ON s.id = r.step_id
         WHERE s.service_id = ? AND s.deleted_at IS NULL AND r.deleted_at IS NULL
         ORDER BY s.seq, r.created_at, r.id`,
        item.service
      );
      /** The step a place was first taken in: "the same as step 2" may itself be the same as 1. */
      const rootOf = (kind: string, seq: number): number => {
        const need = wanted.find(
          (each) => each.seq === seq && each.kind === kind
        );
        return need === undefined || need.sameAs === null
          ? seq
          : rootOf(kind, need.sameAs);
      };
      const needOf = (kind: string, as: string): LaidNeed => {
        const candidates = places
          .filter((place) => place.kind === kind)
          .map(({ id }) => id);
        if (candidates.length === 0)
          throw salonError(
            "INVALID",
            `“${service}” için gereken ${kind === "device" ? "cihaz" : "yer"} tanımlı değil; ${program.term("resource.plural")} listesine ekleyin.`,
            "items"
          );
        return { as, candidates };
      };
      let before: readonly LaidNeed[] = [];
      return planned.map((step, at): LaidStep => {
        const own = wanted
          .filter((need) => need.seq === at + 1)
          .flatMap((need) =>
            Array.from({ length: need.qty }, (_, unit) =>
              needOf(
                need.kind,
                `${index}:${need.kind}:${rootOf(need.kind, at + 1)}:${unit}`
              )
            )
          );
        const inSet =
          item.place === null || wanted.some(({ kind }) => kind === item.place)
            ? []
            : [needOf(item.place, `${index}:${item.place}:set`)];
        const taken = [...own, ...inSet];
        // Who waits keeps their place: the chair of the step before, not its device.
        const kept =
          step.kind === "wait" && taken.length === 0
            ? before.filter(({ candidates }) =>
                places.some(
                  ({ id, kind }) =>
                    id === candidates[0] && PLACE_KINDS.has(kind)
                )
              )
            : taken;
        before = kept;
        const role = step.role ?? main;
        return {
          service: item.service,
          attribute: item.attribute,
          step: step.step,
          minutes: step.minutes,
          gap: at === 0 && index > 0 ? transition : 0,
          title: planned.length === 1 ? service : `${service}: ${step.name}`,
          needs: [
            ...(step.needsStaff
              ? [
                  {
                    as: `${index}:staff:${role ?? ""}`,
                    candidates: workers(role),
                  },
                ]
              : []),
            ...kept,
          ],
        };
      });
    });
  };

  const layoutOf: Planner["layoutOf"] = (appointment, replace = null) => {
    const held = new Map(
      scheduling.plan
        .list({
          groupType: SALON_RECORD_TYPES.appointment,
          groupId: appointment,
        })
        .map((entry) => [entry.ownerId, entry])
    );
    const rows = all<{
      id: string;
      service: string;
      attribute: string;
      step: string | null;
      staff: string | null;
      starts: string;
      ends: string;
      minutes: number;
    }>(
      `SELECT id, service_id AS service, attribute_code AS attribute, service_step_id AS step,
         staff_id AS staff, starts_local AS starts, ends_local AS ends,
         (julianday(ends_local) - julianday(starts_local)) * 1440 AS minutes
       FROM salon_appointment_step WHERE appointment_id = ? AND deleted_at IS NULL ORDER BY seq`,
      appointment
    );
    const minutesBetween = (from: string, to: string): number =>
      Math.round((Date.parse(`${to}Z`) - Date.parse(`${from}Z`)) / 60_000);
    return rows.map((row, index): LaidStep => {
      // Only an appointment that holds its time is laid out again.
      const entry = held.get(row.id) as NonNullable<
        ReturnType<typeof held.get>
      >;
      const before = rows[index - 1];
      const own = row.staff === null ? null : resourceOf(row.staff);
      const swap = (id: string): string =>
        id === replace?.from ? replace.to : id;
      return {
        service: row.service,
        attribute: row.attribute,
        step: row.step,
        minutes: Math.round(row.minutes),
        gap: before === undefined ? 0 : minutesBetween(before.ends, row.starts),
        title: entry.title as string,
        needs: [
          ...(own === null ? [] : [own]),
          ...entry.resources
            .map((use) => use.resourceId as string)
            .filter((id) => id !== own),
        ].map((id) => ({ as: swap(id), candidates: [swap(id)] })),
      };
    });
  };

  // --- What the resources ask ------------------------------------------------------------------
  // The calls are synchronous: whom the search under way is for is known to the constraints.
  let current: SlotBooking = { client: null, tags: new Set(), services: [] };
  const forBooking = <Result>(
    { steps, client }: Pick<PlanQuery, "steps" | "client">,
    run: () => Result
  ): Result => {
    current = {
      client,
      tags: new Set(
        client === null
          ? []
          : hooks.clientTags.flatMap((source) => source(client))
      ),
      services: [...new Set(steps.map(({ service }) => service))],
    };
    return run();
  };
  scheduling.resources.registerConstraint(
    "salon_eligibility",
    ({ resources, startsAt }) => {
      const ids = resources.map(({ resource }) => resource.id as string);
      const devices = resources.filter(
        ({ resource }) => resource.kind === "device"
      );
      const own =
        devices.length === 0
          ? []
          : devices.flatMap(({ resource }) => {
              const profile = profiles().get(resource.id);
              const permits = all<{ resource: string }>(
                `SELECT p.resource_id AS resource FROM salon_device_permit d
                 JOIN salon_staff_profile p ON p.staff_id = d.staff_id AND p.deleted_at IS NULL
                 WHERE d.resource_id = ? AND d.deleted_at IS NULL`,
                resource.id
              ).map((row) => row.resource);
              const operator = resources.find(
                ({ resource: { kind } }) => kind === "person"
              );
              const rooms = resources.filter(({ resource: { kind } }) =>
                PLACE_KINDS.has(kind)
              );
              const reasons = [
                ...(operator !== undefined &&
                permits.length > 0 &&
                !permits.includes(operator.resource.id)
                  ? [`${operator.resource.name} bu cihazı kullanamıyor.`]
                  : []),
                ...(profile?.room != null &&
                rooms.length > 0 &&
                !ids.includes(profile.room)
                  ? ["Cihaz başka bir odada."]
                  : []),
                ...(profile !== undefined &&
                profile.tags.length > 0 &&
                current.tags.size > 0 &&
                !profile.tags.some((tag) => current.tags.has(tag))
                  ? ["Cihaz bu cilt tipine uygun değil."]
                  : []),
              ];
              return reasons.map((reason) => ({
                resourceId: resource.id as string,
                reason,
              }));
            });
      return [
        ...own,
        ...hooks.slotEligibility.flatMap((rule) =>
          rule(current, { startsAt, resources: ids })
        ),
      ];
    }
  );

  // --- When ------------------------------------------------------------------------------------
  const prepOf = (): Record<string, number> =>
    Object.fromEntries(
      [...profiles().values()]
        .filter(({ prep }) => prep > 0)
        .map(({ id, prep }) => [id, prep])
    );
  const slotSteps = (steps: readonly LaidStep[]): SlotStep[] =>
    steps.flatMap(({ gap, minutes, needs }) => [
      ...(gap > 0 ? [{ minutes: gap, needs: [] }] : []),
      {
        minutes,
        needs: needs.map(({ as, candidates }): SlotNeed => ({
          as,
          resourceIds: candidates,
        })),
      },
    ]);
  /** The stretches a client is taken in by their other appointments. */
  const busyOf = (
    client: string,
    except: string | null,
    from: string,
    to: string,
    group: string | null = null
  ) =>
    all<{ startsAt: string; endsAt: string }>(
      `SELECT MIN(p.starts_local) AS startsAt, MAX(p.ends_local) AS endsAt
       FROM salon_appointment a JOIN salon_appointment_step p ON p.appointment_id = a.id
       WHERE a.client_id = ?1 AND a.id <> ?2 AND a.deleted_at IS NULL AND p.deleted_at IS NULL
         AND a.status IN (${HELD}) AND a.group_id IS NOT ?5 GROUP BY a.id
       HAVING MIN(p.starts_local) < ?3 AND MAX(p.ends_local) > ?4`,
      client,
      except ?? "",
      to,
      from,
      group ?? ""
    );
  const preferredOf = (client: string): string[] =>
    all<{ id: string }>(
      `SELECT p.resource_id AS id FROM salon_client_staff k
       JOIN salon_staff_profile p ON p.staff_id = k.staff_id AND p.deleted_at IS NULL
       WHERE k.client_id = ? AND k.kind = 'preferred' AND k.deleted_at IS NULL`,
      client
    ).map(({ id }) => id);

  const suggest: Planner["suggest"] = ({
    steps,
    client,
    appointment,
    from,
    to,
    gridMin,
    limit,
  }) =>
    forBooking({ steps, client }, () => {
      const lastDay = addDays(to.slice(0, 10), MAX_GAP_DAYS);
      return scheduling.slots.suggest({
        steps: slotSteps(steps),
        from,
        to,
        gridMin,
        limit,
        resourcePrepMin: prepOf(),
        ...(client === null
          ? {}
          : {
              preferred: preferredOf(client),
              customerBusy: busyOf(
                client,
                appointment,
                from,
                `${lastDay}T00:00`
              ),
            }),
        ...(appointment === null
          ? {}
          : {
              group: { type: SALON_RECORD_TYPES.appointment, id: appointment },
            }),
      });
    });

  const place: Planner["place"] = ({
    steps,
    client,
    appointment,
    startsAt,
    group,
  }) => {
    let at = startsAt;
    const timed = steps.map((step) => {
      const starts = addMinutes(at, step.gap);
      at = addMinutes(starts, step.minutes);
      return { ...step, startsAt: starts, endsAt: at };
    });
    const [found] = suggest({
      steps,
      client,
      appointment,
      from: startsAt,
      to: at,
      gridMin: 1,
      limit: 1,
    });
    const chosen = new Map<string, string>();
    if (found === undefined)
      forBooking({ steps, client }, () => {
        // Nobody is free then: the one whose steps meet the least, for the reason to be asked.
        for (const need of steps.flatMap(({ needs }) => needs)) {
          if (chosen.has(need.as)) continue;
          const meets = (id: string): number =>
            timed
              .filter(({ needs }) => needs.some(({ as }) => as === need.as))
              .flatMap(({ startsAt: from, endsAt: to }) =>
                scheduling.resources.candidates({
                  startsAt: from,
                  endsAt: to,
                  resourceIds: [id],
                  all: true,
                })
              )
              .reduce((sum, { conflicts }) => sum + conflicts.length, 0);
          const taken = new Set(chosen.values());
          const [best] = need.candidates
            .map((id) => ({ id, met: meets(id) + (taken.has(id) ? 1 : 0) }))
            .sort((a, b) => a.met - b.met);
          chosen.set(need.as, (best as { id: string }).id);
        }
      });
    // A gap is a step of its own to the search.
    let position = -1;
    const real = steps.map(({ gap }) => {
      position += gap > 0 ? 2 : 1;
      return found?.steps[position];
    });
    const prep = prepOf();
    const warnings: string[] = [];
    if (
      client !== null &&
      busyOf(client, appointment, startsAt, at, group).length > 0
    )
      warnings.push("Bu saatte başka bir randevusu var.");
    const placed = timed.map((step, index): PlacedStep => {
      const uses =
        (real[index]?.resources as readonly ResourceUse[] | undefined)?.map(
          (use) => use.resourceId as string
        ) ?? step.needs.map(({ as }) => chosen.get(as) as string);
      const [worker] = uses;
      return {
        ...step,
        staff: worker === undefined ? null : staffOf(worker),
        uses: [...new Set(uses)].map((resourceId) => ({
          resourceId,
          prepMin: prep[resourceId] ?? 0,
        })),
      };
    });
    for (const [service, person] of new Map(
      placed.flatMap(({ service, staff: id }) =>
        id === null ? [] : [[`${service}|${id}`, [service, id] as const]]
      )
    ).values()) {
      const { ids } = skilled(service);
      if (ids !== null && !ids.has(person))
        warnings.push(
          `${nameOf("employee_staff", person)} “${nameOf("product_product", service)}” yetkinliği işaretli değil.`
        );
    }
    return { steps: placed, warnings };
  };

  const hold: Planner["hold"] = (appointment, client, entries, override) =>
    forBooking({ steps: entries, client }, () => {
      const write = (reason: string | null): void => {
        scheduling.plan.saveGroup(
          {
            group: { type: SALON_RECORD_TYPES.appointment, id: appointment },
            entries: entries.map((entry) => ({
              ownerType: SALON_RECORD_TYPES.step,
              ownerId: entry.id,
              startsAt: entry.startsAt,
              endsAt: entry.endsAt,
              title: entry.title as string,
              resources: entry.uses,
            })),
          },
          reason === null ? {} : { override: { reason } }
        );
      };
      try {
        write(null);
        return [];
      } catch (error) {
        if (!isServiceError(error) || error.code !== "CONFLICT") throw error;
        if (override !== null) write(override);
        return [error.message];
      }
    });

  return {
    hold,
    layout,
    layoutOf,
    place,
    release: (appointment) => {
      scheduling.plan.saveGroup({
        group: { type: SALON_RECORD_TYPES.appointment, id: appointment },
        entries: [],
      });
    },
    resourceOf,
    staffOf,
    suggest,
  };
};

export type { LaidStep, PlacedStep, PlanItem, Planner };
export { createPlanner };
