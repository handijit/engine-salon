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
  searchClause,
  searchOps,
} from "@handijitcom/engine-kit/sqlite";
import type {
  OperationTable,
  SampleCall,
  SearchSource,
} from "@handijitcom/engine-kit/sqlite";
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

type ShellParts = {
  readonly setup?: SetupScript | undefined;
  /** Writes what a new day brings: the rents that began, whom to call. */
  readonly startDay: () => void;
};

/** `shell`: the first start, the start of a day and the search in the top bar. */
const shellModule = (
  world: SalonWorld,
  { setup = () => undefined, startDay }: ShellParts
): OperationTable => {
  const { clock, data, operations, ops, program, settings } = world;
  /** The day that is ready in this open file. */
  let readyOn = "";
  /** The clients seen last that match, by their list. */
  const clientHits: SearchSource = {
    module: CLIENT.module,
    find: (text, limit) =>
      world
        .record(CLIENT.id)
        .list({
          search: text,
          filters: {},
          sort: { field: "last_visit", direction: "desc" },
          offset: 0,
          limit,
        })
        .rows.map((row) => ({
          kind: CLIENT.id,
          id: row.id,
          title: row["name"] as string,
          subtitle: `${row["client_no"] as string} · ${formatPhoneInput(row["phone"])}`,
        })),
  };
  /**
   * The newest receipts that match. Read from the documents, newest first, and not from Kasa's
   * list: that one counts every match, which ten years of receipts make too slow for each key.
   */
  const receiptHits: SearchSource = {
    module: RECEIPT.module,
    find: (text, limit) => {
      const match = searchClause("d.search", text);
      return (
        data.db
          .prepare(
            `SELECT t.id AS id, d.number AS number, d.party_name AS client
             FROM commercialdocument_document d CROSS JOIN salon_receipt t ON t.document_id = d.id
             WHERE t.deleted_at IS NULL AND ${match.sql === "" ? "0" : match.sql}
             ORDER BY d.date DESC, d.id DESC LIMIT ?`
          )
          .all(...match.params, limit) as {
          id: string;
          number: string | null;
          client: string;
        }[]
      ).map(({ id, number, client }) => ({
        kind: RECEIPT.id,
        id,
        title: `${program.term("receipt")} ${number ?? "(açık)"}`,
        subtitle: client,
      }));
    },
  };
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
      /** The program's opening asks for it before its first screen, the scheduler every night. */
      "shell.day.start": operation({
        input: z.object({}).optional(),
        write: true,
        run: () => {
          const today = clock.today();
          if (readyOn !== today) startDay();
          readyOn = today;
          return { today };
        },
      }),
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
      sources: [clientHits, receiptHits],
    }),
  };
};

export type { SetupScript };
export { shellModule };
