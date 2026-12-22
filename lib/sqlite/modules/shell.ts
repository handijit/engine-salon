import {
  ALL_RECORDS,
  CLIENT,
  RECEIPT,
  salonError,
  SETUP_SETTING,
} from "@handijitcom/engine-salon";
import {
  firstRunOps,
  operation,
  operationTable,
  searchOps,
} from "@handijitcom/engine-kit/sqlite";
import type {
  OperationTable,
  SampleCall,
  SearchSource,
} from "@handijitcom/engine-kit/sqlite";
import type { RecordServiceRow } from "@handijitcom/engine-kit";
import { formatPhoneInput } from "@handijitcom/tr";
import { z } from "zod";

import type { SalonWorld } from "../world";

/** The value lists a new file is filled with do not make it a file in use. */
const isKept = (channel: string): boolean => !channel.startsWith("core.");

/** What a sector writes into a new file, through the engine's operations. */
type SetupScript = (
  call: SampleCall,
  context: { readonly chosen: readonly string[]; readonly today: string }
) => void;

/** `shell`: the first start and the search in the top bar. */
const shellModule = (
  world: SalonWorld,
  setup: SetupScript = () => undefined
): OperationTable => {
  const { clock, data, operations, ops, program, settings } = world;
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
    ...operationTable(operations, "shell", {
      "shell.setup": operation({
        input: z.object({ chosen: z.array(z.string().max(40)).max(20) }),
        write: true,
        run: ({ chosen }) => {
          const known = program.setup?.options.map(({ value }) => value) ?? [];
          if (chosen.some((value) => !known.includes(value)))
            throw salonError("INVALID", "Bu seçenek programda yok.", "chosen");
          const { value, version } = settings.entry(SETUP_SETTING);
          // Once: a first start that is tried again does not write the lists twice.
          if (version !== null)
            return { done: false, chosen: value as readonly string[] };
          settings.save(SETUP_SETTING, chosen);
          setup(
            <T>(channel: string, input?: unknown): T => {
              const answer = ops[channel]?.(input) as {
                readonly ok?: boolean;
                readonly message?: string;
                readonly row?: unknown;
                readonly value?: unknown;
              };
              if (answer.ok === false)
                throw salonError(
                  "INVALID",
                  `${channel}: ${String(answer.message)}`
                );
              // A record answers with its row, an operation with its value.
              return (answer.row ?? answer.value ?? answer) as T;
            },
            { chosen, today: clock.today() }
          );
          return { done: true, chosen };
        },
      }),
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

export type { SetupScript };
export { shellModule };
