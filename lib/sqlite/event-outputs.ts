import {
  EVENT_CONTRACT,
  EVENT_FILE,
  EVENT_PLAN,
} from "@handijitcom/engine-salon";
import { formatDay } from "@handijitcom/app-kit";
import { toUpperTr } from "@handijitcom/tr";

import { contractClient, COPIES, firmOf } from "./care-outputs";
import type { SalonWorld } from "./world";

type EventView = {
  readonly client: string;
  readonly client_name: string;
  readonly event_kind: string;
  readonly event_on: string;
  readonly event_time: string | null;
  readonly venue: string | null;
  readonly trial_on: string | null;
  readonly amount: number;
  readonly paid: number;
  readonly deposit: number;
  readonly remaining_due_on: string | null;
  readonly note: string | null;
  readonly people: readonly {
    readonly name: string;
    readonly role: string | null;
    readonly service: string | null;
    readonly staff: string | null;
    readonly time: string | null;
  }[];
};

/** The outputs of an event file: its contract and the plan of its day. */
const registerEventOutputs = (world: SalonWorld): void => {
  const { clock, data, lists, outputs, program } = world;
  const viewOf = (eventId: string): EventView =>
    world.record(EVENT_FILE.id).get(eventId) as unknown as EventView;
  const nameIn = (
    table: "product_product" | "employee_staff",
    of: string | null
  ): string | null =>
    of === null
      ? null
      : (
          data.db.prepare(`SELECT name FROM ${table} WHERE id = ?`).get(of) as {
            name: string;
          }
        ).name;
  const distinct = (values: readonly (string | null)[]): string =>
    [...new Set(values.filter((value) => value !== null))].join(", ");

  outputs.register({
    code: "event-contract",
    fileName: (eventId) => {
      const { client_name: of, event_on: detail } = viewOf(eventId);
      return { of, document: "Organizasyon sözleşmesi", detail };
    },
    layouts: { A4: EVENT_CONTRACT },
    title: (eventId) =>
      `Organizasyon sözleşmesi · ${viewOf(eventId).client_name}`,
    frozen: () => true,
    data: (eventId, company) => {
      const event = viewOf(eventId);
      // What was already taken is what the paper says; before that, what was agreed.
      const deposit = event.paid === 0 ? event.deposit : event.paid;
      return {
        company,
        document: {
          title: "Organizasyon hizmet sözleşmesi",
          // The day it is drawn up; the event's own stands among its terms.
          subtitle: `Düzenlenme günü: ${formatDay(clock.today())}`,
        },
        firm: firmOf(company),
        client: contractClient(world, event.client),
        copies: COPIES,
        kind: lists.find("event_kind", lists.codeOf(event.event_kind))?.label,
        eventOn: event.event_on,
        eventTime: event.event_time,
        venue: event.venue,
        trialOn: event.trial_on,
        team: distinct(
          event.people.map(({ staff }) => nameIn("employee_staff", staff))
        ),
        people: String(
          Math.max(1, new Set(event.people.map(({ name }) => name)).size)
        ),
        services: distinct(
          event.people.map(({ service }) => nameIn("product_product", service))
        ),
        amount: event.amount,
        deposit,
        remaining: Math.max(0, event.amount - deposit),
        remainingDueOn: event.remaining_due_on,
      };
    },
  });

  outputs.register({
    code: "event-plan",
    fileName: (eventId) => {
      const { client_name: of, event_on: detail } = viewOf(eventId);
      return { of, document: "Organizasyon planı", detail };
    },
    layouts: { A4: EVENT_PLAN },
    title: (eventId) => `Organizasyon planı · ${viewOf(eventId).client_name}`,
    data: (eventId, company) => {
      const event = viewOf(eventId);
      const byStaff = new Map<string, { cells: string[] }[]>();
      for (const person of event.people) {
        const staff =
          nameIn("employee_staff", person.staff) ?? "Usta seçilmedi";
        byStaff.set(staff, [
          ...(byStaff.get(staff) ?? []),
          {
            cells: [
              person.time ?? "",
              person.role === null
                ? person.name
                : `${person.name} (${person.role})`,
              nameIn("product_product", person.service) ?? "",
            ],
          },
        ]);
      }
      return {
        company,
        document: {
          title: "Organizasyon planı",
          subtitle: formatDay(event.event_on),
        },
        clientLabel: toUpperTr(program.term("client")),
        client: event.client_name,
        eventOn: event.event_on,
        eventTime: event.event_time,
        venue: event.venue,
        sections: [...byStaff].map(([title, rows]) => ({
          title,
          columns: ["Saat", program.term("client"), program.term("service")],
          span: 3,
          rows,
        })),
        note: event.note,
      };
    },
  });
};

export { registerEventOutputs };
