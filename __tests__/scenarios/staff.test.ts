import { describe, expect, it } from "vitest";

import { openSalon, tl, versionOf } from "../support/salon";
import type { Row } from "../support/salon";

describe("a person of the staff", () => {
  it("keeps their roles, skills, devices, hours and how they earn", () => {
    const salon = openSalon();
    const skill = salon.add("staff.skill", { name: "Lazer sertifikası" });
    const laser = salon.add("resources.resource", {
      name: "Lazer 1",
      kind: "device",
    });
    const assistant = salon.item("staff-role", "Asistan");
    const ali = salon.employee("Ali Usta", {
      phone: "0532 111 22 33",
      roles: [assistant],
      skills: [skill.id],
      devices: [laser.id],
      hours: [
        { day: "2", start: "14:00", end: "18:00" },
        { day: "2", start: "09:00", end: "12:00" },
      ],
      earning_model: "chair_rent",
      rent_amount: tl(8_000),
      rent_period: "monthly",
    });
    expect(salon.get("staff.employee", ali.id)).toMatchObject({
      roles: [assistant],
      skills: [skill.id],
      devices: [laser.id],
      hours: [
        { day: "2", start: "09:00", end: "12:00" },
        { day: "2", start: "14:00", end: "18:00" },
      ],
      earning_model: "chair_rent",
      rent_amount: tl(8_000),
    });
    const models = () =>
      salon.read<{ model: string; valid_to_on: string | null }>(
        "SELECT model, valid_to_on FROM salon_earning_model WHERE deleted_at IS NULL ORDER BY valid_from_on"
      );
    // The day it was written it is only corrected; later it is a new row.
    const mixed = salon.change("staff.employee", ali, {
      earning_model: "mixed",
    });
    expect(models()).toEqual([{ model: "mixed", valid_to_on: null }]);
    salon.days(3);
    const paid = salon.change("staff.employee", mixed, {
      earning_model: "commission",
      devices: [],
    });
    expect(paid).toMatchObject({ rent_amount: null, devices: [] });
    expect(models()).toEqual([
      { model: "mixed", valid_to_on: "2026-12-24" },
      { model: "commission", valid_to_on: null },
    ]);
    salon.change("staff.employee", paid, { note: "Deneme" });
    expect(models()).toHaveLength(2);
    expect(salon.list("staff.employee", { search: "ali" }).total).toBe(1);
  });

  it("says what is wrong with the hours and the rent", () => {
    const salon = openSalon();
    const fields = (values: object) =>
      salon
        .answer<{ fields: { field: string }[] }>("staff.employee:save", {
          name: "Ali",
          primary_role: salon.firstItem("staff-role"),
          ...values,
        })
        .fields.map((issue) => issue.field);
    const day = { day: "2", start: "09:00", end: "18:00" };
    expect(fields({ hours: [{ ...day, end: "08:00" }] })).toEqual(["hours"]);
    expect(
      fields({ hours: [day, { ...day, start: "17:00", end: "19:00" }] })
    ).toEqual(["hours"]);
    expect(fields({ earning_model: "chair_rent" })).toEqual([
      "rent_amount",
      "rent_period",
    ]);
  });

  it("leaves with their clients handed over, and comes back", () => {
    const salon = openSalon();
    const [ali, ece, can] = ["Ali", "Ece", "Can"].map((name) =>
      salon.employee(name)
    ) as [
      ReturnType<typeof salon.employee>,
      ReturnType<typeof salon.employee>,
      ReturnType<typeof salon.employee>,
    ];
    const veli = salon.client("Veli", { preferred_staff: ali.id });
    const leave = (staff: string, target: string | null) =>
      salon.refusal("staff.leave.handover", {
        staff,
        leftOn: "2026-12-22",
        target,
      });
    expect(
      salon.call("staff.leave.preview", { staff: ali.id, leftOn: "2026-12-22" })
    ).toEqual({
      work: [
        expect.objectContaining({ key: "clients", count: 1 }),
        expect.objectContaining({ key: "appointments", count: 0 }),
      ],
    });
    expect(
      salon.refusal("staff.leave.preview", {
        staff: "yok",
        leftOn: "2026-12-22",
      })
    ).toBe("NOT_FOUND");
    expect(leave(ali.id, ali.id)).toBe("INVALID");
    expect(leave(ali.id, ece.id)).toBeUndefined();
    expect(salon.get("party.client", veli.id)["preferred_staff"]).toBe(ece.id);
    expect(salon.get("staff.employee", ali.id)).toMatchObject({
      active: false,
      left_on: "2026-12-22",
    });
    expect(leave(ali.id, ece.id)).toBe("WRONG_STATUS");
    expect(leave(ece.id, ali.id)).toBe("INVALID");
    salon.call("staff.leave.undo", { staff: ali.id });
    expect(salon.refusal("staff.leave.undo", { staff: ali.id })).toBe(
      "WRONG_STATUS"
    );
    // Whom nobody takes over is nobody's; work that waits must be somebody's.
    expect(leave(ece.id, null)).toBeUndefined();
    expect(salon.get("party.client", veli.id)["preferred_staff"]).toBeNull();
    const handed: string[] = [];
    salon.engine().hooks.staffWork.push({
      preview: () => [{ key: "appointments", label: "Randevu", count: 2 }],
      handover: (staff, target) => handed.push(`${staff}>${target}`),
    });
    expect(
      salon.call("staff.leave.preview", { staff: can.id, leftOn: "2026-12-22" })
    ).toMatchObject({
      work: [
        { key: "clients" },
        { key: "appointments", count: 0 },
        { count: 2 },
      ],
    });
    expect(leave(can.id, null)).toBe("INVALID");
    expect(leave(can.id, ali.id)).toBeUndefined();
    expect(handed).toEqual([`${can.id}>${ali.id}`]);
  });
});

describe("a person named on a receipt", () => {
  it("is not removed; one who never worked is, and comes back", () => {
    const salon = openSalon();
    const ali = salon.employee("Ali Usta");
    const ece = salon.employee("Ece Usta");
    salon.receipt("Kapıdan gelen", [
      salon.service("Saç kesimi", 400),
      { performer: ali.id },
    ]);
    expect(salon.refusal("staff.employee:remove", versionOf(ali))).toBe(
      "CONFLICT"
    );
    const status = () => salon.engine().services.plan.ofPerson(ece.id).status;
    const gone = salon.call<Row>("staff.employee:remove", versionOf(ece));
    expect(status()).toBe("broken");
    salon.call("staff.employee:restore", versionOf(gone));
    expect(status()).toBe("in_service");
  });
});

describe("places and devices", () => {
  it("are places of the plan; a device counts its shots", () => {
    const salon = openSalon();
    const add = (name: string, kind: string, more: object = {}) =>
      salon.add("resources.resource", { name, kind, ...more });
    const room = add("Oda 1", "room", { capacity: 2 });
    const laser = add("Lazer 1", "device", {
      room: room.id,
      counter_limit: 1_000,
    });
    expect(laser).toMatchObject({ counter: 0, room: room.id, active: true });
    expect(room["counter"]).toBeNull();
    const post = (resource: string, counter: number) =>
      salon.call("resources.counter.post", { resource, counter });
    expect(post(laser.id, 850)).toEqual({
      counter: 850,
      limit: 1_000,
      isNearLimit: false,
    });
    expect(post(laser.id, 910)).toMatchObject({
      counter: 910,
      isNearLimit: true,
    });
    const spare = add("Lazer 2", "device");
    expect(post(spare.id, 5)).toMatchObject({
      limit: null,
      isNearLimit: false,
    });
    expect(
      salon.refusal("resources.counter.post", { resource: room.id, counter: 1 })
    ).toBe("NOT_FOUND");
    expect(
      salon.refusal("resources.counter.post", { resource: "yok", counter: 1 })
    ).toBe("NOT_FOUND");
    const report = salon.call<unknown>("dashboard.report.page", {
      id: "device-counters",
    });
    expect(JSON.stringify(report)).toContain("Lazer 1");

    const refusal = (values: object) =>
      salon.refusal("resources.resource:save", values);
    expect(refusal({ name: "Koltuk", kind: "chair", counter_limit: 5 })).toBe(
      "INVALID"
    );
    expect(refusal({ name: "Koltuk", kind: "chair", room: room.id })).toBe(
      "INVALID"
    );
    expect(refusal({ name: "Lazer 3", kind: "device", room: laser.id })).toBe(
      "INVALID"
    );
    const now = salon.get("resources.resource", room.id);
    expect(refusal({ id: room.id, version: now.version, kind: "cabin" })).toBe(
      "INVALID"
    );
    const off = salon.change("resources.resource", now, { active: false });
    expect(off["active"]).toBe(false);
    const remove = (id: string) =>
      salon.refusal("resources.resource:remove", {
        id,
        version: salon.get("resources.resource", id).version,
      });
    expect(remove(room.id)).toBe("CONFLICT");
    expect(remove(laser.id)).toBeUndefined();
    expect(remove(room.id)).toBeUndefined();
    expect(
      salon.list("resources.resource", {
        filters: { kind: ["device"], active: true },
        sort: { field: "kind", direction: "asc" },
      }).total
    ).toBe(1);
  });
});
