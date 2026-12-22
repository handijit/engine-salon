import {
  ListPage,
  RulesPanel,
  useNavigation,
  WriteButton,
} from "@handijitcom/app-kit/react";
import {
  ProgramRecordDialog,
  sayError,
  useEngine,
  useLoad,
} from "@handijitcom/app-kit/program-react";
import {
  DataTable,
  formatMoney,
  StatusBadge,
  toast,
  UISize,
  UIVariant,
} from "@handijitcom/ui";
import type { ReactElement, ReactNode } from "react";
import { useState } from "react";

import { countText, LIST_LIMIT } from "../kit";
import type { ProgramPart } from "@handijitcom/engine-salon";
import type { Page } from "../kit";
import { useSalon } from "../context";
import { IntervalRuleList, ServiceSetList, ValueList } from "../lists";
import type { Route, ServicesTab } from "../routes";
import { DISCOUNT, useNumberSettings } from "../rules/values";

type ServiceRow = {
  readonly id: string;
  readonly version: number;
  readonly name: string;
  readonly duration: number | null;
  /** price4, VAT included. */
  readonly sale_price: number | null;
  readonly active: boolean;
};

const CARD_FIELDS = [
  "name",
  "service_group",
  "sale_price",
  "vat_rate",
  "duration",
  "skill",
  "active",
] as const;
/** What the plan, the regions and the materials need: written when the salon uses them. */
const DETAIL_FIELDS = [
  "steps",
  "needs",
  "is_regional",
  "prices",
  "recipe",
  "interval_days",
  "interval_rule",
] as const;

/** What the client reads and signs, and takes home. */
const TEXT_FIELDS = [
  "about",
  "effects",
  "care",
  "adults_only",
  "is_laser",
] as const;
type Part = "card" | "detail" | "texts";
const FIELDS: Readonly<Record<Part, readonly string[]>> = {
  card: CARD_FIELDS,
  detail: DETAIL_FIELDS,
  texts: TEXT_FIELDS,
};

/** The fields only a business with regions or with skin types is asked. */
const PART_OF: Readonly<Record<string, ProgramPart>> = {
  is_regional: "regions",
  prices: "regions",
  is_laser: "skinTypes",
};

/** What the dialog of a service adds to its name. */
const TITLES: Readonly<Record<Part, string>> = {
  card: "",
  detail: " · Adımlar ve malzeme",
  texts: " · Bilgilendirme",
};

/** Hizmetler › Kurallar: how long a service waits after the one before, and the discount's limit. */
const ServiceRules = (): ReactElement => {
  const discount = useNumberSettings(DISCOUNT);
  return (
    <RulesPanel
      sections={[
        {
          id: "discount",
          label: "İndirim",
          ...discount,
        },
        {
          id: "intervals",
          label: "Aralık kuralları",
          description: "Bir seanstan sonrakine kaç gün beklenir.",
          content: <IntervalRuleList />,
        },
      ]}
    />
  );
};

/** What stands beside the price list: its small lists and its rules. */
const PANELS: Readonly<Record<Exclude<ServicesTab, "services">, ReactNode>> = {
  sets: <ServiceSetList />,
  regions: <ValueList record="attribute" term="attribute" />,
  groups: <ValueList record="service_group" term="serviceGroup" />,
  rules: <ServiceRules />,
};

/** Hizmetler: the price list; a service's steps and materials in a form of their own. */
const ServicesPage = ({
  tab = "services",
}: {
  readonly tab?: ServicesTab;
}): ReactElement => {
  const { call, term, lower } = useEngine();
  const { program } = useSalon();
  const navigation = useNavigation<Route>();
  const [search, setSearch] = useState("");
  const [dialog, setDialog] = useState<{
    readonly row: ServiceRow | null;
    readonly part: Part;
  } | null>(null);
  const page = useLoad(
    () =>
      call<Page<ServiceRow>>("catalog.service:list", {
        limit: LIST_LIMIT,
        ...(search === "" ? {} : { search }),
      }),
    [search]
  );
  const count = useLoad(
    () => call<Page<unknown>>("catalog.service:list", { limit: 1 }),
    []
  );
  const open = async (row: ServiceRow, part: Part): Promise<void> => {
    try {
      setDialog({
        row: await call<ServiceRow>("catalog.service:get", row.id),
        part,
      });
    } catch (cause) {
      toast.error(sayError(cause));
    }
  };
  const newOne = {
    label: `Yeni ${lower("service")}`,
    onClick: () => setDialog({ row: null, part: "card" }),
  };
  return (
    <>
      <ListPage
        title={term("service.plural")}
        {...(tab === "services"
          ? { primaryAction: newOne }
          : { panel: PANELS[tab] })}
        tabs={{
          items: [
            {
              id: "services",
              label: term("service.plural"),
              count: count.data?.total ?? null,
            },
            { id: "sets", label: term("serviceSet.plural") },
            ...(program.shows("regions")
              ? [{ id: "regions", label: term("attribute.plural") }]
              : []),
            { id: "groups", label: term("serviceGroup.plural") },
            { id: "rules", label: "Kurallar" },
          ],
          activeId: tab,
          onChange: (id) => {
            setSearch("");
            navigation.replace({ view: "services", tab: id as ServicesTab });
          },
        }}
        search={{ value: search, onChange: setSearch, placeholder: "Ad" }}
        footer={{
          count: countText(page.data, lower("service")),
          hint: "Fiyatlar KDV dahildir; fişte ve faturada böyle geçer.",
        }}
        isLoading={page.isLoading && page.data === null}
        error={page.error}
        onRetry={page.reload}
        isEmpty={page.data?.rows.length === 0}
        isFiltered={search !== ""}
        onClearFilter={() => setSearch("")}
        empty={{
          title: `Henüz ${lower("service")} yok.`,
          description:
            "Yaptığınız işleri süresi ve fiyatıyla yazın; randevuda ve fişte buradan seçilir.",
          action: newOne,
        }}
        testId="services"
      >
        <DataTable<ServiceRow>
          label={term("service.plural")}
          rows={page.data?.rows ?? []}
          getRowKey={(row) => row.id}
          onRowActivate={(row) => void open(row, "card")}
          columns={[
            {
              key: "name",
              label: term("service"),
              isAlwaysVisible: true,
              render: (row) => row.name,
            },
            {
              key: "duration",
              label: "Süre",
              isNumeric: true,
              render: (row) => `${String(row.duration ?? 0)} dk`,
            },
            {
              key: "price",
              label: "Fiyat",
              isMoney: true,
              render: (row) =>
                row.sale_price === null
                  ? ""
                  : formatMoney(Math.round(row.sale_price / 100)),
            },
            {
              key: "state",
              label: "Durum",
              render: (row) =>
                row.active ? (
                  <StatusBadge tone="success">Kullanımda</StatusBadge>
                ) : (
                  <StatusBadge tone="neutral">Kullanılmıyor</StatusBadge>
                ),
            },
            {
              key: "actions",
              srLabel: "İşlemler",
              isPrintHidden: true,
              render: (row) => (
                <span className="salon-actions salon-actions--row">
                  {(
                    [
                      ["detail", "Adımlar ve malzeme"],
                      ["texts", "Bilgilendirme"],
                    ] as const
                  ).map(([part, label]) => (
                    <WriteButton
                      type="button"
                      key={part}
                      variant={UIVariant.SECONDARY}
                      size={UISize.XSMALL}
                      onClick={(event) => {
                        event.stopPropagation();
                        void open(row, part);
                      }}
                    >
                      {label}
                    </WriteButton>
                  ))}
                </span>
              ),
            },
          ]}
        />
      </ListPage>
      {dialog !== null && (
        <ProgramRecordDialog
          record="service"
          row={dialog.row}
          fields={FIELDS[dialog.part].filter((field) => {
            const part = PART_OF[field];
            return part === undefined || program.shows(part);
          })}
          title={
            dialog.row === null
              ? newOne.label
              : `${dialog.row.name}${TITLES[dialog.part]}`
          }
          {...(dialog.part === "detail" ? { size: "standard" as const } : {})}
          onClose={() => setDialog(null)}
          onSaved={() => {
            setDialog(null);
            page.reload();
            count.reload();
          }}
        />
      )}
    </>
  );
};

export { ServicesPage };
