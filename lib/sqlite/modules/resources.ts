import type { ObjectId } from "@handijitcom/domain-asset";
import { createSequences } from "@handijitcom/data/sqlite";
import type { RecordService, RecordServiceRow } from "@handijitcom/engine-kit";
import { SCHEDULING_RECORD_TYPES } from "@handijitcom/domain-scheduling";
import {
  RESOURCE,
  SALON_RECORD_TYPES,
  salonError,
} from "@handijitcom/engine-salon";
import { operation, operationTable } from "@handijitcom/engine-kit/sqlite";
import type { OperationTable } from "@handijitcom/engine-kit/sqlite";
import { z } from "zod";

import { id } from "../input";
import { tableRecord } from "@handijitcom/engine-kit/sqlite";
import type { SalonWorld } from "../world";
import { SALON_TABLE } from "../schema";

/** The registry's type of a treatment device: its meter counts shots. */
const DEVICE_TYPE = "salon_device";
/** From this share of the limit on, the device is said to be near its maintenance. */
const WARN_SHARE = 0.9;

/** Whether a device is near its maintenance. */
const isNearLimit = (counter: number, limit: number | null): boolean =>
  limit !== null && counter >= limit * WARN_SHARE;

/**
 * A place or a device: domain-scheduling's resource, and its profile under the same id; a device
 * is also an object of domain-asset, which keeps its counter.
 */
const resourceRecord = ({
  data,
  services: { assets, scheduling },
}: SalonWorld): RecordService => {
  const numbers = createSequences(data);
  const counterOf = (objectId: unknown): number | null =>
    typeof objectId === "string"
      ? (assets.meters.last(objectId as ObjectId)?.value ?? 0)
      : null;
  const objectFor = (name: string): string =>
    assets.objects.save({
      id: null,
      typeId: assets.objectTypes.define(DEVICE_TYPE, {
        name: "Cihaz",
        meterUnit: "reading",
      }).id,
      code: numbers.next("salon.device", { prefix: "C", width: 4 }).text,
      name,
    });

  const record = tableRecord(data, {
    table: SALON_TABLE.resource_profile,
    joins: "JOIN scheduling_resource r ON r.id = t.resource_id",
    select: `r.name AS name, t.kind_code AS kind, t.capacity AS capacity,
      t.prep_min AS prep_min, t.room_resource_id AS room, t.counter_limit AS counter_limit,
      t.eligibility_tags_json AS tags, t.asset_object_id AS asset, r.status = 'in_service' AS active`,
    booleans: ["active"],
    filters: { kind: "t.kind_code", active: "(r.status = 'in_service')" },
    sorts: { kind: "t.kind_code" },
    name: "r.name_sort",
    search: "r.search",
    read: (row) => ({
      counter: counterOf(row["asset"]),
      tags: JSON.parse(row["tags"] as string) as string[],
    }),
    write: ({ value, previous }) => {
      const kind = value("kind") as string;
      const name = value("name") as string;
      if (previous !== null && previous["kind"] !== kind)
        throw salonError(
          "INVALID",
          "Tür sonradan değişmez; yeni kayıt açın.",
          "kind"
        );
      const room = value("room") as string | null;
      if (
        room !== null &&
        (record.get(room) as RecordServiceRow)["kind"] === "device"
      )
        throw salonError("INVALID", "Bir oda ya da kabin seçin.", "room");
      const resource = scheduling.resources.save({
        ...(previous === null
          ? {}
          : {
              id: previous.id,
              version: (
                scheduling.resources.get(previous.id) as { version: number }
              ).version,
            }),
        kind,
        name,
        status: value("active") === false ? "broken" : "in_service",
      });
      return {
        ...(previous === null
          ? {
              id: resource.id,
              resource_id: resource.id,
              asset_object_id: kind === "device" ? objectFor(name) : null,
            }
          : {}),
        kind_code: kind,
        eligibility_tags_json: value("tags") ?? [],
        capacity: value("capacity"),
        prep_min: value("prep_min"),
        room_resource_id: room,
        counter_limit: value("counter_limit"),
      };
    },
    canRemove: (row) => {
      const holder = data.db
        .prepare(
          `SELECT r.name AS name FROM salon_resource_profile p
           JOIN scheduling_resource r ON r.id = p.resource_id
           WHERE p.room_resource_id = ? AND p.deleted_at IS NULL`
        )
        .get(row.id) as { name: string } | undefined;
      if (holder !== undefined)
        throw salonError(
          "CONFLICT",
          `“${holder.name}” bu odada; önce odasını değiştirin.`
        );
      scheduling.resources.remove(
        row.id,
        (scheduling.resources.get(row.id) as { version: number }).version
      );
    },
  });
  return record;
};

/** `resources`: the places and devices, and the devices' counters. */
const resourcesModule = (world: SalonWorld): OperationTable => {
  const { bridge, data, hooks, lists, operations, services } = world;
  const { meters } = services.assets;
  const show = (device: ObjectId, value: number): number => {
    const reading = meters.post({ objectId: device, value });
    // Below the last one: a card taken back, or a new head that starts from nothing.
    if (!reading.trusted) meters.confirm(reading.id);
    return value;
  };
  /**
   * The shots a card says, on the counter of the device its visit held: read from the card on, as
   * the places would be read through every hold there is.
   */
  const count = (cardId: string, sign: 1 | -1): void => {
    const row = data.db
      .prepare(
        `SELECT c.shots AS shots, f.asset_object_id AS device FROM salon_card c
         JOIN salon_appointment_step p ON p.appointment_id = c.appointment_id AND p.deleted_at IS NULL
         LEFT JOIN salon_service_card w ON w.service_id = p.service_id
           AND w.template_id = c.template_id AND w.deleted_at IS NULL
         CROSS JOIN scheduling_plan n ON n.owner_type = '${SALON_RECORD_TYPES.step}' AND n.owner_id = p.id
         CROSS JOIN scheduling_allocation h ON h.owner_type = '${SCHEDULING_RECORD_TYPES.plan}' AND h.owner_id = n.id
         CROSS JOIN salon_resource_profile f ON f.resource_id = h.resource_id AND f.asset_object_id IS NOT NULL
         WHERE c.id = ? AND c.shots > 0 ORDER BY w.id IS NULL, p.seq LIMIT 1`
      )
      .get(cardId) as { shots: number; device: ObjectId } | undefined;
    if (row === undefined) return;
    const now = meters.last(row.device)?.value ?? 0;
    show(row.device, Math.max(0, now + sign * row.shots));
  };
  hooks.events.on("salon.card.saved", ({ cardId }) => {
    count(cardId, 1);
  });
  hooks.events.on("salon.card.removed", ({ cardId }) => {
    count(cardId, -1);
  });
  return {
    ...bridge(
      RESOURCE,
      lists.named(resourceRecord(world), { tags: "eligibility_tag" })
    ),
    ...operationTable(operations, "resources", {
      "resources.counter.post": operation({
        input: z.object({
          resource: id,
          counter: z.number().int().min(0).max(1_000_000_000),
        }),
        write: true,
        run: ({ resource, counter }) => {
          const row = world.record(RESOURCE.id).get(resource);
          if (row === null || row["kind"] !== "device")
            throw salonError("NOT_FOUND", "Cihaz bulunamadı.");
          const value = show(row["asset"] as ObjectId, counter);
          const limit = row["counter_limit"] as number | null;
          return {
            counter: value,
            limit,
            isNearLimit: isNearLimit(value, limit),
          };
        },
      }),
    }),
  };
};

export { isNearLimit, resourcesModule };
