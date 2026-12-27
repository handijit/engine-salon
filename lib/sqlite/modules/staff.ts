import { addDays } from "@handijitcom/date";
import { createStore } from "@handijitcom/data/sqlite";
import { skillRecord, staffRecord } from "@handijitcom/domain-employee/sqlite";
import type { StaffHours } from "@handijitcom/domain-scheduling/sqlite";
import type { RecordService } from "@handijitcom/engine-kit";
import { EMPLOYEE, salonError, SKILL } from "@handijitcom/engine-salon";
import { operation, operationTable } from "@handijitcom/engine-kit/sqlite";
import type { OperationTable } from "@handijitcom/engine-kit/sqlite";
import { z } from "zod";

import type { StaffWork } from "../hooks";
import { day, id } from "../input";
import { SALON_TABLE } from "../schema";
import { replaceChildren } from "@handijitcom/engine-kit/sqlite";
import type { SalonWorld } from "../world";

type HoursRow = {
  readonly day: string;
  readonly start: string;
  readonly end: string;
};
type ModelRow = {
  readonly id: string;
  readonly version: number;
  readonly model: string;
  readonly rent_amount: number | null;
  readonly rent_period: string | null;
  readonly valid_from_on: string;
};

/**
 * Where a person's name must stay readable: they leave, they are not removed. A receipt's lines and
 * a client's links stay when it is removed itself, and hold nobody then.
 */
const MENTIONS = [
  "SELECT 1 FROM salon_tip WHERE deleted_at IS NULL AND staff_id = ?",
  "SELECT 1 FROM salon_appointment_step WHERE deleted_at IS NULL AND staff_id = ?",
  `SELECT 1 FROM salon_client_staff k JOIN salon_client s ON s.id = k.client_id AND s.deleted_at IS NULL
   WHERE k.deleted_at IS NULL AND k.staff_id = ?`,
  // No index has the lines' people: the table is walked as it lies, after the rest found nobody
  // (500.000 lines in about 0,1 s, half of what an index of something else takes).
  `SELECT 1 FROM salon_receipt_line l NOT INDEXED
   CROSS JOIN salon_receipt r ON r.id = l.receipt_id AND r.deleted_at IS NULL
   WHERE (l.performer_staff_id = ?1 OR l.seller_staff_id = ?1) AND l.deleted_at IS NULL`,
];

/** A person's card: domain-employee's, their place in the plan, their profile and how they earn. */
const employeeRecord = ({
  clock,
  data,
  services: { employee, party, plan },
}: SalonWorld): RecordService => {
  const profiles = createStore(data, SALON_TABLE.staff_profile);
  const models = createStore(data, SALON_TABLE.earning_model);
  const profileOf = (staffId: string) =>
    profiles.list({ where: "staff_id = ?", params: [staffId] })[0];
  const modelOf = (staffId: string) =>
    models.list({
      where: "staff_id = ? AND valid_to_on IS NULL",
      params: [staffId],
    })[0] as ModelRow | undefined;

  /** A change of how a person earns is a new row from today; the days before keep theirs. */
  const saveModel = (
    staffId: string,
    wanted: {
      readonly model: string;
      readonly rent_amount: number | null;
      readonly rent_period: string | null;
    }
  ): void => {
    const today = clock.today();
    const current = modelOf(staffId);
    if (
      current !== undefined &&
      current.model === wanted.model &&
      current.rent_amount === wanted.rent_amount &&
      current.rent_period === wanted.rent_period
    )
      return;
    if (current !== undefined && current.valid_from_on >= today) {
      models.update(current.id, current.version, wanted);
      return;
    }
    if (current !== undefined)
      models.update(current.id, current.version, {
        valid_to_on: addDays(today, -1),
      });
    models.insert({ staff_id: staffId, valid_from_on: today, ...wanted });
  };

  const record = staffRecord(data, employee, {
    contacts: party.contacts,
    planning: plan,
    extra: {
      read: (card) => {
        const profile = profileOf(card.id) as Readonly<Record<string, unknown>>;
        const model = modelOf(card.id) as ModelRow;
        return {
          primary_role: profile["primary_role_code"],
          roles: JSON.parse(profile["roles_json"] as string) as string[],
          gender: profile["gender"],
          certificate: profile["certificate"] || null,
          devices: (
            data.db
              .prepare(
                "SELECT resource_id AS id FROM salon_device_permit WHERE staff_id = ? AND deleted_at IS NULL ORDER BY created_at, id"
              )
              .all(card.id) as { id: string }[]
          ).map((row) => row.id),
          hours: plan.hours(card.id).map(({ weekday, start, end }) => ({
            day: String(weekday),
            start,
            end,
          })),
          earning_model: model.model,
          rent_amount: model.rent_amount,
          rent_period: model.rent_period,
        };
      },
      save: (staffId, { value, values, card }) => {
        const profile = {
          staff_id: staffId,
          primary_role_code: value("primary_role"),
          roles_json: value("roles") ?? [],
          gender: value("gender"),
          certificate: value("certificate") ?? "",
        };
        if (card === null) {
          // Everyone who works here has a column in the calendar.
          const { name } = employee.staff.get(staffId) as { name: string };
          profiles.insert({
            ...profile,
            resource_id: plan.save({ personId: staffId, name }).id,
          });
        } else {
          const stored = profileOf(staffId) as Readonly<
            Record<string, unknown>
          >;
          profiles.update(
            stored["id"] as string,
            stored["version"] as number,
            profile
          );
        }
        const isRented = value("earning_model") !== "commission";
        saveModel(staffId, {
          model: value("earning_model") as string,
          rent_amount: isRented ? (value("rent_amount") as number) : null,
          rent_period: isRented ? (value("rent_period") as string) : null,
        });
        if (values["devices"] !== undefined)
          replaceChildren(
            data,
            SALON_TABLE.device_permit,
            { staff_id: staffId },
            ["resource_id"],
            (values["devices"] as readonly string[]).map((resource) => ({
              resource_id: resource,
            }))
          );
        if (values["hours"] !== undefined)
          plan.saveHours(
            staffId,
            (values["hours"] as readonly HoursRow[]).map((row): StaffHours => ({
              weekday: Number(row.day),
              start: row.start,
              end: row.end,
            }))
          );
      },
    },
  });
  /** Takes a person out who is named nowhere, and their column of the calendar with them. */
  const without =
    (take: RecordService["remove"]): RecordService["remove"] =>
    (item, previous) => {
      if (
        MENTIONS.some(
          (sql) => data.db.prepare(sql).get(previous.id) !== undefined
        )
      )
        throw salonError(
          "CONFLICT",
          "Fişte ya da başka bir kayıtta adı geçen çalışan silinmez; “İşten ayrıldı” deyin."
        );
      const name = previous["name"] as string;
      plan.save({ personId: previous.id, name, status: "broken" });
      return take(item, previous);
    };
  return {
    ...record,
    remove: without(record.remove),
    // An import taken back asks the same: who was named since stays.
    undoInsert: without(record.undoInsert),
    restore: (item) => {
      const row = (record.restore as NonNullable<RecordService["restore"]>)(
        item
      );
      const name = row["name"] as string;
      plan.save({ personId: row.id, name, status: "in_service" });
      return row;
    },
  };
};

/** `staff`: who works here, what they can do and what stays when they leave. */
const staffModule = (world: SalonWorld): OperationTable => {
  const { bridge, clock, data, hooks, lists, operations, services } = world;
  const { employee, plan } = services;
  const links = createStore(data, SALON_TABLE.client_staff);
  // Older versions took back an import's people and left their columns in the calendar.
  data.transaction(() => {
    for (const { id: personId, name } of data.db
      .prepare(
        `SELECT e.id AS id, e.name AS name FROM employee_staff e
         JOIN salon_staff_profile p ON p.staff_id = e.id
         JOIN scheduling_resource r ON r.id = p.resource_id AND r.status = 'in_service'
         WHERE e.deleted_at IS NOT NULL`
      )
      .all() as { id: string; name: string }[])
      plan.save({ personId, name, status: "broken" });
  });

  const need = (staffId: string) => {
    const card = employee.staff.get(staffId as never);
    if (card === null) throw salonError("NOT_FOUND", "Çalışan bulunamadı.");
    return card;
  };
  const clientsOf = (staffId: string) =>
    links.list({ where: "staff_id = ?", params: [staffId] });
  const workOf = (staffId: string, leftOn: string): StaffWork[] => [
    {
      key: "clients",
      label: "Onu tercih edenler",
      count: links.count({
        where:
          "staff_id = ? AND EXISTS (SELECT 1 FROM salon_client s WHERE s.id = client_id AND s.deleted_at IS NULL)",
        params: [staffId],
      }),
    },
    ...hooks.staffWork.flatMap((source) => source.preview(staffId, leftOn)),
  ];

  return {
    ...bridge(
      EMPLOYEE,
      lists.named(employeeRecord(world), {
        primary_role: "staff_role",
        roles: "staff_role",
      })
    ),
    ...bridge(SKILL, skillRecord(employee) as RecordService),
    ...operationTable(operations, "staff", {
      "staff.leave.preview": operation({
        input: z.object({ staff: id, leftOn: day }),
        run: ({ staff, leftOn }) => {
          need(staff);
          return { work: workOf(staff, leftOn) };
        },
      }),
      "staff.leave.handover": operation({
        input: z.object({ staff: id, leftOn: day, target: id.nullable() }),
        undo: "Çalışan ayrıldı",
        run: ({ staff, leftOn, target }) => {
          const card = need(staff);
          if (card.status !== "active")
            throw salonError("WRONG_STATUS", "Bu çalışan zaten ayrılmış.");
          if (target === staff)
            throw salonError("INVALID", "Başka bir çalışan seçin.", "target");
          if (target === null) {
            if (
              hooks.staffWork.some((s) =>
                s.preview(staff, leftOn).some((w) => w.count > 0)
              )
            )
              throw salonError(
                "INVALID",
                "İşlerini kime devredeceğinizi seçin.",
                "target"
              );
          } else if (need(target).status !== "active")
            throw salonError(
              "INVALID",
              "Devralacak çalışan işten ayrılmış.",
              "target"
            );
          for (const link of clientsOf(staff)) {
            const client = link["client_id"] as string;
            links.remove(link["id"] as string, link["version"] as number);
            const isLinked =
              links.count({
                where: "client_id = ? AND staff_id = ? AND kind = ?",
                params: [client, target, link["kind"] as string],
              }) > 0;
            if (target !== null && !isLinked)
              links.insert({
                client_id: client,
                staff_id: target,
                kind: link["kind"],
                origin: "transfer",
                since_on: leftOn,
              });
          }
          if (target !== null)
            for (const source of hooks.staffWork)
              source.handover(staff, target, leftOn);
          employee.staff.save({
            id: staff,
            version: card.version,
            status: "left",
            leftOn,
          } as never);
          plan.save({ personId: staff, name: card.name, status: "broken" });
          return { target };
        },
      }),
      "staff.leave.undo": operation({
        input: z.object({ staff: id }),
        undo: "Çalışan geri döndü",
        run: ({ staff }) => {
          const card = need(staff);
          if (card.status === "active")
            throw salonError("WRONG_STATUS", "Bu çalışan zaten çalışıyor.");
          employee.staff.save({
            id: staff,
            version: card.version,
            status: "active",
            leftOn: null,
          } as never);
          plan.save({ personId: staff, name: card.name, status: "in_service" });
          return { since: clock.today() };
        },
      }),
    }),
  };
};

export { staffModule };
