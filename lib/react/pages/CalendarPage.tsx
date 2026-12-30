import {
  calendarDays,
  ProgramRefusalError,
  todayIso,
} from "@handijitcom/app-kit";
import type { CalendarRangeView } from "@handijitcom/app-kit";
import {
  CalendarBoard,
  ListPage,
  type ListPageProps,
  Page as Screen,
  RulesPanel,
  ShellBar,
  useNavigation,
  useReadOnly,
  WriteButton,
} from "@handijitcom/app-kit/react";
import {
  ReasonDialog,
  sayError,
  useEngine,
  useLoad,
  useOpeningHours,
} from "@handijitcom/app-kit/program-react";
import type { AppointmentStatus } from "@handijitcom/engine-salon";
import {
  Button,
  Drawer,
  SegmentedControl,
  Select,
  StatusBadge,
  StatusTabs,
  toast,
  UIVariant,
} from "@handijitcom/ui";
import type {
  CalendarEvent,
  CalendarEventChange,
} from "@handijitcom/ui/calendar";
import type { ReactElement, ReactNode } from "react";
import { useState } from "react";

import { useSalon } from "../context";
import { RemindersDrawer } from "../dialogs/reminders";
import { PlaceList, ValueList } from "../lists";
import type { CalendarTab, Route } from "../routes";
import { DEPOSIT, useNumberSettings } from "../rules/values";
import {
  minutesBetween,
  shiftMinutes,
  timeOf,
  visitBadge,
  whenText,
} from "../visit";
import type { VisitBadge } from "../visit";
import { useVisit } from "../visit-view";

type Block = {
  readonly appointment: string;
  readonly visitAt: string;
  readonly resource: string;
  readonly startsAt: string;
  readonly endsAt: string;
  readonly freeAt: string;
  readonly status: AppointmentStatus;
  readonly client: string | null;
  readonly clientName: string;
  readonly services: readonly string[];
  readonly isLate: boolean;
  readonly badges: readonly VisitBadge[];
};
/** `calendar.day`. */
type Days = {
  readonly columns: readonly {
    readonly id: string;
    readonly name: string;
    readonly staff: string | null;
  }[];
  readonly blocks: readonly Block[];
  readonly away: readonly {
    readonly resource: string;
    readonly startsAt: string;
    readonly endsAt: string;
  }[];
  readonly opensAt: string | null;
  readonly closesAt: string | null;
  readonly closed: readonly string[];
};
type Axis = "staff" | "place";
type Move = {
  readonly appointment: string;
  readonly startsAt: string;
  readonly replace: { readonly from: string; readonly to: string } | null;
};

const EVERYONE = "";
const OPENS = "09:00";
const CLOSES = "20:00";
const SLOT_MINUTES = 15;
/** How many of a visit's marks its box holds. */
const MARKS = 2;
const TONES: Readonly<
  Partial<Record<AppointmentStatus, CalendarEvent["tone"]>>
> = {
  planned: "primary",
  confirmed: "primary",
  arrived: "warning",
  in_service: "info",
  completed: "warning",
  invoiced: "success",
};
const MOVABLE: readonly AppointmentStatus[] = [
  "planned",
  "confirmed",
  "arrived",
];

const blockId = (block: Block, index: number): string =>
  `${block.appointment}|${String(index)}`;

/** A visit's box: who, what, and what must be known before they sit down. */
const EventBox = ({ block }: { readonly block: Block }): ReactElement => {
  const at = timeOf(block.startsAt);
  const services = block.services.join(", ");
  const marks = [
    ...(block.isLate ? ["Süresi doldu"] : []),
    ...block.badges.map(({ text }) => text),
  ];
  return (
    // A short visit draws the lines that fit; all of them are on its hint and in its drawer.
    <span
      className="salon-event"
      title={[
        `${at}–${timeOf(block.endsAt)} ${block.clientName}`,
        services,
        ...marks,
      ].join("\n")}
    >
      <strong>{`${at} ${block.clientName}`}</strong>
      <span>{services}</span>
      {marks.slice(0, MARKS).map((text) => (
        <span key={text} className="salon-event__mark">
          {text}
        </span>
      ))}
    </span>
  );
};

/** The quick look at a visit over the calendar: its next step without leaving the day. */
const VisitDrawer = ({
  id,
  onClose,
  onChanged,
}: {
  readonly id: string;
  readonly onClose: () => void;
  readonly onChanged: () => void;
}): ReactElement => {
  const navigation = useNavigation<Route>();
  const { load, visit, nextStep, body, dialogs } = useVisit(
    id,
    onChanged,
    // The calendar stays in its tab: come back to, it does not have the look over it.
    onClose
  );
  const badge = visit === null ? null : visitBadge(visit.appointment.status);
  return (
    <>
      <Drawer
        isOpen
        onClose={onClose}
        size="lg"
        title={visit?.appointment.client_name ?? "Randevu"}
        testId="visit-drawer"
        footer={
          <div className="salon-actions salon-actions--end">
            <Button
              type="button"
              variant={UIVariant.GHOST}
              onClick={() => {
                onClose();
                navigation.navigate({ view: "appointment", id });
              }}
            >
              Randevuyu aç
            </Button>
            {nextStep !== null && (
              <WriteButton
                type="button"
                variant={UIVariant.PRIMARY}
                isWrite={nextStep.isWrite === true}
                isLoading={nextStep.isLoading === true}
                disabled={nextStep.isDisabled === true}
                {...(nextStep.disabledReason === undefined
                  ? {}
                  : { disabledReason: nextStep.disabledReason })}
                // The second press of a double click lands on the step after this one.
                onClick={(event) =>
                  event.detail < 2 ? nextStep.onClick() : undefined
                }
              >
                {nextStep.label}
              </WriteButton>
            )}
          </div>
        }
      >
        {load.error !== null ? (
          <p className="salon-note">{load.error}</p>
        ) : (
          visit !== null && (
            <div className="salon-stack">
              <p className="salon-visit-line">
                {badge !== null && (
                  <StatusBadge tone={badge.tone}>{badge.label}</StatusBadge>
                )}
                <span>
                  {[
                    whenText(
                      `${visit.appointment.date}T${visit.appointment.time}`
                    ),
                    visit.appointment.services,
                    visit.appointment.staff_names,
                  ]
                    .filter(Boolean)
                    .join(" · ")}
                </span>
              </p>
              {body}
            </div>
          )
        )}
      </Drawer>
      {dialogs}
    </>
  );
};

/** Takvim › Kurallar: when the salon is open, and whom to ask for a deposit. */
const CalendarRules = (): ReactElement => {
  const hours = useOpeningHours({
    texts: { addClosedDay: "Yeni kapalı gün" },
    usual: { start: "09:00", end: "19:00" },
  });
  const deposit = useNumberSettings(DEPOSIT);
  return (
    <RulesPanel
      sections={[
        {
          id: "hours",
          label: "Çalışma saatleri",
          description: "Takvim ve uygun saatler bu saatlere göre çıkar.",
          ...hours,
        },
        { id: "deposit", label: "Kapora", ...deposit },
      ]}
    />
  );
};

const PANELS: Readonly<Record<Exclude<CalendarTab, "calendar">, ReactNode>> = {
  places: <PlaceList />,
  reasons: (
    <div className="salon-stack">
      <ValueList record="cancel_reason" term="cancelReason" />
      <ValueList record="postpone_reason" term="postponeReason" />
    </div>
  ),
  rules: <CalendarRules />,
};

/** The page's tabs; the places are here in a program whose menu has no item for them. */
const useCalendarTabs = (
  tab: CalendarTab
): NonNullable<ListPageProps["tabs"]> => {
  const { term } = useEngine();
  const { program } = useSalon();
  const navigation = useNavigation<Route>();
  return {
    items: [
      { id: "calendar", label: "Randevular" },
      ...(program.isModuleOn("resources") && !program.menu.includes("places")
        ? [{ id: "places", label: `${term("resource")} listesi` }]
        : []),
      { id: "reasons", label: "İptal ve erteleme nedenleri" },
      { id: "rules", label: "Kurallar" },
    ],
    activeId: tab,
    onChange: (id) =>
      navigation.replace({ view: "calendar", tab: id as CalendarTab }),
  };
};

/** Takvim: the appointments, and the lists and rules they are given by. */
const CalendarPage = ({
  date,
  tab = "calendar",
}: {
  readonly date?: string;
  readonly tab?: CalendarTab;
}): ReactElement =>
  tab === "calendar" ? (
    <Appointments {...(date === undefined ? {} : { date })} />
  ) : (
    <CalendarPanel tab={tab} />
  );

const CalendarPanel = ({
  tab,
}: {
  readonly tab: Exclude<CalendarTab, "calendar">;
}): ReactElement => {
  const tabs = useCalendarTabs(tab);
  return tab === "reasons" ? (
    // Two lists, each with its own "Yeni …": neither is the page's.
    <Screen
      title="Takvim"
      layout="scroll"
      toolbar={<StatusTabs ariaLabel="Takvim" {...tabs} />}
      testId="calendar"
    >
      {PANELS[tab]}
    </Screen>
  ) : (
    <ListPage
      title="Takvim"
      tabs={tabs}
      panel={PANELS[tab]}
      testId="calendar"
    />
  );
};

/** The day by who works or by place and device, the week and the month of one or all. */
const Appointments = ({ date }: { readonly date?: string }): ReactElement => {
  const { call, print, term } = useEngine();
  const tabs = useCalendarTabs("calendar");
  const { book, walkIn, revision } = useSalon();
  const navigation = useNavigation<Route>();
  const isReadOnly = useReadOnly() !== null;
  const today = todayIso();
  // Without a day it is today's, also when the page was left open overnight.
  const day = date ?? today;
  const [view, setView] = useState<CalendarRangeView>("day");
  const [axis, setAxis] = useState<Axis>("staff");
  const [column, setColumn] = useState(EVERYONE);
  const [opened, setOpened] = useState<string | null>(null);
  const [blocked, setBlocked] = useState<{
    readonly move: Move;
    readonly why: string;
  } | null>(null);
  const [isReminding, setReminding] = useState(false);
  const range = calendarDays(view, day, today);
  const from = range[0]?.date ?? day;
  const to = range.at(-1)?.date ?? day;
  const load = useLoad(
    () => call<Days>("calendar.day", { from, to, axis }),
    [from, to, axis, revision]
  );
  const data = load.data;
  const isDay = view === "day";
  const columns = data?.columns ?? [];
  const blocks = (data?.blocks ?? []).filter(
    (block) => isDay || column === EVERYONE || block.resource === column
  );
  const events: CalendarEvent[] = [
    ...blocks.map((block, index): CalendarEvent => ({
      id: blockId(block, index),
      title: `${block.clientName}, ${block.services.join(", ")}`,
      start: block.startsAt,
      end: block.endsAt,
      // The box writes it beside the name: a short visit has room for its service.
      isTimeInBody: true,
      ...(isDay ? { resourceId: block.resource } : {}),
      tone: block.isLate ? "danger" : (TONES[block.status] ?? "neutral"),
      isLocked: isReadOnly || !MOVABLE.includes(block.status),
    })),
    ...(isDay
      ? (data?.away ?? []).map((away, index): CalendarEvent => ({
          id: `away|${String(index)}`,
          title: "Çalışmıyor",
          start: away.startsAt,
          end: away.endsAt,
          resourceId: away.resource,
          isBackground: true,
        }))
      : []),
  ];
  const blockOf = (id: string): Block | undefined =>
    blocks.find((block, index) => blockId(block, index) === id);
  const hours = blocks.flatMap(({ startsAt, endsAt }) => [
    timeOf(startsAt),
    timeOf(endsAt),
  ]);
  const move = async (asked: Move, override: string | null): Promise<void> => {
    await call("calendar.appointment.move", { ...asked, override });
    load.reload();
  };
  const onMove = (change: CalendarEventChange): void => {
    const block = blockOf(change.id);
    if (block === undefined) return;
    const asked: Move = {
      appointment: block.appointment,
      startsAt: shiftMinutes(
        block.visitAt,
        minutesBetween(block.startsAt, change.start)
      ),
      replace:
        change.resourceId === undefined || change.resourceId === block.resource
          ? null
          : { from: block.resource, to: change.resourceId },
    };
    move(asked, null).catch((cause: unknown) => {
      load.reload();
      if (cause instanceof ProgramRefusalError && cause.code === "CONFLICT")
        setBlocked({ move: asked, why: cause.message });
      else toast.error(sayError(cause));
    });
  };
  return (
    <>
      <ShellBar
        actions={
          <WriteButton
            type="button"
            variant={UIVariant.PRIMARY}
            onClick={() => book({ startsAt: day < today ? today : day })}
          >
            Randevu ver
          </WriteButton>
        }
      />
      <Screen
        title="Takvim"
        testId="calendar"
        actions={
          <>
            {isDay && (
              <WriteButton
                isWrite={false}
                type="button"
                variant={UIVariant.SECONDARY}
                onClick={() =>
                  print({
                    output: "day-schedule",
                    record: day,
                    params: { by: axis === "staff" ? "staff" : "resource" },
                  })
                }
              >
                Günlük çizelgeyi yazdır
              </WriteButton>
            )}
            <Button
              type="button"
              variant={UIVariant.SECONDARY}
              onClick={() => setReminding(true)}
            >
              Hatırlatılacaklar
            </Button>
            <WriteButton
              type="button"
              variant={UIVariant.SECONDARY}
              onClick={() => walkIn({ onBooked: load.reload })}
            >
              Kapıdan gelen
            </WriteButton>
          </>
        }
        toolbar={
          <>
            <StatusTabs ariaLabel="Takvim" {...tabs} />
            <SegmentedControl<Axis>
              label="Sütunlar"
              options={[
                { value: "staff", label: term("staff.plural") },
                { value: "place", label: term("resource.plural") },
              ]}
              value={axis}
              onChange={(next) => {
                setAxis(next);
                setColumn(EVERYONE);
              }}
            />
            {!isDay && (
              <Select<string>
                label={axis === "staff" ? term("staff") : term("resource")}
                options={[
                  { value: EVERYONE, label: "Hepsi" },
                  ...columns.map(({ id, name }) => ({
                    value: id,
                    label: name,
                  })),
                ]}
                value={column}
                onChange={setColumn}
              />
            )}
          </>
        }
      >
        <CalendarBoard
          label="Randevular"
          view={view}
          onViewChange={setView}
          date={day}
          onDateChange={(chosen) =>
            navigation.replace({ view: "calendar", date: chosen })
          }
          today={today}
          events={events}
          {...(isDay
            ? {
                resources: columns.map(({ id, name }) => ({
                  id,
                  label: name,
                })),
              }
            : { showConflicts: false })}
          startTime={[data?.opensAt ?? OPENS, ...hours].sort()[0] ?? OPENS}
          endTime={[data?.closesAt ?? CLOSES, ...hours].sort().at(-1) ?? CLOSES}
          slotMinutes={SLOT_MINUTES}
          isOff={(each) => data?.closed.includes(each) === true}
          {...(isReadOnly
            ? {}
            : {
                onEventChange: onMove,
                onSlotSelect: (slot) =>
                  book({
                    startsAt: slot.start,
                    staff:
                      columns.find(({ id }) => id === slot.resourceId)?.staff ??
                      null,
                  }),
              })}
          onEventOpen={(id) => setOpened(blockOf(id)?.appointment ?? null)}
          renderEvent={(event) => {
            const block = blockOf(event.id);
            return block === undefined ? (
              event.title
            ) : (
              <EventBox block={block} />
            );
          }}
          isLoading={load.isLoading && data === null}
          error={load.error}
          onRetry={load.reload}
          testId="calendar-board"
        />
      </Screen>
      {opened !== null && (
        <VisitDrawer
          key={opened}
          id={opened}
          onClose={() => setOpened(null)}
          onChanged={load.reload}
        />
      )}
      {isReminding && <RemindersDrawer onClose={() => setReminding(false)} />}
      {blocked !== null && (
        <ReasonDialog
          title="Yine de taşı"
          description={blocked.why}
          submitLabel="Yine de taşı"
          onClose={() => setBlocked(null)}
          onSubmit={async (reason) => {
            await move(blocked.move, reason);
            setBlocked(null);
          }}
        />
      )}
    </>
  );
};

export { CalendarPage };
