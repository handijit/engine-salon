import { ALL_RECORDS, CLIENT, RECEIPT } from "@handijitcom/engine-salon";
import { firstRunOps, searchOps } from "@handijitcom/engine-kit/sqlite";
import type {
  OperationTable,
  SearchSource,
} from "@handijitcom/engine-kit/sqlite";
import type { RecordServiceRow } from "@handijitcom/engine-kit";
import { formatPhoneInput } from "@handijitcom/tr";

import type { SalonWorld } from "../world";

/** The value lists a new file is filled with do not make it a file in use. */
const isKept = (channel: string): boolean => !channel.startsWith("core.");

/** `shell`: the first start and the search in the top bar. */
const shellModule = (world: SalonWorld): OperationTable => {
  const { data, operations, program, settings } = world;
  const source = (
    record: { readonly id: string; readonly module: string },
    order: string,
    hit: (row: RecordServiceRow) => { title: string; subtitle: string }
  ): SearchSource => ({
    module: record.module,
    find: (text, limit) =>
      world
        .record(record.id)
        .list({
          search: text,
          filters: {},
          sort: { field: order, direction: "desc" },
          offset: 0,
          limit,
        })
        .rows.map((row) => ({ kind: record.id, id: row.id, ...hit(row) })),
  });
  return {
    ...firstRunOps(operations, {
      data,
      settings,
      hasRecords: () =>
        ALL_RECORDS.some(
          (record) =>
            program.isModuleOn(record.module) &&
            isKept(record.channel as string) &&
            world.record(record.id).list({
              search: "",
              filters: {},
              sort: record.list.defaultSort,
              offset: 0,
              limit: 1,
            }).total > 0
        ),
    }),
    ...searchOps(operations, {
      sources: [
        source(CLIENT, "last_visit", (row) => ({
          title: row["name"] as string,
          subtitle: `${row["client_no"] as string} · ${formatPhoneInput(row["phone"])}`,
        })),
        source(RECEIPT, "date", (row) => ({
          title: `${program.term("receipt")} ${(row["number"] as string) || "(açık)"}`,
          subtitle: row["client_name"] as string,
        })),
      ],
    }),
  };
};

export { shellModule };
