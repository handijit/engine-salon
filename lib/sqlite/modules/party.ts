import type { AccountId, Contact, ContactId } from "@handijitcom/domain-party";
import { contactRecordService } from "@handijitcom/domain-party/sqlite";
import { createSequences, createStore } from "@handijitcom/data/sqlite";
import type { FilterValue, RecordService } from "@handijitcom/engine-kit";
import {
  ALERT,
  CLIENT,
  SALON_RECORD_TYPES,
  salonError,
} from "@handijitcom/engine-salon";
import {
  inClause,
  operation,
  operationTable,
} from "@handijitcom/engine-kit/sqlite";
import type { OperationTable } from "@handijitcom/engine-kit/sqlite";
import { z } from "zod";
import { needClient } from "../client-row";
import {
  columnReader,
  withColumns,
  workText,
} from "@handijitcom/engine-kit/sqlite";

import type { ClientAccount } from "../account";
import type { ClientAlert, ClientKeys } from "../hooks";
import { keptBy } from "../card-follow";
import { createHandDebts } from "../hand-debt";
import { accept, day, id, kurus, reason } from "../input";
import { askingOfTwins } from "../same-person";
import { SALON_TABLE } from "../schema";
import { tableRecord } from "@handijitcom/engine-kit/sqlite";
import { mergePlace, refuseLaterWrites } from "../unmerge";
import type { SalonWorld } from "../world";

/** The person a client prefers (`salon_client_staff`), at most one. */
const PREFERRED = `(SELECT k.staff_id FROM salon_client_staff k
  WHERE k.client_id = s.id AND k.kind = 'preferred' AND k.deleted_at IS NULL)`;

const clause = (
  column: string,
  value: FilterValue
): ReturnType<typeof inClause> | null => {
  const inner = inClause(column, value);
  return inner.sql === "" ? null : inner;
};

/** A client's card as the engine's record keeps it. */
const clientRecord = ({
  clock,
  data,
  lists,
  services: { cards, party },
}: SalonWorld): RecordService => {
  const clients = createStore(data, SALON_TABLE.client);
  const links = createStore(data, SALON_TABLE.client_staff);
  const templates = createStore(data, SALON_TABLE.card_template);
  const numbers = createSequences(data);
  const rowOf = (contactId: string) =>
    data.db
      .prepare(
        "SELECT id, version FROM salon_client WHERE contact_id = ? AND deleted_at IS NULL"
      )
      .get(contactId) as { id: string; version: number } | undefined;

  const prefer = (clientId: string, staffId: string | null): void => {
    const [kept] = links.list({
      where: "client_id = ? AND kind = 'preferred'",
      params: [clientId],
    });
    if (kept !== undefined && kept["staff_id"] === staffId) return;
    if (kept !== undefined)
      links.remove(kept["id"] as string, kept["version"] as number);
    if (staffId !== null)
      links.insert({
        client_id: clientId,
        staff_id: staffId,
        kind: "preferred",
        origin: "manual",
        since_on: clock.today(),
      });
  };

  /** What a client's alerts, photos and cards are called is back with them, if it was removed since. */
  const reviveNamed = (clientId: string): void => {
    for (const [list, sql, ...params] of [
      [
        "alert_kind",
        "SELECT DISTINCT kind_code AS code FROM salon_client_alert WHERE client_id = ? AND deleted_at IS NULL",
      ],
      [
        "photo_angle",
        "SELECT DISTINCT angle AS code FROM attachment_document WHERE entity_id = ? AND entity_type = ? AND angle <> '' AND deleted_at IS NULL",
        SALON_RECORD_TYPES.client,
      ],
    ] as const)
      for (const { code } of data.db.prepare(sql).all(clientId, ...params) as {
        code: string;
      }[])
        lists.revive(list, code);
    // One whose name a new template took meanwhile stays removed: its cards still say the name.
    for (const { id, version } of data.db
      .prepare(
        `SELECT DISTINCT t.id AS id, t.version AS version FROM salon_card c
         JOIN salon_card_template t ON t.id = c.template_id AND t.deleted_at IS NOT NULL
         WHERE c.client_id = ? AND c.deleted_at IS NULL AND NOT EXISTS (
           SELECT 1 FROM salon_card_template o WHERE o.code_key = t.code_key AND o.deleted_at IS NULL)`
      )
      .all(clientId) as { id: string; version: number }[])
      templates.restore(id, version);
  };

  const card = contactRecordService(party, {
    context: data,
    today: clock.today,
    keyedBy: "account",
    kinds: { person: { entity: "person", accountKind: "person" } },
    extension: {
      id: "s.id",
      contactOf: (clientId) =>
        // Null for a text that is no id: an import's cell is looked up by id first.
        (clients.get(clientId, { deleted: true })?.["contact_id"] ??
          null) as ContactId | null,
      version: "s.version",
      search: "s.search",
      from: `JOIN salon_client s ON s.contact_id = c.id AND s.deleted_at IS NULL
        LEFT JOIN salon_client_stats v ON v.client_id = s.id`,
      select: `s.client_no AS client_no, s.gender AS gender,
        NULLIF(s.campaign_code, '') AS campaign_code,
        NULLIF(s.warning_note, '') AS warning_note,
        NULLIF(s.skin_type_code, '') AS skin_type, s.deposit_required AS deposit_required, s.status AS client_status,
        ${PREFERRED} AS preferred_staff, v.last_visit_on AS last_visit,
        COALESCE(v.visit_count, 0) AS visit_count`,
      read: (row) => ({
        deposit_required: row["deposit_required"] === 1,
        source_channel: row["source"],
      }),
      save: ({ contactId }, { values }) => {
        const patch: Record<string, unknown> = {};
        for (const [field, column] of [
          ["gender", "gender"],
          ["deposit_required", "deposit_required"],
          ["client_status", "status"],
        ] as const)
          if (Object.hasOwn(values, field)) patch[column] = values[field];
        for (const field of ["campaign_code", "warning_note"])
          if (Object.hasOwn(values, field)) patch[field] = values[field] ?? "";
        if (Object.hasOwn(values, "skin_type"))
          patch["skin_type_code"] = values["skin_type"] ?? "";
        const stored = rowOf(contactId);
        const client =
          stored === undefined
            ? (() => {
                const { text } = numbers.next("salon.client", {
                  prefix: "M",
                  width: 5,
                });
                return clients.insert({
                  contact_id: contactId,
                  client_no: text,
                  client_no_key: text,
                  ...patch,
                });
              })()
            : clients.update(stored.id, stored.version, patch);
        if (Object.hasOwn(values, "preferred_staff"))
          prefer(
            client["id"] as string,
            values["preferred_staff"] as string | null
          );
      },
      remove: ({ id: clientId }) => {
        clients.remove(
          clientId,
          clients.require(clientId)["version"] as number
        );
      },
      restore: ({ id: clientId }) => {
        clients.restore(
          clientId,
          clients.require(clientId, { deleted: true })["version"] as number
        );
        reviveNamed(clientId);
      },
      filters: {
        staff: (value) => clause(PREFERRED, value),
        status: (value) => clause("s.status", value),
      },
      sorts: { last_visit: "v.last_visit_on", visit_count: "v.visit_count" },
    },
  });
  return {
    ...withColumns(card, {
      columns: ["last_work", "last_total", "next_visit"],
      // A program left open overnight asks for the new day's.
      read: columnReader(
        data,
        () => clientMore(clock.today()),
        ({ names }) => ({ last_work: workText(names as string | null) })
      ),
    }),
    save: (save, previous) => {
      const write = () =>
        card.save(
          Object.hasOwn(save.values, "source_channel")
            ? {
                ...save,
                values: {
                  ...save.values,
                  source: save.values["source_channel"] ?? "",
                },
              }
            : save,
          previous
        );
      return save.id === null
        ? write()
        : cards.through(
            [clients.require(save.id)["contact_id"] as string],
            write
          );
    },
  };
};

/** What a client had last and what it came to, and when they come next. */
const clientMore = (today: string): string => `SELECT s.id AS id,
    (SELECT json_group_array(p.name) FROM json_each(v.last_service_ids_json) x
      CROSS JOIN product_product p ON p.id = x.value) AS names,
    (SELECT SUM(d.payable_amount) FROM salon_receipt r
      JOIN commercialdocument_document d ON d.id = r.document_id
      WHERE r.client_id = s.id AND r.kind = 'sale' AND r.status = 'closed'
        AND r.deleted_at IS NULL AND d.date = v.last_visit_on) AS last_total,
    (SELECT MIN(m.starts_local) FROM salon_appointment n
      JOIN salon_appointment_step m ON m.appointment_id = n.id
      WHERE n.client_id = s.id AND n.deleted_at IS NULL AND m.deleted_at IS NULL
        AND n.status IN ('planned', 'confirmed', 'arrived')
        AND m.starts_local >= '${today}') AS next_visit
  FROM json_each(?1) j CROSS JOIN salon_client s ON s.id = j.value
  LEFT JOIN salon_client_stats v ON v.client_id = s.id`;

/** The alerts a client's appointment brings up. */
const alertRecord = ({ clock, data }: SalonWorld): RecordService =>
  tableRecord(data, {
    table: SALON_TABLE.client_alert,
    select: `t.client_id AS client, t.kind_code AS alert_kind, t.body AS body,
      t.requires_ack AS requires_ack, t.opened_on AS opened_on,
      t.closed_at IS NULL AS is_open, NULLIF(t.close_reason, '') AS close_reason`,
    booleans: ["requires_ack", "is_open"],
    filters: { client: "t.client_id", open: "(t.closed_at IS NULL)" },
    sorts: { opened_on: "t.opened_on" },
    name: "t.created_at",
    write: ({ value, previous }) => {
      if (previous !== null && previous["is_open"] === false)
        throw salonError("WRONG_STATUS", "Kapanmış uyarı değişmez.");
      return {
        client_id: value("client"),
        kind_code: value("alert_kind"),
        body: value("body"),
        requires_ack: value("requires_ack"),
        ...(previous === null ? { opened_on: clock.today() } : {}),
      };
    },
  });

/** What a person writes of a debt of a client's ("Borç yaz"). */
const DEBT = {
  amount: kurus,
  date: day.optional(),
  description: z.string().trim().max(300).default(""),
};

/** `party`: the clients, their account, what must be known of them, one client made of two. */
const partyModule = (
  world: SalonWorld,
  account: ClientAccount
): OperationTable => {
  const { bridge, clock, data, hooks, lists, operations, services } = world;
  const { cards, party } = services;
  const alerts = createStore(data, SALON_TABLE.client_alert);
  const acks = createStore(data, SALON_TABLE.alert_ack);
  const clients = createStore(data, SALON_TABLE.client);
  const clientOps = bridge(
    CLIENT,
    lists.named(
      clientRecord(world),
      { source_channel: "source_channel", skin_type: "eligibility_tag" },
      { source: "source_channel" }
    )
  );
  const alertOps = bridge(
    ALERT,
    lists.named(alertRecord(world), { alert_kind: "alert_kind" })
  );
  const need = (clientId: string) => needClient(world, clientId);
  const accountOf = (clientId: string): AccountId =>
    need(clientId)["account_id"] as AccountId;
  const handDebts = createHandDebts({
    data,
    ledger: party.ledger,
    source: SALON_RECORD_TYPES.charge,
    today: clock.today,
  });
  const contactOf = (clientId: string): ContactId =>
    need(clientId)["contact_id"] as ContactId;

  const openAlert = data.db.prepare(
    `SELECT 1 FROM salon_client_alert
     WHERE client_id = ? AND closed_at IS NULL AND deleted_at IS NULL LIMIT 1`
  );
  /** What must be known of a client: their open alerts and what the other modules tell. */
  const alertsOf = (clientId: string): readonly ClientAlert[] => [
    // Most clients have none: the calendar asks for every appointment of a month.
    ...(openAlert.get(clientId) === undefined
      ? []
      : world
          .record(ALERT.id)
          .list({
            search: "",
            filters: { client: [clientId], open: true },
            sort: { field: "opened_on", direction: "desc" },
            offset: 0,
            limit: 100,
          })
          .rows.map((row) => ({
            id: row.id,
            kind: world.record("alert_kind").get(row["alert_kind"] as string)?.[
              "label"
            ] as string,
            body: row["body"] as string,
            requiresAck: row["requires_ack"] as boolean,
            openedOn: row["opened_on"] as string,
          }))),
    ...hooks.alertSources.flatMap((source) => source(clientId)),
  ];

  hooks.clientTags.push((clientId) => {
    const code = data.db
      .prepare("SELECT skin_type_code AS code FROM salon_client WHERE id = ?")
      .get(clientId) as { code: string };
    return code.code === "" ? [] : [code.code];
  });
  // An alert that wants to be read keeps the appointment from starting until it is.
  hooks.startGuards.push((appointmentId) => {
    const { client } = data.db
      .prepare("SELECT client_id AS client FROM salon_appointment WHERE id = ?")
      .get(appointmentId) as { client: string | null };
    if (client === null) return [];
    const read = new Set(
      acks
        .list({ where: "appointment_id = ?", params: [appointmentId] })
        .map((row) => row["alert_id"])
    );
    return alertsOf(client)
      .filter((alert) => alert.requiresAck && !read.has(alert.id))
      .map((alert) => ({
        kind: "alert",
        id: alert.id,
        text: `${alert.kind}: ${alert.body}`,
      }));
  });
  hooks.badges.push((appointmentId) => {
    const row = data.db
      .prepare(
        `SELECT c.warning_note AS note, c.id AS client FROM salon_appointment a
         JOIN salon_client c ON c.id = a.client_id WHERE a.id = ?`
      )
      .get(appointmentId) as { note: string; client: string } | undefined;
    if (row === undefined) return [];
    return [
      ...(row.note === "" ? [] : [row.note]),
      ...alertsOf(row.client).map(({ kind, body }) => `${kind}: ${body}`),
    ].map((text) => ({ kind: "alert", text, tone: "danger" as const }));
  });

  return {
    ...askingOfTwins(clientOps, "party.client:save", party),
    ...alertOps,
    ...operationTable(operations, "party", {
      "party.duplicates.find": operation({
        input: z.object({
          name: z.string().optional(),
          phone: z.string().optional(),
          email: z.string().optional(),
          exclude: id.optional(),
        }),
        run: ({ name, phone, email, exclude }) =>
          party.contacts
            .suggestDuplicates({
              order: "priority",
              ...(name === undefined ? {} : { name }),
              ...(phone === undefined ? {} : { phone }),
              ...(email === undefined ? {} : { email }),
              ...(exclude === undefined
                ? {}
                : { excludeId: contactOf(exclude) }),
            })
            .flatMap(({ contact, reasons }) => {
              const keys = services.clientOf(contact.id);
              if (keys === null) return [];
              const row = need(keys.clientId);
              return [
                {
                  id: row.id,
                  version: row.version,
                  name: row["name"],
                  phone: row["phone"],
                  client_no: row["client_no"],
                  balance: row["balance"],
                  last_visit: row["last_visit"],
                  reasons,
                },
              ];
            }),
      }),
      "party.duplicates.merge": operation({
        input: z.object({
          keep: id,
          merge: id,
          version: z.number().int(),
        }),
        write: true,
        run: ({ keep, merge, version }) => {
          if (keep === merge)
            throw salonError("INVALID", "İki ayrı kayıt seçin.", "merge");
          const kept = need(keep);
          const going = need(merge);
          if (going.version !== version)
            throw salonError(
              "CONFLICT",
              "Birleştirilecek kayıt bu arada değişti; sayfayı yenileyip yeniden deneyin."
            );
          const keepId = kept["contact_id"] as ContactId;
          const mergeId = going["contact_id"] as ContactId;
          cards.through([mergeId, keepId], () =>
            party.contacts.merge({
              keepId,
              mergeId,
              mergeVersion: (party.contacts.get(mergeId) as { version: number })
                .version,
            })
          );
          return need(keep);
        },
      }),
      /** The last client merged into this one, while it can come back. */
      "party.duplicates.merged": operation({
        input: z.object({ client: id }),
        run: ({ client }) => {
          const merged = party.contacts.lastMerged(contactOf(client));
          return merged === null || mergePlace(data, merged.id) === null
            ? null
            : {
                id: (
                  data.db
                    .prepare("SELECT id FROM salon_client WHERE contact_id = ?")
                    .get(merged.id) as { id: string }
                ).id,
                name: merged.name,
              };
        },
      }),
      "party.duplicates.unmerge": operation({
        input: z.object({ merge: id }),
        write: true,
        run: ({ merge }) => {
          const going = clients.require(merge, { deleted: true });
          const mergeId = going["contact_id"] as ContactId;
          const place = mergePlace(data, mergeId);
          const kept = data.db
            .prepare(
              `SELECT new_id AS id FROM data_merge_map
               WHERE table_name = 'salon_client' AND old_id = ? AND deleted_at IS NULL`
            )
            .get(merge) as { id: string } | undefined;
          // Never merged, or by a version that did not write it: domain-party says which.
          if (place !== null && kept !== undefined)
            refuseLaterWrites(data, place, kept.id);
          const keepId = keptBy(data, mergeId);
          cards.through(keepId === null ? [] : [mergeId, keepId], () =>
            party.contacts.unmerge({ mergeId })
          );
          return need(merge);
        },
      }),
      "party.alert.close": operation({
        input: z.object({ alert: id, reason }),
        undo: "Uyarı kapatıldı",
        run: ({ alert, reason: why }) => {
          const row = alerts.require(alert);
          if (row["closed_at"] !== null)
            throw salonError("WRONG_STATUS", "Uyarı zaten kapalı.");
          alerts.update(alert, row["version"] as number, {
            closed_at: clock.now(),
            close_reason: why,
          });
        },
      }),
      "party.alert.ack": operation({
        input: z.object({ alert: id, appointment: id.nullable().optional() }),
        undo: "Uyarı okundu",
        run: ({ alert, appointment }) => {
          alerts.require(alert);
          return {
            id: acks.insert({
              alert_id: alert,
              appointment_id: appointment ?? null,
              acked_at: clock.now(),
            })["id"],
          };
        },
      }),
      "party.account.state": operation({
        input: z.object({ client: id }),
        run: ({ client }) => {
          const accountId = accountOf(client);
          return {
            ...account.state(accountId),
            debts: account.openDebts(accountId),
          };
        },
      }),
      "party.account.statement": operation({
        input: z.object({
          client: id,
          from: day.optional(),
          to: day.optional(),
        }),
        run: ({ client, from, to }) =>
          account.statement(accountOf(client), {
            ...(from === undefined ? {} : { from }),
            ...(to === undefined ? {} : { to }),
          }),
      }),
      "party.charge": operation({
        input: z.object({ client: id, ...DEBT }),
        write: true,
        run: ({ client, ...input }) =>
          handDebts.write(accountOf(client), input),
      }),
      "party.charge.change": operation({
        input: z.object({ debt: id, ...DEBT, accept: accept }),
        write: true,
        run: ({ accept: accepted, debt, ...input }) =>
          handDebts.change(debt, input, accepted),
      }),
      // What it was comes back with it: "Geri al" writes it again with `party.charge.change`.
      "party.charge.reverse": operation({
        input: z.object({ debt: id, accept: accept }),
        write: true,
        run: ({ accept: accepted, debt }) => handDebts.reverse(debt, accepted),
      }),
      "party.charge.get": operation({
        input: z.object({ debt: id }),
        run: ({ debt }) => handDebts.get(debt),
      }),
      "party.account.due": operation({
        input: z.object({ client: id, movement: id, dueOn: day.nullable() }),
        undo: "Ödeme tarihi değişti",
        run: ({ client, movement, dueOn }) => {
          if (dueOn !== null && dueOn < clock.today())
            throw salonError(
              "INVALID",
              "Ödeme tarihi bugünden önce olamaz.",
              "dueOn"
            );
          const isTheirs = account
            .openDebts(accountOf(client))
            .some((debt) => debt.movement === movement);
          if (!isTheirs) throw salonError("WRONG_STATUS", "Bu borç kapanmış.");
          party.ledger.setDue({ movementId: movement as never, dueOn });
        },
      }),
      "party.account.debtors": operation({
        input: z.object({
          search: z.string().default(""),
          overdue: z.boolean().default(false),
          offset: z.number().int().min(0).default(0),
          limit: z.number().int().min(1).max(500).default(100),
        }),
        run: ({ search, overdue, offset, limit }) => {
          const page = party.ledger.debtors({
            today: clock.today(),
            search,
            overdueOnly: overdue,
            offset,
            limit,
          });
          return {
            total: page.total,
            rows: page.rows.map((row) => ({
              ...row,
              // Only clients have an account.
              client: (services.clientOf(row.contactId) as ClientKeys).clientId,
              phone: (party.contacts.get(row.contactId) as Contact).phoneE164,
            })),
          };
        },
      }),
      "party.client.summary": operation({
        input: z.object({ client: id }),
        run: ({ client }) => {
          const row = need(client);
          return {
            client: row,
            preferredStaff:
              row["preferred_staff"] === null
                ? null
                : services.staffName(row["preferred_staff"] as string),
            account: account.state(row["account_id"] as string),
            alerts: alertsOf(client),
            ...Object.assign(
              {},
              ...hooks.clientSummary.map((more) => more(client))
            ),
          };
        },
      }),
    }),
  };
};

export { partyModule };
