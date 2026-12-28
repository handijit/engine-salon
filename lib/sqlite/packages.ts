import { addDays } from "@handijitcom/date";
import { newId, uniqueKey } from "@handijitcom/data";
import { createSequences, createStore } from "@handijitcom/data/sqlite";
import type { Store } from "@handijitcom/data/sqlite";
import { allocate, unitPrice } from "@handijitcom/decimal";
import type { Kurus, Qty4 } from "@handijitcom/decimal";
import type { PlanLine } from "@handijitcom/domain-billing-schedule";
import type { AccountId, DuePart } from "@handijitcom/domain-party";
import {
  ENDING_DAYS,
  ENDING_SESSIONS,
  salonError,
  SALON_RECORD_TYPES,
} from "@handijitcom/engine-salon";
import { needClient } from "./client-row";

import { SALON_TABLE } from "./schema";
import type { SalonWorld } from "./world";

/** `salon_package` as the engine reads it. */
type PackageRow = {
  readonly id: string;
  readonly version: number;
  readonly client_id: string;
  readonly package_no: string;
  readonly name: string;
  readonly sold_on: string;
  readonly seller_staff_id: string | null;
  readonly amount: number;
  readonly cash_price: number;
  readonly down_payment: number;
  readonly installment_count: number;
  readonly first_due_on: string | null;
  readonly status: "active" | "refunded" | "cancelled";
  readonly billingschedule_plan_id: string | null;
  readonly sale_receipt_id: string | null;
  readonly note: string;
};

/** A line of a package with what is left of it. */
type PackageLine = {
  readonly id: string;
  readonly service: string;
  readonly attribute: string;
  readonly name: string;
  readonly sessions: number;
  readonly left: number;
  readonly entitlement: string;
  readonly amount: number;
};

/** A line whose sessions a client may use now. */
type UsableLine = PackageLine & {
  readonly package: string;
  readonly packageName: string;
  readonly expiresOn: string | null;
};

/** What a session is used for: a step of an appointment, or a receipt's line alone. */
type UseSource = {
  readonly step: string | null;
  readonly receiptLine: string | null;
};

type NewPackage = {
  readonly client: string;
  readonly template: string | null;
  readonly name: string;
  readonly lines: readonly {
    readonly service: string;
    /** A region's code; empty for none. */
    readonly attribute: string;
    readonly sessions: number;
  }[];
  readonly amount: number;
  /** What it would cost paid at once; the rest of the amount is the instalments' charge. */
  readonly cashPrice: number;
  readonly expiresOn: string | null;
  readonly seller: string | null;
  readonly note: string;
  readonly plan: {
    readonly downPayment: number;
    readonly count: number;
    readonly firstDue: string;
  } | null;
};

/** The packages of one open file (`createPackages`). */
type Packages = {
  readonly table: Store;
  readonly uses: Store;
  readonly need: (id: string) => PackageRow;
  readonly linesOf: (packageId: string) => readonly PackageLine[];
  readonly create: (input: NewPackage) => string;
  readonly refresh: (packageId: string) => void;
  /** The lines a client may use for a service on a day, the one that ends first before. */
  readonly usable: (
    client: string,
    service: string | null,
    attribute: string,
    on?: string
  ) => readonly UsableLine[];
  /** Uses one session of a line; answers its row of `salon_session_use`. */
  readonly use: (line: string, source: UseSource) => string;
  /** Gives a session back; one of a package already given back stays used, its price was kept. */
  readonly giveBack: (useId: string) => void;
  /** The live use of a step or of a receipt's line. */
  readonly useOf: (
    column: "appointment_step_id" | "receipt_line_id",
    id: string
  ) => { readonly id: string; readonly package_line_id: string } | null;
  /** The instalments as agreed, the down payment apart. */
  readonly agreed: (row: PackageRow) => readonly PlanLine[];
  /** Lays the agreed instalments over what the receipt left unpaid. */
  readonly layOut: (packageId: string, unpaid: number) => void;
  /**
   * The days a package's debt of `amount` is due in: its instalments, and what is owed over them (a
   * down payment taken back) with the first. None without instalments, or for a debt less than them.
   */
  readonly partsOf: (
    packageId: string,
    amount: number
  ) => readonly [DuePart, ...DuePart[]] | null;
  /** The receipt a package was sold with; none for one sold before the program. */
  readonly receiptOf: (packageId: string) => string | null;
  /** Writes the receipt it is sold with. */
  readonly soldOn: (packageId: string, receiptId: string) => void;
  readonly close: (packageId: string, status: "refunded" | "cancelled") => void;
  /** Takes back a package an import added; one with a session used stays. */
  readonly takeBack: (packageId: string) => void;
};

/** An owner of domain-entitlement: a package freezes and ends by itself, not with its client. */
const ownerOf = (
  packageId: string
): { readonly type: string; readonly id: string } => ({
  type: SALON_RECORD_TYPES.package,
  id: packageId,
});

const SESSION = "session";

/** A package's status today as a column (`k` the package, `z` its state). */
const packageStatusSql = (today: string): string => `CASE
  WHEN k.status <> 'active' THEN k.status
  WHEN z.sessions_left = 0 THEN 'finished'
  WHEN z.frozen_from_on <= '${today}' AND z.frozen_until_on >= '${today}' THEN 'frozen'
  WHEN z.effective_expires_on < '${today}' THEN 'expired'
  WHEN z.sessions_left <= ${ENDING_SESSIONS} AND z.sessions_used > 0
    OR z.effective_expires_on <= '${addDays(today, ENDING_DAYS)}' THEN 'ending'
  ELSE 'active' END`;

/**
 * The packages (engine document section 5.2, packages). The sessions are domain-entitlement's, a
 * package of it a line and `salon.package` their owner; the instalments are
 * domain-billing-schedule's dates over the one debt the receipt leaves.
 */
const createPackages = (world: SalonWorld): Packages => {
  const { clock, data, hooks, lists, services } = world;
  const { db } = data;
  const { billingSchedule, entitlements } = services;
  const table = createStore(data, SALON_TABLE.package);
  const lineTable = createStore(data, SALON_TABLE.package_line);
  const uses = createStore(data, SALON_TABLE.session_use);
  const numbers = createSequences(data);

  const need = (id: string): PackageRow => {
    const row = table.get(id);
    if (row === undefined) throw salonError("NOT_FOUND", "Paket bulunamadı.");
    return row as unknown as PackageRow;
  };

  const LINES = `SELECT l.id AS id, l.package_id AS package, l.service_id AS service,
      l.attribute_code AS attribute, q.name AS serviceName, l.sessions AS sessions,
      l.sessions - (SELECT COUNT(*) FROM salon_session_use u WHERE u.package_line_id = l.id
        AND u.reversed_by IS NULL AND u.deleted_at IS NULL) AS left,
      l.entitlement_package_id AS entitlement, l.line_amount AS amount
    FROM salon_package_line l JOIN product_product q ON q.id = l.service_id`;
  type LineSql = Omit<PackageLine, "name"> & {
    readonly package: string;
    readonly serviceName: string;
  };
  const named = <T extends LineSql>({ serviceName, ...line }: T) => ({
    ...line,
    name:
      line.attribute === ""
        ? serviceName
        : `${serviceName} (${lists.labelOf("attribute", line.attribute) as string})`,
  });
  const linesOf = (packageId: string) =>
    (
      db
        .prepare(
          `${LINES} WHERE l.package_id = ? AND l.deleted_at IS NULL ORDER BY l.created_at, l.id`
        )
        .all(packageId) as LineSql[]
    ).map(named);

  const refresh = (packageId: string): void => {
    const rows = linesOf(packageId);
    const total = rows.reduce((sum, line) => sum + line.sessions, 0);
    const left = rows.reduce((sum, line) => sum + line.left, 0);
    // One closed is still listed, and the salon cancels none: asked for the cancelled too, it would
    // go through every package there is.
    const [first] = entitlements.packages.list({ owner: ownerOf(packageId) });
    const freeze = entitlements.freezes
      .list({ owner: ownerOf(packageId), statuses: ["active"] })
      .at(-1);
    db.prepare(
      `INSERT INTO salon_package_state (package_id, sessions_total, sessions_used, sessions_left,
         frozen_from_on, frozen_until_on, effective_expires_on, last_session_on)
       VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, (SELECT MAX(report_day(u.used_at))
         FROM salon_session_use u JOIN salon_package_line l ON l.id = u.package_line_id
         WHERE l.package_id = ?1 AND u.reversed_by IS NULL AND u.deleted_at IS NULL))
       ON CONFLICT (package_id) DO UPDATE SET sessions_total = excluded.sessions_total,
         sessions_used = excluded.sessions_used, sessions_left = excluded.sessions_left,
         frozen_from_on = excluded.frozen_from_on, frozen_until_on = excluded.frozen_until_on,
         effective_expires_on = excluded.effective_expires_on,
         last_session_on = excluded.last_session_on`
    ).run(
      packageId,
      total,
      total - left,
      left,
      freeze?.startsOn ?? null,
      freeze?.endsOn ?? null,
      first?.effectiveExpiresOn ?? null
    );
  };

  const create = (input: NewPackage): string => {
    needClient(world, input.client);
    const keys = new Set(
      input.lines.map(({ service, attribute }) => `${service}|${attribute}`)
    );
    if (input.lines.length === 0 || keys.size < input.lines.length)
      throw salonError(
        "INVALID",
        input.lines.length === 0
          ? "En az bir hizmet ekleyin."
          : "Bir hizmet aynı bölgeyle iki kez yazılmış; seansını artırın.",
        "lines"
      );
    if (input.cashPrice > input.amount)
      throw salonError(
        "INVALID",
        "Peşin fiyat paket tutarından büyük olamaz.",
        "cashPrice"
      );
    const today = clock.today();
    if (input.expiresOn !== null && input.expiresOn < today)
      throw salonError(
        "INVALID",
        "Son kullanma tarihi bugünden önce olamaz.",
        "expiresOn"
      );
    const id = newId();
    const number = numbers.next("salon.package", {
      prefix: "P",
      width: 6,
    }).text;
    // What a line is of the price follows what its services cost alone.
    const weights = input.lines.map(({ service, attribute, sessions }) => {
      const row = db
        .prepare(
          `SELECT COALESCE((SELECT price FROM salon_service_price WHERE service_id = ?1
              AND attribute_code = ?2 AND deleted_at IS NULL),
            (SELECT sale_price FROM product_variant WHERE product_id = ?1 AND deleted_at IS NULL),
            0) AS price`
        )
        .get(service, attribute) as { price: number };
      return Math.round((row.price * sessions) / 100);
    });
    const shares = allocate(
      input.amount,
      weights.some((weight) => weight > 0)
        ? weights
        : input.lines.map(({ sessions }) => sessions),
      "largestShare"
    );
    const { plan } = input;
    if (plan !== null && plan.downPayment >= input.amount)
      throw salonError(
        "INVALID",
        "Peşinat paket tutarından küçük olmalı.",
        "downPayment"
      );
    if (plan !== null && plan.firstDue <= today)
      throw salonError(
        "INVALID",
        "İlk taksit günü bugünden sonra olmalı.",
        "firstDue"
      );
    table.insert({
      id,
      client_id: input.client,
      template_id: input.template,
      package_no: number,
      package_no_key: uniqueKey(number),
      name: input.name,
      sold_on: today,
      seller_staff_id: input.seller,
      amount: input.amount,
      cash_price: input.cashPrice,
      expires_on: input.expiresOn,
      status: "active",
      down_payment: plan?.downPayment ?? 0,
      installment_count: plan?.count ?? 0,
      first_due_on: plan?.firstDue ?? null,
      note: input.note,
    });
    input.lines.forEach(({ service, attribute, sessions }, index) => {
      const lineId = newId();
      const granted = entitlements.packages.grant({
        ownerType: SALON_RECORD_TYPES.package,
        ownerId: id,
        kind: SESSION,
        unit: SESSION,
        amount: sessions,
        startsOn: today,
        expiresOn: input.expiresOn,
        sourceType: SALON_RECORD_TYPES.packageLine,
        sourceId: lineId,
      });
      lineTable.insert({
        id: lineId,
        package_id: id,
        service_id: service,
        attribute_code: attribute,
        sessions,
        entitlement_package_id: granted.id,
        line_amount: shares[index],
      });
    });
    refresh(id);
    return id;
  };

  const usable: Packages["usable"] = (
    client,
    service,
    attribute,
    on = clock.today()
  ) =>
    (
      db
        .prepare(
          `SELECT x.*, k.name AS packageName, z.effective_expires_on AS expiresOn
           FROM (${LINES} WHERE l.deleted_at IS NULL) x
           JOIN salon_package k ON k.id = x.package
           JOIN salon_package_state z ON z.package_id = k.id
           WHERE k.client_id = ?1 AND k.status = 'active' AND k.deleted_at IS NULL AND x.left > 0
             AND (?2 IS NULL OR x.service = ?2 AND x.attribute IN ('', ?3))
             AND (z.effective_expires_on IS NULL OR z.effective_expires_on >= ?4)
             AND (z.frozen_from_on IS NULL OR z.frozen_from_on > ?4 OR z.frozen_until_on < ?4)
           ORDER BY z.effective_expires_on IS NULL, z.effective_expires_on, k.sold_on, k.id, x.id`
        )
        .all(client, service, attribute, on) as (LineSql & {
        packageName: string;
        expiresOn: string | null;
      })[]
    ).map(named);

  const useOf: Packages["useOf"] = (column, id) =>
    (uses.list({
      where: `${column} = ? AND reversed_by IS NULL`,
      params: [id],
    })[0] as { id: string; package_line_id: string } | undefined) ?? null;

  const use: Packages["use"] = (lineId, { step, receiptLine }) => {
    const line = lineTable.require(lineId);
    const packageId = line["package_id"] as string;
    const useId = newId();
    const { movements } = entitlements.ledger.consume({
      owner: ownerOf(packageId),
      amount: 1,
      sourceType: SALON_RECORD_TYPES.package,
      sourceId: useId,
      packageId: line["entitlement_package_id"] as never,
      on: clock.today(),
    }) as unknown as { movements: readonly { id: string }[] };
    uses.insert({
      id: useId,
      appointment_step_id: step,
      receipt_line_id: receiptLine,
      package_line_id: lineId,
      entitlement_movement_id: (movements[0] as { id: string }).id,
      used_at: clock.now(),
    });
    refresh(packageId);
    return useId;
  };

  const giveBack: Packages["giveBack"] = (useId) => {
    const row = uses.require(useId);
    const packageId = lineTable.require(row["package_line_id"] as string)[
      "package_id"
    ] as string;
    if (need(packageId).status !== "active") return;
    const [back] = entitlements.ledger.reverse(
      row["entitlement_movement_id"] as never
    );
    uses.link(useId, "reversed_by", (back as { id: string }).id);
    refresh(packageId);
  };

  const planOf = (row: PackageRow, total: number) => ({
    accountId: needClient(world, row.client_id)["account_id"] as AccountId,
    sourceType: SALON_RECORD_TYPES.package,
    sourceId: row.id,
    name: row.name,
    date: clock.today(),
    total: total as Kurus,
    count: row.installment_count,
    firstDue: row.first_due_on as string,
    accrue: "none" as const,
  });
  const agreed: Packages["agreed"] = (row) =>
    row.installment_count === 0
      ? []
      : billingSchedule.previewPlan(planOf(row, row.amount - row.down_payment));
  const layOut: Packages["layOut"] = (packageId, unpaid) => {
    const row = need(packageId);
    if (row.installment_count === 0 || unpaid === 0) return;
    const { id } = billingSchedule.createPlan(planOf(row, unpaid));
    table.update(packageId, row.version, { billingschedule_plan_id: id });
  };

  const partsOf: Packages["partsOf"] = (packageId, amount) => {
    const plan = need(packageId).billingschedule_plan_id;
    if (plan === null) return null;
    const { lines, total } = billingSchedule.getPlanStanding(plan as never, {
      asOf: clock.today(),
    });
    if (amount < total) return null;
    const [first, ...others] = lines.map((line) => ({
      dueOn: line.effectiveDueDate,
      amount: line.amount,
    })) as [DuePart, ...DuePart[]];
    return [
      { ...first, amount: (first.amount + amount - total) as Kurus },
      ...others,
    ];
  };

  const receiptOf: Packages["receiptOf"] = (packageId) =>
    (
      db
        .prepare(
          `SELECT r.id AS id FROM salon_package p JOIN salon_receipt r ON r.id = p.sale_receipt_id
           WHERE p.id = ? AND r.deleted_at IS NULL`
        )
        .get(packageId) as { id: string } | undefined
    )?.id ?? null;
  const soldOn: Packages["soldOn"] = (packageId, receiptId) => {
    table.update(packageId, need(packageId).version, {
      sale_receipt_id: receiptId,
    });
  };

  const close: Packages["close"] = (packageId, status) => {
    for (const { entitlement } of linesOf(packageId))
      entitlements.packages.close(entitlement as never, {
        reason: status,
        on: clock.today(),
      });
    table.update(packageId, need(packageId).version, { status });
    refresh(packageId);
  };

  const takeBack: Packages["takeBack"] = (packageId) => {
    const lines = linesOf(packageId);
    if (lines.some(({ sessions, left }) => left < sessions))
      throw salonError("WRONG_STATUS", "Paketten seans kullanılmış.");
    close(packageId, "cancelled");
    for (const { id } of lines)
      lineTable.remove(id, lineTable.require(id)["version"] as number);
    table.remove(packageId, need(packageId).version);
  };

  // --- An appointment done uses its sessions; one that is not done after all gives them back ----
  const stepsOf = (appointmentId: string) =>
    db
      .prepare(
        `SELECT MIN(p.seq) AS seq, p.id AS step, p.service_id AS service,
           p.attribute_code AS attribute, a.client_id AS client
         FROM salon_appointment_step p JOIN salon_appointment a ON a.id = p.appointment_id
         WHERE a.id = ? AND a.client_id IS NOT NULL AND p.deleted_at IS NULL
         GROUP BY p.service_id, p.attribute_code ORDER BY seq`
      )
      .all(appointmentId) as {
      step: string;
      service: string;
      attribute: string;
      client: string;
    }[];
  hooks.events.on("salon.appointment.completed", ({ appointmentId }) => {
    for (const { step, service, attribute, client } of stepsOf(appointmentId)) {
      const [line] = usable(client, service, attribute);
      if (line !== undefined) use(line.id, { step, receiptLine: null });
    }
  });
  hooks.events.on("salon.appointment.reopened", ({ appointmentId }) => {
    for (const { step } of stepsOf(appointmentId)) {
      const used = useOf("appointment_step_id", step);
      if (used !== null) giveBack(used.id);
    }
  });
  hooks.badges.push((appointmentId) =>
    stepsOf(appointmentId).flatMap(({ service, attribute, client }) => {
      const [line] = usable(client, service, attribute);
      return line === undefined
        ? []
        : [
            {
              kind: "sessions",
              text: `Kalan ${String(line.left)} seans`,
              tone: "info" as const,
            },
          ];
    })
  );
  hooks.clientSummary.push((client) => {
    const packages: {
      id: string;
      name: string;
      left: number;
      expiresOn: string | null;
    }[] = [];
    for (const line of usable(client, null, "")) {
      const last = packages.at(-1);
      if (last?.id === line.package) last.left += line.left;
      else
        packages.push({
          id: line.package,
          name: line.packageName,
          left: line.left,
          expiresOn: line.expiresOn,
        });
    }
    return { packages };
  });

  return {
    agreed,
    close,
    layOut,
    create,
    giveBack,
    linesOf,
    need,
    partsOf,
    receiptOf,
    soldOn,
    refresh,
    table,
    takeBack,
    usable,
    use,
    useOf,
    uses,
  };
};

/** A session's price, for a receipt's line of `sessions` of them. */
const sessionPrice = (amount: number, sessions: number): number =>
  unitPrice(amount as Kurus, (sessions * 10_000) as Qty4);

export type { NewPackage, PackageLine, PackageRow, Packages, UsableLine };
export { createPackages, ownerOf, packageStatusSql, SESSION, sessionPrice };
