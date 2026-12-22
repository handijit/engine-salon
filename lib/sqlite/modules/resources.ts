import type { ObjectId } from "@handijitcom/domain-asset";
import { createSequences } from "@handijitcom/data/sqlite";
import type { RecordService, RecordServiceRow } from "@handijitcom/engine-kit";
import { RESOURCE, salonError } from "@handijitcom/engine-salon";
import { operation, operationTable } from "@handijitcom/engine-kit/sqlite";
import type { OperationTable } from "@handijitcom/engine-kit/sqlite";
import { z } from "zod";

import { id } from "../input";
import { tableRecord } from "../table-record";
import type { SalonWorld } from "../world";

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
    table: "resource_profile",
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
  const { bridge, lists, operations, services } = world;
  return {
    ...bridge(
      RESOURCE,
      lists.named(resourceRecord(world), { tags: "eligibility_tag" })
    ),
    ...operationTable(operations, "resources", {
      "resources.counter.post": operation({
        input: z.object({
          resource: id,
          shots: z
            .number()
            .int()
            .min(1, "Atış sayısını yazın.")
            .max(10_000_000),
          source: z.object({ type: z.string(), id }).nullable().default(null),
        }),
        write: true,
        run: ({ resource, shots, source }) => {
          const row = world.record(RESOURCE.id).get(resource);
          if (row === null || row["kind"] !== "device")
            throw salonError("NOT_FOUND", "Cihaz bulunamadı.");
          const { value } = services.assets.meters.post({
            objectId: row["asset"] as ObjectId,
            value: (row["counter"] as number) + shots,
            source,
          });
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
