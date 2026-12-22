import {
  defineSalonProgram,
  SALON_BRIDGE_CHANNELS,
} from "@handijitcom/engine-salon";
import { salonProgramOptions } from "@handijitcom/engine-salon/main";
import type { DataRequest } from "@handijitcom/data";
import { dialog, shell } from "electron";
import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";

import { app } from "../support/electron";
import { openSalon } from "../support/salon";

const program = defineSalonProgram({
  id: "deneme",
  name: "Deneme",
  glyph: "program-frame",
});
type Answer = { ok: boolean; value?: unknown };
type Handler = (input?: unknown) => Promise<unknown>;

/** Main's half over a salon's data process, with a folder of its own. */
const open = ({ isReadOnly = false } = {}) => {
  const salon = openSalon();
  const folder = join(salon.directory, "attachments");
  const userData = join(salon.directory, "user");
  mkdirSync(folder, { recursive: true });
  app.setPath("userData", userData);
  let isDown = false;
  const { extension } = salonProgramOptions(program);
  const handlers = extension.handlers({
    data: {
      request: async (message: DataRequest) => {
        if (isDown) throw new Error("the data did not open");
        return salon.request(message);
      },
    },
    window: () => null,
    dialog,
    folders: { attachments: folder },
    guard: { check: () => (isReadOnly ? { ok: false } : null) },
  } as never) as unknown as Record<string, Handler>;
  const call = (method: string, ...args: unknown[]): Promise<Answer> =>
    (handlers[SALON_BRIDGE_CHANNELS.attachments] as Handler)({
      method,
      args,
    }) as Promise<Answer>;
  return {
    salon,
    folder,
    userData,
    extension,
    call,
    down: (state: boolean) => (isDown = state),
  };
};
const attachNote = async (
  host: ReturnType<typeof open>,
  client: string,
  text = "Onay kâğıdı"
) => {
  const path = join(host.salon.directory, "not.txt");
  writeFileSync(path, text);
  vi.mocked(dialog.showOpenDialog).mockResolvedValue({
    canceled: false,
    filePaths: [path],
  });
  return host.call("pick", { entity: { type: "salon.client", id: client } });
};

describe("main's half of the photos and papers", () => {
  it("keeps a paper, opens a copy of it and clears the copy at the quit", async () => {
    const host = open();
    const client = host.salon.client("Zeynep");
    // A file nobody refers to goes at the start.
    writeFileSync(join(host.folder, `${"a".repeat(64)}.jpg`), "x");
    expect(await attachNote(host, client.id)).toMatchObject({ ok: true });
    expect(readdirSync(host.folder).length).toBeGreaterThan(0);
    const { value } = await host.call("list", {
      type: "salon.client",
      id: client.id,
    });
    const [document] = value as { id: string }[];
    let opened = "";
    Object.assign(shell, {
      openPath: (path: string) => {
        opened = path;
        return Promise.resolve("");
      },
    });
    expect(await host.call("open", { documentId: document?.id })).toMatchObject(
      { ok: true }
    );
    expect(opened.startsWith(host.userData)).toBe(true);
    expect(readFileSync(opened, "utf8")).toBe("Onay kâğıdı");
    await host.extension.atQuit?.();
    expect(existsSync(opened)).toBe(false);
  });

  it("pairs what was taken before and after by its angle", async () => {
    const host = open();
    const client = host.salon.client("Zeynep");
    for (let count = 0; count < 2; count += 1)
      await attachNote(host, client.id, `Kâğıt ${String(count)}`);
    const compare = () =>
      host.salon.call<{
        pairs: { label: string }[];
        angles: { code: string; label: string }[];
      }>("attachments.compare", { client: client.id });
    const [angle] = compare().angles;
    const { value } = await host.call("list", {
      type: "salon.client",
      id: client.id,
    });
    const tags = ["before", "after"];
    for (const { id } of value as { id: string }[])
      host.salon
        .engine()
        .data.db.prepare(
          "UPDATE attachment_document SET tag = ?, angle = ? WHERE id = ?"
        )
        .run(tags.pop() as string, angle?.code as string, id);
    expect(compare().pairs).toMatchObject([
      { label: angle?.label, before: {}, after: {} },
    ]);
    // Those taken from no side in particular stand side by side too.
    host.salon
      .engine()
      .data.db.exec("UPDATE attachment_document SET angle = ''");
    expect(compare().pairs).toMatchObject([
      { label: "açı seçilmedi", before: {}, after: {} },
    ]);
  });

  it("refuses a write while the program is read-only", async () => {
    const host = open({ isReadOnly: true });
    const client = host.salon.client("Zeynep");
    expect(await attachNote(host, client.id)).toMatchObject({ ok: false });
    expect(
      await host.call("list", { type: "salon.client", id: client.id })
    ).toMatchObject({ ok: true, value: [] });
  });

  it("tries again once the data opened, after a start whose data did not", async () => {
    const host = open();
    const client = host.salon.client("Zeynep");
    const list = () =>
      host.call("list", { type: "salon.client", id: client.id });
    host.down(true);
    await expect(list()).rejects.toThrow("did not open");
    await expect(host.extension.atQuit?.()).resolves.toBeUndefined();
    host.down(false);
    expect(await list()).toMatchObject({ ok: true });
  });
});
