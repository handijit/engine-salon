import { CONSULTATION, EVENT_FILE, LEAD } from "@handijitcom/engine-salon";
import type { Task } from "@handijitcom/domain-reminder";
import { operation, operationTable } from "@handijitcom/engine-kit/sqlite";
import type { OperationTable } from "@handijitcom/engine-kit/sqlite";
import { z } from "zod";

import { id, reason } from "../input";
import type { Leads } from "../leads";
import type { SalonWorld } from "../world";

const override = z.string().trim().min(1).max(500).nullable().default(null);

/** `leads`: the applications and their consultations, the files of weddings and other days. */
const leadsModule = (world: SalonWorld, leads: Leads): OperationTable => {
  const { bridge, clock, data, hooks, lists, operations, services } = world;
  const { tasks } = services;
  const stepView = ({ id: task, version, title, dueDate, status }: Task) => ({
    id: task,
    version,
    title,
    dueOn: dueDate as string,
    isDone: status === "done",
    isLate: status === "open" && (dueDate as string) < clock.today(),
  });

  // Whoever waits for an answer, and the next days' event steps, for Bugün.
  hooks.today.push(() => {
    const today = clock.today();
    const { count: decisions } = data.db
      .prepare(
        `SELECT COUNT(*) AS count FROM salon_consultation
         WHERE deleted_at IS NULL AND result IN ('pending', 'thinking') AND (return_on IS NULL OR return_on <= ?)`
      )
      .get(today) as { count: number };
    const { count: newLeads } = data.db
      .prepare(
        `SELECT COUNT(*) AS count FROM casefile_file f JOIN salon_lead t ON t.casefile_file_id = f.id
         WHERE f.type_id IN (SELECT id FROM casefile_type) AND f.state IN ('open', 'on_hold')
           AND f.stage = 'new' AND f.deleted_at IS NULL AND t.deleted_at IS NULL`
      )
      .get() as { count: number };
    return { decisions, newLeads };
  });

  return {
    ...bridge(
      LEAD,
      lists.named(
        leads.leadRecord,
        { source_channel: "source_channel" },
        { source: "source_channel" }
      )
    ),
    ...bridge(
      CONSULTATION,
      lists.named(leads.consultationRecord, { objection: "objection" })
    ),
    ...bridge(
      EVENT_FILE,
      lists.named(leads.eventRecord, { event_kind: "event_kind" })
    ),
    ...operationTable(operations, "leads", {
      "leads.lead.client": operation({
        input: z.object({ lead: id }),
        undo: "Başvuru kayda alındı",
        run: ({ lead }) => ({ client: leads.clientFor(lead) }),
      }),
      "leads.markLost": operation({
        input: z.object({
          lead: id,
          reason: id,
          note: z.string().trim().max(500).default(""),
        }),
        undo: "Başvuru kaybedildi",
        run: ({ lead, reason: why, note }) => {
          leads.lose(lead, "lost_reason", lists.codeOf(why), note);
        },
      }),
      "leads.reopen": operation({
        input: z.object({ lead: id, reason }),
        undo: "Başvuru yeniden açıldı",
        run: ({ lead, reason: why }) => {
          leads.reopen(lead, why);
        },
      }),
      "leads.event.detail": operation({
        input: z.object({ event: id }),
        run: ({ event }) => {
          leads.needEvent(event);
          const appointments = data.db.prepare(
            `SELECT a.id AS id, a.status AS status, q.name AS service, e.name AS staff
             FROM salon_appointment a JOIN salon_appointment_step p ON p.appointment_id = a.id AND p.seq = 1
               AND p.deleted_at IS NULL
             JOIN product_product q ON q.id = p.service_id
             LEFT JOIN employee_staff e ON e.id = p.staff_id WHERE a.id = ?`
          );
          const nameOf = (table: string, row: string | null): string | null =>
            row === null
              ? null
              : (
                  data.db
                    .prepare(`SELECT name FROM ${table} WHERE id = ?`)
                    .get(row) as { name: string }
                ).name;
          return {
            event: world.record(EVENT_FILE.id).get(event),
            steps: leads.stepsOf(event).map(stepView),
            people: leads.peopleOf(event).map((person) => ({
              id: person.id,
              name: person.name,
              role: person.role_label || null,
              service: person.service_id,
              serviceName: nameOf("product_product", person.service_id),
              staff: person.staff_id,
              staffName: nameOf("employee_staff", person.staff_id),
              startsAt: person.starts_local,
              appointment:
                person.appointment_id === null
                  ? null
                  : appointments.get(person.appointment_id),
            })),
          };
        },
      }),
      "leads.event.plan": operation({
        input: z.object({ event: id, override }),
        undo: "Organizasyon günü takvime yazıldı",
        run: ({ event, override: why }) => {
          leads.planDay(event, why);
        },
      }),
      "leads.event.step": operation({
        input: z.object({
          step: id,
          version: z.number().int().min(1),
          isDone: z.boolean(),
        }),
        undo: "Hazırlık adımı işaretlendi",
        run: ({ step, version, isDone }) =>
          stepView(
            isDone
              ? tasks.completeTask(step as never, version)
              : tasks.reopenTask(step as never, version)
          ),
      }),
      "leads.event.cancel": operation({
        input: z.object({ event: id, reason }),
        undo: "Organizasyon iptal edildi",
        run: ({ event, reason: why }) => {
          leads.cancelEvent(event, why);
        },
      }),
    }),
  };
};

export { leadsModule };
