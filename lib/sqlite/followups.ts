import { createStore } from "@handijitcom/data/sqlite";
import { addDays, daysBetween } from "@handijitcom/date";
import type {
  Followup,
  FollowupCandidate,
  FollowupRule,
} from "@handijitcom/domain-reminder";
import { createFollowupService } from "@handijitcom/domain-reminder/sqlite";
import type { FollowupService } from "@handijitcom/domain-reminder/sqlite";
import {
  FOLLOWUP_KINDS,
  MANUAL_FOLLOWUP,
  SALON_RECORD_TYPES,
} from "@handijitcom/engine-salon";
import type { FollowupKind } from "@handijitcom/engine-salon";

import { SALON_TABLE } from "./schema";
import { ACCOUNT_SUBJECT } from "./services";
import type { SalonWorld } from "./world";

/** Whoever has not come for a year is not called any more. */
const REACH_DAYS = 365;
/** A median is of the last five gaps between visits; two gaps are the least that say something. */
const GAPS = 5;
const FEWEST_GAPS = 2;
/** A free time is offered to this many at most. */
const OFFERS = 10;
/** What is written on a row whose client was given an appointment without it. */
const BOOKED_ELSEWHERE = "Randevusu listeden değil, doğrudan verildi.";

type Rhythm = {
  readonly client: string;
  readonly group: string;
  readonly median: number;
  readonly source: "history" | "default";
  readonly lastOn: string;
  readonly lastType: string;
  readonly lastId: string;
  readonly service: string;
};
type VisitRow = {
  readonly client: string;
  readonly grp: string;
  readonly day: string;
  readonly type: string;
  readonly ref: string;
  readonly service: string;
  readonly days: number | null;
};

/** The calls of one open file (`createFollowups`). */
type Followups = {
  readonly service: FollowupService;
  /** Works out the rhythms and the lists again; run twice it changes nothing. */
  readonly scan: () => { added: number; reopened: number; closed: number };
};

/** The middle of some gaps; the days between two middle ones are rounded. */
const medianOf = (gaps: readonly number[]): number => {
  const sorted = [...gaps].sort((a, b) => a - b);
  const half = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1
    ? (sorted[half] as number)
    : Math.round(((sorted[half - 1] as number) + (sorted[half] as number)) / 2);
};

/**
 * A client's appointment that is still to come (`x` the client's id column): they are not called
 * for a time they already have.
 */
const coming = (client: string, today: string, more = ""): string =>
  `EXISTS (SELECT 1 FROM salon_appointment n JOIN salon_appointment_step m ON m.appointment_id = n.id
    WHERE n.client_id = ${client} AND n.deleted_at IS NULL AND m.deleted_at IS NULL
      AND n.status IN ('planned', 'confirmed', 'arrived') AND m.starts_local >= '${today}'${more})`;

/** `followups`: how often each client comes, whom to call, and who is offered a time that came free. */
const createFollowups = (world: SalonWorld): Followups => {
  const { clock, data, hooks, lists, program, steps } = world;
  const { db } = data;
  const offers = createStore(data, SALON_TABLE.gap_offer);
  const postponements = createStore(data, SALON_TABLE.postponement);
  const all = <T>(sql: string, ...params: (string | number)[]): readonly T[] =>
    db.prepare(sql).all(...params) as T[];
  const account = (id: string) => ({ type: ACCOUNT_SUBJECT, id });
  const appointmentOf = (id: string) => ({
    type: SALON_RECORD_TYPES.appointment,
    id,
  });
  const regionOf = (code: string): string =>
    code === "" ? "" : ` (${lists.labelOf("attribute", code) as string})`;
  /** A client and their account, joined to what names the client. */
  const called = (on: string): string =>
    `salon_client s ON ${on} JOIN party_account c ON c.contact_id = s.contact_id AND c.deleted_at IS NULL`;
  /** The same from the clients on. */
  const CALLED = `salon_client s JOIN party_account c ON c.contact_id = s.contact_id AND c.deleted_at IS NULL`;

  // --- The rhythm ------------------------------------------------------------------------------
  const readRhythms = function* (): Generator<Rhythm> {
    const visits = db
      .prepare(
        `WITH visit AS (
           SELECT a.client_id AS client, substr(p.starts_local, 1, 10) AS day,
             '${SALON_RECORD_TYPES.appointment}' AS type, a.id AS ref, p.service_id AS service
           FROM salon_appointment a JOIN salon_appointment_step p ON p.appointment_id = a.id
           WHERE a.client_id IS NOT NULL AND a.status IN ('completed', 'invoiced')
             AND a.deleted_at IS NULL AND p.deleted_at IS NULL
           UNION ALL
           SELECT r.client_id, d.date, '${SALON_RECORD_TYPES.receipt}', r.id, l.source_id
           FROM salon_receipt r JOIN commercialdocument_document d ON d.id = r.document_id
           JOIN salon_receipt_line l ON l.receipt_id = r.id AND l.deleted_at IS NULL
             AND l.line_kind = 'service'
           WHERE r.client_id IS NOT NULL AND r.kind = 'sale' AND r.status = 'closed'
             AND r.appointment_id IS NULL AND r.event_file_id IS NULL AND r.deleted_at IS NULL)
         SELECT * FROM (SELECT visit.client AS client, v.group_code AS grp, visit.day AS day, visit.type AS type,
           visit.ref AS ref, visit.service AS service, v.recommended_interval_days AS days,
           DENSE_RANK() OVER (PARTITION BY visit.client, v.group_code ORDER BY visit.day DESC) AS nth
         FROM visit JOIN salon_service v ON v.id = visit.service
         ) WHERE nth <= ${String(GAPS + 1)} ORDER BY client, grp, day DESC, ref, service`
      )
      .all() as VisitRow[];
    let last: VisitRow | null = null;
    let before = "";
    let gaps: number[] = [];
    const done = (): Rhythm[] => {
      if (last === null) return [];
      const isHistory = gaps.length >= FEWEST_GAPS;
      const median = isHistory ? medianOf(gaps) : last.days;
      return median === null
        ? []
        : [
            {
              client: last.client,
              group: last.grp,
              median,
              source: isHistory ? "history" : "default",
              lastOn: last.day,
              lastType: last.type,
              lastId: last.ref,
              service: last.service,
            },
          ];
    };
    for (const visit of visits) {
      if (visit.client !== last?.client || visit.grp !== last.grp) {
        yield* done();
        last = visit;
        before = visit.day;
        gaps = [];
      } else if (visit.day !== before) {
        gaps.push(daysBetween(visit.day, before));
        before = visit.day;
      }
    }
    yield* done();
  };
  const refreshRhythms = (): void => {
    const today = clock.today();
    const now = clock.now();
    const rows = [...readRhythms()];
    db.exec("DELETE FROM salon_visit_rhythm");
    const insert = db.prepare(
      `INSERT INTO salon_visit_rhythm (client_id, service_group_code, median_interval_days, source,
         last_visit_on, last_type, last_id, last_service_id, expected_on, delay_days, computed_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    );
    for (const row of rows) {
      const expected = addDays(row.lastOn, row.median);
      insert.run(
        row.client,
        row.group,
        row.median,
        row.source,
        row.lastOn,
        row.lastType,
        row.lastId,
        row.service,
        expected,
        daysBetween(expected, today),
        now
      );
    }
  };

  // --- Whom each kind finds ----------------------------------------------------------------------
  type Find = (value: number, today: string) => FollowupCandidate[];
  type Found = {
    readonly account: string;
    readonly type: string;
    readonly id: string;
    readonly lastOn: string;
    readonly name: string;
  };
  /** The services with an interval of their own that were done, the last time of each. */
  const seriesOf = (today: string, isOver: boolean) =>
    all<{
      account: string;
      client: string;
      service: string;
      attribute: string;
      name: string;
      startsAt: string;
      appointment: string;
    }>(
      `SELECT * FROM (
         SELECT c.id AS account, s.id AS client, p.service_id AS service,
           p.attribute_code AS attribute, q.name AS name, MAX(p.starts_local) AS startsAt,
           a.id AS appointment
         FROM salon_appointment a JOIN salon_appointment_step p ON p.appointment_id = a.id
         JOIN salon_service v ON v.id = p.service_id JOIN product_product q ON q.id = v.id
         JOIN salon_client s ON s.id = a.client_id JOIN party_account c ON c.contact_id = s.contact_id
           AND c.deleted_at IS NULL
         WHERE a.status IN ('completed', 'invoiced') AND a.deleted_at IS NULL AND p.deleted_at IS NULL
           AND (v.interval_rule_id IS NOT NULL OR EXISTS (SELECT 1 FROM salon_interval_rule r
             WHERE r.service_id = v.id AND r.deleted_at IS NULL))
         GROUP BY s.id, p.service_id, p.attribute_code) t
       WHERE startsAt >= ?1 AND NOT ${coming("t.client", today, " AND m.service_id = t.service AND m.attribute_code = t.attribute")}
         AND ${isOver ? "" : "NOT "}(EXISTS (SELECT 1 FROM salon_package k JOIN salon_package_line l ON l.package_id = k.id
             JOIN salon_package_state z ON z.package_id = k.id
           WHERE k.client_id = t.client AND k.status = 'active' AND l.service_id = t.service
             AND l.attribute_code = t.attribute AND l.deleted_at IS NULL)
           AND NOT EXISTS (SELECT 1 FROM salon_package k JOIN salon_package_line l ON l.package_id = k.id
             JOIN salon_package_state z ON z.package_id = k.id
           WHERE k.client_id = t.client AND k.status = 'active' AND l.service_id = t.service
             AND l.attribute_code = t.attribute AND l.deleted_at IS NULL AND z.sessions_left > 0))`,
      addDays(today, -REACH_DAYS)
    );

  const finds: Readonly<Record<FollowupKind, Find>> = {
    rhythm_late: (percent, today) =>
      all<Found & { median: number; grp: string }>(
        `SELECT c.id AS account, h.last_type AS type, h.last_id AS id, h.last_visit_on AS lastOn,
           h.median_interval_days AS median, h.service_group_code AS grp, q.name AS name
         FROM salon_visit_rhythm h JOIN salon_client s ON s.id = h.client_id
         JOIN party_account c ON c.contact_id = s.contact_id AND c.deleted_at IS NULL
         JOIN product_product q ON q.id = h.last_service_id
         WHERE h.last_visit_on >= ? AND h.expected_on < ? AND NOT ${coming("h.client_id", today)}`,
        addDays(today, -REACH_DAYS),
        today
      ).flatMap((row) => {
        const wait = Math.ceil((row.median * (100 + percent)) / 100);
        const dueOn = addDays(row.lastOn, wait);
        return dueOn > today
          ? []
          : [
              {
                subject: account(row.account),
                anchor: { type: row.type, id: row.id },
                variant: row.grp,
                dueOn,
                detail: `${row.name} · ${String(row.median)} günde bir gelirdi`,
              },
            ];
      }),
    lapsed: (days, today) =>
      all<Found>(
        `SELECT c.id AS account, s.id AS id, z.last_visit_on AS lastOn,
           COALESCE((SELECT GROUP_CONCAT(name, ', ') FROM product_product
             WHERE id IN (SELECT value FROM json_each(z.last_service_ids_json))), '') AS name
         FROM ${CALLED} JOIN salon_client_stats z ON z.client_id = s.id
         WHERE z.last_visit_on >= ? AND z.last_visit_on <= ?
           AND NOT EXISTS (SELECT 1 FROM salon_visit_rhythm h WHERE h.client_id = s.id)
           AND NOT ${coming("s.id", today)}`,
        addDays(today, -REACH_DAYS),
        addDays(today, -days)
      ).map((row) => ({
        subject: account(row.account),
        anchor: { type: SALON_RECORD_TYPES.client, id: row.id },
        // A client who came again and stopped again is another call.
        variant: row.lastOn,
        dueOn: addDays(row.lastOn, days),
        detail: row.name,
      })),
    interval_due: (grace, today) =>
      seriesOf(today, false).flatMap((row) => {
        const { dueOn, session } = steps.dueOf({
          client: row.client,
          service: row.service,
          attribute: row.attribute,
        });
        const callOn = addDays(dueOn as string, grace);
        return callOn > today
          ? []
          : [
              {
                subject: account(row.account),
                anchor: appointmentOf(row.appointment),
                variant: `${row.service}|${row.attribute}`,
                dueOn: callOn,
                detail: `${row.name}${regionOf(row.attribute)}, ${String(session)}. seans`,
              },
            ];
      }),
    touch_up: (days, today) =>
      seriesOf(today, true).flatMap((row) => {
        const callOn = addDays(row.startsAt.slice(0, 10), days);
        return callOn > today
          ? []
          : [
              {
                subject: account(row.account),
                anchor: appointmentOf(row.appointment),
                variant: `${row.service}|${row.attribute}`,
                dueOn: callOn,
                detail: `${row.name}${regionOf(row.attribute)}, rötuş`,
              },
            ];
      }),
    postponement_ended: (days, today) =>
      all<Omit<Found, "type"> & { attribute: string }>(
        `SELECT c.id AS account, t.id AS id, t.return_on AS lastOn, COALESCE(q.name, '') AS name,
           t.attribute_code AS attribute
         FROM salon_postponement t JOIN ${called("s.id = t.client_id")}
         LEFT JOIN product_product q ON q.id = t.service_id
         WHERE t.deleted_at IS NULL AND t.status = 'open' AND t.return_on <= ?
           AND NOT ${coming("t.client_id", today)}`,
        addDays(today, days)
      ).map((row) => ({
        subject: account(row.account),
        anchor: { type: SALON_RECORD_TYPES.postponement, id: row.id },
        dueOn: addDays(row.lastOn, -days),
        detail: `${row.name}${regionOf(row.attribute)}`,
      })),
    package_ending: (sessions, today) =>
      all<Omit<Found, "type"> & { left: number }>(
        `SELECT c.id AS account, k.id AS id, COALESCE(z.last_session_on, k.sold_on) AS lastOn,
           k.name AS name, z.sessions_left AS left
         FROM salon_package k JOIN ${called("s.id = k.client_id")}
         JOIN salon_package_state z ON z.package_id = k.id
         WHERE k.deleted_at IS NULL AND k.status = 'active' AND z.sessions_left <= ?
           AND z.sessions_used > 0 AND (z.effective_expires_on IS NULL OR z.effective_expires_on >= ?)
           AND COALESCE(z.last_session_on, k.sold_on) >= ?
           AND NOT EXISTS (SELECT 1 FROM salon_package o WHERE o.client_id = k.client_id
             AND o.deleted_at IS NULL AND o.status = 'active' AND o.created_at > k.created_at)`,
        sessions,
        today,
        addDays(today, -REACH_DAYS)
      ).map((row) => ({
        subject: account(row.account),
        anchor: { type: SALON_RECORD_TYPES.package, id: row.id },
        dueOn: row.lastOn,
        detail:
          row.left === 0
            ? `${row.name}, bitti`
            : `${row.name}, ${String(row.left)} seans kaldı`,
      })),
    product_renewal: (days, today) =>
      all<Omit<Found, "type">>(
        `SELECT c.id AS account, t.id AS id, t.renew_on AS lastOn, q.name AS name
         FROM salon_product_recommendation t JOIN ${called("s.id = t.client_id")}
         JOIN product_variant w ON w.id = t.variant_id JOIN product_product q ON q.id = w.product_id
         WHERE t.deleted_at IS NULL AND t.status = 'sold' AND t.renew_on <= ? AND t.renew_on >= ?
           AND NOT EXISTS (SELECT 1 FROM salon_product_recommendation o
             WHERE o.client_id = t.client_id AND o.variant_id = t.variant_id AND o.deleted_at IS NULL
               AND o.status = 'sold' AND (o.sold_on > t.sold_on OR (o.sold_on = t.sold_on AND o.id > t.id)))`,
        addDays(today, days),
        addDays(today, -REACH_DAYS)
      ).map((row) => ({
        subject: account(row.account),
        anchor: { type: SALON_RECORD_TYPES.recommendation, id: row.id },
        dueOn: addDays(row.lastOn, -days),
        detail: row.name,
      })),
    decision_pending: (days, today) =>
      all<{
        account: string | null;
        lead: string;
        id: string;
        returnOn: string | null;
        consultedOn: string;
        quote: number | null;
        services: string | null;
      }>(
        `SELECT c.id AS account, t.lead_id AS lead, t.id AS id, t.return_on AS returnOn,
           t.consulted_on AS consultedOn,
           (SELECT GROUP_CONCAT(name, ', ') FROM product_product
             WHERE id IN (SELECT value FROM json_each(t.recommended_json))) AS services
         FROM salon_consultation t LEFT JOIN salon_client s ON s.id = t.client_id
         LEFT JOIN party_account c ON c.contact_id = s.contact_id AND c.deleted_at IS NULL
         WHERE t.deleted_at IS NULL AND t.result IN ('pending', 'thinking', 'no_answer')
           AND t.consulted_on >= ?`,
        addDays(today, -REACH_DAYS)
      ).flatMap((row) => {
        const dueOn = row.returnOn ?? addDays(row.consultedOn, days);
        return dueOn > today
          ? []
          : [
              {
                subject:
                  row.account === null
                    ? { type: SALON_RECORD_TYPES.lead, id: row.lead }
                    : account(row.account),
                anchor: { type: SALON_RECORD_TYPES.consultation, id: row.id },
                dueOn,
                detail: row.services ?? "Ön görüşme",
              },
            ];
      }),
    gap_offer: (_, today) =>
      all<{
        account: string;
        appointment: string;
        offeredOn: string;
        startsAt: string;
        staff: string;
      }>(
        `SELECT c.id AS account, t.cancelled_appointment_id AS appointment,
           substr(t.offered_at, 1, 10) AS offeredOn, p.starts_local AS startsAt, e.name AS staff
         FROM salon_gap_offer t JOIN ${called("s.id = t.client_id")}
         JOIN salon_appointment_step p ON p.appointment_id = t.cancelled_appointment_id AND p.seq = 1
           AND p.deleted_at IS NULL
         LEFT JOIN employee_staff e ON e.id = p.staff_id
         WHERE t.deleted_at IS NULL AND p.starts_local >= ? AND NOT EXISTS (SELECT 1 FROM salon_gap_offer o
           WHERE o.cancelled_appointment_id = t.cancelled_appointment_id AND o.booked_appointment_id IS NOT NULL)
         ORDER BY t.cancelled_appointment_id, t.rank`,
        `${today}T00:00`
      ).map((row) => ({
        subject: account(row.account),
        anchor: appointmentOf(row.appointment),
        dueOn: row.offeredOn,
        detail: gapText(row.startsAt, row.staff),
      })),
  };
  const gapText = (startsAt: string, staff: string): string =>
    `${startsAt.slice(8, 10)}.${startsAt.slice(5, 7)} ${startsAt.slice(11)} · ${staff}`;

  const service = createFollowupService({
    context: data,
    triggers: [
      ...FOLLOWUP_KINDS.map(({ id }) => ({
        id,
        find: ({ rule, today }: { rule: FollowupRule; today: string }) =>
          finds[id](rule.params["value"] as number, today),
      })),
      { id: MANUAL_FOLLOWUP.id },
    ],
    isSubjectActive: ({ type, id }) =>
      type !== ACCOUNT_SUBJECT ||
      db
        .prepare(
          `SELECT 1 FROM ${CALLED} WHERE c.id = ? AND s.deleted_at IS NULL AND s.status = 'active'`
        )
        .get(id) !== undefined,
  });
  data.transaction(() => {
    service.rules.seed(
      FOLLOWUP_KINDS.flatMap(({ id, label }) => {
        const value = program.followups[id];
        return value === undefined
          ? []
          : [{ code: id, name: label, trigger: id, params: { value } }];
      })
    );
  });

  /** The rows whose appointment did not happen are to be called again. */
  const releaseBookings = (): void => {
    for (const { id, version } of all<{ id: Followup["id"]; version: number }>(
      `SELECT f.id AS id, f.version AS version FROM reminder_followup f
       JOIN salon_appointment a ON a.id = f.booking_id
       WHERE f.booking_type = '${SALON_RECORD_TYPES.appointment}' AND f.status = 'booked'
         AND f.deleted_at IS NULL AND a.status IN ('cancelled', 'no_show')`
    ))
      service.reopen(id, version);
  };

  hooks.events.on("salon.appointment.booked", ({ appointmentId, followup }) => {
    const { client, accountId } = db
      .prepare(
        `SELECT a.client_id AS client, c.id AS accountId FROM salon_appointment a
         LEFT JOIN salon_client s ON s.id = a.client_id
         LEFT JOIN party_account c ON c.contact_id = s.contact_id AND c.deleted_at IS NULL WHERE a.id = ?`
      )
      .get(appointmentId) as {
      client: string | null;
      accountId: string | null;
    };
    const booking = appointmentOf(appointmentId);
    if (followup !== null) {
      const row = service.get(followup as Followup["id"]);
      if (row.trigger === "gap_offer")
        takeGap((row.anchor as { id: string }).id, client, appointmentId, row);
      service.result(row.id, row.version, { outcome: "booked", booking });
    }
    if (client === null || accountId === null) return;
    // The client has a time now, whatever they were to be called for.
    for (const row of service.list({
      subject: account(accountId),
      triggers: [
        "rhythm_late",
        "lapsed",
        "interval_due",
        "touch_up",
        "gap_offer",
      ],
    }).items)
      service.result(row.id, row.version, {
        outcome: "booked",
        note: BOOKED_ELSEWHERE,
        booking,
      });
    for (const row of postponements.list({
      where: "client_id = ? AND status = 'open'",
      params: [client],
    }))
      postponements.update(row["id"] as string, row["version"] as number, {
        status: "ended",
        closed_at: clock.now(),
      });
  });
  /** A free time is taken: nobody else is offered it. */
  const takeGap = (
    freed: string,
    client: string | null,
    appointmentId: string,
    taken: Followup
  ): void => {
    for (const offer of offers.list({
      where: "cancelled_appointment_id = ? AND client_id = ?",
      params: [freed, client],
    }))
      db.prepare(
        "UPDATE salon_gap_offer SET booked_appointment_id = ? WHERE id = ?"
      ).run(appointmentId, offer["id"] as string);
    for (const row of service.list({
      triggers: ["gap_offer"],
      anchor: appointmentOf(freed),
    }).items)
      if (row.id !== taken.id)
        service.close(row.id, row.version, "Boşalan saat doldu.");
  };

  hooks.events.on("salon.appointment.freed", ({ appointmentId }) => {
    releaseBookings();
    const freed = db
      .prepare(
        `SELECT p.starts_local AS startsAt, p.staff_id AS staff, e.name AS name, a.client_id AS client
         FROM salon_appointment a JOIN salon_appointment_step p ON p.appointment_id = a.id AND p.seq = 1
           AND p.deleted_at IS NULL
         LEFT JOIN employee_staff e ON e.id = p.staff_id WHERE a.id = ?`
      )
      .get(appointmentId) as {
      startsAt: string;
      staff: string | null;
      name: string | null;
      client: string | null;
    };
    const rule = service.rules
      .list()
      .find(({ code, isActive }) => code === "gap_offer" && isActive);
    const today = clock.today();
    if (
      rule === undefined ||
      freed.staff === null ||
      freed.startsAt.slice(0, 10) < today ||
      offers.count({
        where: "cancelled_appointment_id = ?",
        params: [appointmentId],
      }) > 0
    )
      return;
    const day = freed.startsAt.slice(0, 10);
    all<{ client: string; account: string }>(
      `SELECT s.id AS client, c.id AS account,
         MIN(ABS(julianday(h.expected_on) - julianday(?1))) AS away
       FROM salon_client_staff k JOIN ${called("s.id = k.client_id")}
       JOIN salon_visit_rhythm h ON h.client_id = s.id
       WHERE k.staff_id = ?2 AND k.kind = 'preferred' AND k.deleted_at IS NULL
         AND s.deleted_at IS NULL AND s.status = 'active' AND s.id <> ?3
         AND NOT ${coming("s.id", today)}
       GROUP BY s.id HAVING away <= ?4 ORDER BY away, s.client_no, s.id LIMIT ${String(OFFERS)}`,
      day,
      freed.staff,
      freed.client ?? "",
      rule.params["value"] as number
    ).forEach((row, index) => {
      offers.insert({
        cancelled_appointment_id: appointmentId,
        client_id: row.client,
        rank: index + 1,
        offered_at: clock.now(),
      });
      service.open(rule.id, {
        subject: account(row.account),
        anchor: appointmentOf(appointmentId),
        dueOn: today,
        detail: gapText(freed.startsAt, freed.name as string),
      });
    });
  });

  const scanAll: Followups["scan"] = () => {
    refreshRhythms();
    releaseBookings();
    const { added, reopened, closed, failed } = service.scan();
    const [first] = failed;
    if (first !== undefined) throw first.error;
    return { added, reopened, closed };
  };
  // Nobody wrote what a scan opens: it does not stop a merge from being taken back.
  const scan: Followups["scan"] = () =>
    world.services.party.contacts.derived(scanAll);

  return { service, scan };
};

export type { Followups };
export { BOOKED_ELSEWHERE, createFollowups };
