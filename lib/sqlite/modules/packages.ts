import { addDays, daysBetween } from "@handijitcom/date";
import { checkRecordInput } from "@handijitcom/engine-kit";
import type { RecordService } from "@handijitcom/engine-kit";
import {
  APPOINTMENT_STATUSES,
  CLIENT,
  MAX_SESSIONS,
  PACKAGE,
  PACKAGE_TEMPLATE,
  SALON_RECORD_TYPES,
  salonError,
} from "@handijitcom/engine-salon";
import {
  inClause,
  operation,
  operationTable,
  searchClause,
} from "@handijitcom/engine-kit/sqlite";
import type { OperationTable } from "@handijitcom/engine-kit/sqlite";
import { z } from "zod";
import { needClient } from "../client-row";
import { columnReader, withColumns } from "@handijitcom/engine-kit/sqlite";

import { day, id, reason } from "../input";
import { ownerOf, packageStatusSql, SESSION } from "../packages";
import type { PackageRow, Packages } from "../packages";
import { givingBack, givingBackOf } from "../receipts";
import type { ReceiptRow, Receipts } from "../receipts";
import { tableRecord } from "@handijitcom/engine-kit/sqlite";
import type { SalonWorld } from "../world";
import { SALON_TABLE } from "../schema";

/** An instalment is near this many days before its day. */
const NEAR_DAYS = 7;

/**
 * The running packages' instalments something is open of, all in one reading: what
 * `getPlanStanding` of domain-billing-schedule says of one plan. What is open of the debt is that
 * of the last instalments, so an instalment has open what the later ones leave of it; what the
 * debt has over the plan is paid first. `where` narrows the packages (`k`) or the instalments (`i`).
 */
const openInstallmentsSql = (where: string): string => `WITH line AS (
    SELECT i.id AS id, k.id AS package, i.seq AS seq, i.due_date AS dueOn, i.amount AS amount,
      o.open_amount + MAX(0, b.total - m.amount) - COALESCE((
        SELECT SUM(later.amount) FROM billingschedule_installment later
        WHERE later.plan_id = i.plan_id AND later.deleted_at IS NULL AND later.seq > i.seq
      ), 0) AS rest
    FROM salon_package k
    CROSS JOIN party_movement m ON m.source_type = '${SALON_RECORD_TYPES.receipt}'
      AND m.source_id = k.sale_receipt_id AND m.side = 'debit' AND m.reversed_by IS NULL
    CROSS JOIN party_open_item o ON o.movement_id = m.id AND o.open_amount > 0
    CROSS JOIN billingschedule_plan b ON b.id = k.billingschedule_plan_id
    CROSS JOIN billingschedule_installment i ON i.plan_id = b.id AND i.deleted_at IS NULL
    WHERE k.status = 'active' AND k.deleted_at IS NULL${where}
  ), instalment AS MATERIALIZED (
    SELECT id, package, seq, dueOn, amount, MIN(amount, rest) AS open FROM line WHERE rest > 0
  )`;

/** What was paid of a package and what is left of its price; one given up owes nothing. */
const PACKAGE_MORE = `SELECT t.id AS id, p.phone_e164 AS phone,
    CASE WHEN t.status = 'active' THEN COALESCE(o.open_amount, 0) END AS open,
    CASE WHEN t.status = 'active' THEN t.amount - COALESCE(o.open_amount, 0) END AS paid
  FROM json_each(?1) j CROSS JOIN salon_package t ON t.id = j.value
  CROSS JOIN salon_client c ON c.id = t.client_id
  CROSS JOIN party_contact p ON p.id = c.contact_id
  LEFT JOIN party_movement m ON m.source_type = '${SALON_RECORD_TYPES.receipt}'
    AND m.source_id = t.sale_receipt_id AND m.side = 'debit' AND m.reversed_by IS NULL
  LEFT JOIN party_open_item o ON o.movement_id = m.id`;

const packageRecord = ({ clock, data }: SalonWorld): RecordService => {
  // The status column reads the row as `k`, as the client's page does.
  const status = (): string =>
    packageStatusSql(clock.today()).replaceAll("k.status", "t.status");
  const record = tableRecord(data, {
    table: SALON_TABLE.package,
    joins: `JOIN salon_package_state z ON z.package_id = t.id
      JOIN salon_client c ON c.id = t.client_id JOIN party_contact p ON p.id = c.contact_id`,
    select:
      () => `t.package_no AS number, t.client_id AS client, p.name AS client_name,
      t.name AS name, t.sold_on AS sold_on, z.effective_expires_on AS expires_on,
      t.amount AS amount, z.sessions_total AS total, CASE t.status WHEN 'active' THEN z.sessions_left ELSE 0 END AS sessions,
      ${status()} AS status, NULLIF(t.note, '') AS note,
      (SELECT l.service_id FROM salon_package_line l WHERE l.package_id = t.id
        AND l.deleted_at IS NULL ORDER BY l.created_at, l.id LIMIT 1) AS service`,
    search: "t.search || ' ' || p.search",
    name: "t.sold_on",
    sorts: {
      expires_on: "z.effective_expires_on IS NULL, z.effective_expires_on",
    },
    filters: {
      client: "t.client_id",
      status: (value) => inClause(status(), value),
    },
    write: ({ value }) => ({
      name: value("name"),
      note: value("note") ?? "",
    }),
    canRemove: () => {
      throw salonError(
        "WRONG_STATUS",
        "Paket silinmez; satışını iptal edin ya da iade edin."
      );
    },
  });
  return withColumns(record, {
    columns: ["phone", "paid", "open"],
    read: columnReader(data, PACKAGE_MORE),
  });
};

/** `packages`: selling them, their sessions, freezing, more time and giving back. */
const packagesModule = (
  world: SalonWorld,
  packages: Packages,
  receipts: Receipts
): OperationTable => {
  const { bridge, clock, data, hooks, lists, operations, services } = world;
  const { billingSchedule, entitlements } = services;
  const { db } = data;
  data.transaction(() => {
    if (!entitlements.kinds.list().some(({ code }) => code === SESSION))
      entitlements.kinds.save({ code: SESSION, name: "Seans", unit: SESSION });
    entitlements.freezes.endDue(clock.today());
  });

  const record = packageRecord(world);
  const service: RecordService = {
    ...record,
    // A new one here was sold before the program: its sessions count, its money does not.
    save: (save, previous) =>
      previous !== null
        ? record.save(save, previous)
        : packages.create({
            client: save.values["client"] as string,
            template: null,
            name: save.values["name"] as string,
            lines: [
              {
                service: save.values["service"] as string,
                attribute: "",
                sessions: save.values["sessions"] as number,
              },
            ],
            amount: 0,
            cashPrice: 0,
            expiresOn: (save.values["expires_on"] as string | null) ?? null,
            seller: null,
            note: (save.values["note"] as string | null) ?? "",
            plan: null,
          }),
    undoInsert: ({ id: packageId }) => {
      packages.takeBack(packageId);
    },
  };

  const statusOf = (packageId: string): string =>
    (record.get(packageId) as Readonly<Record<string, unknown>>)[
      "status"
    ] as string;
  const needOpen = (packageId: string): PackageRow => {
    const row = packages.need(packageId);
    if (row.status !== "active")
      throw salonError("WRONG_STATUS", "Bu paket kapanmış.");
    return row;
  };
  const freezesOf = (packageId: string) =>
    entitlements.freezes.list({ owner: ownerOf(packageId) });

  /** The lines, what is left of each at the price it was sold for; nothing once it is closed. */
  const linesOf = (row: PackageRow) =>
    packages.linesOf(row.id).map((line) => {
      const left = row.status === "active" ? line.left : 0;
      return {
        ...line,
        left,
        unit: Math.round(line.amount / line.sessions),
        back: Math.round((line.amount * left) / line.sessions),
      };
    });
  /** The sessions left, as its refund gives them back. */
  const sessionsBack = (packageId: string) =>
    packages
      .linesOf(packageId)
      .filter(({ left }) => left > 0)
      .map(({ id: packageLine, left }) => ({ packageLine, sessions: left }));
  /** What of its price is owed, and was paid; null while its receipt is open, or without one. */
  const moneyOf = (packageId: string) => {
    const receiptId = packages.receiptOf(packageId);
    if (receiptId === null) return null;
    const receipt = receipts.need(receiptId);
    if (receipt.status === "open") return null;
    const refunds = receipts.refundsOf(receiptId);
    const payableOf = (each: ReceiptRow): number =>
      receipts.documentOf(each).totals.payable;
    const forgiven = refunds.reduce((sum, each) => sum + each.credit_amount, 0);
    const { open } = receipts.debtOf(receipt);
    return {
      open,
      paid:
        refunds.reduce(
          (sum, each) => sum - payableOf(each),
          payableOf(receipt)
        ) - open,
      /** What of the instalments' debt was paid before the rest was given back. */
      paidOfDebt: receipt.credit_amount - forgiven - open,
      credit: receipt.credit_amount,
    };
  };

  const standingOf = (row: PackageRow) => {
    if (row.status !== "active") {
      // Given back: what was paid of them stays paid, and nobody is asked for the rest.
      const money = moneyOf(row.id);
      const agreed =
        row.billingschedule_plan_id === null
          ? packages.agreed(row).map(({ amount, dueDate }) => ({
              amount: amount as number,
              dueOn: dueDate as string,
            }))
          : billingSchedule
              .getPlanStanding(row.billingschedule_plan_id as never, {
                asOf: clock.today(),
              })
              .lines.map(({ amount, effectiveDueDate }) => ({
                amount: amount as number,
                dueOn: effectiveDueDate as string,
              }));
      const planned = agreed.reduce((sum, line) => sum + line.amount, 0);
      let paid =
        money === null
          ? 0
          : money.paidOfDebt - Math.max(0, money.credit - planned);
      return agreed.map((line, index) => {
        const isPaid = paid >= line.amount;
        paid -= line.amount;
        return {
          seq: index + 1,
          ...line,
          open: 0,
          status: isPaid ? "paid" : "cancelled",
        };
      });
    }
    // Until its receipt is closed the instalments are only what was agreed.
    if (row.billingschedule_plan_id === null)
      return packages.agreed(row).map((line, index) => ({
        seq: index + 1,
        dueOn: line.dueDate,
        amount: line.amount,
        open: line.amount,
        status: "planned",
      }));
    const { lines } = billingSchedule.getPlanStanding(
      row.billingschedule_plan_id as never,
      { asOf: clock.today() }
    );
    return lines.map((line) => ({
      seq: line.seq,
      dueOn: line.effectiveDueDate,
      amount: line.amount,
      open: line.open,
      status: installmentStatus(line),
    }));
  };
  const installmentStatus = (line: {
    readonly open: number;
    readonly effectiveDueDate: string;
  }): string => {
    const today = clock.today();
    if (line.open === 0) return "paid";
    if (line.effectiveDueDate < today) return "late";
    return line.effectiveDueDate <= addDays(today, NEAR_DAYS)
      ? "near"
      : "planned";
  };

  const usesOf = (packageId: string) =>
    db
      .prepare(
        `SELECT u.id AS id, report_day(u.used_at) AS usedOn, q.name AS service, l.attribute_code AS attribute,
           p.appointment_id AS appointment, a.status AS status,
           r.receipt_id AS receipt,
           COALESCE(e.name, f.name) AS staff
         FROM salon_session_use u JOIN salon_package_line l ON l.id = u.package_line_id
         JOIN product_product q ON q.id = l.service_id
         LEFT JOIN salon_appointment_step p ON p.id = u.appointment_step_id
         LEFT JOIN salon_appointment a ON a.id = p.appointment_id
         LEFT JOIN employee_staff e ON e.id = p.staff_id
         LEFT JOIN salon_receipt_line r ON r.id = u.receipt_line_id
         LEFT JOIN employee_staff f ON f.id = r.performer_staff_id
         WHERE l.package_id = ? AND u.reversed_by IS NULL AND u.deleted_at IS NULL
         ORDER BY u.used_at DESC, u.id`
      )
      .all(packageId)
      .map((row) => ({
        ...(row as Record<string, unknown>),
        region: lists.labelOf(
          "attribute",
          (row as { attribute: string }).attribute
        ),
        statusLabel:
          APPOINTMENT_STATUSES.find(
            ({ value }) => value === (row as { status: string | null }).status
          )?.label ?? null,
      }));

  type OpenInstallment = {
    readonly id: string;
    readonly package: string;
    readonly packageName: string;
    readonly client: string;
    readonly clientName: string;
    readonly phone: string | null;
    readonly seq: number;
    readonly dueOn: string;
    readonly amount: number;
    readonly open: number;
  };
  hooks.today.push(() => {
    const today = clock.today();
    const { near, late, lateAmount } = db
      .prepare(
        `${openInstallmentsSql(" AND i.due_date <= ?")}
         SELECT COALESCE(SUM(dueOn >= ?), 0) AS near, COALESCE(SUM(dueOn < ?), 0) AS late,
           COALESCE(SUM(CASE WHEN dueOn < ? THEN open END), 0) AS lateAmount
         FROM instalment`
      )
      .get(addDays(today, NEAR_DAYS), today, today, today) as Record<
      "near" | "late" | "lateAmount",
      number
    >;
    return { installments: { near, late, lateAmount } };
  });

  return {
    ...bridge(PACKAGE, service),
    ...operationTable(operations, "packages", {
      "packages.sell": operation({
        input: z.object({
          client: id,
          template: id.nullable().default(null),
          name: z.string().trim().max(120).default(""),
          lines: z
            .array(
              z.object({
                service: id,
                attribute: id.nullable().default(null),
                sessions: z.number().int().min(1).max(MAX_SESSIONS),
              })
            )
            .max(40)
            .optional(),
          amount: z.number().int().min(1).max(100_000_000_000).optional(),
          cashPrice: z.number().int().min(1).optional(),
          expiresOn: day.nullable().optional(),
          seller: id.nullable().default(null),
          note: z.string().trim().max(1000).default(""),
          /** What the contract of a sale by instalments must say of the buyer, for their card. */
          buyer: z
            .object({
              address: z.string().optional(),
              tax_number: z.string().optional(),
            })
            .optional(),
          plan: z
            .object({
              downPayment: z.number().int().min(0),
              count: z.number().int().min(1).max(36),
              firstDue: day,
            })
            .nullable()
            .default(null),
        }),
        write: true,
        run: (input) => {
          const template =
            input.template === null
              ? null
              : world.record(PACKAGE_TEMPLATE.id).get(input.template);
          if (input.template !== null && template === null)
            throw salonError(
              "NOT_FOUND",
              "Hazır paket bulunamadı.",
              "template"
            );
          const amount =
            input.amount ?? (template?.["price"] as number | undefined);
          const name =
            input.name === ""
              ? ((template?.["name"] as string | undefined) ?? "")
              : input.name;
          if (name === "")
            throw salonError("INVALID", "Paketin adını yazın.", "name");
          if (amount === undefined)
            throw salonError("INVALID", "Paketin tutarını yazın.", "amount");
          const most = (template?.["max_installments"] ?? 36) as number;
          if (input.plan !== null && input.plan.count > most)
            throw salonError(
              "INVALID",
              `Bu paket en çok ${String(most)} taksitle satılır.`,
              "count"
            );
          if (input.buyer !== undefined) {
            const card = needClient(world, input.client);
            const { issues, ...save } = checkRecordInput(CLIENT, {
              id: input.client,
              version: card.version,
              ...input.buyer,
            });
            const [issue] = issues;
            if (issue !== undefined)
              throw salonError("INVALID", issue.message, issue.field);
            world.record(CLIENT.id).save(save, card);
          }
          const validity = (template?.["validity_days"] ?? null) as
            number | null;
          const packageId = packages.create({
            client: input.client,
            template: input.template,
            name,
            lines: (
              input.lines ??
              ((template?.["lines"] ?? []) as {
                service: string;
                attribute: string | null;
                sessions: number;
              }[])
            ).map(({ service: item, attribute, sessions }) => ({
              service: item,
              attribute: attribute === null ? "" : lists.codeOf(attribute),
              sessions,
            })),
            amount,
            cashPrice: input.cashPrice ?? amount,
            expiresOn:
              input.expiresOn === undefined
                ? validity === null
                  ? null
                  : addDays(clock.today(), validity)
                : input.expiresOn,
            seller: input.seller,
            note: input.note,
            plan: input.plan,
          });
          hooks.events.emit({ type: "salon.package.sold", packageId });
          return {
            id: packageId,
            receipt: packages.receiptOf(packageId),
          };
        },
      }),
      "packages.detail": operation({
        input: z.object({ package: id }),
        run: ({ package: packageId }) => {
          const row = packages.need(packageId);
          const receipt = packages.receiptOf(packageId);
          const money = moneyOf(packageId);
          return {
            package: record.get(packageId),
            lines: linesOf(row),
            uses: usesOf(packageId),
            installments: standingOf(row),
            cashPrice: row.cash_price,
            downPayment: row.down_payment,
            seller: row.seller_staff_id,
            sellerName:
              row.seller_staff_id === null
                ? null
                : services.staffName(row.seller_staff_id),
            receipt,
            /** What is still owed for it, a refunded one's used sessions too, and what was paid. */
            debt: money?.open ?? 0,
            paid: money?.paid ?? 0,
            /** Its sale is not paid yet: the money is taken on the receipt. */
            isUnpaid: receipt !== null && money === null,
            freezes: freezesOf(packageId)
              .filter(({ status }) => status !== "cancelled")
              .map((freeze) => ({
                id: freeze.id,
                from: freeze.startsOn,
                until: freeze.endedOn ?? freeze.endsOn,
                reason: freeze.reason,
              })),
          };
        },
      }),
      "packages.usable": operation({
        input: z.object({
          client: id,
          service: id.nullable().default(null),
          attribute: id.nullable().default(null),
        }),
        run: ({ client, service: item, attribute }) =>
          packages.usable(
            client,
            item,
            attribute === null ? "" : lists.codeOf(attribute)
          ),
      }),
      "packages.freeze": operation({
        input: z.object({ package: id, from: day, until: day, reason }),
        write: true,
        run: ({ package: packageId, from, until, reason: why }) => {
          needOpen(packageId);
          const status = statusOf(packageId);
          if (status !== "active" && status !== "ending")
            throw salonError(
              "WRONG_STATUS",
              status === "frozen"
                ? "Paket zaten dondurulmuş."
                : "Bitmiş ya da süresi dolmuş paket dondurulmaz."
            );
          if (from < clock.today())
            throw salonError(
              "INVALID",
              "Dondurma bugünden önce başlamaz.",
              "from"
            );
          if (until < from)
            throw salonError(
              "INVALID",
              "Bitiş, başlangıçtan önce olamaz.",
              "until"
            );
          entitlements.freezes.add({
            owner: ownerOf(packageId),
            startsOn: from,
            endsOn: until,
            reason: why,
          });
          packages.refresh(packageId);
          return record.get(packageId);
        },
      }),
      "packages.unfreeze": operation({
        input: z.object({ package: id }),
        write: true,
        run: ({ package: packageId }) => {
          needOpen(packageId);
          const freeze = freezesOf(packageId).find(
            ({ status }) => status === "active"
          );
          if (freeze === undefined)
            throw salonError("WRONG_STATUS", "Paket dondurulmuş değil.");
          const yesterday = addDays(clock.today(), -1);
          // A freeze that has not had a day yet never was.
          if (freeze.startsOn > yesterday)
            entitlements.freezes.cancel(freeze.id, { version: freeze.version });
          else
            entitlements.freezes.end(freeze.id, {
              endsOn: yesterday,
              version: freeze.version,
            });
          packages.refresh(packageId);
          return record.get(packageId);
        },
      }),
      "packages.extend": operation({
        input: z.object({ package: id, until: day, reason }),
        write: true,
        run: ({ package: packageId, until, reason: why }) => {
          needOpen(packageId);
          const lines = packages.linesOf(packageId);
          const ends = (
            record.get(packageId) as Readonly<Record<string, unknown>>
          )["expires_on"] as string | null;
          if (ends === null)
            throw salonError(
              "WRONG_STATUS",
              "Bu paketin son kullanma tarihi yok."
            );
          if (until <= ends)
            throw salonError(
              "INVALID",
              "Yeni tarih şimdikinden sonra olmalı.",
              "until"
            );
          for (const { entitlement } of lines)
            entitlements.packages.extend(entitlement as never, {
              days: daysBetween(ends, until),
              reason: why,
              on: clock.today(),
            });
          packages.refresh(packageId);
          return record.get(packageId);
        },
      }),
      "packages.cancel": operation({
        input: z.object({ package: id }),
        write: true,
        run: ({ package: packageId }) => {
          needOpen(packageId);
          if (
            packages
              .linesOf(packageId)
              .some((line) => line.left < line.sessions)
          )
            throw salonError(
              "WRONG_STATUS",
              "Seansı kullanılmış paketin satışı iptal edilmez; iade edin."
            );
          hooks.events.emit({ type: "salon.package.cancelled", packageId });
          packages.close(packageId, "cancelled");
        },
      }),
      "packages.refund.preview": operation({
        input: z.object({ package: id }),
        // The sessions given back, what of them the debt takes and the money to hand over.
        run: ({ package: packageId }) => {
          const receiptId = packages.receiptOf(packageId);
          if (receiptId === null)
            throw salonError(
              "WRONG_STATUS",
              "Bu paket programdan önce satılmış, fişi yok; satışını iptal edin."
            );
          const receipt = receipts.needClosed(receiptId);
          return receipts.refundTotals(
            receipt,
            receipts.packageLines(receipt, sessionsBack(packageId))
          );
        },
      }),
      "packages.refund": operation({
        input: z.object({ package: id, ...givingBack }),
        write: true,
        run: ({ package: packageId, ...back }) => {
          needOpen(packageId);
          const lines = sessionsBack(packageId);
          if (lines.length === 0)
            throw salonError(
              "WRONG_STATUS",
              "Paketin bütün seansları kullanılmış; iade edilecek seans yok."
            );
          services.answering(back.accept, () =>
            hooks.events.emit({
              type: "salon.package.refunded",
              packageId,
              lines,
              givingBack: givingBackOf(back),
              reason: back.reason,
            })
          );
          packages.close(packageId, "refunded");
          return record.get(packageId);
        },
      }),
      "packages.session.undo": operation({
        input: z.object({ use: id }),
        write: true,
        run: ({ use }) => {
          receipts.undoSession(use);
        },
      }),
      "packages.installments.due": operation({
        input: z.object({
          search: z.string().default(""),
          offset: z.number().int().min(0).default(0),
          limit: z.number().int().min(1).max(200).default(50),
        }),
        // The earliest first.
        run: ({ search, offset, limit }) => {
          const today = clock.today();
          const { sql, params } = searchClause("c.search", search);
          const rows = db
            .prepare(
              `${openInstallmentsSql(
                sql === ""
                  ? ""
                  : ` AND k.client_id IN (SELECT s.id FROM party_contact c
                      CROSS JOIN salon_client s ON s.contact_id = c.id WHERE ${sql})`
              )}, page AS (
                 SELECT *, (SELECT COUNT(*) FROM instalment) AS total FROM instalment
                 ORDER BY dueOn, seq, id LIMIT ? OFFSET ?
               )
               SELECT page.*, k.name AS packageName, k.client_id AS client,
                 c.name AS clientName, c.phone_e164 AS phone
               FROM page CROSS JOIN salon_package k ON k.id = page.package
               CROSS JOIN salon_client s ON s.id = k.client_id
               CROSS JOIN party_contact c ON c.id = s.contact_id
               ORDER BY page.dueOn, page.seq, page.id`
            )
            .all(...params, limit, offset) as (OpenInstallment & {
            readonly total: number;
          })[];
          return {
            total: rows[0]?.total ?? 0,
            rows: rows.map((row) => ({
              id: row.id,
              package: row.package,
              packageName: row.packageName,
              client: row.client,
              clientName: row.clientName,
              phone: row.phone,
              seq: row.seq,
              dueOn: row.dueOn,
              amount: row.amount,
              open: row.open,
              daysOverdue: Math.max(0, daysBetween(row.dueOn, today)),
              status: installmentStatus({
                open: row.open,
                effectiveDueDate: row.dueOn,
              }),
            })),
          };
        },
      }),
    }),
  };
};

export { packagesModule };
