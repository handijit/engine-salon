import { normalizeValue } from "@handijitcom/engine-kit";
import { instantToZonedTime } from "@handijitcom/date";
import { createStore } from "@handijitcom/data/sqlite";
import type { Store } from "@handijitcom/data/sqlite";
import { addMinutes } from "@handijitcom/domain-scheduling";
import type { AccountId } from "@handijitcom/domain-party";
import {
  OPEN_STATUSES,
  salonError,
  SERVICE_SET,
} from "@handijitcom/engine-salon";
import type {
  AppointmentStatus,
  AppointmentTransition,
} from "@handijitcom/engine-salon";
import { formatDateTr } from "@handijitcom/tr";
import { needClient } from "./client-row";

import { createPlanner } from "./planner";
import type { LaidStep, PlanItem, Planner } from "./planner";
import { SALON_TABLE } from "./schema";
import { refreshStats } from "./stats";
import { replaceChildren } from "@handijitcom/engine-kit/sqlite";
import type { SalonWorld } from "./world";

/** `salon_appointment` as the engine reads it. */
type AppointmentRow = {
  readonly id: string;
  readonly version: number;
  readonly scheduling_appointment_id: string;
  readonly client_id: string | null;
  readonly walk_in_name: string;
  readonly walk_in_phone: string;
  readonly status: AppointmentStatus;
  readonly group_id: string | null;
  readonly confirmed_at: string | null;
  readonly override_reason: string;
};

type StepRow = {
  readonly id: string;
  readonly version: number;
  readonly appointment_id: string;
  readonly seq: number;
  readonly service_id: string;
  readonly service_step_id: string | null;
  readonly attribute_code: string;
  readonly staff_id: string | null;
  readonly starts_local: string;
  readonly ends_local: string;
  readonly status: "planned" | "started" | "done";
  readonly actual_start_at: string | null;
  readonly timer_due_at: string | null;
};

/** A phone as it is kept; one that is no phone is refused on its field. */
const phoneOf = (text: string): string => {
  const read = normalizeValue({ kind: "phone", label: "Telefon" }, text.trim());
  if (!read.ok)
    throw salonError(
      "INVALID",
      "Telefonu 05xx xxx xx xx biçiminde yazın ya da boş bırakın.",
      "walkInPhone"
    );
  return (read.value as string | null) ?? "";
};

/** What an appointment is booked or changed with. */
type Booking = {
  /** The appointment that changes; null for a new one. */
  readonly appointment?: string | null;
  readonly client: string | null;
  readonly walkInName: string;
  /** Beside the name of somebody who is not on the books; left out, it stays. */
  readonly walkInPhone?: string | undefined;
  readonly startsAt: string;
  readonly items: readonly PlanItem[];
  /** The service set the items are of: its transition and its price. */
  readonly set?: string | null;
  readonly sourceChannel?: string;
  readonly note?: string;
  readonly group?: string | null;
  readonly status?: "planned" | "arrived";
  readonly override: string | null;
};

type Move = {
  readonly appointment: string;
  readonly startsAt: string;
  readonly replace: { readonly from: string; readonly to: string } | null;
  readonly override: string | null;
};

type TransitionInput = {
  readonly method?: "phone" | "message" | "in_person" | undefined;
  /** A reason's code of its list (`cancel_reason`, `postpone_reason`). */
  readonly reason?: string | undefined;
  readonly returnOn?: string | null | undefined;
  readonly note?: string | undefined;
  /** What becomes of the money taken for a visit given up. */
  readonly deposit?: "returned" | "kept" | "forfeited" | undefined;
  readonly override?: string | null | undefined;
};

type Appointments = {
  readonly planner: Planner;
  readonly table: Store;
  readonly need: (id: string) => AppointmentRow;
  readonly stepsOf: (id: string) => readonly StepRow[];
  readonly itemsOf: (id: string) => readonly PlanItem[];
  readonly itemsOfSet: (
    set: string,
    staff: string | null
  ) => { readonly items: readonly PlanItem[]; readonly transition: number };
  /** The service set an appointment was booked as, with its own price; null for none. */
  readonly setOf: (id: string) => { readonly price: number | null } | null;
  readonly book: (booking: Booking) => string;
  readonly move: (move: Move) => void;
  readonly transition: (
    id: string,
    transition: AppointmentTransition,
    input?: TransitionInput
  ) => AppointmentStatus;
  readonly startStep: (stepId: string, override: string | null) => void;
  readonly finishStep: (stepId: string) => void;
  /** Whether a deposit should be asked of a client: their card says so, or they did not come before. */
  readonly needsDeposit: (client: string) => boolean;
  /** The company's clock now (`YYYY-MM-DDTHH:MM`), up to the next five minutes. */
  readonly nextMark: () => string;
};

const OPEN: ReadonlySet<string> = new Set(OPEN_STATUSES);
const GRID_MINUTES = 5;
const ADULT_AGE = 18;

/** The statuses each transition may start from. */
const FROM: Readonly<Record<string, readonly AppointmentStatus[]>> = {
  confirm: ["planned"],
  arrive: ["planned", "confirmed"],
  start: ["planned", "confirmed", "arrived"],
  complete: ["arrived", "in_service"],
  no_show: ["planned", "confirmed"],
  cancel: OPEN_STATUSES,
  postpone: OPEN_STATUSES,
  undo: [
    "confirmed",
    "arrived",
    "in_service",
    "completed",
    "no_show",
    "cancelled",
    "postponed",
  ],
};

const servicesOf = (items: readonly PlanItem[]): string =>
  JSON.stringify(items.map(({ service, attribute }) => [service, attribute]));

/** "2 hafta" or "10 gün". */
const span = (days: number): string =>
  days % 7 === 0 ? `${String(days / 7)} hafta` : `${String(days)} gün`;

/** The appointments of one open file (engine document section 5.2, calendar). */
const createAppointments = (world: SalonWorld): Appointments => {
  const { clock, data, hooks, services, settings, steps } = world;
  const { db } = data;
  const { scheduling } = services;
  const planner = createPlanner(world);
  const table = createStore(data, SALON_TABLE.appointment);
  const stepTable = createStore(data, SALON_TABLE.appointment_step);
  const groups = createStore(data, SALON_TABLE.booking_group);
  const postponements = createStore(data, SALON_TABLE.postponement);
  const noShows = createStore(data, SALON_TABLE.no_show);

  const need = (id: string): AppointmentRow => {
    const row = table.get(id);
    if (row === undefined)
      throw salonError("NOT_FOUND", "Randevu bulunamadı; silinmiş olabilir.");
    return row as unknown as AppointmentRow;
  };
  const stepsOf = (id: string): StepRow[] =>
    stepTable.list({
      where: "appointment_id = ?",
      params: [id],
      orderBy: "seq",
    }) as unknown as StepRow[];
  const patch = (
    { id }: Pick<AppointmentRow, "id">,
    values: Readonly<Record<string, unknown>>
  ): void => {
    table.update(id, need(id).version, values);
  };
  const patchStep = (
    { id }: Pick<StepRow, "id">,
    values: Readonly<Record<string, unknown>>
  ): void => {
    stepTable.update(id, stepTable.require(id)["version"] as number, values);
  };

  const clientOf = (id: string) => needClient(world, id);

  const nextMark = (): string => {
    const { date, time } = instantToZonedTime(new Date(clock.now()));
    const now = `${date}T${time.slice(0, 5)}`;
    const over = Number(now.slice(14)) % GRID_MINUTES;
    return over === 0 ? now : addMinutes(now, GRID_MINUTES - over);
  };

  const itemsOfSet: Appointments["itemsOfSet"] = (set, staff) => {
    const row = world.record(SERVICE_SET.id).get(set);
    if (row === null)
      throw salonError("NOT_FOUND", "Hizmet seti bulunamadı.", "set");
    return {
      transition: row["transition_min"] as number,
      items: (
        row["steps"] as readonly {
          service: string;
          minutes: number | null;
          kind: string | null;
        }[]
      ).map(({ service, minutes, kind }) => ({
        service,
        attribute: "",
        staff,
        minutes,
        place: kind,
      })),
    };
  };

  /** What no reason passes: a client who gets no appointment, a service not given to minors. */
  const refuse = (
    client: string | null,
    items: readonly { readonly service: string }[],
    day: string
  ): void => {
    if (client === null) return;
    const card = clientOf(client);
    if (card["client_status"] === "blocked")
      throw salonError(
        "BLOCKED",
        `${card["name"] as string} için “Randevu verilmez” işaretli.`,
        "client"
      );
    const born = card["birth_date"] as string | null;
    if (born === null) return;
    const grownOn = `${String(Number(born.slice(0, 4)) + ADULT_AGE)}${born.slice(4)}`;
    if (day >= grownOn) return;
    const barred = items.find(
      ({ service }) =>
        (
          db
            .prepare(
              "SELECT adults_only AS yes FROM salon_service WHERE id = ?"
            )
            .get(service) as { yes: number }
        ).yes === 1
    );
    if (barred !== undefined)
      throw salonError(
        "BLOCKED",
        `“${nameOfService(barred.service)}” 18 yaşından küçüklere yapılmaz.`,
        "items"
      );
  };
  const nameOfService = (service: string): string =>
    (
      db
        .prepare("SELECT name FROM product_product WHERE id = ?")
        .get(service) as {
        name: string;
      }
    ).name;

  /** The sessions that come before their rule's day. */
  const early = (
    client: string | null,
    laid: readonly LaidStep[],
    day: string,
    appointment: string | null
  ): string[] =>
    client === null
      ? []
      : [
          ...new Map(
            laid.map(({ service, attribute }) => [
              `${service}|${attribute}`,
              { service, attribute },
            ])
          ).values(),
        ].flatMap(({ service, attribute }) => {
          const { dueOn } = steps.dueOf({
            client,
            service,
            attribute,
            before: day,
            except: appointment,
          });
          if (dueOn === null || dueOn <= day) return [];
          const days = Math.round(
            (Date.parse(dueOn) - Date.parse(day)) / 86_400_000
          );
          return [
            `“${nameOfService(service)}” ${span(days)} erken; beklenen gün ${formatDateTr(new Date(`${dueOn}T12:00:00Z`))}.`,
          ];
        });

  /** Places the steps, writes them and holds what they take. */
  const lay = (
    row: AppointmentRow,
    laid: readonly LaidStep[],
    startsAt: string,
    override: string | null
  ): void => {
    const placed = planner.place({
      steps: laid,
      client: row.client_id,
      appointment: row.id,
      startsAt,
      group: row.group_id,
    });
    const ids = replaceChildren(
      data,
      SALON_TABLE.appointment_step,
      { appointment_id: row.id },
      ["seq"],
      placed.steps.map((step, index) => ({
        seq: index + 1,
        service_id: step.service,
        service_step_id: step.step,
        attribute_code: step.attribute,
        staff_id: step.staff,
        starts_local: step.startsAt,
        ends_local: step.endsAt,
        status: "planned",
      }))
    );
    const warnings = [
      ...placed.warnings,
      ...early(row.client_id, laid, startsAt.slice(0, 10), row.id),
      ...planner.hold(
        row.id,
        row.client_id,
        placed.steps.map((step, index) => ({
          ...step,
          id: ids[index] as string,
        })),
        override
      ),
    ];
    if (warnings.length === 0) return;
    // Refused whole: the transaction takes back what was written to find out.
    if (override === null)
      throw salonError("CONFLICT", warnings.join(" "), undefined, { warnings });
    patch(row, { override_reason: override });
    data.journal.event({
      type: "salon.appointment.override",
      table: SALON_TABLE.appointment.name,
      rowId: row.id,
      data: { warnings },
      reason: override,
    });
  };

  const endOf = (startsAt: string, laid: readonly LaidStep[]): string =>
    addMinutes(
      startsAt,
      laid.reduce((sum, { gap, minutes }) => sum + gap + minutes, 0)
    );
  /** Tells domain-scheduling the visit's whole stretch, whose steps hold the resources. */
  const schedule = (
    id: string | null,
    {
      client,
      name,
      startsAt,
      endsAt,
    }: {
      readonly client: string | null;
      readonly name: string;
      readonly startsAt: string;
      readonly endsAt: string;
    }
  ): string => {
    const card = client === null ? null : clientOf(client);
    return scheduling.appointments.save({
      ...(id === null
        ? {}
        : { id, version: scheduling.appointments.get(id).version }),
      startsAt,
      endsAt,
      resources: [],
      heldByPlan: true,
      title: card === null ? name : (card["name"] as string),
      accountId: card === null ? null : (card["account_id"] as AccountId),
    }).id;
  };

  const needOpen = (id: string): AppointmentRow => {
    const row = need(id);
    if (!OPEN.has(row.status))
      throw salonError(
        "WRONG_STATUS",
        "Başlamış ya da kapanmış randevunun günü ve hizmeti değişmez."
      );
    return row;
  };

  const book: Appointments["book"] = ({
    appointment = null,
    client,
    walkInName,
    walkInPhone,
    startsAt,
    items,
    set = null,
    sourceChannel,
    note,
    group = null,
    status = "planned",
    override,
  }) => {
    const name = walkInName.trim();
    if (client === null && name === "")
      throw salonError(
        "INVALID",
        "Kayıtlı birini seçin ya da adını yazın.",
        "client"
      );
    if (items.length === 0)
      throw salonError("INVALID", "En az bir hizmet seçin.", "items");
    const previous = appointment === null ? null : needOpen(appointment);
    refuse(client, items, startsAt.slice(0, 10));
    const laid = planner.layout(
      items,
      set === null ? 0 : itemsOfSet(set, null).transition
    );
    const visit = {
      client,
      name,
      startsAt,
      endsAt: endOf(startsAt, laid),
    };
    // A visit that keeps its services stays the set's or the event's it was booked with.
    const isSameWork =
      previous !== null &&
      servicesOf(itemsOf(previous.id)) === servicesOf(items);
    const groupId =
      group ??
      (set === null
        ? isSameWork
          ? previous.group_id
          : null
        : (groups.insert({
            kind: "service_set",
            set_id: set,
            title: world.record(SERVICE_SET.id).get(set)?.["name"],
            move_policy: "together",
          })["id"] as string));
    const values = {
      client_id: client,
      walk_in_name: client === null ? name : "",
      ...(client !== null
        ? { walk_in_phone: "" }
        : walkInPhone === undefined
          ? {}
          : { walk_in_phone: phoneOf(walkInPhone) }),
      group_id: groupId,
      ...(sourceChannel === undefined
        ? {}
        : { source_channel_code: sourceChannel }),
      ...(note === undefined ? {} : { note }),
    };
    const id =
      previous === null
        ? (table.insert({
            ...values,
            scheduling_appointment_id: schedule(null, visit),
            status,
          })["id"] as string)
        : previous.id;
    if (previous !== null) {
      schedule(previous.scheduling_appointment_id, visit);
      patch(previous, values);
    }
    lay(need(id), laid, startsAt, override);
    return id;
  };

  const move: Appointments["move"] = ({
    appointment,
    startsAt,
    replace,
    override,
  }) => {
    const row = needOpen(appointment);
    const laid = planner.layoutOf(row.id, replace);
    refuse(row.client_id, laid, startsAt.slice(0, 10));
    schedule(row.scheduling_appointment_id, {
      client: row.client_id,
      name: row.walk_in_name,
      startsAt,
      endsAt: endOf(startsAt, laid),
    });
    lay(row, laid, startsAt, override);
  };

  // --- The flow --------------------------------------------------------------------------------
  const setSchedule = (
    row: AppointmentRow,
    status: "booked" | "arrived" | "done" | "no_show"
  ): void => {
    const { version, status: before } = scheduling.appointments.get(
      row.scheduling_appointment_id
    );
    if (before !== status)
      scheduling.appointments.setStatus(
        row.scheduling_appointment_id,
        version,
        status
      );
  };
  /** Refuses to begin while something is missing, unless a reason is given. */
  const guard = (
    row: AppointmentRow,
    override: string | null,
    guards: SalonWorld["hooks"]["startGuards"] = hooks.startGuards
  ): void => {
    const missing = guards.flatMap((source) => source(row.id));
    if (missing.length === 0) return;
    if (override === null)
      throw salonError(
        "BLOCKED",
        missing.map(({ text }) => text).join(" "),
        undefined,
        { missing: missing.map((each) => ({ ...each })) }
      );
    patch(row, { override_reason: override });
    data.journal.event({
      type: "salon.appointment.override",
      table: SALON_TABLE.appointment.name,
      rowId: row.id,
      data: { warnings: missing.map(({ text }) => text) },
      reason: override,
    });
  };
  const kindOf = (step: StepRow): string =>
    (
      db
        .prepare("SELECT kind FROM salon_service_step WHERE id = ?")
        .get(step.service_step_id) as { kind: string }
    ).kind;
  const minutesOf = (step: StepRow): number =>
    (Date.parse(`${step.ends_local}Z`) - Date.parse(`${step.starts_local}Z`)) /
    60_000;

  const finish = (step: StepRow): void => {
    patchStep(step, { status: "done", actual_end_at: clock.now() });
  };
  const begin = (step: StepRow): void => {
    const now = clock.now();
    patchStep(step, {
      status: "started",
      actual_start_at: now,
      // A colour develops: the salon is told when its time is up.
      ...(kindOf(step) === "wait"
        ? {
            timer_due_at: new Date(
              Date.parse(now) + minutesOf(step) * 60_000
            ).toISOString(),
          }
        : {}),
    });
  };
  const needStep = (id: string): StepRow => {
    const row = stepTable.get(id);
    if (row === undefined) throw salonError("NOT_FOUND", "Adım bulunamadı.");
    return row as unknown as StepRow;
  };

  const startStep: Appointments["startStep"] = (stepId, override) => {
    const step = needStep(stepId);
    const row = need(step.appointment_id);
    if (!OPEN.has(row.status) && row.status !== "in_service")
      throw salonError("WRONG_STATUS", "Bu randevu kapanmış.");
    if (step.status !== "planned")
      throw salonError("WRONG_STATUS", "Bu adım zaten başlamış.");
    if (row.status !== "in_service") {
      guard(row, override);
      patch(row, { status: "in_service" });
      setSchedule(row, "arrived");
    }
    // One thing is done at a time: what came before is over.
    for (const before of stepsOf(row.id))
      if (before.status === "started") finish(before);
    begin(step);
  };
  const finishStep: Appointments["finishStep"] = (stepId) => {
    const step = needStep(stepId);
    if (step.status !== "started")
      throw salonError("WRONG_STATUS", "Bu adım başlamamış ya da bitmiş.");
    finish(step);
    const next = stepsOf(step.appointment_id).find(
      (each) => each.seq > step.seq && each.status === "planned"
    );
    // Waiting begins by itself when the work before it ends.
    if (next !== undefined && kindOf(next) === "wait") begin(next);
  };

  const free = (row: AppointmentRow): void => {
    planner.release(row.id);
    hooks.events.emit({
      type: "salon.appointment.freed",
      appointmentId: row.id,
    });
  };
  const refresh = (row: AppointmentRow): void => {
    if (row.client_id !== null) refreshStats(world, row.client_id);
  };

  /** The services of an appointment as they were booked: who does each and its whole time. */
  const itemsOf = (id: string): readonly PlanItem[] => {
    const items: PlanItem[] = [];
    for (const step of stepsOf(id)) {
      const last = items.at(-1);
      if (
        last?.service === step.service_id &&
        last.attribute === step.attribute_code &&
        step.seq > 1
      )
        items[items.length - 1] = {
          ...last,
          staff: last.staff ?? step.staff_id,
          minutes: (last.minutes as number) + minutesOf(step),
        };
      else
        items.push({
          service: step.service_id,
          attribute: step.attribute_code,
          staff: step.staff_id,
          minutes: minutesOf(step),
          place: null,
        });
    }
    return items;
  };
  /** Books the steps again at their time; what came in between is a conflict. */
  const holdAgain = (row: AppointmentRow, override: string | null): void => {
    const [first] = stepsOf(row.id);
    lay(
      row,
      planner.layout(itemsOf(row.id)),
      (first as StepRow).starts_local,
      override
    );
  };

  const undo = (
    row: AppointmentRow,
    override: string | null
  ): AppointmentStatus => {
    const rows = stepsOf(row.id);
    switch (row.status) {
      case "confirmed":
        patch(row, {
          status: "planned",
          confirmed_at: null,
          confirm_method: null,
        });
        return "planned";
      case "arrived": {
        const status = row.confirmed_at === null ? "planned" : "confirmed";
        patch(row, { status });
        setSchedule(row, "booked");
        return status;
      }
      case "in_service":
        for (const step of rows)
          patchStep(step, {
            status: "planned",
            actual_start_at: null,
            actual_end_at: null,
            timer_due_at: null,
          });
        patch(row, { status: "arrived" });
        return "arrived";
      case "completed": {
        const receipt = db
          .prepare(
            "SELECT 1 FROM salon_receipt WHERE appointment_id = ? AND deleted_at IS NULL"
          )
          .get(row.id);
        if (receipt !== undefined)
          throw salonError(
            "WRONG_STATUS",
            "Randevunun fişi açılmış; önce fişi silin."
          );
        // Completed without being started: back to where it was.
        const wasStarted = rows.some((step) => step.actual_start_at !== null);
        if (!wasStarted)
          for (const step of rows)
            patchStep(step, { status: "planned", actual_end_at: null });
        const status = wasStarted ? "in_service" : "arrived";
        patch(row, { status });
        setSchedule(row, "arrived");
        hooks.events.emit({
          type: "salon.appointment.reopened",
          appointmentId: row.id,
        });
        refresh(row);
        return status;
      }
      case "no_show":
        for (const each of noShows.list({
          where: "appointment_id = ? AND reversed_by IS NULL",
          params: [row.id],
        }))
          noShows.link(each["id"] as string, "reversed_by", row.id);
        setSchedule(row, "booked");
        break;
      default:
        // A cancelled booking of the plan stays cancelled: the visit takes a new one.
        patch(row, {
          scheduling_appointment_id: schedule(null, {
            client: row.client_id,
            name: row.walk_in_name,
            startsAt: (rows[0] as StepRow).starts_local,
            endsAt: (rows.at(-1) as StepRow).ends_local,
          }),
          cancel_reason_code: "",
          cancelled_at: null,
          postpone_reason_code: "",
          return_on: null,
        });
        for (const each of postponements.list({
          where: "appointment_id = ? AND status = 'open'",
          params: [row.id],
        }))
          postponements.remove(each["id"] as string, each["version"] as number);
    }
    patch(row, { status: "planned" });
    holdAgain(row, override);
    refresh(row);
    return "planned";
  };

  const transition: Appointments["transition"] = (id, wanted, input = {}) => {
    const row = need(id);
    if (!(FROM[wanted] as readonly string[]).includes(row.status))
      throw salonError(
        "WRONG_STATUS",
        "Randevu bu adım için uygun durumda değil."
      );
    const override = input.override ?? null;
    const now = clock.now();
    switch (wanted) {
      case "confirm":
        patch(row, {
          status: "confirmed",
          confirmed_at: now,
          confirm_method: input.method ?? "phone",
        });
        return "confirmed";
      case "arrive":
        patch(row, { status: "arrived" });
        setSchedule(row, "arrived");
        return "arrived";
      case "start":
        startStep((stepsOf(id)[0] as StepRow).id, override);
        return "in_service";
      case "complete": {
        guard(row, override, [
          ...(row.status === "in_service" ? [] : hooks.startGuards),
          ...hooks.closeGuards,
        ]);
        for (const step of stepsOf(id))
          if (step.status === "started" || step.status === "planned")
            patchStep(step, {
              status: "done",
              // One nobody started keeps no moment: its delay would be that of the payment.
              actual_end_at: now,
            });
        patch(row, { status: "completed" });
        setSchedule(row, "done");
        hooks.events.emit({
          type: "salon.appointment.completed",
          appointmentId: id,
        });
        refresh(row);
        return "completed";
      }
      case "no_show":
        patch(row, { status: "no_show" });
        noShows.insert({
          appointment_id: id,
          client_id: row.client_id,
          marked_at: now,
        });
        setSchedule(row, "no_show");
        planner.release(id);
        refresh(row);
        return "no_show";
      case "undo":
        return undo(row, override);
      default: {
        const isCancelled = wanted === "cancel";
        if (!isCancelled && input.reason === undefined)
          throw salonError("INVALID", "Nedenini seçin.", "reason");
        const status = isCancelled ? "cancelled" : "postponed";
        patch(row, {
          status,
          ...(isCancelled
            ? { cancel_reason_code: input.reason ?? "" }
            : {
                postpone_reason_code: input.reason,
                return_on: input.returnOn ?? null,
              }),
          cancelled_at: now,
        });
        if (!isCancelled && row.client_id !== null) {
          const [first] = stepsOf(id);
          postponements.insert({
            client_id: row.client_id,
            appointment_id: id,
            service_id: (first as StepRow).service_id,
            attribute_code: (first as StepRow).attribute_code,
            reason_code: input.reason as string,
            return_on: input.returnOn ?? null,
            status: "open",
            note: input.note ?? "",
          });
        }
        scheduling.appointments.cancel(
          row.scheduling_appointment_id,
          input.reason ?? "unsaid"
        );
        free(row);
        if (isCancelled)
          hooks.events.emit({
            type: "salon.appointment.cancelled",
            appointmentId: id,
            deposit: input.deposit,
          });
        return status;
      }
    }
  };

  hooks.events.on("salon.client.merged", ({ to }) => {
    refreshStats(world, to.clientId);
  });
  hooks.events.on("salon.client.unmerged", ({ clients }) => {
    for (const client of clients) refreshStats(world, client);
  });
  hooks.events.on("salon.receipt.closed", ({ receiptId }) => {
    const { appointment } = db
      .prepare(
        "SELECT appointment_id AS appointment FROM salon_receipt WHERE id = ?"
      )
      .get(receiptId) as { appointment: string | null };
    if (appointment !== null)
      patch({ id: appointment }, { status: "invoiced" });
  });

  return {
    book,
    finishStep,
    itemsOf,
    itemsOfSet,
    move,
    need,
    needsDeposit: (client) => {
      const card = clientOf(client);
      const { count } = db
        .prepare(
          `SELECT COUNT(*) AS count FROM salon_no_show
           WHERE client_id = ? AND reversed_by IS NULL AND deleted_at IS NULL`
        )
        .get(client) as { count: number };
      return (
        card["deposit_required"] === true ||
        count >= (settings.read("calendar.depositNoShowLimit") as number)
      );
    },
    nextMark,
    setOf: (id) =>
      (db
        .prepare(
          `SELECT s.price AS price FROM salon_appointment a
           JOIN salon_booking_group g ON g.id = a.group_id
           JOIN salon_service_set s ON s.id = g.set_id WHERE a.id = ?`
        )
        .get(id) as { price: number | null } | undefined) ?? null,
    planner,
    startStep,
    stepsOf,
    table,
    transition,
  };
};

export type { AppointmentRow, Appointments, StepRow };
export { createAppointments };
