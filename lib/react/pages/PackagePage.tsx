import { formatDay } from "@handijitcom/app-kit";
import {
  ContentCard,
  RecordPage,
  Reference,
  TableCard,
  useNavigation,
  useTabTitle,
  WriteButton,
} from "@handijitcom/app-kit/react";
import type { RecordAction } from "@handijitcom/app-kit/react";
import { useEngine, useLoad } from "@handijitcom/app-kit/program-react";
import {
  ConfirmDialog,
  DataTable,
  FormGrid,
  FormGridItem,
  formatMoney,
  ReadOnlyValue,
  StatusBadge,
  toast,
  UISize,
  UIVariant,
} from "@handijitcom/ui";
import type { ReactElement } from "react";
import { useState } from "react";

import { closedColumns } from "../cells";
import { useSalon } from "../context";
import { CollectFor } from "../dialogs/collect";
import { Message } from "../dialogs/message";
import {
  ExtendDialog,
  FreezeDialog,
  RefundPackageDialog,
  UseSessionDialog,
} from "../dialogs/package";
import { act, press, useOpen } from "../kit";
import type { ClientRow } from "../kit";
import { INSTALLMENT_BADGES, isUsable, packageBadge } from "../package";
import type { PackageDetail } from "../package";
import type { Route } from "../routes";
import { sessionsLeft } from "./PackagesPage";

type Dialog =
  "use" | "collect" | "freeze" | "extend" | "refund" | "cancel" | "message";

/** Paket: the sessions left, the instalments and what is done with it next. */
const PackagePage = ({ id }: { readonly id: string }): ReactElement => {
  const { call, print, term } = useEngine();
  const { book, revision } = useSalon();
  const navigation = useNavigation<Route>();
  const open = useOpen();
  const [dialog, setDialog] = useState<Dialog | null>(null);
  const load = useLoad(async () => {
    const detail = await call<PackageDetail>("packages.detail", {
      package: id,
    });
    return {
      detail,
      client: await call<ClientRow>("party.client:get", detail.package.client),
    };
  }, [id, revision]);
  const detail = load.data?.detail ?? null;
  const client = load.data?.client ?? null;
  const row = detail?.package ?? null;
  const close = (): void => setDialog(null);
  const changed = (): void => {
    close();
    load.reload();
  };
  const receipt = detail?.receipt ?? null;
  const asked =
    detail?.isUnpaid === true
      ? undefined
      : detail?.installments.find(
          ({ status }) => status === "late" || status === "near"
        );
  const owed = detail?.installments.find(({ open: left }) => left > 0);
  const due = asked ?? owed;
  const canUse = row !== null && isUsable(row.status) && row.sessions > 0;
  const isLive =
    row !== null && !["refunded", "cancelled"].includes(row.status);
  const isUntouched = row !== null && row.sessions === row.total;
  const useIt = {
    label: "Seans kullan",
    isWrite: true,
    onClick: () => setDialog("use"),
  };
  const collectLabel =
    due === undefined ? "Borcu tahsil et" : `${String(due.seq)}. taksiti al`;
  const collect = {
    label: collectLabel,
    isWrite: true,
    onClick: () => setDialog("collect"),
  };
  const nextStep =
    detail?.isUnpaid === true && receipt !== null
      ? {
          label: "Ödemesini al",
          onClick: () =>
            navigation.navigate({
              view: "receipt",
              id: receipt,
              isPaying: true,
            }),
        }
      : asked !== undefined
        ? collect
        : canUse
          ? useIt
          : null;
  const item = (
    kind: Dialog,
    label: string,
    more: Partial<RecordAction> = {}
  ): RecordAction => ({
    id: kind,
    label,
    isWrite: true,
    onSelect: () => setDialog(kind),
    ...more,
  });
  const actions: RecordAction[] =
    detail === null || row === null
      ? []
      : [
          {
            id: "print",
            label: "Sözleşmeyi yazdır",
            onSelect: () => print({ output: "package-contract", record: id }),
          },
          ...(canUse && nextStep !== useIt
            ? [item("use", "Seans kullan")]
            : []),
          ...(canUse
            ? [
                {
                  id: "book",
                  label: "Randevu ver",
                  isWrite: true,
                  onSelect: () =>
                    book({
                      client: { id: row.client, name: row.client_name },
                    }),
                },
              ]
            : []),
          ...(detail.debt > 0 && nextStep !== collect
            ? [item("collect", collectLabel)]
            : []),
          ...(isLive ? [item("message", "Mesaj yaz", { isWrite: false })] : []),
          {
            id: "left",
            label: "Kalan seansı yazdır",
            onSelect: () => print({ output: "sessions-left", record: id }),
          },
          ...(canUse ? [item("freeze", "Dondur")] : []),
          ...(row.status === "frozen"
            ? [
                {
                  id: "unfreeze",
                  label: "Dondurmayı bitir",
                  isWrite: true,
                  onSelect: () =>
                    press(async () => {
                      await call("packages.unfreeze", { package: id });
                      toast.success("Paket yeniden kullanılabilir.");
                      changed();
                    }),
                },
              ]
            : []),
          ...(isLive && row.expires_on !== null && row.sessions > 0
            ? [item("extend", "Süreyi uzat")]
            : []),
          ...(isLive && detail.isUnpaid && isUntouched
            ? [item("cancel", "Satışı iptal et", { isDanger: true })]
            : []),
          ...(isLive && row.sessions > 0 && !detail.isUnpaid && receipt !== null
            ? [item("refund", "Paketi iade et", { isDanger: true })]
            : []),
        ];
  useTabTitle(row === null ? null : `${row.name} · ${row.client_name}`);
  const badge = row === null ? null : packageBadge(row.status);
  return (
    <>
      <RecordPage
        title={row === null ? term("package") : row.name}
        {...(badge === null ? {} : { status: badge })}
        {...(row === null
          ? {}
          : {
              meta: `${row.client_name}${isLive ? ` · ${String(row.sessions)} seans kaldı` : ""} · ${row.expires_on === null ? "süresiz" : `son kullanma ${formatDay(row.expires_on)}`}`,
            })}
        back={{
          label: term("package.plural"),
          onClick: () => navigation.navigate({ view: "packages" }),
        }}
        {...(nextStep === null ? {} : { nextStep })}
        actions={actions}
        isLoading={load.isLoading && detail === null}
        error={load.error}
        onRetry={load.reload}
        testId="package"
        tabs={[
          {
            id: "package",
            label: term("package"),
            frame: "cards",
            content:
              detail === null || row === null ? null : (
                <>
                  <ContentCard title="Bilgiler">
                    <FormGrid>
                      <FormGridItem span={4}>
                        <ReadOnlyValue
                          label={term("client")}
                          value={
                            <Reference
                              text={row.client_name}
                              onOpen={open("client", row.client)}
                            />
                          }
                        />
                      </FormGridItem>
                      <FormGridItem span={4}>
                        <ReadOnlyValue
                          label="Satış"
                          value={[formatDay(row.sold_on), detail.sellerName]
                            .filter(Boolean)
                            .join(" · ")}
                        />
                      </FormGridItem>
                      <FormGridItem span={4}>
                        <ReadOnlyValue
                          label="Tutar (KDV dahil)"
                          value={
                            receipt === null ? (
                              row.status === "cancelled" && row.amount > 0 ? (
                                formatMoney(row.amount)
                              ) : (
                                "Programdan önce satıldı"
                              )
                            ) : (
                              <Reference
                                text={formatMoney(row.amount)}
                                onOpen={open("receipt", receipt)}
                              />
                            )
                          }
                        />
                      </FormGridItem>
                      {receipt !== null && !detail.isUnpaid && isLive && (
                        <FormGridItem span={4}>
                          <ReadOnlyValue
                            label="Ödenen"
                            value={formatMoney(detail.paid)}
                          />
                        </FormGridItem>
                      )}
                      {receipt !== null &&
                        !detail.isUnpaid &&
                        (isLive || detail.debt > 0) && (
                          <FormGridItem span={4}>
                            <ReadOnlyValue
                              label="Kalan borç"
                              value={formatMoney(detail.debt)}
                            />
                          </FormGridItem>
                        )}
                      {row.note !== null && row.note !== "" && (
                        <FormGridItem span={12}>
                          <ReadOnlyValue label="Not" value={row.note} />
                        </FormGridItem>
                      )}
                      {detail.freezes.map((freeze) => (
                        <FormGridItem key={freeze.id} span={12}>
                          <ReadOnlyValue
                            label="Dondurma"
                            value={`${formatDay(freeze.from)} – ${formatDay(freeze.until)} · ${freeze.reason}`}
                          />
                        </FormGridItem>
                      ))}
                    </FormGrid>
                  </ContentCard>
                  <TableCard title="Seanslar">
                    <DataTable<PackageDetail["lines"][number]>
                      label="Seanslar"
                      rows={[...detail.lines]}
                      getRowKey={(line) => line.id}
                      columns={closedColumns<PackageDetail["lines"][number]>(
                        "final",
                        [
                          {
                            key: "name",
                            label: term("service"),
                            isAlwaysVisible: true,
                            render: (line) => line.name,
                          },
                          {
                            key: "left",
                            label: "Kalan seans",
                            isNumeric: true,
                            render: (line) =>
                              `${String(line.left)} / ${String(line.sessions)}`,
                          },
                          {
                            key: "unit",
                            label: "Seans fiyatı",
                            isMoney: true,
                            render: (line) => formatMoney(line.unit),
                          },
                        ]
                      )}
                    />
                  </TableCard>
                  {detail.installments.length > 0 && (
                    <TableCard title="Taksitler">
                      <DataTable<PackageDetail["installments"][number]>
                        label="Taksitler"
                        rows={[...detail.installments]}
                        getRowKey={(line) => String(line.seq)}
                        columns={closedColumns<
                          PackageDetail["installments"][number]
                        >("final", [
                          {
                            key: "seq",
                            label: "Taksit",
                            isAlwaysVisible: true,
                            render: (line) => `${String(line.seq)}. taksit`,
                          },
                          {
                            key: "due",
                            label: "Ödeme tarihi",
                            render: (line) => formatDay(line.dueOn),
                          },
                          {
                            key: "status",
                            label: "Durum",
                            render: (line) => {
                              const { label, tone } =
                                INSTALLMENT_BADGES[line.status];
                              return (
                                <StatusBadge tone={tone}>{label}</StatusBadge>
                              );
                            },
                          },
                          {
                            key: "amount",
                            label: "Tutar",
                            isMoney: true,
                            render: (line) => formatMoney(line.amount),
                          },
                          {
                            key: "open",
                            label: "Kalan",
                            isMoney: true,
                            render: (line) => formatMoney(line.open),
                          },
                        ])}
                      />
                    </TableCard>
                  )}
                  <TableCard title="Kullanılan seanslar">
                    <DataTable<PackageDetail["uses"][number]>
                      label="Kullanılan seanslar"
                      rows={[...detail.uses]}
                      getRowKey={(use) => use.id}
                      emptyMessage="Henüz seans kullanılmadı."
                      onRowActivate={(use) => {
                        if (use.appointment !== null)
                          navigation.navigate({
                            view: "appointment",
                            id: use.appointment,
                          });
                        else if (use.receipt !== null)
                          navigation.navigate({
                            view: "receipt",
                            id: use.receipt,
                          });
                      }}
                      columns={closedColumns<PackageDetail["uses"][number]>(
                        "log",
                        [
                          {
                            key: "at",
                            label: "Tarih",
                            isAlwaysVisible: true,
                            render: (use) => formatDay(use.usedOn),
                          },
                          {
                            key: "service",
                            label: term("service"),
                            render: (use) =>
                              use.region === null
                                ? use.service
                                : `${use.service}, ${use.region}`,
                          },
                          {
                            key: "staff",
                            label: "Yapan",
                            render: (use) => use.staff ?? "",
                          },
                          ...(isLive
                            ? [
                                {
                                  key: "actions",
                                  srLabel: "İşlemler",
                                  isPrintHidden: true,
                                  render: (
                                    use: PackageDetail["uses"][number]
                                  ) =>
                                    use.appointment === null ? (
                                      <WriteButton
                                        type="button"
                                        variant={UIVariant.SECONDARY}
                                        size={UISize.XSMALL}
                                        onClick={(event) => {
                                          event.stopPropagation();
                                          return press(async () => {
                                            await call(
                                              "packages.session.undo",
                                              { use: use.id }
                                            );
                                            toast.success(
                                              "Seans geri alındı; pakete eklendi."
                                            );
                                            changed();
                                          });
                                        }}
                                      >
                                        Geri al
                                      </WriteButton>
                                    ) : null,
                                },
                              ]
                            : []),
                        ]
                      )}
                    />
                  </TableCard>
                </>
              ),
          },
        ]}
      />
      {detail === null || row === null || dialog === null ? null : dialog ===
        "use" ? (
        <UseSessionDialog detail={detail} onClose={close} onDone={changed} />
      ) : dialog === "freeze" ? (
        <FreezeDialog detail={detail} onClose={close} onDone={changed} />
      ) : dialog === "extend" ? (
        <ExtendDialog detail={detail} onClose={close} onDone={changed} />
      ) : dialog === "refund" ? (
        <RefundPackageDialog detail={detail} onClose={close} onDone={changed} />
      ) : dialog === "collect" ? (
        <CollectFor
          client={{ id: row.client, name: row.client_name }}
          suggested={due?.open ?? detail.debt}
          owed={detail.debt}
          {...(due === undefined ? {} : { what: `${String(due.seq)}. taksit` })}
          onClose={close}
          onCollected={changed}
        />
      ) : dialog === "message" ? (
        <Message
          to={sessionsLeft(row, client?.phone ?? null)}
          onClose={close}
        />
      ) : (
        <ConfirmDialog
          isOpen
          variant="destructive"
          title="Paketin satışı iptal edilsin mi?"
          description="Ödemesi alınmadı ve seansı kullanılmadı; satış ve açık fişi silinir."
          confirmLabel="Satışı iptal et"
          onClose={close}
          onConfirm={async () => {
            if (await act(() => call("packages.cancel", { package: id }))) {
              toast.success("Paketin satışı iptal edildi.");
              changed();
            }
          }}
        />
      )}
    </>
  );
};

export { PackagePage };
