import { todayIso } from "@handijitcom/app-kit";
import { WriteFormDialog } from "@handijitcom/app-kit/react";
import {
  useEngine,
  useFormSave,
  useLoad,
} from "@handijitcom/app-kit/program-react";
import { addDays } from "@handijitcom/date";
import {
  Alert,
  ChipGroup,
  DateField,
  Field,
  FormGrid,
  FormGridItem,
  Input,
  Select,
  Textarea,
} from "@handijitcom/ui";
import type { ReactElement } from "react";
import { useState } from "react";

import { ClientField, useStaff } from "../kit";
import type { Named } from "../kit";
import { minutesText, timeOf, whenText } from "../visit";
import type { VisitDetail, VisitItem } from "../visit";
import {
  isNothing,
  NOTHING_PICKED,
  pickedInput,
  serviceLabel,
  ServicePicker,
} from "./service-picker";
import type { Picked } from "./service-picker";

/** What Randevu ver opens with; every part may be changed. */
type BookingAsk = {
  readonly client?: Named | null;
  readonly items?: readonly VisitItem[];
  readonly staff?: string | null;
  /** The day, or the moment when it is known. */
  readonly startsAt?: string;
  /** The row of Takip it is given from. */
  readonly followup?: string;
  /** The visit that is changed; without it a new one is made. */
  readonly visit?: VisitDetail;
  readonly onBooked?: (id: string) => void;
};
type WalkInAsk = {
  readonly client?: Named | null;
  readonly staff?: string | null;
  readonly onBooked?: (id: string) => void;
};

type Slot = {
  readonly startsAt: string;
  readonly endsAt: string;
  readonly preferred: boolean;
  readonly staff: readonly string[];
};
type Suggestion = {
  readonly minutes: number;
  readonly slots: readonly Slot[];
};

const ANYONE = "";
/** The times offered lie a quarter of an hour apart. */
const GRID_MIN = 15;
const SLOTS = 12;
/** A full day offers the first times of the weeks after it. */
const NEXT_SLOTS = 6;
const LOOK_AHEAD_DAYS = 30;

const pickedOf = (items: readonly VisitItem[]): Picked => ({
  set: null,
  items: items.map(({ name, region, ...item }) => ({
    ...item,
    label: serviceLabel(name, region),
  })),
});

const StaffField = ({
  value,
  onChange,
}: {
  readonly value: string;
  readonly onChange: (staff: string) => void;
}): ReactElement => {
  const { term } = useEngine();
  const staff = useStaff();
  return (
    <Field label={term("staff")}>
      {({ id }) => (
        <Select<string>
          id={id}
          label={term("staff")}
          options={[
            { value: ANYONE, label: "Fark etmez" },
            ...staff.map((person) => ({
              value: person.id,
              label: person.name,
            })),
          ]}
          value={value}
          onChange={onChange}
        />
      )}
    </Field>
  );
};

/**
 * Randevu ver: who, which services, with whom and which day; the times that fit come as chips.
 * What stands against a time is said, and a reason written goes past it.
 */
const BookingDialog = ({
  ask,
  onClose,
  onBooked,
}: {
  readonly ask: BookingAsk;
  readonly onClose: () => void;
  readonly onBooked: (id: string, visit: { needsDeposit: boolean }) => void;
}): ReactElement => {
  const { call, term } = useEngine();
  const { visit } = ask;
  const [client, setClient] = useState<Named | null>(
    visit === undefined
      ? (ask.client ?? null)
      : visit.appointment.client === null
        ? null
        : {
            id: visit.appointment.client,
            name: visit.appointment.client_name,
          }
  );
  const [name, setName] = useState(
    visit !== undefined && visit.appointment.client === null
      ? visit.appointment.client_name
      : ""
  );
  const [phone, setPhone] = useState(
    visit !== undefined && visit.appointment.client === null
      ? (visit.phone ?? "")
      : ""
  );
  const [picked, setPicked] = useState<Picked>(
    visit !== undefined
      ? pickedOf(visit.items)
      : ask.items === undefined
        ? NOTHING_PICKED
        : pickedOf(ask.items)
  );
  const [staff, setStaff] = useState(ask.staff ?? ANYONE);
  const today = todayIso();
  const [day, setDay] = useState(
    visit?.appointment.date ?? ask.startsAt?.slice(0, 10) ?? today
  );
  const [startsAt, setStartsAt] = useState<string | null>(
    visit !== undefined
      ? `${visit.appointment.date}T${visit.appointment.time}`
      : ask.startsAt !== undefined && ask.startsAt.length > 10
        ? ask.startsAt
        : null
  );
  const [reason, setReason] = useState("");
  // Tried without an hour: what is missing is said on its field.
  const [isAsked, setAsked] = useState(false);
  const [refused, setRefused] = useState("");
  const save = useFormSave([
    "client",
    "walkInPhone",
    "items",
    "startsAt",
    "override",
  ]);
  const chosenStaff = staff === ANYONE ? null : staff;
  // One person for all: a service's own person is kept only while nobody is chosen here.
  const what = {
    client: client?.id ?? null,
    ...pickedInput(
      chosenStaff === null
        ? picked
        : {
            ...picked,
            items: picked.items.map((item) => ({ ...item, staff: null })),
          }
    ),
    staff: chosenStaff,
  };
  // eslint-disable-next-line handijit/form-waits-for-its-reads -- it only offers free hours; the save looks at the hour again
  const suggestion = useLoad(async () => {
    if (isNothing(picked) || day < today) return null;
    const asked = {
      ...what,
      appointment: visit?.appointment.id ?? null,
      gridMin: GRID_MIN,
    };
    const onDay = await call<Suggestion>("calendar.slots.suggest", {
      ...asked,
      from: day,
      limit: SLOTS,
    });
    if (onDay.slots.length > 0) return { ...onDay, isLater: false };
    const later = await call<Suggestion>("calendar.slots.suggest", {
      ...asked,
      from: addDays(day, 1),
      to: addDays(day, LOOK_AHEAD_DAYS),
      limit: NEXT_SLOTS,
    });
    return { ...later, isLater: true };
  }, [JSON.stringify(what), day]);
  const slots = suggestion.data?.slots ?? [];
  const isLater = suggestion.data?.isLater === true;
  const hint =
    suggestion.error !== null
      ? suggestion.error
      : suggestion.data === null
        ? "Önce hizmeti seçin; uygun saatler burada çıkar."
        : isLater
          ? slots.length === 0
            ? "Önümüzdeki 30 günde boş saat yok; saati kendiniz yazabilirsiniz."
            : "Bu gün yer yok. En yakın uygun saatler:"
          : `Toplam ${minutesText(suggestion.data.minutes)}.`;
  // What stands against it stands against this hour: another is asked anew.
  const isConflict =
    save.code === "CONFLICT" &&
    refused === JSON.stringify([what, name, startsAt]);
  return (
    <WriteFormDialog
      isOpen
      onClose={onClose}
      title={visit === undefined ? "Randevu ver" : "Randevuyu değiştir"}
      submitLabel={isConflict ? "Yine de kaydet" : "Randevuyu kaydet"}
      isSubmitting={save.isSaving}
      isDirty={!isNothing(picked) && ask.items === undefined}
      error={save.code === "CONFLICT" ? null : save.error}
      onSubmit={async () => {
        if (startsAt === null) {
          setAsked(true);
          return;
        }
        setRefused(JSON.stringify([what, name, startsAt]));
        let booked: { id: string; needsDeposit: boolean } | null = null;
        const isDone = await save.run(async () => {
          booked = await call("calendar.appointment.book", {
            ...what,
            walkInName: client === null ? name : "",
            ...(client === null ? { walkInPhone: phone } : {}),
            startsAt,
            appointment: visit?.appointment.id ?? null,
            followup: ask.followup ?? null,
            override: !isConflict || reason.trim() === "" ? null : reason,
          });
        });
        if (isDone && booked !== null) {
          const { id, needsDeposit } = booked as {
            id: string;
            needsDeposit: boolean;
          };
          ask.onBooked?.(id);
          onBooked(id, { needsDeposit });
        }
      }}
      size="standard"
      testId="booking-dialog"
    >
      <FormGrid>
        <FormGridItem span={client === null ? 6 : 12}>
          <ClientField
            label={term("client")}
            value={client}
            onChange={setClient}
            error={save.fieldError("client")}
          />
        </FormGridItem>
        {client === null && (
          <FormGridItem span={6}>
            <Field label="Kayıtlı değilse adı">
              {(props) => (
                <Input
                  {...props}
                  value={name}
                  onChange={(event) => setName(event.target.value)}
                />
              )}
            </Field>
          </FormGridItem>
        )}
        {client === null && (
          <FormGridItem span={6}>
            <Field label="Telefonu" error={save.fieldError("walkInPhone")}>
              {(props) => (
                <Input
                  {...props}
                  type="tel"
                  autoComplete="off"
                  value={phone}
                  onChange={(event) => setPhone(event.target.value)}
                />
              )}
            </Field>
          </FormGridItem>
        )}
        <FormGridItem span={12}>
          <ServicePicker
            value={picked}
            onChange={setPicked}
            error={
              save.fieldError("items") ??
              (isAsked && isNothing(picked) ? "Hizmeti seçin." : undefined)
            }
          />
        </FormGridItem>
        <FormGridItem span={6}>
          <StaffField value={staff} onChange={setStaff} />
        </FormGridItem>
        <FormGridItem span={6}>
          <Field label="Gün" isRequired>
            {(props) => (
              <DateField
                {...props}
                min={today}
                value={day}
                onChange={(event) => {
                  setDay(event.target.value);
                  // The hour stays, the day moves.
                  setStartsAt((at) =>
                    at === null ? null : `${event.target.value}T${timeOf(at)}`
                  );
                }}
              />
            )}
          </Field>
        </FormGridItem>
        <FormGridItem span={12}>
          <Field label="Uygun saatler" hint={hint}>
            {({ id, "aria-describedby": describedBy }) => (
              <ChipGroup<string>
                id={id}
                {...(describedBy === undefined
                  ? {}
                  : { "aria-describedby": describedBy })}
                label="Uygun saatler"
                options={slots.map((slot) => ({
                  value: slot.startsAt,
                  label: [
                    isLater ? whenText(slot.startsAt) : timeOf(slot.startsAt),
                    ...(chosenStaff === null ? [slot.staff.join(" + ")] : []),
                  ]
                    .join(" ")
                    .trim(),
                }))}
                value={
                  slots.some((slot) => slot.startsAt === startsAt)
                    ? startsAt
                    : null
                }
                onChange={(slot) => {
                  setStartsAt(slot);
                  if (slot !== null) setDay(slot.slice(0, 10));
                }}
              />
            )}
          </Field>
        </FormGridItem>
        <FormGridItem span={4}>
          <Field
            label="Saat"
            isRequired
            error={
              save.fieldError("startsAt") ??
              (isAsked && startsAt === null ? "Saati seçin." : undefined)
            }
          >
            {(props) => (
              <Input
                {...props}
                type="time"
                value={startsAt === null ? "" : timeOf(startsAt)}
                onChange={(event) =>
                  setStartsAt(
                    event.target.value === ""
                      ? null
                      : `${day}T${event.target.value}`
                  )
                }
              />
            )}
          </Field>
        </FormGridItem>
        {isConflict && (
          <FormGridItem span={12}>
            <Field
              label="Yine de verme nedeni"
              isRequired
              // What stands against it is said here, where the focus goes: it is below the hours.
              error={
                save.fieldError("override") ??
                (save.code === "CONFLICT"
                  ? (save.error ?? undefined)
                  : undefined)
              }
            >
              {(props) => (
                <Textarea
                  {...props}
                  rows={2}
                  value={reason}
                  onChange={(event) => setReason(event.target.value)}
                />
              )}
            </Field>
          </FormGridItem>
        )}
      </FormGrid>
    </WriteFormDialog>
  );
};

/** Why a walk-in was written past the hours or a rule: they were at the door. */
const AT_THE_DOOR = "Kapıdan geldi.";

/**
 * Kapıdan gelen: written down with the first person free for the service, waiting already. What
 * stands against it (the hours are over, everybody is busy) is said; a second press goes past it.
 */
const WalkInDialog = ({
  ask,
  onClose,
  onBooked,
}: {
  readonly ask: WalkInAsk;
  readonly onClose: () => void;
  readonly onBooked: (
    id: string,
    visit: { startsAt: string; staff: string | null }
  ) => void;
}): ReactElement => {
  const { call, term } = useEngine();
  const [client, setClient] = useState<Named | null>(ask.client ?? null);
  const [name, setName] = useState("");
  const [picked, setPicked] = useState<Picked>(NOTHING_PICKED);
  const [staff, setStaff] = useState(ask.staff ?? ANYONE);
  const save = useFormSave(["client", "items"]);
  const what = {
    client: client?.id ?? null,
    ...pickedInput(picked),
    staff: staff === ANYONE ? null : staff,
  };
  // The warning is for what was asked: another service or person is asked anew.
  const [asked, setAsked] = useState("");
  const isConflict = save.code === "CONFLICT" && asked === JSON.stringify(what);
  return (
    <WriteFormDialog
      isOpen
      onClose={onClose}
      title="Kapıdan gelen"
      submitLabel={isConflict ? "Yine de sıraya al" : "Sıraya al"}
      isSubmitting={save.isSaving}
      isDirty={!isNothing(picked) || name !== ""}
      error={save.code === "CONFLICT" ? null : save.error}
      onSubmit={async () => {
        let booked: {
          id: string;
          startsAt: string;
          staff: string | null;
        } | null = null;
        setAsked(JSON.stringify(what));
        const isDone = await save.run(async () => {
          booked = await call("calendar.walkIn", {
            ...what,
            name: client === null ? name : "",
            override: isConflict ? AT_THE_DOOR : null,
          });
        });
        if (isDone && booked !== null) {
          const { id, ...rest } = booked as {
            id: string;
            startsAt: string;
            staff: string | null;
          };
          ask.onBooked?.(id);
          onBooked(id, rest);
        }
      }}
      size="compact"
      testId="walk-in-dialog"
    >
      <FormGrid>
        <FormGridItem span={12}>
          <ServicePicker
            value={picked}
            onChange={setPicked}
            error={save.fieldError("items")}
          />
        </FormGridItem>
        {client === null && (
          <FormGridItem span={12}>
            <Field label="Adı" error={save.fieldError("client")}>
              {(props) => (
                <Input
                  {...props}
                  value={name}
                  onChange={(event) => setName(event.target.value)}
                />
              )}
            </Field>
          </FormGridItem>
        )}
        <FormGridItem span={12}>
          <ClientField
            label={`Kayıtlı ${term("client").toLocaleLowerCase("tr-TR")} ise`}
            value={client}
            onChange={setClient}
          />
        </FormGridItem>
        <FormGridItem span={12}>
          <StaffField value={staff} onChange={setStaff} />
        </FormGridItem>
        {isConflict && (
          <FormGridItem span={12}>
            <Alert tone="warning">
              {save.error} Yine de sıraya alabilirsiniz.
            </Alert>
          </FormGridItem>
        )}
      </FormGrid>
    </WriteFormDialog>
  );
};

export type { BookingAsk, WalkInAsk };
export { BookingDialog, WalkInDialog };
