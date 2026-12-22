import type { Followup, FollowupId } from "@handijitcom/domain-reminder";
import { FOLLOWUP_LIVE_STATUSES } from "@handijitcom/domain-reminder";
import {
  CALL_LIST,
  CLIENT,
  FOLLOWUP_KINDS,
  followupKindLabel,
  MANUAL_FOLLOWUP,
  SALON_RECORD_TYPES,
  salonError,
  SERVICE,
} from "@handijitcom/engine-salon";
import { formatDay } from "@handijitcom/app-kit";
import {
  operation,
  operationTable,
  searchClause,
} from "@handijitcom/engine-kit/sqlite";
import type { OperationTable } from "@handijitcom/engine-kit/sqlite";
import { formatPhone } from "@handijitcom/tr";
import { z } from "zod";

import type { Followups } from "../followups";
import { day, id } from "../input";
import { ACCOUNT_SUBJECT } from "../services";
import type { SalonWorld } from "../world";

const KINDS = [...FOLLOWUP_KINDS.map((kind) => kind.id), MANUAL_FOLLOWUP.id];
const LIVE = FOLLOWUP_LIVE_STATUSES.map((status) => `'${status}'`).join(", ");

type Row = {
  readonly id: string;
  readonly version: number;
  readonly kind: string;
  readonly status: string;
  readonly client: string | null;
  readonly lead: string | null;
  readonly name: string;
  readonly phone: string | null;
  readonly detail: string;
  readonly nextOn: string;
  readonly attempts: number;
  readonly note: string;
  readonly staff: string | null;
  readonly anchorType: string | null;
  readonly anchorId: string | null;
  readonly variant: string;
};

/** What a row of Takip opens Randevu ver with; the region as the tables keep it. */
type Booking = {
  readonly service: string | null;
  readonly attribute: string | null;
  readonly staff: string | null;
  readonly startsAt: string | null;
};

/** `followups`: whom to call and why, the results of the calls and the measures of the kinds. */
const followupsModule = (
  world: SalonWorld,
  { service, scan }: Followups
): OperationTable => {
  const { clock, data, hooks, lists, operations, outputs, record } = world;
  const { db } = data;
  const FROM = `FROM reminder_followup f
    LEFT JOIN party_account k ON f.subject_type = '${ACCOUNT_SUBJECT}' AND k.id = f.subject_id
    LEFT JOIN salon_client s ON s.contact_id = k.contact_id
    LEFT JOIN salon_lead l ON f.subject_type = '${SALON_RECORD_TYPES.lead}' AND l.id = f.subject_id
    JOIN party_contact c ON c.id = COALESCE(s.contact_id, l.contact_id)
    LEFT JOIN employee_staff e ON e.id = f.assignee_staff_id
    WHERE f.deleted_at IS NULL`;
  const SELECT = `SELECT f.id AS id, f.version AS version, f.trigger_code AS kind, f.status AS status,
    s.id AS client, l.id AS lead, c.name AS name, c.phone_e164 AS phone, f.detail AS detail,
    f.next_on AS nextOn, f.attempts AS attempts, f.result_note AS note, e.name AS staff,
    f.anchor_type AS anchorType, f.anchor_id AS anchorId, f.variant AS variant`;

  /** What Randevu ver opens with: what was done last, or the time that came free. */
  const bookingOf = (row: Row): Booking => {
    const none: Booking = {
      service: null,
      attribute: null,
      staff: null,
      startsAt: null,
    };
    if (row.kind === "interval_due" || row.kind === "touch_up") {
      const [service, attribute] = row.variant.split("|");
      return {
        ...none,
        service: service ?? null,
        attribute: attribute || null,
      };
    }
    if (row.kind === "gap_offer")
      return {
        ...none,
        ...(db
          .prepare(
            `SELECT staff_id AS staff, starts_local AS startsAt FROM salon_appointment_step
             WHERE appointment_id = ? AND seq = 1 AND deleted_at IS NULL`
          )
          .get(row.anchorId as string) as object),
      };
    if (row.kind === "rhythm_late")
      return {
        ...none,
        ...(db
          .prepare(
            `SELECT last_service_id AS service FROM salon_visit_rhythm
             WHERE client_id = ? AND service_group_code = ?`
          )
          .get(row.client as string, row.variant) as object | undefined),
      };
    return none;
  };
  /** The service and the region with their names: they stand on Randevu ver as chosen. */
  const named = (booking: ReturnType<typeof bookingOf>) => ({
    ...booking,
    serviceName:
      booking.service === null
        ? null
        : (record(SERVICE.id).get(booking.service)?.["name"] ?? null),
    region:
      booking.attribute === null
        ? null
        : (lists.find("attribute", booking.attribute)?.label ?? null),
    // The calendar takes the region by its row of the list.
    attribute:
      booking.attribute === null
        ? null
        : (lists.find("attribute", booking.attribute)?.id ?? null),
  });
  const viewOf = (row: Row) => ({
    ...row,
    kindLabel: followupKindLabel(row.kind),
    isLate: row.nextOn < clock.today(),
    booking: named(bookingOf(row)),
  });
  const countDue = (): Record<string, number> =>
    Object.fromEntries(
      (
        db
          .prepare(
            `SELECT trigger_code AS kind, COUNT(*) AS count FROM reminder_followup
             WHERE deleted_at IS NULL AND status IN (${LIVE}) AND next_on <= ? GROUP BY trigger_code`
          )
          .all(clock.today()) as { kind: string; count: number }[]
      ).map(({ kind, count }) => [kind, count])
    );
  const answer = ({ id: row, version, status, nextOn }: Followup) => ({
    id: row,
    version,
    status,
    nextOn,
  });
  hooks.today.push(() => ({ followups: countDue() }));

  outputs.register({
    code: "call-list",
    layouts: { A4: CALL_LIST },
    title: (kind) =>
      `Arama listesi · ${kind === "all" ? "Hepsi" : followupKindLabel(kind)}`,
    data: (kind, company) => {
      const today = clock.today();
      const rows = db
        .prepare(
          `${SELECT} ${FROM} AND f.status IN (${LIVE}) AND f.next_on <= ?1
             AND (?2 = 'all' OR f.trigger_code = ?2) ORDER BY f.next_on, c.name_sort, f.id LIMIT 500`
        )
        .all(today, kind) as Row[];
      const byKind = new Map<string, { cells: string[] }[]>();
      for (const row of rows)
        byKind.set(row.kind, [
          ...(byKind.get(row.kind) ?? []),
          {
            cells: [row.name, formatPhone(row.phone) ?? "", row.detail, ""],
          },
        ]);
      return {
        company,
        document: { title: "Arama listesi", subtitle: formatDay(today) },
        sections: (byKind.size === 0 ? [[kind, []] as const] : [...byKind]).map(
          ([title, each]) => ({
            title: title === "all" ? "Aranacaklar" : followupKindLabel(title),
            columns: [
              world.program.term("client"),
              "Telefon",
              "Neden",
              "Sonuç",
            ],
            span: 4,
            rows: each,
          })
        ),
      };
    },
  });

  const row = { id, version: z.number().int().min(1) };
  const nextDay = day.nullable().default(null);
  const note = z.string().trim().max(1000).default("");
  return operationTable(operations, "followups", {
    "followups.scan": operation({ input: z.object({}).optional(), run: scan }),
    "followups.list": operation({
      input: z.object({
        kinds: z.array(z.enum(KINDS as [string, ...string[]])).default([]),
        /** `due`: to call by today; `later`: after it; `done`: finished. */
        view: z.enum(["due", "later", "done"]).default("due"),
        staff: id.nullable().default(null),
        client: id.nullable().default(null),
        search: z.string().default(""),
        limit: z.number().int().min(1).max(200).default(50),
        offset: z.number().int().min(0).default(0),
      }),
      run: ({ kinds, view, staff, client, search, limit, offset }) => {
        const found = searchClause("c.search", search);
        const where = [
          view === "done"
            ? `f.status NOT IN (${LIVE})`
            : `f.status IN (${LIVE}) AND f.next_on ${view === "due" ? "<=" : ">"} @today`,
          ...(kinds.length === 0
            ? []
            : ["f.trigger_code IN (SELECT value FROM json_each(@kinds))"]),
          ...(staff === null ? [] : ["f.assignee_staff_id = @staff"]),
          ...(client === null ? [] : ["s.id = @client"]),
          ...(found.sql === "" ? [] : [found.sql]),
        ].join(" AND ");
        const params = {
          ...(view === "done" ? {} : { today: clock.today() }),
          ...(kinds.length === 0 ? {} : { kinds: JSON.stringify(kinds) }),
          ...(staff === null ? {} : { staff }),
          ...(client === null ? {} : { client }),
        };
        const { total } = db
          .prepare(`SELECT COUNT(*) AS total ${FROM} AND ${where}`)
          .get(params as never, ...found.params) as { total: number };
        return {
          rows: (
            db
              .prepare(
                `${SELECT} ${FROM} AND ${where}
                 ORDER BY ${view === "done" ? "f.closed_at DESC" : "f.next_on, c.name_sort"}, f.id
                 LIMIT ${String(limit)} OFFSET ${String(offset)}`
              )
              .all(params as never, ...found.params) as Row[]
          ).map(viewOf),
          total,
          counts: countDue(),
        };
      },
    }),
    "followups.add": operation({
      input: z.object({
        client: id,
        dueOn: day,
        detail: z.string().trim().min(1, "Neden aranacağını yazın.").max(200),
        staff: id.nullable().default(null),
      }),
      undo: "Takip eklendi",
      run: ({ client, dueOn, detail, staff }) => {
        const card = record(CLIENT.id).get(client);
        if (card === null)
          throw salonError("NOT_FOUND", "Müşteri bulunamadı.", "client");
        return answer(
          service.add({
            trigger: MANUAL_FOLLOWUP.id,
            subject: {
              type: ACCOUNT_SUBJECT,
              id: card["account_id"] as string,
            },
            dueOn,
            detail,
            assigneeStaffId: staff,
          })
        );
      },
    }),
    "followups.result": operation({
      input: z.object({
        ...row,
        outcome: z.enum(["reached", "unreachable", "declined"]),
        note,
        nextOn: nextDay,
      }),
      undo: "Arama sonucu yazıldı",
      run: ({ id: followup, version, ...result }) =>
        answer(
          service.result(followup as FollowupId, version, {
            outcome: result.outcome,
            note: result.note,
            ...(result.outcome === "declined" ? {} : { nextOn: result.nextOn }),
          })
        ),
    }),
    "followups.postpone": operation({
      input: z.object({ ...row, until: day }),
      undo: "Takip ertelendi",
      run: ({ id: followup, version, until }) =>
        answer(service.postpone(followup as FollowupId, version, until)),
    }),
    "followups.assign": operation({
      input: z.object({ ...row, staff: id.nullable() }),
      undo: "Takibin sorumlusu değişti",
      run: ({ id: followup, version, staff }) =>
        answer(service.assign(followup as FollowupId, version, staff)),
    }),
    "followups.close": operation({
      input: z.object({ ...row, note }),
      undo: "Takip kapatıldı",
      run: ({ id: followup, version, note: why }) =>
        answer(service.close(followup as FollowupId, version, why)),
    }),
    "followups.reopen": operation({
      input: z.object(row),
      undo: "Takip yeniden açıldı",
      run: ({ id: followup, version }) =>
        answer(service.reopen(followup as FollowupId, version)),
    }),
    "followups.rules": operation({
      input: z.object({}).optional(),
      run: () =>
        FOLLOWUP_KINDS.flatMap(({ id: kind, label, rule: words }) => {
          const rule = service.rules.list().find(({ code }) => code === kind);
          return rule === undefined
            ? []
            : [
                {
                  id: rule.id,
                  version: rule.version,
                  kind,
                  label,
                  words,
                  value: rule.params["value"] as number,
                  maxAttempts: rule.maxAttempts,
                  retryDays: rule.retryDays,
                },
              ];
        }),
    }),
    "followups.rule.save": operation({
      input: z.object({
        ...row,
        value: z.number().int().min(0).max(1000),
        maxAttempts: z.number().int().min(1).max(20),
        retryDays: z.number().int().min(1).max(365),
      }),
      undo: "Takip ölçüsü değişti",
      run: ({ id: rule, version, value, maxAttempts, retryDays }) => {
        service.rules.update(rule as never, version, {
          params: { value },
          maxAttempts,
          retryDays,
        });
      },
    }),
  });
};

export { followupsModule };
