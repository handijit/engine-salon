import {
  RecordListSettings,
  useEngine,
  useProgramRecordCells,
} from "@handijitcom/app-kit/program-react";

import {
  CARD_KINDS,
  COMMISSION_KINDS,
  FORM_KINDS,
  RESOURCE_KINDS,
} from "@handijitcom/engine-salon";
import { formatMoney, StatusBadge } from "@handijitcom/ui";
import type { DataTableColumn } from "@handijitcom/ui";
import { numberCell } from "@handijitcom/ui/table-cells";
import type { ReactElement } from "react";
import { useState } from "react";

import { saveCell, useCanWrite } from "./cells";
import { useSalon } from "./context";

// The small lists of the pages' tabs (TASARIM section 2): each row changed in a dialog.

/** From this share of its limit on a device is said to be near its maintenance. */
const COUNTER_WARNING = 0.9;

type NamedRow = {
  readonly id: string;
  readonly name: string;
  readonly active?: boolean;
};
type PlaceRow = NamedRow & {
  readonly kind: string;
  readonly capacity: number;
  readonly counter: number | null;
  readonly counter_limit: number | null;
};
type ValueRow = {
  readonly id: string;
  readonly label: string;
  readonly active: boolean;
};

const used = <
  Row extends { readonly active?: boolean },
>(): DataTableColumn<Row> => ({
  key: "active",
  label: "Kullanımda",
  render: (row) => (row.active === false ? "Hayır" : "Evet"),
});
const nameColumn: DataTableColumn<NamedRow> = {
  key: "name",
  label: "Ad",
  isAlwaysVisible: true,
  render: (row) => row.name,
};

/** A value list of the salon (service groups, roles): its words, changed in place. */
const ValueList = ({
  record,
  term: key,
}: {
  readonly record: string;
  readonly term: string;
}): ReactElement => {
  const { term, lower } = useEngine();
  return (
    <RecordListSettings<ValueRow>
      record={record}
      label={term(`${key}.plural`)}
      addLabel={`Yeni ${lower(key)}`}
      emptyMessage={`Henüz ${lower(key)} yok.`}
      columns={[
        {
          key: "label",
          label: term(key),
          isAlwaysVisible: true,
          render: (row) => row.label,
        },
        used<ValueRow>(),
      ]}
    />
  );
};

/** Yerler ve cihazlar: the places, and each device's counter against its maintenance. */
const PlaceList = (): ReactElement => {
  const { call, term } = useEngine();
  const { program } = useSalon();
  const canWrite = useCanWrite();
  const [round, setRound] = useState(0);
  return (
    <RecordListSettings<PlaceRow>
      key={round}
      record="resource"
      fields={[
        "name",
        "kind",
        "capacity",
        "prep_min",
        // A salon of chairs alone keeps no room to put a device in.
        ...(program.menu.includes("places") ? ["room"] : []),
        ...(program.shows("skinTypes") ? ["tags", "counter_limit"] : []),
        "active",
      ]}
      label={term("resource.plural")}
      addLabel={`Yeni ${term("resource").toLocaleLowerCase("tr-TR")}`}
      emptyMessage={`Henüz ${term("resource").toLocaleLowerCase("tr-TR")} yok.`}
      columns={[
        nameColumn,
        {
          key: "kind",
          label: "Tür",
          render: (row) =>
            term(
              RESOURCE_KINDS.find(({ value }) => value === row.kind)?.label
                .term ?? ""
            ),
        },
        {
          key: "capacity",
          label: "Aynı anda",
          isNumeric: true,
          render: (row) => `${String(row.capacity)} kişi`,
        },
        {
          key: "counter",
          label: "Sayaç",
          isNumeric: true,
          // What the device's own screen shows; after a new head, the new head's number.
          edit: numberCell<PlaceRow>({
            canEdit: (row) => canWrite && row.kind === "device",
            min: 0,
            value: (row) => row.counter,
            onSave: (row, counter) =>
              saveCell(async () => {
                await call("resources.counter.post", {
                  resource: row.id,
                  counter: counter ?? -1,
                });
                setRound((value) => value + 1);
              }),
          }),
          render: (row) =>
            row.counter === null ? (
              "–"
            ) : row.counter_limit !== null &&
              row.counter >= row.counter_limit * COUNTER_WARNING ? (
              <StatusBadge tone="warning">
                {`${row.counter.toLocaleString("tr-TR")}, bakım yaklaştı`}
              </StatusBadge>
            ) : (
              row.counter.toLocaleString("tr-TR")
            ),
        },
        used(),
      ]}
    />
  );
};

/** Hizmet setleri: services done together and sold at one price. */
const ServiceSetList = (): ReactElement => {
  const { term, lower } = useEngine();
  return (
    <RecordListSettings<
      NamedRow & { readonly duration: number; readonly total: number }
    >
      record="service_set"
      fields={["name", "steps", "transition_min", "price", "active"]}
      label={term("serviceSet.plural")}
      addLabel={`Yeni ${lower("serviceSet")}`}
      emptyMessage={`Henüz ${lower("serviceSet")} yok.`}
      columns={[
        nameColumn,
        {
          key: "duration",
          label: "Süre",
          isNumeric: true,
          render: (row) => `${String(row.duration)} dk`,
        },
        {
          key: "price",
          label: "Fiyat",
          isMoney: true,
          render: (row) => formatMoney(row.total),
        },
      ]}
    />
  );
};

/** Aralık kuralları: how long a service waits after the one before. */
const IntervalRuleList = (): ReactElement => {
  const { program } = useSalon();
  return (
    <RecordListSettings<NamedRow & { readonly wait_days: number }>
      record="interval_rule"
      fields={[
        "name",
        "service",
        ...(program.shows("regions") ? ["attribute"] : []),
        "wait_days",
        "grace_days",
        "steps",
      ]}
      label="Aralık kuralları"
      addLabel="Yeni aralık kuralı"
      emptyMessage="Henüz aralık kuralı yok."
      columns={[
        nameColumn,
        {
          key: "wait_days",
          label: "Aralık",
          isNumeric: true,
          render: (row) => `${String(row.wait_days)} gün`,
        },
      ]}
    />
  );
};

/** Yetkinlikler: what a service asks for and a person can do. */
const SkillList = (): ReactElement => {
  const { term, lower } = useEngine();
  return (
    <RecordListSettings<NamedRow>
      record="skill"
      label={term("skill.plural")}
      addLabel={`Yeni ${lower("skill")}`}
      emptyMessage={`Henüz ${lower("skill")} yok.`}
      columns={[nameColumn, used()]}
    />
  );
};

type CommissionRow = NamedRow & {
  readonly applies_to: string;
  readonly method: string;
  readonly rate: number | null;
  readonly amount: number | null;
};

/** Prim kuralları: what a person earns from a work. */
const CommissionRuleList = (): ReactElement => {
  const [round, setRound] = useState(0);
  const cells = useProgramRecordCells<CommissionRow>("commission_rule", {
    onChanged: () => setRound((value) => value + 1),
  });
  return (
    <RecordListSettings<CommissionRow>
      key={round}
      record="commission_rule"
      label="Prim kuralları"
      addLabel="Yeni prim kuralı"
      emptyMessage="Henüz prim kuralı yok."
      columns={[
        nameColumn,
        {
          key: "applies_to",
          label: "Neyden",
          render: (row) =>
            COMMISSION_KINDS.find(({ value }) => value === row.applies_to)
              ?.label ?? "",
        },
        {
          key: "earns",
          label: "Prim",
          isNumeric: true,
          // A share or an amount, as the rule's way says.
          edit: {
            draw: (slot) =>
              cells(
                slot.row.method === "percent" ? "rate" : "amount"
              ).edit?.draw(slot) ?? slot.render(slot.row),
          },
          render: (row) =>
            row.method === "percent"
              ? `%${((row.rate ?? 0) / 100).toLocaleString("tr-TR")}`
              : formatMoney(row.amount ?? 0),
        },
        used(),
      ]}
    />
  );
};

/** Şablonlar: what the salon sells ready. */
const PackageTemplateList = (): ReactElement => (
  <RecordListSettings<
    NamedRow & { readonly sessions: number; readonly price: number }
  >
    record="package_template"
    fields={[
      "name",
      "lines",
      "price",
      "validity_days",
      "max_installments",
      "active",
    ]}
    label="Şablonlar"
    addLabel="Yeni paket şablonu"
    emptyMessage="Henüz paket şablonu yok."
    columns={[
      nameColumn,
      {
        key: "sessions",
        label: "Seans",
        isNumeric: true,
        render: (row) => row.sessions,
      },
      {
        key: "price",
        label: "Fiyat",
        isMoney: true,
        render: (row) => formatMoney(row.price),
      },
    ]}
  />
);

/** What is written after a service. */
const CardTemplateList = (): ReactElement => {
  const { program } = useSalon();
  return (
    <RecordListSettings<NamedRow & { readonly kind: string }>
      record="card_template"
      fields={[
        "name",
        "kind",
        "fields",
        "services",
        "has_materials",
        "prefill",
        "reason_on_change",
        ...(program.shows("regions") ? ["per_attribute"] : []),
      ]}
      label="Kartlar"
      addLabel="Yeni kart"
      emptyMessage="Henüz kart yok."
      columns={[
        nameColumn,
        {
          key: "kind",
          label: "Tür",
          render: (row) =>
            CARD_KINDS.find(({ value }) => value === row.kind)?.label ?? "",
        },
      ]}
    />
  );
};

/** What is signed before a service. */
const FormTemplateList = (): ReactElement => (
  <RecordListSettings<NamedRow & { readonly kind: string }>
    record="form"
    fields={["name", "kind", "body", "fields", "services"]}
    label="Formlar"
    addLabel="Yeni form"
    emptyMessage="Henüz form yok."
    columns={[
      nameColumn,
      {
        key: "kind",
        label: "Tür",
        render: (row) =>
          FORM_KINDS.find(({ value }) => value === row.kind)?.label ?? "",
      },
    ]}
  />
);

export {
  CardTemplateList,
  CommissionRuleList,
  FormTemplateList,
  IntervalRuleList,
  PackageTemplateList,
  PlaceList,
  ServiceSetList,
  SkillList,
  ValueList,
};
