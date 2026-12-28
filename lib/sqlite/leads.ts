import { createStore, createSequences } from "@handijitcom/data/sqlite";
import { uniqueKey } from "@handijitcom/data";
import { addDays, daysBetween } from "@handijitcom/date";
import type { CaseFile } from "@handijitcom/domain-case-file";
import type { ContactId } from "@handijitcom/domain-party";
import type { Task } from "@handijitcom/domain-reminder";
import type { RecordService } from "@handijitcom/engine-kit";
import { EVENT_FILE, salonError } from "@handijitcom/engine-salon";
import type { LeadStage } from "@handijitcom/engine-salon";

import { workText } from "@handijitcom/engine-kit/sqlite";
import type { Appointments } from "./appointments";
import { SALON_TABLE } from "./schema";
import { replaceChildren, tableRecord } from "@handijitcom/engine-kit/sqlite";
import type { SalonWorld } from "./world";

const LEAD_TYPE = "salon_lead";
const EVENT_TYPE = "salon_event";
const ORIGIN = "salon.event_file";

type LeadRow = {
  readonly id: string;
  readonly version: number;
  readonly casefile_file_id: string;
  readonly contact_id: string;
  readonly client_id: string | null;
};
type ConsultationRow = {
  readonly id: string;
  readonly version: number;
  readonly lead_id: string | null;
  readonly client_id: string | null;
  readonly result: string;
};
type EventRow = {
  readonly id: string;
  readonly version: number;
  readonly casefile_file_id: string;
  readonly client_id: string;
  readonly event_on: string;
  readonly package_amount: number;
  readonly booking_group_id: string | null;
};
type PersonRow = {
  readonly id: string;
  readonly version: number;
  readonly name: string;
  readonly role_label: string;
  readonly service_id: string | null;
  readonly staff_id: string | null;
  readonly starts_local: string | null;
  readonly appointment_id: string | null;
};
type EventStep = { readonly title: string; readonly days: number };

/** The applications, the consultations and the event files of one open file (`createLeads`). */
type Leads = {
  readonly leadRecord: RecordService;
  readonly consultationRecord: RecordService;
  readonly eventRecord: RecordService;
  /** The client of an application: one is made of it when there is none; its id. */
  readonly clientFor: (leadId: string) => string;
  readonly lose: (
    leadId: string,
    list: "lost_reason" | "objection",
    reason: string,
    note: string
  ) => void;
  readonly reopen: (leadId: string, reason: string) => void;
  readonly needEvent: (id: string) => EventRow;
  readonly peopleOf: (eventId: string) => readonly PersonRow[];
  readonly stepsOf: (eventId: string) => readonly Task[];
  /** Books the event's people on its day, together; again after a change it moves them. */
  readonly planDay: (eventId: string, override: string | null) => void;
  readonly cancelEvent: (eventId: string, reason: string) => void;
};

/**
 * `leads`: who asked and what came of it, and the files of weddings and other days. Both are case
 * files (`domain-case-file`) with the salon's own row beside them.
 */
const createLeads = (world: SalonWorld, appointments: Appointments): Leads => {
  const { clock, data, hooks, lists, services, settings } = world;
  const { caseFiles, party, tasks } = services;
  const { db } = data;
  const leads = createStore(data, SALON_TABLE.lead);
  const consultations = createStore(data, SALON_TABLE.consultation);
  const events = createStore(data, SALON_TABLE.event_file);
  const people = createStore(data, SALON_TABLE.event_person);
  const clients = createStore(data, SALON_TABLE.client);
  const groups = createStore(data, SALON_TABLE.booking_group);
  const numbers = createSequences(data);
  const fileOf = (id: string): CaseFile => caseFiles.files.get(id) as CaseFile;

  data.transaction(() => {
    if (caseFiles.fileTypes.get(LEAD_TYPE) === null)
      caseFiles.fileTypes.define(LEAD_TYPE, {
        label: "Başvuru",
        closeReasonRequired: true,
        stages: [
          { key: "new", label: "Yeni" },
          { key: "consulted", label: "Ön görüşme yapıldı" },
          { key: "waiting", label: "Karar bekliyor" },
          { key: "won", label: "Pakete döndü", state: "done" },
          { key: "lost", label: "Kaybedildi", state: "cancelled" },
        ],
      });
    if (caseFiles.fileTypes.get(EVENT_TYPE) === null)
      caseFiles.fileTypes.define(EVENT_TYPE, {
        label: "Organizasyon dosyası",
        closeReasonRequired: true,
        stages: [
          { key: "open", label: "Hazırlanıyor" },
          { key: "done", label: "Tamamlandı", state: "done" },
          { key: "cancelled", label: "İptal", state: "cancelled" },
        ],
      });
  });

  // --- Applications ----------------------------------------------------------------------------
  const needLead = (id: string): LeadRow => {
    const row = leads.get(id) as unknown as LeadRow | undefined;
    if (row === undefined) throw salonError("NOT_FOUND", "Başvuru bulunamadı.");
    return row;
  };
  const isOpen = (file: CaseFile): boolean =>
    file.state === "open" || file.state === "on_hold";
  /** Moves an open application on; one that is closed stays where it is. */
  const advance = (leadId: string, stage: LeadStage): void => {
    const file = fileOf(needLead(leadId).casefile_file_id);
    if (isOpen(file) && file.stage !== stage)
      caseFiles.files.move(file.id, stage);
  };
  /** The live client with a telephone, by their contact. */
  const clientByPhone = (phone: string): string | null =>
    (
      db
        .prepare(
          `SELECT s.id AS id FROM salon_client s JOIN party_contact c ON c.id = s.contact_id
           WHERE s.deleted_at IS NULL AND c.phone_e164 = ?
             AND c.phone_e164 <> '' AND c.deleted_at IS NULL ORDER BY s.created_at LIMIT 1`
        )
        .get(phone) as { id: string } | undefined
    )?.id ?? null;

  const lose: Leads["lose"] = (leadId, list, reason, note) => {
    const lead = needLead(leadId);
    const file = fileOf(lead.casefile_file_id);
    if (!isOpen(file)) throw salonError("WRONG_STATUS", "Bu başvuru kapanmış.");
    const { label } = lists.find(list, reason) as { label: string };
    leads.update(lead.id, lead.version, { lost_reason_code: reason });
    caseFiles.files.move(file.id, "lost", {
      reason: [label, note].filter((part) => part !== "").join(": "),
    });
  };
  const reopen: Leads["reopen"] = (leadId, reason) => {
    const lead = needLead(leadId);
    if (isOpen(fileOf(lead.casefile_file_id)))
      throw salonError("WRONG_STATUS", "Bu başvuru zaten açık.");
    leads.update(lead.id, lead.version, { lost_reason_code: "" });
    caseFiles.files.reopen(lead.casefile_file_id, { reason, stage: "waiting" });
  };

  const leadRecord = tableRecord(data, {
    table: SALON_TABLE.lead,
    select: `c.name AS name, c.phone_e164 AS phone, t.source_channel_code AS source_channel,
      NULLIF(t.campaign_code, '') AS campaign, t.interest_service_ids_json AS interests_json,
      (SELECT json_group_array(q.name) FROM json_each(t.interest_service_ids_json) x
        CROSS JOIN product_product q ON q.id = x.value) AS wants_json,
      t.assigned_staff_id AS staff, NULLIF(f.note, '') AS note, f.stage AS stage,
      t.client_id AS client, f.opened_on AS arrived_on,
      (SELECT k.return_on FROM salon_consultation k WHERE k.lead_id = t.id AND k.deleted_at IS NULL
        ORDER BY k.consulted_on DESC, k.created_at DESC LIMIT 1) AS return_on,
      CASE f.stage WHEN 'lost' THEN f.close_reason END AS lost_reason`,
    joins: `JOIN casefile_file f ON f.id = t.casefile_file_id
      JOIN party_contact c ON c.id = t.contact_id`,
    read: (row) => ({
      interests: JSON.parse(row["interests_json"] as string) as string[],
      wants: workText(row["wants_json"] as string),
    }),
    search: "f.search",
    name: "c.name_sort",
    sorts: { arrived_on: "t.arrived_at" },
    filters: { stage: "f.stage", source: "t.source_channel_code" },
    write: ({ value, previous }) => {
      const phone = value("phone") as string;
      const twin = db
        .prepare(
          `SELECT 1 FROM salon_lead t JOIN party_contact c ON c.id = t.contact_id
           JOIN casefile_file f ON f.id = t.casefile_file_id
           WHERE t.deleted_at IS NULL AND f.state = 'open' AND c.phone_e164 = ? AND t.id <> ?`
        )
        .get(phone, previous?.id ?? "");
      if (twin !== undefined)
        throw salonError(
          "CONFLICT",
          "Bu telefonla açık bir başvuru var.",
          "phone"
        );
      const row = previous === null ? null : needLead(previous.id);
      const client = row?.client_id ?? clientByPhone(phone);
      const card = {
        name: value("name") as string,
        phone,
      };
      // A client's own card is not written over by what a form says.
      const contactId =
        client !== null
          ? (clients.require(client)["contact_id"] as string)
          : row === null
            ? party.contacts.save({
                kind: "customer",
                entity: "person",
                openAccount: false,
                source: value("source_channel") as string,
                ...card,
              }).id
            : party.contacts.save({
                id: row.contact_id as ContactId,
                version: (
                  party.contacts.get(row.contact_id as ContactId) as {
                    version: number;
                  }
                ).version,
                kind: "customer",
                ...card,
              }).id;
      const file = caseFiles.files.save({
        ...(row === null
          ? { type: LEAD_TYPE, openedOn: clock.today() }
          : {
              id: row.casefile_file_id,
              version: fileOf(row.casefile_file_id).version,
            }),
        title: card.name,
        reference: phone,
        party: { type: "party.contact", id: contactId, name: card.name },
        note: (value("note") ?? "") as string,
      });
      return {
        casefile_file_id: file.id,
        contact_id: contactId,
        client_id: client,
        source_channel_code: value("source_channel"),
        campaign_code: value("campaign") ?? "",
        interest_service_ids_json: value("interests") ?? [],
        assigned_staff_id: value("staff"),
        ...(row === null ? { arrived_at: clock.now() } : {}),
      };
    },
    canRemove: (row) => {
      if (
        consultations.count({ where: "lead_id = ?", params: [row.id] }) > 0 ||
        row["stage"] === "won"
      )
        throw salonError(
          "CONFLICT",
          "Görüşmesi olan başvuru silinmez; “Kaybedildi” deyin."
        );
    },
  });

  const clientFor: Leads["clientFor"] = (leadId) => {
    const lead = needLead(leadId);
    if (lead.client_id !== null) return lead.client_id;
    const contact = party.contacts.get(lead.contact_id as ContactId) as {
      name: string;
      phoneE164: string;
    };
    let clientId = clientByPhone(contact.phoneE164);
    if (clientId === null) {
      const { campaign_code: campaign } = leads.require(leadId);
      party.accounts.save({
        contactId: lead.contact_id as ContactId,
        kind: "person",
        currency: "TRY",
        name: contact.name,
      });
      const { text } = numbers.next("salon.client", { prefix: "M", width: 5 });
      clientId = clients.insert({
        contact_id: lead.contact_id,
        client_no: text,
        client_no_key: uniqueKey(text),
        gender: "unspecified",
        status: "active",
        campaign_code: campaign,
      })["id"] as string;
    }
    leads.update(lead.id, lead.version, {
      client_id: clientId,
      contact_id: clients.require(clientId)["contact_id"],
    });
    return clientId;
  };

  // --- Consultations -----------------------------------------------------------------------------
  const consultationRecord = tableRecord(data, {
    table: SALON_TABLE.consultation,
    select: `t.lead_id AS lead, t.client_id AS client, c.name AS person,
      t.consulted_on AS consulted_on, t.staff_id AS staff,
      t.recommended_json AS recommended_json, t.quote_amount AS quote,
      NULLIF(t.objection_code, '') AS objection, NULLIF(t.objection_note, '') AS note,
      t.return_on AS return_on, t.result AS result`,
    joins: `LEFT JOIN salon_lead l ON l.id = t.lead_id LEFT JOIN salon_client s ON s.id = t.client_id
      JOIN party_contact c ON c.id = COALESCE(s.contact_id, l.contact_id)`,
    read: (row) => ({
      recommended: JSON.parse(row["recommended_json"] as string) as string[],
    }),
    search: "c.name_key",
    name: "t.created_at",
    sorts: { consulted_on: "t.consulted_on", return_on: "t.return_on" },
    filters: { result: "t.result", lead: "t.lead_id", client: "t.client_id" },
    write: ({ value, previous }) => {
      if (previous?.["result"] === "package_sold")
        throw salonError("WRONG_STATUS", "Pakete dönen görüşme değişmez.");
      if (value("result") === "package_sold")
        throw salonError(
          "INVALID",
          "Paketi satın; görüşme kendiliğinden kapanır.",
          "result"
        );
      const lead = value("lead") as string | null;
      return {
        lead_id: lead,
        client_id: value("client") ?? needLead(lead as string).client_id,
        consulted_on: value("consulted_on"),
        staff_id: value("staff"),
        recommended_json: value("recommended") ?? [],
        quote_amount: value("quote"),
        objection_code: value("objection") ?? "",
        objection_note: value("note") ?? "",
        return_on: value("return_on"),
        result: value("result"),
      };
    },
    saved: (_, { value }) => {
      const lead = value("lead") as string | null;
      if (lead === null || !isOpen(fileOf(needLead(lead).casefile_file_id)))
        return;
      const result = value("result");
      if (result === "declined")
        lose(lead, "objection", value("objection") as string, "");
      else advance(lead, result === "no_answer" ? "consulted" : "waiting");
    },
  });

  /** A package sold to somebody who had asked is what their application came to. */
  hooks.events.on("salon.package.sold", ({ packageId }) => {
    const { client } = db
      .prepare("SELECT client_id AS client FROM salon_package WHERE id = ?")
      .get(packageId) as { client: string };
    for (const row of consultations.list({
      where: `result IN ('pending', 'thinking', 'no_answer') AND (client_id = ?1
        OR lead_id IN (SELECT id FROM salon_lead WHERE client_id = ?1))`,
      params: [client],
    }) as unknown as ConsultationRow[])
      consultations.update(row.id, row.version, {
        result: "package_sold",
        package_id: packageId,
        client_id: client,
      });
    for (const row of leads.list({
      where: "client_id = ?",
      params: [client],
    }) as unknown as LeadRow[]) {
      const file = fileOf(row.casefile_file_id);
      if (isOpen(file))
        caseFiles.files.convert(file.id, {
          target: { type: "salon.package", id: packageId },
        });
    }
  });
  hooks.events.on("salon.package.cancelled", ({ packageId }) => {
    for (const row of consultations.list({
      where: "package_id = ?",
      params: [packageId],
    }) as unknown as ConsultationRow[])
      consultations.update(row.id, row.version, {
        result: "pending",
        package_id: null,
      });
    for (const { id } of db
      .prepare(
        "SELECT id FROM casefile_file WHERE converted_id = ? AND state = 'done' AND deleted_at IS NULL"
      )
      .all(packageId) as { id: string }[])
      caseFiles.files.reopen(id, { reason: "Paket iptal", stage: "waiting" });
  });

  // --- Events ------------------------------------------------------------------------------------
  const needEvent: Leads["needEvent"] = (id) => {
    const row = events.get(id) as unknown as EventRow | undefined;
    if (row === undefined)
      throw salonError("NOT_FOUND", "Organizasyon dosyası bulunamadı.");
    return row;
  };
  const needOpenEvent = (id: string): EventRow => {
    const row = needEvent(id);
    if (!isOpen(fileOf(row.casefile_file_id)))
      throw salonError("WRONG_STATUS", "Bu dosya kapanmış.");
    return row;
  };
  const peopleOf: Leads["peopleOf"] = (eventId) =>
    people.list({
      where: "event_file_id = ?",
      params: [eventId],
      orderBy: "starts_local IS NULL, starts_local, created_at, id",
    }) as unknown as PersonRow[];
  const stepsOf: Leads["stepsOf"] = (eventId) =>
    [...caseFiles.files.tasks(needEvent(eventId).casefile_file_id, "all")].sort(
      (a, b) => (a.dueDate as string).localeCompare(b.dueDate as string)
    );

  const eventRecord = tableRecord(data, {
    table: SALON_TABLE.event_file,
    select: `t.client_id AS client, c.name AS client_name, c.phone_e164 AS phone, t.kind_code AS event_kind,
      t.event_on AS event_on, t.event_time AS event_time, NULLIF(t.venue, '') AS venue,
      t.trial_on AS trial_on, t.package_amount AS amount, t.deposit_amount AS deposit,
      t.remaining_due_on AS remaining_due_on, NULLIF(f.note, '') AS note, f.stage AS status,
      t.casefile_file_id AS file,
      COALESCE((SELECT SUM(d.amount) FROM salon_deposit d WHERE d.target_type = '${ORIGIN}'
        AND d.target_id = t.id AND d.deleted_at IS NULL AND d.status IN ('held', 'applied')), 0) AS paid,
      (SELECT r.id FROM salon_receipt r WHERE r.event_file_id = t.id AND r.kind = 'sale'
        AND r.deleted_at IS NULL) AS receipt,
      EXISTS (SELECT 1 FROM salon_receipt r WHERE r.event_file_id = t.id AND r.kind = 'sale'
        AND r.status = 'closed' AND r.deleted_at IS NULL) AS is_billed`,
    joins: `JOIN casefile_file f ON f.id = t.casefile_file_id
      JOIN salon_client s ON s.id = t.client_id JOIN party_contact c ON c.id = s.contact_id`,
    read: (row) => {
      const file = row["file"] as string;
      const [next] =
        row["status"] === "open"
          ? [...caseFiles.files.tasks(file, "open")].sort((a, b) =>
              (a.dueDate as string).localeCompare(b.dueDate as string)
            )
          : [];
      return {
        people: peopleOf(row.id).map((person) => ({
          name: person.name,
          role: person.role_label || null,
          service: person.service_id,
          staff: person.staff_id,
          time: person.starts_local?.slice(11) ?? null,
        })),
        next_step: next?.title ?? null,
        next_step_on: next?.dueDate ?? null,
        remaining:
          row["is_billed"] === 1
            ? 0
            : Math.max(0, (row["amount"] as number) - (row["paid"] as number)),
      };
    },
    search: "f.search",
    name: "c.name_sort",
    sorts: { event_on: "t.event_on" },
    filters: { status: "f.stage", client: "t.client_id" },
    write: ({ value, previous }) => {
      const row = previous === null ? null : needOpenEvent(previous.id);
      const eventOn = value("event_on") as string;
      const client = value("client") as string;
      if (row !== null && row.client_id !== client)
        throw salonError(
          "INVALID",
          "Dosyanın sahibi değişmez; yeni dosya açın.",
          "client"
        );
      const name = (
        db
          .prepare(
            "SELECT c.name AS name FROM salon_client s JOIN party_contact c ON c.id = s.contact_id WHERE s.id = ?"
          )
          .get(client) as { name: string }
      ).name;
      const file = caseFiles.files.save({
        ...(row === null
          ? { type: EVENT_TYPE, openedOn: clock.today() }
          : {
              id: row.casefile_file_id,
              version: fileOf(row.casefile_file_id).version,
            }),
        title: name,
        party: { type: "salon.client", id: client, name },
        plannedDate: eventOn,
        note: (value("note") ?? "") as string,
      });
      if (row === null)
        for (const { title, days } of settings.read(
          "leads.eventSteps"
        ) as unknown as readonly EventStep[])
          caseFiles.files.addTask(file.id, {
            title,
            dueDate: addDays(eventOn, -days),
          });
      else if (row.event_on !== eventOn)
        // What is not done yet moves with the day.
        for (const task of caseFiles.files.tasks(file.id, "open"))
          tasks.updateTask(task.id, task.version, {
            dueDate: addDays(
              task.dueDate as string,
              daysBetween(row.event_on, eventOn)
            ),
          });
      return {
        casefile_file_id: file.id,
        client_id: client,
        kind_code: value("event_kind"),
        event_on: eventOn,
        event_time: value("event_time"),
        venue: value("venue") ?? "",
        trial_on: value("trial_on"),
        package_amount: value("amount"),
        deposit_amount: value("deposit") ?? 0,
        remaining_due_on: value("remaining_due_on"),
      };
    },
    saved: (eventId, { value }) => {
      const eventOn = value("event_on") as string;
      replaceChildren(
        data,
        SALON_TABLE.event_person,
        { event_file_id: eventId },
        ["name", "service_id"],
        (
          (value("people") ?? []) as readonly {
            name: string;
            role: string | null;
            service: string | null;
            staff: string | null;
            time: string | null;
          }[]
        ).map(({ name, role, service, staff, time }) => ({
          name,
          role_label: role ?? "",
          service_id: service,
          staff_id: staff,
          starts_local: time === null ? null : `${eventOn}T${time}`,
        }))
      );
    },
    canRemove: (row) => {
      if ((row["paid"] as number) > 0 || row["receipt"] !== null)
        throw salonError(
          "CONFLICT",
          "Kaporası ya da fişi olan dosya silinmez; iptal edin."
        );
      cancelDay(needEvent(row.id), new Set());
    },
  });

  /** The appointments of the event's day that still stand, but those kept. */
  const cancelDay = (event: EventRow, kept: ReadonlySet<string>): void => {
    if (event.booking_group_id === null) return;
    for (const { id } of db
      .prepare(
        `SELECT id FROM salon_appointment WHERE group_id = ? AND deleted_at IS NULL
         AND status IN ('planned', 'confirmed', 'arrived')`
      )
      .all(event.booking_group_id) as { id: string }[])
      if (!kept.has(id))
        appointments.transition(id, "cancel", { reason: "client_request" });
  };

  const planDay: Leads["planDay"] = (eventId, override) => {
    const event = needOpenEvent(eventId);
    const wanted = peopleOf(eventId).filter(
      (person) => person.service_id !== null && person.starts_local !== null
    );
    if (wanted.length === 0)
      throw salonError(
        "INVALID",
        "Kişilerin hizmetini ve saatini yazın.",
        "people"
      );
    const group =
      event.booking_group_id ??
      (groups.insert({
        kind: "event_day",
        origin_type: ORIGIN,
        origin_id: eventId,
        title: world.record(EVENT_FILE.id).get(eventId)?.["client_name"],
        move_policy: "warn",
        participants: wanted.length,
      })["id"] as string);
    if (event.booking_group_id === null)
      events.update(event.id, event.version, { booking_group_id: group });
    cancelDay(
      { ...event, booking_group_id: group },
      new Set(
        wanted.flatMap(({ appointment_id: id }) => (id === null ? [] : [id]))
      )
    );
    for (const person of wanted) {
      const known =
        person.appointment_id === null
          ? null
          : appointments.need(person.appointment_id);
      const booked = appointments.book({
        appointment:
          known === null || known.status === "cancelled" ? null : known.id,
        client: event.client_id,
        walkInName: "",
        startsAt: person.starts_local as string,
        items: [
          {
            service: person.service_id as string,
            attribute: "",
            staff: person.staff_id,
            minutes: null,
            place: null,
          },
        ],
        note: person.name,
        group,
        override,
      });
      if (booked !== person.appointment_id)
        people.update(person.id, person.version, { appointment_id: booked });
    }
  };

  const cancelEvent: Leads["cancelEvent"] = (eventId, reason) => {
    const event = needOpenEvent(eventId);
    cancelDay(event, new Set());
    for (const task of caseFiles.files.tasks(event.casefile_file_id, "open"))
      tasks.cancelTask(task.id, task.version);
    caseFiles.files.move(event.casefile_file_id, "cancelled", { reason });
  };

  /** The event is over when its receipt is paid. */
  hooks.events.on("salon.receipt.closed", ({ receiptId }) => {
    const { event } = db
      .prepare("SELECT event_file_id AS event FROM salon_receipt WHERE id = ?")
      .get(receiptId) as { event: string | null };
    if (event === null) return;
    const file = fileOf(needEvent(event).casefile_file_id);
    if (isOpen(file)) caseFiles.files.move(file.id, "done");
  });

  return {
    leadRecord,
    consultationRecord,
    eventRecord,
    clientFor,
    lose,
    reopen,
    needEvent,
    peopleOf,
    stepsOf,
    planDay,
    cancelEvent,
  };
};

export type { Leads };
export { createLeads };
