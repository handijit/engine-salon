import {
  PatternState,
  TableCard,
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
  toast,
  UISize,
  UIVariant,
} from "@handijitcom/ui";
import type { ReactElement } from "react";
import { useState } from "react";

import { LIST_LIMIT } from "../kit";
import type { Page } from "../kit";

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

/** Ayarlar › Hizmetler: the price list; a service's steps and materials in a form of their own. */
const ServiceSettings = (): ReactElement => {
  const { call, term, lower } = useEngine();
  const [dialog, setDialog] = useState<{
    readonly row: ServiceRow | null;
    readonly part: Part;
  } | null>(null);
  const page = useLoad(
    () => call<Page<ServiceRow>>("catalog.service:list", { limit: LIST_LIMIT }),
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
  const addLabel = `${term("service")} ekle`;
  return (
    <>
      <TableCard
        toolbar={
          <WriteButton
            type="button"
            variant={UIVariant.SECONDARY}
            onClick={() => setDialog({ row: null, part: "card" })}
          >
            {addLabel}
          </WriteButton>
        }
      >
        <PatternState
          isLoading={page.data === null}
          error={page.error}
          onRetry={page.reload}
        >
          <DataTable<ServiceRow>
            label={term("service.plural")}
            rows={page.data?.rows ?? []}
            getRowKey={(row) => row.id}
            onRowActivate={(row) => void open(row, "card")}
            emptyMessage={`Henüz ${lower("service")} yok.`}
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
                key: "actions",
                srLabel: "İşlemler",
                isPrintHidden: true,
                render: (row) => (
                  <span className="salon-actions">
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
        </PatternState>
      </TableCard>
      {dialog !== null && (
        <ProgramRecordDialog
          record="service"
          row={dialog.row}
          fields={FIELDS[dialog.part]}
          title={dialog.row?.name ?? addLabel}
          onClose={() => setDialog(null)}
          onSaved={() => {
            setDialog(null);
            page.reload();
          }}
        />
      )}
    </>
  );
};

export { ServiceSettings };
