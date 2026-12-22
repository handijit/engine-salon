import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";

import { serviceErrorFrom } from "@handijitcom/data";
import type { DataReply, DataRequest } from "@handijitcom/data";
import { createBackupService } from "@handijitcom/data/node";
import type {
  BackupService,
  BackupSettings,
  DataHost,
} from "@handijitcom/data/node";
import { COMPANY_CHANNELS } from "@handijitcom/engine-kit";
import type { Refusal } from "@handijitcom/engine-kit";
import { defineSalonProgram } from "@handijitcom/engine-salon";
import { createSalonDataHost } from "@handijitcom/engine-salon/sqlite";
import type { SalonDataHostOptions } from "@handijitcom/engine-salon/sqlite";

/** What `createTestWorld` takes: the data host's own options, every one with a default. */
type TestWorldOptions = Partial<SalonDataHostOptions> & {
  /** The company the file is set up as; default "Örnek İşletme". */
  readonly company?: string;
};

/** The program a test runs when it names none: every module of the engine. */
const TEST_PROGRAM = defineSalonProgram({
  id: "test",
  name: "Test",
  glyph: "program-frame",
});

/** A world of the engine for a test (`createTestWorld`). */
type TestWorld = {
  readonly directory: string;
  /** The data process's own answer to a message, as main asks it (the attachments' half). */
  readonly request: (message: DataRequest) => unknown;
  /** An operation's whole answer; a refusal is answered as it is. */
  readonly answer: <T = Record<string, unknown>>(
    channel: string,
    input?: unknown
  ) => T;
  /** An operation's value (a record's saved row); a refusal is thrown with its code. */
  readonly call: <T = Record<string, unknown>>(
    channel: string,
    input?: unknown
  ) => T;
  /** The code an operation refuses with; undefined when it does not. */
  readonly refusal: (channel: string, input?: unknown) => string | undefined;
  /** Rows of the file through a second, read-only connection. */
  readonly read: <R = Record<string, unknown>>(
    sql: string,
    ...params: (string | number | null)[]
  ) => R[];
  /** The program's backups over this file and its attachments. */
  readonly backups: BackupService<Record<string, unknown>>;
  /** The folder the attached files stand in. */
  readonly attachmentDirectory: string;
  /** Closes the data process and opens it again over the same folder. */
  readonly restart: () => void;
  readonly close: () => void;
};

/**
 * test world (ORTAK section 18): the engine's data process on a real file in a temporary
 * folder, driven as main drives it, without Electron.
 */
const createTestWorld = ({
  company = "Örnek İşletme",
  program = TEST_PROGRAM,
  stylesheet = "",
  ...options
}: TestWorldOptions = {}): TestWorld => {
  const directory = mkdtempSync(join(tmpdir(), "engine-salon-"));
  let id = 0;
  const open = (): DataHost => {
    const host = createSalonDataHost({ program, stylesheet, ...options });
    const ready = host.answer(++id, {
      type: "init",
      dataDirectory: join(directory, "data"),
      backupDirectory: join(directory, "backups"),
    });
    if (!ready.ok) {
      host.close();
      rmSync(directory, { recursive: true, force: true });
      throw serviceErrorFrom(ready.error as never);
    }
    return host;
  };
  let host = open();
  const ask = (request: DataRequest): unknown => {
    const reply: DataReply = host.answer(++id, request);
    if (!reply.ok) throw serviceErrorFrom(reply.error as never);
    return reply.result;
  };
  const answer = <T = Record<string, unknown>>(
    channel: string,
    input?: unknown
  ): T => ask({ type: "op", channel, input, actorId: null }) as T;
  const call = <T = Record<string, unknown>>(
    channel: string,
    input?: unknown
  ): T => {
    const given = answer<unknown>(channel, input);
    if (given === null || typeof given !== "object" || !("ok" in given))
      return given as T;
    if (given.ok === false) {
      const refusal = given as Refusal;
      throw Object.assign(
        new Error(
          [
            `${channel}: ${refusal.message}`,
            ...refusal.fields.map(
              ({ field, message }) => `${field}: ${message}`
            ),
            // Why a whole load was refused: the step of the sample that did it.
            JSON.stringify(refusal.details),
          ].join(" ")
        ),
        {
          code: refusal.code,
          refusal,
        }
      );
    }
    if ("value" in given) return given.value as T;
    return ("row" in given ? given.row : given) as T;
  };
  const refusal = (channel: string, input?: unknown): string | undefined => {
    const given = answer<{ ok?: boolean; code?: string } | null>(
      channel,
      input
    );
    return given?.ok === false ? given.code : undefined;
  };
  call(COMPANY_CHANNELS.ensure, { name: company });
  const attachmentDirectory = join(directory, "attachments");
  const settings: BackupSettings = {
    autoEnabled: true,
    keepAuto: 5,
    extraFolder: null,
    lastAutoAt: null,
    extraFolderError: null,
  };
  const backups = createBackupService<Record<string, unknown>>({
    data: {
      request: <T>(request: DataRequest) =>
        Promise.resolve().then(() => ask(request) as T),
    },
    backupDirectory: join(directory, "backups"),
    program: { slug: program.id, productName: program.name, version: "0.0.0" },
    extension: "zip",
    settings: {
      get: () => settings,
      set: (patch) => Promise.resolve(Object.assign(settings, patch)),
    },
    attachments: { directory: attachmentDirectory },
  });
  return {
    directory,
    attachmentDirectory,
    backups,
    request: ask,
    answer,
    call,
    refusal,
    read: <R = Record<string, unknown>>(
      sql: string,
      ...params: (string | number | null)[]
    ): R[] => {
      const reader = new DatabaseSync(join(directory, "data", "data.sqlite"), {
        readOnly: true,
      });
      try {
        return reader.prepare(sql).all(...params) as R[];
      } finally {
        reader.close();
      }
    },
    restart: (): void => {
      host.close();
      host = open();
    },
    close: (): void => {
      host.close();
      rmSync(directory, { recursive: true, force: true });
    },
  };
};

export type { TestWorld, TestWorldOptions };
export { createTestWorld };
