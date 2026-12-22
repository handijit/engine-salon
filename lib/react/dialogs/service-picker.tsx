import { useEngine, useLoad } from "@handijitcom/app-kit/program-react";
import { Button, Combobox, Field, UISize, UIVariant } from "@handijitcom/ui";
import type { ReactElement } from "react";
import { useState } from "react";

import type { Page } from "../kit";
import { LIST_LIMIT } from "../kit";

/** What is booked: services one by one, or a set of them. */
type Picked = {
  readonly items: readonly PickedService[];
  readonly set: { readonly id: string; readonly name: string } | null;
};
type PickedService = {
  readonly service: string;
  readonly attribute: string | null;
  readonly label: string;
  readonly staff?: string | null;
  readonly minutes?: number | null;
};

const NOTHING_PICKED: Picked = { items: [], set: null };

type FoundItem = {
  readonly kind: "service" | "product";
  readonly item: string;
  readonly name: string;
  readonly regions: readonly { readonly id: string; readonly label: string }[];
};

const serviceLabel = (name: string, region: string | null): string =>
  region === null ? name : `${name}, ${region}`;

/** The services of a visit: found by name, a region at a time, or a set in their place. */
const ServicePicker = ({
  value,
  onChange,
  error,
  hasSets = true,
}: {
  readonly value: Picked;
  readonly onChange: (picked: Picked) => void;
  readonly error?: string | undefined;
  /** Whether a set of services may be picked in their place. */
  readonly hasSets?: boolean;
}): ReactElement => {
  const { call, term, lower } = useEngine();
  const [search, setSearch] = useState("");
  const found = useLoad(
    () => call<readonly FoundItem[]>("billing.items.find", { search }),
    [search]
  );
  const sets = useLoad(
    () =>
      call<Page<{ readonly id: string; readonly name: string }>>(
        "catalog.service-set:list",
        { filters: { active: true }, limit: LIST_LIMIT }
      ),
    []
  );
  const words = search.trim().toLocaleLowerCase("tr-TR");
  const services = (found.data ?? [])
    .filter(({ kind }) => kind === "service")
    .flatMap(({ item, name, regions }): PickedService[] =>
      regions.length === 0
        ? [{ service: item, attribute: null, label: name }]
        : regions.map(({ id, label }) => ({
            service: item,
            attribute: id,
            label: serviceLabel(name, label),
          }))
    );
  const choices = [
    ...services.map((service) => ({
      value: `${service.service}/${service.attribute ?? ""}`,
      label: service.label,
      pick: (): Picked => ({ items: [...value.items, service], set: null }),
    })),
    ...(hasSets ? (sets.data?.rows ?? []) : [])
      .filter(({ name }) => name.toLocaleLowerCase("tr-TR").includes(words))
      .map((set) => ({
        value: `set/${set.id}`,
        label: `${set.name} (${lower("serviceSet")})`,
        pick: (): Picked => ({ items: [], set }),
      })),
  ];
  const chosen = [
    ...value.items.map(({ label }, index) => ({
      key: `${String(index)}${label}`,
      label,
      remove: (): Picked => ({
        items: value.items.filter((_, at) => at !== index),
        set: null,
      }),
    })),
    ...(value.set === null
      ? []
      : [
          {
            key: value.set.id,
            label: value.set.name,
            remove: (): Picked => NOTHING_PICKED,
          },
        ]),
  ];
  return (
    <Field label={term("service")} isRequired error={error}>
      {({ id, ...aria }) => (
        <>
          <Combobox<string>
            {...aria}
            id={id}
            label={term("service")}
            options={choices.map(({ value: key, label }) => ({
              value: key,
              label,
            }))}
            value={null}
            onChange={(key) => {
              const choice = choices.find((each) => each.value === key);
              if (choice === undefined) return;
              setSearch("");
              onChange(choice.pick());
            }}
            onSearch={setSearch}
            isLoading={found.isLoading}
            isClearable={false}
            labels={{
              placeholder:
                chosen.length === 0
                  ? `${term("service")} ekle`
                  : `Bir ${lower("service")} daha ekle`,
              searchPlaceholder: "Ad",
              emptyMessage: "Bulunamadı.",
            }}
            testId="pick-service"
          />
          {chosen.length > 0 && (
            <ul className="salon-picked">
              {chosen.map(({ key, label, remove }) => (
                <li key={key}>
                  <span>{label}</span>
                  <Button
                    type="button"
                    variant={UIVariant.GHOST}
                    size={UISize.XSMALL}
                    onClick={() => onChange(remove())}
                  >
                    Çıkar
                  </Button>
                </li>
              ))}
            </ul>
          )}
        </>
      )}
    </Field>
  );
};

/** What the calendar's operations take of it. */
const pickedInput = ({
  items,
  set,
}: Picked): {
  readonly set: string | null;
  readonly items: readonly {
    readonly service: string;
    readonly attribute: string | null;
    readonly staff: string | null;
    readonly minutes: number | null;
  }[];
} => ({
  set: set?.id ?? null,
  items: items.map(({ service, attribute, staff = null, minutes = null }) => ({
    service,
    attribute,
    staff,
    minutes,
  })),
});

const isNothing = ({ items, set }: Picked): boolean =>
  items.length === 0 && set === null;

export type { Picked, PickedService };
export { isNothing, NOTHING_PICKED, pickedInput, serviceLabel, ServicePicker };
