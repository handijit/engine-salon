import type { SalonWorld } from "@handijitcom/engine-salon/sqlite";
import { newId } from "@handijitcom/data";

type Values = Readonly<Record<string, unknown>>;
type Db = SalonWorld["data"]["db"];

/** Writes copies of a row that is there already, under a new id and with other values. */
const copier = (db: Db, table: string, id: string) => {
  const base = db.prepare(`SELECT * FROM ${table} WHERE id = ?`).get(id) as
    Record<string, unknown> | undefined;
  if (base === undefined) throw new Error(`${table}: no row ${id}`);
  const columns = Object.keys(base);
  const insert = db.prepare(
    `INSERT INTO ${table} (${columns.join(", ")}) VALUES (${columns.map(() => "?").join(", ")})`
  );
  return (values: Values): string => {
    const row: Record<string, unknown> = { ...base, id: newId(), ...values };
    insert.run(...(columns.map((column) => row[column]) as never[]));
    return row["id"] as string;
  };
};

/**
 * Years of a salon's past, faster than its operations write it: copies of one client and one
 * finished appointment. `daysOf` says how many days ago each client came.
 */
const writeHistory = (
  { data }: SalonWorld,
  {
    client,
    appointment,
    count,
    daysOf,
    dayOf,
    status = "completed",
  }: {
    readonly client: string;
    readonly appointment: string;
    readonly count: number;
    /** `invoiced`: their receipts are written too, so nothing waits at the till. */
    readonly status?: "completed" | "invoiced";
    readonly daysOf: (client: number) => readonly number[];
    readonly dayOf: (daysAgo: number) => string;
  }
): string[] => {
  const { db } = data;
  const one = (sql: string, id: string): string =>
    Object.values(db.prepare(sql).get(id) as object)[0] as string;
  const contact = one(
    "SELECT contact_id FROM salon_client WHERE id = ?",
    client
  );
  const contacts = copier(db, "party_contact", contact);
  const accounts = copier(
    db,
    "party_account",
    one("SELECT id FROM party_account WHERE contact_id = ?", contact)
  );
  const clients = copier(db, "salon_client", client);
  const plans = copier(
    db,
    "scheduling_appointment",
    one(
      "SELECT scheduling_appointment_id FROM salon_appointment WHERE id = ?",
      appointment
    )
  );
  const visits = copier(db, "salon_appointment", appointment);
  const steps = copier(
    db,
    "salon_appointment_step",
    one(
      "SELECT id FROM salon_appointment_step WHERE appointment_id = ? AND deleted_at IS NULL",
      appointment
    )
  );
  // The finished visit's hold on its person, which the calendar and the free times read.
  const [step] = db
    .prepare(
      `SELECT n.id AS plan FROM salon_appointment_step p
       JOIN scheduling_plan n ON n.owner_id = p.id AND n.deleted_at IS NULL
       WHERE p.appointment_id = ? AND p.deleted_at IS NULL LIMIT 1`
    )
    .all(appointment) as [{ plan: string }];
  const holds = copier(db, "scheduling_plan", step.plan);
  const allocate = db.prepare(
    `INSERT INTO scheduling_allocation (owner_type, owner_id, resource_id, units, starts_at, ends_at,
       branch, title, group_name, status, prep_min)
     SELECT owner_type, ?, resource_id, units, ?, ?, branch, title, group_name, status, prep_min
     FROM scheduling_allocation WHERE owner_type = 'scheduling.plan' AND owner_id = ?`
  );
  const ids: string[] = [];
  data.transaction(() => {
    for (let index = 0; index < count; index += 1) {
      const name = `Geçmiş ${String(index).padStart(5, "0")}`;
      const phone = `+90533${String(1_000_000 + index)}`;
      const contactId = contacts({
        name,
        name_key: name.toLowerCase(),
        name_sort: name.toLowerCase(),
        search: `${name.toLowerCase()} ${phone}`,
        phone_e164: phone,
        code: `G${String(index)}`,
        code_key: `g${String(index)}`,
      });
      accounts({
        contact_id: contactId,
        name,
        code: `H${String(index)}`,
        code_key: `h${String(index)}`,
      });
      const no = `G${String(index).padStart(6, "0")}`;
      const id = clients({
        contact_id: contactId,
        client_no: no,
        client_no_key: no,
      });
      ids.push(id);
      const days = daysOf(index);
      for (const daysAgo of days) {
        const day = dayOf(daysAgo);
        // Half an hour each, from nine to seven.
        const start = 18 + ((index + daysAgo) % 20);
        const at = (half: number): string =>
          `${day}T${String(Math.floor(half / 2)).padStart(2, "0")}:${half % 2 === 0 ? "00" : "30"}`;
        const [from, to] = [at(start), at(start + 1)];
        const visit = visits({
          client_id: id,
          status,
          scheduling_appointment_id: plans({ starts_at: from, ends_at: to }),
        });
        const plan = holds({
          starts_at: from,
          ends_at: to,
          group_id: visit,
          owner_id: steps({
            appointment_id: visit,
            starts_local: from,
            ends_local: to,
          }),
        });
        allocate.run(plan, from, to, step.plan);
      }
      if (days.length > 0)
        db.prepare(
          `INSERT INTO salon_client_stats (client_id, first_visit_on, last_visit_on, visit_count,
             no_show_count, last_service_ids_json) VALUES (?, ?, ?, ?, 0, '[]')`
        ).run(
          id,
          dayOf(Math.max(...days)),
          dayOf(Math.min(...days)),
          days.length
        );
    }
  });
  return ids;
};

export { copier, writeHistory };
