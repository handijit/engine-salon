// The whole program in a page over the sample salon, for the tests of its screens.
import type { ProgramBridge } from "@handijitcom/app-kit";
import type * as ProgramKit from "@handijitcom/app-kit/program-react";
import { useNavigation } from "@handijitcom/app-kit/react";
import { defineSalonProgram } from "@handijitcom/engine-salon";
import { SalonProgram } from "@handijitcom/engine-salon/react";
import type { Route } from "@handijitcom/engine-salon/react";
import { act, fireEvent, render, screen, within } from "@testing-library/react";
import type { ComponentType } from "react";
import { afterEach, beforeEach, vi } from "vitest";

import { SAMPLE } from "../../host/sample";
import { DAY, openSalon } from "./salon";

const door = vi.hoisted(() => ({
  open: (() => undefined) as (route: unknown) => void,
}));
// The search stands beside the tabs, not in one: from there a test goes anywhere.
vi.mock("@handijitcom/app-kit/program-react", async (original) => {
  const kit = await original<typeof ProgramKit>();
  const Search = kit.ProgramSearch as ComponentType<object>;
  return {
    ...kit,
    ProgramSearch: (props: object) => {
      door.open = useNavigation<Route>().navigate as typeof door.open;
      return <Search {...props} />;
    },
  };
});
// Bugün is not what these tests look at.
vi.mock("../../lib/react/pages/TodayPage", () => ({ TodayPage: () => null }));

const PROGRAM = defineSalonProgram({
  id: "cells",
  name: "Salon",
  glyph: "program-frame",
});
const ANSWERS: Readonly<Record<string, unknown>> = {
  "program:seen": ["first-run", "tour-offer", "whats-new.1.0.0"],
  "program:info": { name: "Salon", product: "cells", version: "1.0.0" },
  "encryption:state": { status: "off" },
  "backup:list": [],
};

const LICENSE = {
  status: "active",
  holder: null,
  keyLast4: null,
  expiresAt: null,
  daysLeft: null,
  lastCheckedAt: null,
  isLocal: true,
  activation: { pending: false, error: null },
};
const licensed = { status: "active" };
/** The window's own channels: the license is the test's, the others (theme, updates) stay silent. */
const everyChannel = (answerOf: (channel: string) => unknown): object =>
  new Proxy(
    {},
    {
      get: (_target, channel: string) => answerOf(channel),
      getOwnPropertyDescriptor: (_target, channel: string) => ({
        configurable: true,
        enumerable: true,
        value: answerOf(channel),
      }),
    }
  );
Object.assign(window, {
  desktop: {
    invoke: everyChannel(
      (channel) => () =>
        channel === "license:get-state"
          ? Promise.resolve({ ...LICENSE, status: licensed.status })
          : new Promise(() => undefined)
    ),
    on: everyChannel(() => () => () => undefined),
  },
});

const settle = (ms = 60): Promise<void> =>
  act(async () => {
    await new Promise((resolve) => {
      setTimeout(resolve, ms);
    });
  });
// The screens' day is the file's.
beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"], now: Date.parse(`${DAY}T09:00:00Z`) });
});
afterEach(() => {
  vi.useRealTimers();
});
const openProgram = async (license: "active" | "expired" = "active") => {
  licensed.status = license;
  const salon = openSalon({ sector: { sample: SAMPLE } });
  salon.call("sample.load");
  const sent: string[] = [];
  /** What the data process refused, with what was asked: a screen may show it as an empty list. */
  const refused: string[] = [];
  const held = new Map<string, Promise<void>>();
  /** Keeps a channel's answers back until the returned function is called. */
  const hold = (channel: string): (() => void) => {
    let release = (): void => undefined;
    held.set(
      channel,
      new Promise((resolve) => {
        release = resolve;
      })
    );
    return () => release();
  };
  const broken = new Set<string>();
  /** Makes a channel's reads fail until the returned function is called. */
  const breakDown = (channel: string): (() => void) => {
    broken.add(channel);
    return () => void broken.delete(channel);
  };
  const bridge: ProgramBridge = {
    invoke: async (channel, input) => {
      if (channel !== "program:invoke") return ANSWERS[channel] ?? null;
      const asked = input as { channel: string; input?: unknown };
      sent.push(asked.channel);
      await held.get(asked.channel);
      if (broken.has(asked.channel)) throw new Error("broken");
      const refuse = (): void => {
        refused.push(`${asked.channel} ${JSON.stringify(asked.input)}`);
      };
      try {
        const answer = salon.answer<{ ok?: boolean } | null>(
          asked.channel,
          asked.input
        );
        if (answer?.ok === false) refuse();
        return answer;
      } catch (cause) {
        refuse();
        throw cause;
      }
    },
  };
  render(<SalonProgram program={PROGRAM} bridge={bridge} />);
  await settle(300);
  const go = async (route: Route): Promise<void> => {
    act(() => door.open(route));
    await settle(300);
  };
  return { salon, go, sent, refused, hold, breakDown };
};
const cellOf = (row: string, column: string): HTMLElement => {
  for (const table of screen.getAllByRole<HTMLTableElement>("table")) {
    const index = within(table)
      .getAllByRole("columnheader")
      .findIndex((heading) => heading.textContent === column);
    const line = [...(table.tBodies[0]?.rows ?? [])].find(({ textContent }) =>
      textContent?.includes(row)
    );
    if (index >= 0 && line !== undefined)
      return line.cells[index] as HTMLElement;
  }
  throw new Error(`no cell: ${row} › ${column}`);
};
/** Presses the cell, writes in it and presses Enter. */
const write = async (cell: HTMLElement, text: string): Promise<void> => {
  fireEvent.click(cell.querySelector("[data-ui-cell-stop]") as HTMLElement);
  const field = cell.querySelector("input") as HTMLInputElement;
  fireEvent.change(field, { target: { value: text } });
  fireEvent.keyDown(field, { key: "Enter" });
  await settle(200);
};

/** What the user reads: the tabs behind the one on view stay in the page, undrawn. */
const shownText = (from: Element = document.body): string =>
  [...from.childNodes]
    .map((node) =>
      node instanceof HTMLElement
        ? node.style.display === "none"
          ? ""
          : shownText(node)
        : (node.textContent ?? "")
    )
    .join("");

/** Of what was found, what is on view. */
const onView = <Found extends Element>(found: readonly Found[]): Found[] =>
  found.filter((each) => each.closest('[style*="none"]') === null);

export { cellOf, onView, openProgram, settle, write, shownText };
