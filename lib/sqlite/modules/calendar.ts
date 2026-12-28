import { addDays } from "@handijitcom/date";
import { SCHEDULING_RECORD_TYPES } from "@handijitcom/domain-scheduling";
import type { WorkingCalendar } from "@handijitcom/domain-scheduling";
import type { RecordService } from "@handijitcom/engine-kit";
import {
  APPOINTMENT,
  EMPLOYEE,
  HELD_STATUSES,
  salonError,
  SALON_RECORD_TYPES,
  TRANSITIONS,
} from "@handijitcom/engine-salon";
import {
  allOf,
  inClause,
  operation,
  operationTable,
} from "@handijitcom/engine-kit/sqlite";
import type { OperationTable } from "@handijitcom/engine-kit/sqlite";
import { z } from "zod";
import { needClient } from "../client-row";

import type { Appointments } from "../appointments";
import type { PlanItem } from "../planner";
import { accept, day, id, nothing } from "../input";
import { clientVisits } from "../stats";
import { tableRecord } from "@handijitcom/engine-kit/sqlite";
import type { SalonWorld } from "../world";
import { SALON_TABLE } from "../schema";

const wallTime = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/, "Saat seçin.");
const timeOfDay = z.string().regex(/^\d{2}:\d{2}$/, "Saat yazın.");
const override = z
  .string()
  .trim()
  .min(1, "Nedenini yazın.")
  .max(300)
  .nullable()
  .default(null);
const items = z
  .array(
    z.object({
      service: id,
      attribute: id.nullable().default(null),
      staff: id.nullable().default(null),
      minutes: z.number().int().min(1).max(720).nullable().default(null),
    })
  )
  .max(20);
const visit = z.object({
  client: id.nullable().default(null),
  items: items.default([]),
  /** A service set in place of the items, done by one person when `staff` names them. */
  set: id.nullable().default(null),
  staff: id.nullable().default(null),
});

/** The hours a new file's salon is open: every day but Sunday, until the user writes theirs. */
const FIRST_HOURS = Object.fromEntries(
  [1, 2, 3, 4, 5, 6].map((weekday) => [
    String(weekday),
    [{ start: "09:00", end: "20:00" }],
  ])
);
/** A search of a day's first times looks no further ahead than this. */
const MAX_SEARCH_DAYS = 60;

const NAME = `COALESCE(c.name, a.walk_in_name)`;
const PHONE = `COALESCE(c.phone_e164, NULLIF(a.walk_in_phone, ''))`;
const SERVICES = (
  of: string
): string => `(SELECT group_concat(name, ', ') FROM (
  SELECT DISTINCT q.name || COALESCE(' (' || i.label || ')', '') AS name
  FROM salon_appointment_step p JOIN product_product q ON q.id = p.service_id
  LEFT JOIN salon_value_item i ON i.code = p.attribute_code AND p.attribute_code <> ''
    AND i.deleted_at IS NULL
    AND i.list_id = (SELECT id FROM salon_value_list WHERE code = 'attribute' AND deleted_at IS NULL)
  WHERE p.appointment_id = ${of} AND p.deleted_at IS NULL ORDER BY p.seq))`;
/** An appointment without its receipt; the people of an event share the event's. */
const NOT_BILLED = `NOT EXISTS (SELECT 1 FROM salon_receipt r
    WHERE r.appointment_id = a.id AND r.deleted_at IS NULL)
  AND NOT EXISTS (SELECT 1 FROM salon_booking_group g JOIN salon_receipt r ON r.event_file_id = g.origin_id
    WHERE g.id = a.group_id AND g.kind = 'event_day' AND r.deleted_at IS NULL)`;
const STAFF = (of: string): string => `(SELECT group_concat(name, ', ') FROM (
  SELECT DISTINCT e.name AS name FROM salon_appointment_step p
  JOIN employee_staff e ON e.id = p.staff_id
  WHERE p.appointment_id = ${of} AND p.deleted_at IS NULL ORDER BY p.seq))`;

/** The appointments as a list shows them; they are booked and closed by the operations below. */
const appointmentRecord = ({ data }: SalonWorld): RecordService => {
  const record = tableRecord(data, {
    table: SALON_TABLE.appointment,
    joins: `JOIN scheduling_appointment s ON s.id = t.scheduling_appointment_id
      LEFT JOIN salon_client k ON k.id = t.client_id
      LEFT JOIN party_contact c ON c.id = k.contact_id`,
    select: `substr(s.starts_at, 1, 10) AS date, substr(s.starts_at, 12) AS time,
      substr(s.ends_at, 12) AS ends, t.client_id AS client,
      COALESCE(c.name, t.walk_in_name) AS client_name, ${SERVICES("t.id")} AS services,
      ${STAFF("t.id")} AS staff_names, t.status AS status,
      NULLIF(t.source_channel_code, '') AS source_channel, NULLIF(t.note, '') AS note`,
    search: "c.search",
    name: "s.starts_at",
    sorts: { date: "s.starts_at" },
    filters: {
      client: "t.client_id",
      status: (value) => inClause("t.status", value),
      date: (value) => {
        const { from = null, to = null } = value as {
          from?: string | null;
          to?: string | null;
        };
        const range = allOf([
          {
            sql: from === null ? "" : "starts_at >= ?",
            params: from === null ? [] : [from],
          },
          {
            sql: to === null ? "" : "starts_at < ?",
            params: to === null ? [] : [addDays(to, 1)],
          },
        ]);
        // The days asked first, by their index: joined, every appointment of the file was read.
        return range.sql === ""
          ? range
          : {
              sql: `t.scheduling_appointment_id IN (SELECT id FROM scheduling_appointment
                WHERE deleted_at IS NULL AND ${range.sql})`,
              params: range.params,
            };
      },
    },
    write: ({ value, previous }) => {
      if (previous === null)
        throw salonError(
          "INVALID",
          "Randevu, Takvim'de “Randevu ver” ile açılır."
        );
      return {
        source_channel_code: value("source_channel") ?? "",
        note: value("note") ?? "",
      };
    },
    canRemove: () => {
      throw salonError("WRONG_STATUS", "Randevu silinmez; iptal edin.");
    },
  });
  return record;
};

/** `calendar`: the appointments, their steps, the salon's hours and who is away. */
const calendarModule = (
  world: SalonWorld,
  appointments: Appointments
): OperationTable => {
  const { bridge, clock, data, hooks, lists, operations, services } = world;
  const { db } = data;
  const { plan, scheduling } = services;
  const { planner } = appointments;
  const all = <Row>(sql: string, ...params: (string | number)[]): Row[] =>
    db.prepare(sql).all(...params) as Row[];

  /** The salon's own calendar: the one that is of no branch, made with a new file. */
  const company = (): WorkingCalendar =>
    scheduling.calendar.list()[0] ??
    scheduling.calendar.save({
      name: "Çalışma saatleri",
      hours: FIRST_HOURS,
      // A salon may work on a public holiday; the closed days are the user's to write.
      observeHolidays: false,
    });
  data.transaction(company);

  const planItems = ({
    items: wanted,
    set,
    staff,
  }: Omit<z.infer<typeof visit>, "client">): {
    items: readonly PlanItem[];
    transition: number;
  } =>
    set === null
      ? {
          transition: 0,
          items: wanted.map((item) => ({
            ...item,
            attribute:
              item.attribute === null ? "" : lists.codeOf(item.attribute),
            staff: item.staff ?? staff,
            place: null,
          })),
        }
      : appointments.itemsOfSet(set, staff);

  // --- The board -------------------------------------------------------------------------------
  type BoardRow = {
    readonly step: string;
    readonly appointment: string;
    /** When the whole visit starts: a block that is moved moves the visit by as much. */
    readonly visitAt: string;
    readonly resource: string;
    readonly startsAt: string;
    readonly endsAt: string;
    readonly freeAt: string;
    readonly stepStatus: string;
    readonly timerDueAt: string | null;
    readonly status: string;
    readonly client: string | null;
    readonly clientName: string;
    readonly service: string;
  };
  /** The steps of the days by who or what they are on, one block for those that follow on. */
  const blocks = (from: string, to: string) => {
    const rows = all<BoardRow>(
      `SELECT p.id AS step, a.id AS appointment, s.starts_at AS visitAt, h.resource_id AS resource,
         p.starts_local AS startsAt, p.ends_local AS endsAt, h.ends_at AS freeAt,
         p.status AS stepStatus, p.timer_due_at AS timerDueAt, a.status AS status,
         a.client_id AS client, ${NAME} AS clientName, q.name AS service
       -- CROSS JOIN: the steps of the days asked are read first, by their index, never all the years.
       FROM salon_appointment_step p
       CROSS JOIN salon_appointment a ON a.id = p.appointment_id AND a.deleted_at IS NULL
       CROSS JOIN scheduling_appointment s ON s.id = a.scheduling_appointment_id
       CROSS JOIN product_product q ON q.id = p.service_id
       CROSS JOIN scheduling_plan n ON n.owner_type = '${SALON_RECORD_TYPES.step}' AND n.owner_id = p.id
         AND n.deleted_at IS NULL
       CROSS JOIN scheduling_allocation h ON h.owner_type = '${SCHEDULING_RECORD_TYPES.plan}' AND h.owner_id = n.id
       LEFT JOIN salon_client k ON k.id = a.client_id
       LEFT JOIN party_contact c ON c.id = k.contact_id
       WHERE p.deleted_at IS NULL AND p.starts_local >= ? AND p.starts_local < ?
         AND a.status IN (${HELD_STATUSES.map((status) => `'${status}'`).join(",")})
       ORDER BY h.resource_id, a.id, p.starts_local`,
      from,
      addDays(to, 1)
    );
    const now = clock.now();
    const merged: (Omit<
      BoardRow,
      "step" | "stepStatus" | "timerDueAt" | "service" | "endsAt" | "freeAt"
    > & {
      endsAt: string;
      freeAt: string;
      steps: string[];
      services: string[];
      isLate: boolean;
    })[] = [];
    for (const { step, stepStatus, timerDueAt, service, ...row } of rows) {
      const last = merged.at(-1);
      const isLate =
        stepStatus === "started" && timerDueAt !== null && timerDueAt <= now;
      if (
        last?.appointment === row.appointment &&
        last.resource === row.resource &&
        last.endsAt === row.startsAt
      ) {
        last.endsAt = row.endsAt;
        last.freeAt = row.freeAt;
        last.steps.push(step);
        last.isLate ||= isLate;
        if (!last.services.includes(service)) last.services.push(service);
      } else
        merged.push({ ...row, steps: [step], services: [service], isLate });
    }
    return merged;
  };
  const badgesOf = (appointment: string) =>
    hooks.badges.flatMap((source) => source(appointment));

  const columnsOf = (axis: "staff" | "place", used: ReadonlySet<string>) =>
    axis === "staff"
      ? // One whose card is deleted has a column on the days of their appointments, as one who left.
        all<{ id: string; name: string; staff: string; status: string }>(
          `SELECT p.resource_id AS id, e.name AS name, e.id AS staff,
             CASE WHEN e.deleted_at IS NULL THEN e.status ELSE 'left' END AS status
           FROM salon_staff_profile p JOIN employee_staff e ON e.id = p.staff_id
           WHERE p.deleted_at IS NULL ORDER BY e.name_sort, e.id`
        ).filter((row) => row.status === "active" || used.has(row.id))
      : all<{ id: string; name: string; staff: null; status: string }>(
          `SELECT r.id AS id, r.name AS name, NULL AS staff, r.status AS status
           FROM salon_resource_profile p JOIN scheduling_resource r ON r.id = p.resource_id
           WHERE p.deleted_at IS NULL ORDER BY p.kind_code, r.name_sort, r.id`
        ).filter((row) => row.status === "in_service" || used.has(row.id));

  /** The stretches of the salon's day in which a column does not work. */
  const awayOf = (resource: string, from: string, to: string) => {
    const open = new Map(
      scheduling.availability
        .openHours({ resourceId: resource, from, to })
        .map(({ date, hours }) => [date, hours])
    );
    return scheduling.calendar.days({ from, to }).flatMap(({ date, hours }) =>
      hours.flatMap(({ start, end }) => {
        const own = (open.get(date) as typeof hours).filter(
          (each) => each.end > start && each.start < end
        );
        const gaps: { startsAt: string; endsAt: string }[] = [];
        let at = start;
        for (const each of own) {
          if (each.start > at)
            gaps.push({
              startsAt: `${date}T${at}`,
              endsAt: `${date}T${each.start}`,
            });
          at = each.end;
        }
        if (at < end)
          gaps.push({ startsAt: `${date}T${at}`, endsAt: `${date}T${end}` });
        return gaps.map((gap) => ({ resource, ...gap }));
      })
    );
  };

  // --- One appointment -------------------------------------------------------------------------
  const detail = (appointmentId: string) => {
    const own = appointments.need(appointmentId);
    const row = world.record(APPOINTMENT.id).get(appointmentId);
    // An appointment that lost its time holds nothing.
    const held = new Map(
      scheduling.plan
        .list({
          groupType: SALON_RECORD_TYPES.appointment,
          groupId: appointmentId,
        })
        .map((entry) => [entry.ownerId, entry.resources])
    );
    const names = new Map(
      all<{ id: string; name: string; kind: string }>(
        "SELECT id, name, kind FROM scheduling_resource"
      ).map((each) => [each.id, each])
    );
    const receipt = db
      .prepare(
        `SELECT id, status FROM salon_receipt
         WHERE appointment_id = ?1 AND kind = 'sale' AND deleted_at IS NULL
         UNION ALL
         SELECT r.id, r.status FROM salon_appointment a
         JOIN salon_booking_group g ON g.id = a.group_id AND g.kind = 'event_day'
         JOIN salon_receipt r ON r.event_file_id = g.origin_id AND r.kind = 'sale' AND r.deleted_at IS NULL
         WHERE a.id = ?1`
      )
      .get(appointmentId) as { id: string; status: string } | undefined;
    // An event's people have one receipt, when the last of them is done.
    const { others } = db
      .prepare(
        `SELECT COUNT(*) AS others FROM salon_appointment a
         JOIN salon_booking_group g ON g.id = a.group_id AND g.kind = 'event_day'
         JOIN salon_appointment o ON o.group_id = g.id AND o.id <> a.id AND o.deleted_at IS NULL
           AND o.status IN ('planned', 'confirmed', 'arrived', 'in_service')
         WHERE a.id = ?`
      )
      .get(appointmentId) as { others: number };
    return {
      appointment: row,
      phone: (own.client_id === null
        ? own.walk_in_phone || null
        : needClient(world, own.client_id)["phone"]) as string | null,
      overrideReason: own.override_reason === "" ? null : own.override_reason,
      closeReason:
        (
          db
            .prepare(
              `SELECT i.label AS label FROM salon_appointment a JOIN salon_value_item i
               ON i.code = COALESCE(NULLIF(a.cancel_reason_code, ''), a.postpone_reason_code)
             JOIN salon_value_list l ON l.id = i.list_id
               AND l.code IN ('cancel_reason', 'postpone_reason')
             WHERE a.id = ?`
            )
            .get(appointmentId) as { label: string } | undefined
        )?.label ?? null,
      steps: appointments.stepsOf(appointmentId).map((step) => ({
        id: step.id,
        service: step.service_id,
        serviceName: (
          db
            .prepare("SELECT name FROM product_product WHERE id = ?")
            .get(step.service_id) as { name: string }
        ).name,
        stepName: (
          db
            .prepare("SELECT name FROM salon_service_step WHERE id = ?")
            .get(step.service_step_id) as { name: string }
        ).name,
        attribute: lists.labelOf("attribute", step.attribute_code),
        staff: step.staff_id,
        startsAt: step.starts_local,
        endsAt: step.ends_local,
        status: step.status,
        startedAt: step.actual_start_at,
        timerDueAt: step.status === "started" ? step.timer_due_at : null,
        resources: (held.get(step.id) ?? []).map(({ resourceId }) => {
          const { name, kind } = names.get(resourceId) as {
            name: string;
            kind: string;
          };
          return { id: resourceId, name, kind };
        }),
      })),
      /** What it was booked with, for Randevu ver to open with. */
      items: appointments
        .itemsOf(appointmentId)
        .map(({ service, attribute, staff, minutes }) => {
          const region = lists.find("attribute", attribute);
          return {
            service,
            name: world.record("service").get(service)?.["name"] as string,
            attribute: region?.id ?? null,
            region: region?.label ?? null,
            staff,
            minutes,
          };
        }),
      hasInfoNote: appointments
        .itemsOf(appointmentId)
        .some(
          ({ service }) =>
            (world.record("service").get(service)?.["care"] ?? null) !== null
        ),
      missing: hooks.startGuards.flatMap((source) => source(appointmentId)),
      badges: badgesOf(appointmentId),
      needsDeposit:
        own.client_id !== null && appointments.needsDeposit(own.client_id),
      deposit: (
        db
          .prepare(
            `SELECT COALESCE(SUM(amount), 0) AS amount FROM salon_deposit
             WHERE target_type = '${SALON_RECORD_TYPES.appointment}' AND target_id = ?
               AND status IN ('held', 'applied') AND deleted_at IS NULL`
          )
          .get(appointmentId) as { amount: number }
      ).amount,
      receipt: receipt?.id ?? null,
      isPaid: receipt !== undefined && receipt.status !== "open",
      /** Whether its event has other visits to finish before their one receipt. */
      awaitsOthers: others > 0,
    };
  };

  /** The appointments of a day with what is read out of them. */
  const visitsOf = (
    where: string,
    ...params: (string | number)[]
  ): {
    id: string;
    startsAt: string;
    status: string;
    client: string | null;
    name: string;
    phone: string | null;
    services: string;
    staff: string | null;
  }[] =>
    all(
      `SELECT a.id AS id, s.starts_at AS startsAt, a.status AS status, a.client_id AS client,
         ${NAME} AS name, ${PHONE} AS phone, ${SERVICES("a.id")} AS services,
         ${STAFF("a.id")} AS staff
       FROM salon_appointment a JOIN scheduling_appointment s ON s.id = a.scheduling_appointment_id
       LEFT JOIN salon_client k ON k.id = a.client_id
       LEFT JOIN party_contact c ON c.id = k.contact_id
       WHERE a.deleted_at IS NULL AND ${where} ORDER BY s.starts_at, a.id`,
      ...params
    );
  const timersDue = () =>
    all<{
      step: string;
      appointment: string;
      name: string;
      dueAt: string;
      stepName: string;
    }>(
      `SELECT p.id AS step, a.id AS appointment, ${NAME} AS name, p.timer_due_at AS dueAt,
         t.name AS stepName
       FROM salon_appointment a JOIN salon_appointment_step p ON p.appointment_id = a.id
       JOIN salon_service_step t ON t.id = p.service_step_id
       LEFT JOIN salon_client k ON k.id = a.client_id
       LEFT JOIN party_contact c ON c.id = k.contact_id
       WHERE a.status = 'in_service' AND a.deleted_at IS NULL AND p.deleted_at IS NULL
         AND p.status = 'started' AND p.timer_due_at <= ? ORDER BY p.timer_due_at`,
      clock.now()
    );
  /** Tomorrow's clients nobody has reminded or heard from yet. */
  const toRemind = (on: string) =>
    visitsOf(
      "s.starts_at >= ? AND s.starts_at < ? AND a.status = 'planned' AND a.reminded_at IS NULL AND a.client_id IS NOT NULL",
      on,
      addDays(on, 1)
    );

  // --- What the calendar gives the others ------------------------------------------------------
  hooks.pendingReceipts.push(() =>
    visitsOf(`a.status = 'completed' AND ${NOT_BILLED}`).map((row) => ({
      source: { type: SALON_RECORD_TYPES.appointment, id: row.id },
      client: row.client,
      name: row.name,
      text: row.services,
      since: row.startsAt,
    }))
  );
  hooks.sessionBlockers.push((today) => {
    const { count } = db
      .prepare(
        `SELECT COUNT(*) AS count FROM salon_appointment a
         JOIN scheduling_appointment s ON s.id = a.scheduling_appointment_id
         WHERE a.deleted_at IS NULL AND s.starts_at < ? AND a.status IN ('arrived', 'in_service', 'completed')
           AND ${NOT_BILLED}`
      )
      .get(addDays(today, 1)) as { count: number };
    return count === 0
      ? []
      : [
          {
            action: "appointments",
            text: `${String(count)} randevu kapanmadı; ödemesini alın ya da iptal edin.`,
          },
        ];
  });
  const futureOf = (staffId: string, from: string) =>
    all<{ id: string; startsAt: string }>(
      `SELECT DISTINCT a.id AS id, s.starts_at AS startsAt FROM salon_appointment_step p
       JOIN salon_appointment a ON a.id = p.appointment_id AND a.deleted_at IS NULL
         AND a.status IN ('planned', 'confirmed')
       JOIN scheduling_appointment s ON s.id = a.scheduling_appointment_id
       WHERE p.staff_id = ? AND p.deleted_at IS NULL AND p.starts_local >= ?
       ORDER BY s.starts_at, a.id`,
      staffId,
      from
    );
  hooks.staffWork.push({
    preview: (staffId, leftOn) => [
      {
        key: "appointments",
        label: "Gelecek randevu",
        count: futureOf(staffId, leftOn).length,
      },
    ],
    handover: (staffId, targetId, leftOn) => {
      const replace = {
        from: planner.resourceOf(staffId),
        to: planner.resourceOf(targetId),
      };
      for (const { id: appointment, startsAt } of futureOf(staffId, leftOn))
        appointments.move({
          appointment,
          startsAt,
          replace,
          override: "Çalışan ayrıldı; işleri devredildi.",
        });
    },
  });
  // As many visits as the calendar shows today: a cancelled one is not on it.
  hooks.figures.appointments = () => {
    const today = clock.today();
    return new Set(blocks(today, today).map(({ appointment }) => appointment))
      .size;
  };
  hooks.today.push(() => {
    const today = clock.today();
    const visits = visitsOf(
      "s.starts_at >= ? AND s.starts_at < ? AND a.status IN ('planned', 'confirmed', 'arrived', 'in_service')",
      today,
      addDays(today, 1)
    );
    const steps = new Map(
      all<{
        appointment: string;
        name: string;
        dueAt: string | null;
        startedAt: string;
      }>(
        `SELECT p.appointment_id AS appointment, t.name AS name, p.timer_due_at AS dueAt,
           p.actual_start_at AS startedAt
         FROM salon_appointment a JOIN salon_appointment_step p ON p.appointment_id = a.id
         JOIN salon_service_step t ON t.id = p.service_step_id
         WHERE a.status = 'in_service' AND p.status = 'started' AND p.deleted_at IS NULL`
      ).map((step) => [step.appointment, step])
    );
    const isHere = ({ status }: { status: string }): boolean =>
      status === "arrived" || status === "in_service";
    return {
      inSalon: visits.filter(isHere).map((row) => {
        const step = steps.get(row.id);
        return {
          ...row,
          step: step?.name ?? null,
          dueAt: step?.dueAt ?? null,
          isLate: step?.dueAt != null && step.dueAt <= clock.now(),
        };
      }),
      upcoming: visits.filter((row) => !isHere(row)),
      reminders: toRemind(addDays(today, 1)).length,
      birthdays: all(
        `SELECT s.id AS id, c.name AS name, c.phone_e164 AS phone FROM party_contact c
         JOIN salon_client s ON s.contact_id = c.id AND s.deleted_at IS NULL AND s.status = 'active'
         WHERE c.deleted_at IS NULL AND substr(c.birth_date, 6) = ? ORDER BY c.name_sort, c.id`,
        today.slice(5)
      ),
    };
  });
  hooks.clientSummary.push((clientId) => ({
    visits: visitsOf(
      "a.client_id = ? AND s.starts_at >= ? AND a.status IN ('planned', 'confirmed', 'arrived', 'in_service')",
      clientId,
      clock.today()
    ),
    noShows: (
      db
        .prepare(
          "SELECT COUNT(*) AS count FROM salon_no_show WHERE client_id = ? AND reversed_by IS NULL AND deleted_at IS NULL"
        )
        .get(clientId) as { count: number }
    ).count,
    needsDeposit: appointments.needsDeposit(clientId),
  }));

  // --- The hours and who is away ---------------------------------------------------------------
  /** A person's days away, one row for days in a row with the same hours and note. */
  const absencesOf = (staffId: string) => {
    const rows = scheduling.availability
      .list({ resourceId: planner.resourceOf(staffId), from: clock.today() })
      .filter((row) => row.date !== null && !row.available)
      .sort((a, b) => (a.date as string).localeCompare(b.date as string));
    const spans: {
      ids: string[];
      from: string;
      to: string;
      start: string | null;
      end: string | null;
      note: string | null;
    }[] = [];
    for (const { id: rowId, date, start, end, note } of rows) {
      const last = spans.at(-1);
      if (
        last !== undefined &&
        addDays(last.to, 1) === date &&
        last.start === start &&
        last.end === end &&
        last.note === note
      ) {
        last.to = date;
        last.ids.push(rowId);
      } else
        spans.push({
          ids: [rowId],
          from: date as string,
          to: date as string,
          start,
          end,
          note,
        });
    }
    return spans;
  };
  /** The days or hours a person is away, as they are written. */
  const awayInput = z.object({
    staff: id,
    from: day,
    to: day,
    start: timeOfDay.nullable().default(null),
    end: timeOfDay.nullable().default(null),
    note: z.string().max(200).nullable().default(null),
  });
  type AwayInput = z.output<typeof awayInput>;
  /** Writes them and says how many appointments stand in that time. */
  const markAway = ({ staff, ...away }: AwayInput) => {
    planner.resourceOf(staff);
    const { affected } = plan.markAbsent({ personId: staff, ...away });
    return {
      appointments: new Set(affected.map(({ group }) => group?.id)).size,
    };
  };
  const removeAway = (staff: string, ids: readonly string[]): void => {
    const wanted = new Set(ids);
    for (const row of scheduling.availability.list({
      resourceId: planner.resourceOf(staff),
    }))
      if (wanted.has(row.id))
        scheduling.availability.remove(row.id, row.version);
  };

  return {
    ...bridge(
      APPOINTMENT,
      lists.named(appointmentRecord(world), {
        source_channel: "source_channel",
      })
    ),
    ...operationTable(operations, "calendar", {
      "calendar.day": operation({
        input: z.object({
          from: day,
          to: day,
          axis: z.enum(["staff", "place"]).default("staff"),
        }),
        run: ({ from, to, axis }) => {
          const found = blocks(from, to);
          const columns = columnsOf(
            axis,
            new Set(found.map(({ resource }) => resource))
          );
          const shown = new Set(columns.map(({ id: column }) => column));
          const days = scheduling.calendar.days({ from, to });
          const hours = days.flatMap((each) => each.hours);
          const badges = new Map(
            [...new Set(found.map(({ appointment }) => appointment))].map(
              (appointment) => [appointment, badgesOf(appointment)]
            )
          );
          return {
            columns: columns.map(({ id: column, name, staff }) => ({
              id: column,
              name,
              staff,
            })),
            blocks: found
              .filter(({ resource }) => shown.has(resource))
              .map((block) => ({
                ...block,
                badges: badges.get(block.appointment),
              })),
            away:
              from === to
                ? columns.flatMap(({ id: column }) => awayOf(column, from, to))
                : [],
            opensAt: hours.map(({ start }) => start).sort()[0] ?? null,
            closesAt:
              hours
                .map(({ end }) => end)
                .sort()
                .at(-1) ?? null,
            closed: days
              .filter((each) => each.hours.length === 0)
              .map(({ date }) => date),
          };
        },
      }),
      "calendar.slots.suggest": operation({
        input: visit.extend({
          from: day,
          to: day.optional(),
          appointment: id.nullable().default(null),
          gridMin: z.number().int().min(1).max(120).default(5),
          limit: z.number().int().min(1).max(50).default(10),
        }),
        run: ({ client, from, to, appointment, gridMin, limit, ...what }) => {
          const { items: wanted, transition } = planItems(what);
          if (wanted.length === 0) return { minutes: 0, slots: [] };
          const steps = planner.layout(wanted, transition);
          const now = appointments.nextMark();
          const first = `${from}T00:00` < now ? now : `${from}T00:00`;
          const last = to ?? from;
          const until = `${addDays(last > addDays(from, MAX_SEARCH_DAYS) ? addDays(from, MAX_SEARCH_DAYS) : last, 1)}T00:00`;
          const minutes = steps.reduce(
            (sum, step) => sum + step.gap + step.minutes,
            0
          );
          if (first >= until) return { minutes, slots: [] };
          return {
            minutes,
            slots: planner
              .suggest({
                steps,
                client,
                appointment,
                from: first,
                to: until,
                gridMin,
                limit,
              })
              .map((slot) => ({
                startsAt: slot.startsAt,
                endsAt: slot.endsAt,
                preferred: slot.preferred,
                staff: [
                  ...new Set(
                    slot.steps.flatMap(({ resources }) =>
                      resources.flatMap(({ resourceId }) => {
                        const person = planner.staffOf(resourceId);
                        return person === null
                          ? []
                          : [
                              world.record(EMPLOYEE.id).get(person)?.[
                                "name"
                              ] as string,
                            ];
                      })
                    )
                  ),
                ],
              })),
          };
        },
      }),
      "calendar.appointment.detail": operation({
        input: z.object({ appointment: id }),
        run: ({ appointment }) => detail(appointment),
      }),
      "calendar.appointment.book": operation({
        input: visit.extend({
          appointment: id.nullable().default(null),
          walkInName: z.string().max(120).default(""),
          walkInPhone: z.string().max(40).optional(),
          startsAt: wallTime,
          sourceChannel: id.nullable().optional(),
          note: z.string().max(1000).optional(),
          /** The row of Takip it is given from. */
          followup: id.nullable().default(null),
          override,
        }),
        write: true,
        run: ({
          followup,
          client,
          items: wanted,
          set,
          staff,
          sourceChannel,
          note,
          ...booking
        }) => {
          const booked = appointments.book({
            ...booking,
            client,
            set,
            items: planItems({ items: wanted, set, staff }).items,
            ...(sourceChannel === undefined
              ? {}
              : {
                  sourceChannel:
                    sourceChannel === null ? "" : lists.codeOf(sourceChannel),
                }),
            ...(note === undefined ? {} : { note }),
          });
          if (booking.appointment === null)
            hooks.events.emit({
              type: "salon.appointment.booked",
              appointmentId: booked,
              followup,
            });
          return {
            id: booked,
            needsDeposit: client !== null && appointments.needsDeposit(client),
          };
        },
      }),
      "calendar.appointment.move": operation({
        input: z.object({
          appointment: id,
          startsAt: wallTime,
          replace: z.object({ from: id, to: id }).nullable().default(null),
          override,
        }),
        write: true,
        run: (move) => {
          appointments.move(move);
        },
      }),
      "calendar.appointment.transition": operation({
        input: z.object({
          appointment: id,
          transition: z.enum(TRANSITIONS),
          method: z.enum(["phone", "message", "in_person"]).optional(),
          reason: id.optional(),
          returnOn: day.nullable().optional(),
          note: z.string().max(500).optional(),
          /** What becomes of the money taken for a visit given up. */
          deposit: z.enum(["returned", "kept", "forfeited"]).optional(),
          override,
          accept,
        }),
        write: true,
        run: ({
          accept: answers,
          appointment,
          transition,
          reason,
          ...input
        }) => ({
          status: services.answering(answers, () =>
            appointments.transition(appointment, transition, {
              ...input,
              ...(reason === undefined ? {} : { reason: lists.codeOf(reason) }),
            })
          ),
        }),
      }),
      "calendar.appointment.reminded": operation({
        input: z.object({ appointment: id }),
        write: true,
        run: ({ appointment }) => {
          const row = appointments.need(appointment);
          appointments.table.update(row.id, row.version, {
            reminded_at: clock.now(),
          });
        },
      }),
      "calendar.walkIn": operation({
        input: visit.extend({
          name: z.string().max(120).default(""),
          override,
        }),
        write: true,
        run: ({ client, name, override: why, ...what }) => {
          const { items: wanted, transition } = planItems(what);
          if (wanted.length === 0)
            throw salonError("INVALID", "En az bir hizmet seçin.", "items");
          const from = appointments.nextMark();
          const [first] = planner.suggest({
            steps: planner.layout(wanted, transition),
            client,
            appointment: null,
            from,
            to: `${addDays(from.slice(0, 10), 1)}T00:00`,
            gridMin: 5,
            limit: 1,
          });
          if (first === undefined && why === null)
            throw salonError(
              "CONFLICT",
              "Bugün çalışma saati içinde boş çalışan kalmadı."
            );
          // Whoever is at the door is served after hours too: from now, by the best there is.
          const startsAt = first?.startsAt ?? from;
          const appointment = appointments.book({
            client,
            walkInName: name,
            startsAt,
            items: wanted,
            set: what.set,
            sourceChannel: "walk_in",
            status: "arrived",
            override: why,
          });
          return {
            id: appointment,
            startsAt,
            staff: detail(appointment).appointment?.["staff_names"],
          };
        },
      }),
      "calendar.step.start": operation({
        input: z.object({ step: id, override }),
        write: true,
        run: ({ step, override: why }) => {
          appointments.startStep(step, why);
        },
      }),
      "calendar.step.finish": operation({
        input: z.object({ step: id }),
        write: true,
        run: ({ step }) => {
          appointments.finishStep(step);
        },
      }),
      "calendar.timers.due": operation({ input: nothing, run: timersDue }),
      "calendar.reminders.list": operation({
        input: z.object({ on: day.optional() }),
        run: ({ on }) => toRemind(on ?? addDays(clock.today(), 1)),
      }),
      "calendar.visits": operation({
        input: z.object({ client: id }),
        run: ({ client }) => {
          needClient(world, client);
          return clientVisits(world, client);
        },
      }),
      "calendar.hours.get": operation({
        input: nothing,
        run: () => {
          const calendar = company();
          return {
            hours: Object.entries(calendar.hours).flatMap(([weekday, ranges]) =>
              ranges.map(({ start, end }) => ({ day: weekday, start, end }))
            ),
            closedDays: scheduling.calendar
              .exceptions(calendar.id)
              .filter(({ date }) => date >= clock.today())
              .map(({ id: exception, version, date, hours, name }) => ({
                id: exception,
                version,
                date,
                name,
                start: hours[0]?.start ?? null,
                end: hours[0]?.end ?? null,
              })),
          };
        },
      }),
      "calendar.hours.save": operation({
        input: z.object({
          hours: z
            .array(
              z
                .object({
                  day: z.enum(["1", "2", "3", "4", "5", "6", "7"]),
                  start: timeOfDay,
                  end: timeOfDay,
                })
                .refine(
                  ({ start, end }) => start < end,
                  "Bitiş başlangıçtan sonra olmalı."
                )
            )
            .min(1, "En az bir gün için saat yazın."),
        }),
        write: true,
        run: ({ hours }) => {
          const { id: calendar, version, name } = company();
          scheduling.calendar.save({
            id: calendar,
            version,
            name,
            observeHolidays: false,
            hours: Object.fromEntries(
              [...new Set(hours.map((row) => row.day))].map((weekday) => [
                weekday,
                hours
                  .filter((row) => row.day === weekday)
                  .map(({ start, end }) => ({ start, end })),
              ])
            ),
          });
        },
      }),
      "calendar.closedDays.save": operation({
        input: z.object({
          date: day,
          name: z.string().trim().min(1, "Nedenini yazın.").max(80),
          start: timeOfDay.nullable().default(null),
          end: timeOfDay.nullable().default(null),
        }),
        write: true,
        run: ({ date, name, start, end }) => ({
          id: scheduling.calendar.saveException({
            calendarId: company().id,
            date,
            name,
            hours: start === null || end === null ? [] : [{ start, end }],
          }).id,
        }),
      }),
      "calendar.closedDays.remove": operation({
        input: z.object({ id, version: z.number().int() }),
        write: true,
        run: ({ id: exception, version }) => {
          scheduling.calendar.removeException(exception, version);
        },
      }),
    }),
    ...operationTable(operations, "staff", {
      "staff.absence.list": operation({
        input: z.object({ staff: id }),
        run: ({ staff }) => absencesOf(staff),
      }),
      "staff.absence.add": operation({
        input: awayInput,
        write: true,
        run: markAway,
      }),
      "staff.absence.save": operation({
        input: awayInput.extend({ ids: z.array(id).min(1) }),
        write: true,
        run: ({ ids, ...away }) => {
          removeAway(away.staff, ids);
          return markAway(away);
        },
      }),
      "staff.absence.remove": operation({
        input: z.object({ staff: id, ids: z.array(id).min(1) }),
        write: true,
        run: ({ staff, ids }) => {
          removeAway(staff, ids);
        },
      }),
    }),
  };
};

export { calendarModule };
