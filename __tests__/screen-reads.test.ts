// A page whose read is refused never opens: the data process answers each read the records' pages
// wait for, over the sample, and again once everything that can be cancelled or taken back is.
import { expect, test } from "vitest";

import { ALL_RECORDS } from "../lib/shared/records";
import { SAMPLE } from "../host/sample";
import { openSalon, tl } from "./support/salon";
import type { Row } from "./support/salon";

const REASON = "Yanlış yazıldı";
/** What the page of a record reads, with the name the record is asked by. */
const PAGES = [
  ["calendar.appointment", "calendar.appointment.detail", "appointment"],
  ["calendar.appointment", "documents.required", "appointment"],
  ["calendar.appointment", "cards.ofAppointment", "appointment"],
  ["billing.receipt", "billing.receipt.detail", "receipt"],
  ["billing.invoice", "billing.invoice.detail", "invoice"],
  ["party.client", "party.client.summary", "client"],
  ["party.client", "party.duplicates.merged", "client"],
  ["party.client", "party.account.state", "client"],
  ["party.client", "party.account.statement", "client"],
  ["party.client", "billing.deposit.list", "client"],
  ["party.client", "calendar.visits", "client"],
  ["party.client", "cards.recent", "client"],
  ["party.client", "documents.ofClient", "client"],
  ["packages.package", "packages.detail", "package"],
  ["leads.event", "leads.event.detail", "event"],
  ["catalog.product", "stock.item.view", "product"],
  ["staff.employee", "staff.absence.list", "staff"],
] as const;

test("the reads of the pages are answered whatever became of the record", () => {
  const salon = openSalon({ sector: { sample: SAMPLE } });
  salon.call("sample.load");
  const every = (channel: string): readonly Row[] =>
    salon.list(channel, { limit: 200 }).rows;
  const goods = (): readonly { readonly id: string }[] =>
    salon.call<{ rows: { id: string }[] }>("stock.receive.list", {}).rows;
  /** The answer as text; null for a refusal. */
  const answerOf = (channel: string, input: unknown): string | null => {
    try {
      return JSON.stringify(salon.call(channel, input) ?? null);
    } catch {
      return null;
    }
  };
  const isAnswered = (channel: string, input: unknown): boolean =>
    answerOf(channel, input) !== null;

  // What the sample has not: invoices, a payment, a deposit, and packages sold a moment ago.
  const client = salon.client("Vazgeçen Kişi");
  const service = salon.service("Bakım", 300);
  const invoiced = (): Row => {
    const receipt = salon.receipt(client, [service]);
    salon.pay(receipt, 300);
    const made = salon.call<Row>("billing.invoice.draft", { receipt });
    salon.call("billing.invoice.issue", {
      invoice: made.id,
      version: made.version,
    });
    return made;
  };
  const sell = (): { id: string; receipt: string } =>
    salon.call("packages.sell", {
      client: client.id,
      name: "Bakım paketi",
      lines: [{ service: service.id, sessions: 4 }],
      amount: tl(2_000),
    });
  invoiced();
  const [unpaid, paid] = [sell(), sell()];
  salon.pay(paid.receipt, 2_000);
  for (const amount of [100, 200])
    salon.call("billing.deposit.take", {
      client: client.id,
      amount: tl(amount),
      method: "cash",
    });
  const movements = every("party.client").flatMap(({ id }) =>
    salon
      .call<{
        rows: { document: string; documentId: string }[];
      }>("party.account.statement", { client: id })
      .rows.filter(({ document }) => document === "collection")
      .map(({ documentId }) => documentId)
  );
  expect(movements.length).toBeGreaterThan(3);
  /** Every record that was there, a deleted one too. */
  const known = new Map<string, Set<string>>();

  /** The reads that are refused, and those that name a record whose own page is gone. */
  const refusedReads = (): string[] => {
    for (const { channel = "" } of ALL_RECORDS)
      for (const { id } of every(channel))
        known.set(channel, (known.get(channel) ?? new Set()).add(id));
    const isThere = (channel: string, id: string): boolean =>
      isAnswered(`${channel}:get`, id);
    const gone = [...known].flatMap(([channel, ids]) =>
      [...ids].filter((id) => !isThere(channel, id))
    );
    const reads: [string, unknown][] = [
      ...PAGES.flatMap(([record, channel, key]) =>
        [...(known.get(record) ?? [])]
          .filter((id) => !gone.includes(id))
          .map((id): [string, unknown] => [channel, { [key]: id }])
      ),
      ...goods().map(({ id }): [string, unknown] => [
        "stock.receive.detail",
        { goods: id },
      ]),
      ...movements.map((movement): [string, unknown] => [
        "billing.payment.detail",
        { movement },
      ]),
    ];
    expect(new Set(reads.map(([channel]) => channel)).size).toBe(
      PAGES.length + 2
    );
    return reads
      .filter(([channel, input]) => {
        const answer = answerOf(channel, input);
        return answer === null || gone.some((id) => answer.includes(id));
      })
      .map(([channel, input]) => `${channel} ${JSON.stringify(input)}`);
  };
  expect(refusedReads()).toEqual([]);
  expect(every("packages.package").length).toBeGreaterThan(2);

  /** Does it to all that take it; at least one has to. */
  const end = (channel: string, inputs: readonly object[]): void => {
    const done = inputs.filter((input) =>
      isAnswered(channel, { reason: REASON, ...input })
    );
    expect(done.length, channel).toBeGreaterThan(0);
  };
  const of = (record: string, key: string): object[] =>
    every(record).map(({ id }) => ({ [key]: id }));
  end("packages.cancel", [{ package: unpaid.id }]);
  end("packages.refund", of("packages.package", "package"));
  end("billing.invoice.cancel", of("billing.invoice", "invoice"));
  end(
    "billing.refund",
    every("billing.receipt").map(({ id }) => ({
      receipt: id,
      lines: salon
        .detail(id)
        .lines.map((line) => ({ line: line.id, quantity: line.left })),
    }))
  );
  end("billing.deposit.forfeit", [
    {
      deposit: salon.call<Row[]>("billing.deposit.list", {
        client: client.id,
      })[0]?.id,
    },
  ]);
  end(
    "billing.collect.reverse",
    movements.map((movement) => ({ movement }))
  );
  for (const transition of ["no_show", "cancel"])
    end(
      "calendar.appointment.transition",
      every("calendar.appointment")
        .filter(
          (_visit, index) => index % 2 === (transition === "cancel" ? 0 : 1)
        )
        .map(({ id }) => ({
          appointment: id,
          transition,
          reason: salon.firstItem("cancel-reason"),
        }))
    );
  end("leads.event.cancel", of("leads.event", "event"));
  end(
    "leads.markLost",
    every("leads.lead").map(({ id }) => ({
      lead: id,
      reason: salon.firstItem("lost-reason"),
    }))
  );
  end(
    "stock.receive.reverse",
    goods().map(({ id }) => ({ goods: id }))
  );
  end(
    "staff.leave.handover",
    every("staff.employee").map(({ id }) => ({
      staff: id,
      leftOn: "2026-12-22",
      target: null,
    }))
  );
  expect(refusedReads()).toEqual([]);
  // The receipt went with the sale; the package says what it was sold for and asks no payment.
  expect(isAnswered("billing.receipt:get", unpaid.receipt)).toBe(false);
  expect(salon.call("packages.detail", { package: unpaid.id })).toMatchObject({
    package: { status: "cancelled", amount: tl(2_000) },
    receipt: null,
    isUnpaid: false,
  });
}, 60_000);
