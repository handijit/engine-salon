import { formatDay, todayIso } from "@handijitcom/app-kit";
import { TableCard, useNavigation, Wizard } from "@handijitcom/app-kit/react";
import { useEngine, useLoad } from "@handijitcom/app-kit/program-react";
import { addDays, addMonths } from "@handijitcom/date";
import {
  Checkbox,
  ChipGroup,
  DataTable,
  DateField,
  Field,
  FormGrid,
  FormGridItem,
  formatMoney,
  Input,
  MoneyInput,
  ReadOnlyValue,
  Select,
  toast,
} from "@handijitcom/ui";
import type { ReactElement } from "react";
import { useState } from "react";

import { ServicePicker } from "../dialogs/service-picker";
import { ClientField, LIST_LIMIT, useWizardSave, useStaff } from "../kit";
import type { ClientRow, Named, Page } from "../kit";
import { NumberField } from "../number-field";
import type { Route } from "../routes";
import { useLanding } from "../use-landing";

type Template = {
  readonly id: string;
  readonly name: string;
  readonly price: number;
  readonly validity_days: number | null;
  readonly max_installments: number;
};
type Line = {
  readonly service: string;
  readonly attribute: string | null;
  readonly label: string;
  readonly sessions: number | null;
};

const OWN = "";
const NOBODY = "";
/** A year's sessions of a package put together at the counter. */
const FIRST_SESSIONS = 6;

/** The instalments as they will be: equal parts, the kuruş left over on the last. */
const planOf = (
  rest: number,
  count: number,
  firstDue: string
): {
  readonly seq: number;
  readonly dueOn: string;
  readonly amount: number;
}[] => {
  const part = Math.floor(rest / count);
  return Array.from({ length: count }, (_, index) => ({
    seq: index + 1,
    dueOn: addMonths(firstDue, index),
    amount: index === count - 1 ? rest - part * (count - 1) : part,
  }));
};

/** Paket sat: what is in it, how it is paid, then the contract; the money is taken on its receipt. */
const SellPackagePage = ({
  client: clientId,
}: {
  readonly client?: string;
}): ReactElement => {
  const { call, print, term, lower } = useEngine();
  const navigation = useNavigation<Route>();
  const { land, refused } = useLanding();
  const staff = useStaff();
  const today = todayIso();
  const [client, setClient] = useState<Named | null>(null);
  const [template, setTemplate] = useState<string>(OWN);
  const [name, setName] = useState("");
  const [lines, setLines] = useState<readonly Line[]>([]);
  const [amount, setAmount] = useState<number | null>(null);
  const [expiresOn, setExpiresOn] = useState("");
  const [seller, setSeller] = useState(NOBODY);
  const [way, setWay] = useState<"cash" | "plan">("cash");
  const [cashPrice, setCashPrice] = useState<number | null>(null);
  const [downPayment, setDownPayment] = useState<number | null>(0);
  const [count, setCount] = useState<number | null>(3);
  const [firstDue, setFirstDue] = useState(addMonths(today, 1));
  const [address, setAddress] = useState("");
  const [identity, setIdentity] = useState("");
  const [isPrinted, setPrinted] = useState(true);
  const [errors, setErrors] = useState<Readonly<Record<string, string>>>({});
  const save = useWizardSave();
  const start = useLoad(async () => {
    const [templates, card] = await Promise.all([
      call<Page<Template>>("catalog.package-template:list", {
        filters: { active: true },
        limit: LIST_LIMIT,
      }),
      clientId === undefined
        ? Promise.resolve(null)
        : call<ClientRow>("party.client:get", clientId),
    ]);
    if (card !== null) setClient({ id: card.id, name: card.name });
    return templates.rows;
  }, [clientId]);
  const card = useLoad(
    () =>
      client === null
        ? Promise.resolve(null)
        : call<
            ClientRow & {
              readonly address: string | null;
              readonly tax_number: string | null;
            }
          >("party.client:get", client.id),
    [client?.id]
  );
  const chosen = (start.data ?? []).find(({ id }) => id === template) ?? null;
  const most = chosen?.max_installments ?? 36;
  const total = amount ?? 0;
  const rest = Math.max(0, total - (downPayment ?? 0));
  const isPlanned = way === "plan";
  const plan =
    isPlanned && count !== null && count > 0 && firstDue !== ""
      ? planOf(rest, count, firstDue)
      : [];
  const check = (found: Readonly<Record<string, string>>): string | null => {
    setErrors(found);
    return Object.keys(found).length === 0
      ? null
      : "İşaretli alanları doldurun.";
  };
  const pickTemplate = (id: string): void => {
    setTemplate(id);
    const next = (start.data ?? []).find((each) => each.id === id);
    if (next === undefined) return;
    setAmount(next.price);
    setExpiresOn(
      next.validity_days === null ? "" : addDays(today, next.validity_days)
    );
    setCount(Math.min(count ?? 1, next.max_installments));
    if (next.max_installments === 1) setWay("cash");
  };
  const back = (): void =>
    clientId === undefined
      ? navigation.navigate({ view: "packages" })
      : navigation.navigate({
          view: "client",
          id: clientId,
          tab: "packages",
        });
  const needsAddress = isPlanned && !card.data?.address;
  const needsIdentity = isPlanned && !card.data?.tax_number;

  const sell = async (): Promise<void> => {
    let receipt: string | null = null;
    let sold = "";
    await save
      .attempt(async () => {
        if (
          card.data !== null &&
          ((needsAddress && address !== "") ||
            (needsIdentity && identity !== ""))
        ) {
          await call("party.client:save", {
            id: card.data.id,
            version: card.data.version,
            ...(needsAddress && address !== "" ? { address } : {}),
            ...(needsIdentity && identity !== ""
              ? { tax_number: identity }
              : {}),
          });
          card.reload();
        }
        const made = await call<{ id: string; receipt: string | null }>(
          "packages.sell",
          {
            client: client?.id,
            template: template === OWN ? null : template,
            name,
            ...(template === OWN
              ? {
                  lines: lines.map(({ service, attribute, sessions }) => ({
                    service,
                    attribute,
                    sessions,
                  })),
                }
              : {}),
            amount: total,
            ...(isPlanned && cashPrice !== null ? { cashPrice } : {}),
            expiresOn: expiresOn === "" ? null : expiresOn,
            seller: seller === NOBODY ? null : seller,
            plan: isPlanned
              ? { downPayment: downPayment ?? 0, count, firstDue }
              : null,
          }
        );
        ({ receipt, id: sold } = made);
      })
      .catch((error: unknown) => {
        refused(error);
        throw error;
      });
    toast.success(`${term("package")} satıldı; ödemesini fişinden alın.`);
    if (isPrinted) void print({ output: "package-contract", record: sold });
    land(() =>
      navigation.navigate(
        receipt === null
          ? { view: "package", id: sold }
          : { view: "receipt", id: receipt }
      )
    );
  };

  return (
    <Wizard
      title={`${term("package")} sat`}
      steps={[
        {
          id: "lines",
          label: "Kalemler",
          validate: () =>
            check({
              ...(client === null
                ? { client: `${term("client")} seçin.` }
                : {}),
              ...(template === OWN && name.trim() === ""
                ? { name: "Paketin adını yazın." }
                : {}),
              ...(template === OWN && lines.length === 0
                ? { lines: `En az bir ${lower("service")} ekleyin.` }
                : {}),
              ...(template === OWN &&
              lines.some(({ sessions }) => (sessions ?? 0) < 1)
                ? { sessions: "Seans sayısını yazın." }
                : {}),
              ...(total < 1 ? { amount: "Paketin tutarını yazın." } : {}),
            }),
          render: () => (
            <FormGrid>
              <FormGridItem span={6}>
                <ClientField
                  label={term("client")}
                  value={client}
                  onChange={setClient}
                  error={errors["client"]}
                  isRequired
                />
              </FormGridItem>
              <FormGridItem span={6}>
                <Field
                  label="Hazır paket"
                  hint="Listede yoksa seansları kendiniz seçin."
                >
                  {({ id }) => (
                    <Select<string>
                      id={id}
                      label="Hazır paket"
                      options={[
                        { value: OWN, label: "Seansları kendim seçeceğim" },
                        ...(start.data ?? []).map((each) => ({
                          value: each.id,
                          label: `${each.name} · ${formatMoney(each.price)}`,
                        })),
                      ]}
                      value={template}
                      onChange={pickTemplate}
                    />
                  )}
                </Field>
              </FormGridItem>
              {template === OWN && (
                <>
                  <FormGridItem span={12}>
                    <Field
                      label="Paketin adı"
                      isRequired
                      error={errors["name"]}
                    >
                      {(props) => (
                        <Input
                          {...props}
                          value={name}
                          onChange={(event) => setName(event.target.value)}
                        />
                      )}
                    </Field>
                  </FormGridItem>
                  <FormGridItem span={12}>
                    <ServicePicker
                      value={{ items: lines, set: null }}
                      hasSets={false}
                      error={errors["lines"]}
                      onChange={({ items }) =>
                        setLines(
                          items.map((item) => ({
                            service: item.service,
                            attribute: item.attribute,
                            label: item.label,
                            sessions:
                              (item as Partial<Line>).sessions ??
                              FIRST_SESSIONS,
                          }))
                        )
                      }
                    />
                  </FormGridItem>
                  {lines.map((line, index) => (
                    <FormGridItem
                      key={`${line.service}/${line.attribute ?? ""}/${String(index)}`}
                      span={4}
                    >
                      <NumberField
                        label={`Seans · ${line.label}`}
                        value={line.sessions}
                        isRequired
                        error={
                          (line.sessions ?? 0) < 1
                            ? errors["sessions"]
                            : undefined
                        }
                        onChange={(sessions) =>
                          setLines(
                            lines.map((each, at) =>
                              at === index ? { ...each, sessions } : each
                            )
                          )
                        }
                      />
                    </FormGridItem>
                  ))}
                </>
              )}
              <FormGridItem span={4}>
                <Field
                  label="Tutar (KDV dahil)"
                  isRequired
                  error={errors["amount"]}
                >
                  {(props) => (
                    <MoneyInput
                      {...props}
                      minorDigits={2}
                      currency="TL"
                      value={amount}
                      onChange={setAmount}
                    />
                  )}
                </Field>
              </FormGridItem>
              <FormGridItem span={4}>
                <Field
                  label="Son kullanma"
                  hint="Boş bırakılırsa süresi dolmaz."
                >
                  {(props) => (
                    <DateField
                      {...props}
                      min={today}
                      value={expiresOn}
                      onChange={(event) => setExpiresOn(event.target.value)}
                    />
                  )}
                </Field>
              </FormGridItem>
              <FormGridItem span={4}>
                <Field label="Satan">
                  {({ id }) => (
                    <Select<string>
                      id={id}
                      label="Satan"
                      options={[
                        { value: NOBODY, label: "Seçilmedi" },
                        ...staff.map((person) => ({
                          value: person.id,
                          label: person.name,
                        })),
                      ]}
                      value={seller}
                      onChange={setSeller}
                    />
                  )}
                </Field>
              </FormGridItem>
            </FormGrid>
          ),
        },
        {
          id: "plan",
          label: "Ödeme planı",
          validate: () =>
            check(
              isPlanned
                ? {
                    ...((downPayment ?? 0) >= total
                      ? {
                          downPayment: "Peşinat, paketin tutarından az olmalı.",
                        }
                      : {}),
                    ...(count === null || count < 1 || count > most
                      ? {
                          count: `1 ile ${String(most)} arasında bir sayı yazın.`,
                        }
                      : {}),
                    ...(firstDue === ""
                      ? { firstDue: "İlk taksitin gününü seçin." }
                      : {}),
                    ...(cashPrice !== null && cashPrice > total
                      ? {
                          cashPrice:
                            "Peşin fiyat, taksitli tutardan çok olamaz.",
                        }
                      : {}),
                  }
                : {}
            ),
          render: () => (
            <>
              <FormGrid>
                <FormGridItem span={12}>
                  <Field label="Ödeme">
                    {({ id }) => (
                      <ChipGroup<"cash" | "plan">
                        id={id}
                        label="Ödeme"
                        options={[
                          { value: "cash", label: "Peşin" },
                          ...(most > 1
                            ? [{ value: "plan" as const, label: "Taksitle" }]
                            : []),
                        ]}
                        value={way}
                        onChange={(next) => {
                          if (next !== null) setWay(next);
                        }}
                      />
                    )}
                  </Field>
                </FormGridItem>
                {isPlanned && (
                  <>
                    <FormGridItem span={4}>
                      <Field label="Peşinat" error={errors["downPayment"]}>
                        {(props) => (
                          <MoneyInput
                            {...props}
                            minorDigits={2}
                            currency="TL"
                            value={downPayment}
                            onChange={setDownPayment}
                          />
                        )}
                      </Field>
                    </FormGridItem>
                    <FormGridItem span={4}>
                      <NumberField
                        label="Taksit sayısı"
                        isRequired
                        value={count}
                        onChange={setCount}
                        error={errors["count"]}
                      />
                    </FormGridItem>
                    <FormGridItem span={4}>
                      <Field
                        label="İlk taksit"
                        isRequired
                        error={errors["firstDue"]}
                      >
                        {(props) => (
                          <DateField
                            {...props}
                            min={today}
                            value={firstDue}
                            onChange={(event) =>
                              setFirstDue(event.target.value)
                            }
                          />
                        )}
                      </Field>
                    </FormGridItem>
                    <FormGridItem span={12}>
                      <Field
                        label="Peşin fiyatı"
                        hint="Taksitli tutardan farklıysa yazın; sözleşmede vade farkı gösterilir."
                        error={errors["cashPrice"]}
                      >
                        {(props) => (
                          <MoneyInput
                            {...props}
                            minorDigits={2}
                            currency="TL"
                            value={cashPrice}
                            onChange={setCashPrice}
                          />
                        )}
                      </Field>
                    </FormGridItem>
                  </>
                )}
                {!isPlanned && (
                  <FormGridItem span={12}>
                    <ReadOnlyValue
                      label="Alınacak"
                      value={formatMoney(total)}
                    />
                  </FormGridItem>
                )}
              </FormGrid>
              {plan.length > 0 && (
                <TableCard title="Taksitler">
                  <DataTable<(typeof plan)[number]>
                    label="Taksitler"
                    rows={plan}
                    getRowKey={(row) => String(row.seq)}
                    columns={[
                      {
                        key: "seq",
                        label: "Taksit",
                        isAlwaysVisible: true,
                        render: (row) => `${String(row.seq)}. taksit`,
                      },
                      {
                        key: "due",
                        label: "Ödeme tarihi",
                        render: (row) => formatDay(row.dueOn),
                      },
                      {
                        key: "amount",
                        label: "Tutar",
                        isMoney: true,
                        render: (row) => formatMoney(row.amount),
                      },
                    ]}
                  />
                </TableCard>
              )}
            </>
          ),
        },
        {
          id: "contract",
          label: "Sözleşme ve imza",
          validate: () =>
            check({
              ...(isPrinted && needsAddress && address.trim() === ""
                ? { address: "Taksitli satışın sözleşmesinde adres yazar." }
                : {}),
              ...(isPrinted && needsIdentity && identity.trim() === ""
                ? {
                    identity:
                      "Taksitli satışın sözleşmesinde kimlik numarası yazar.",
                  }
                : {}),
            }),
          render: () => (
            <FormGrid>
              <FormGridItem span={4}>
                <ReadOnlyValue
                  label={term("client")}
                  value={client?.name ?? null}
                />
              </FormGridItem>
              <FormGridItem span={4}>
                <ReadOnlyValue
                  label={term("package")}
                  value={chosen?.name ?? name}
                />
              </FormGridItem>
              <FormGridItem span={4}>
                <ReadOnlyValue
                  label="Tutar (KDV dahil)"
                  value={
                    isPlanned
                      ? `${formatMoney(total)}, ${formatMoney(downPayment ?? 0)} peşin ve ${String(count)} taksit`
                      : formatMoney(total)
                  }
                />
              </FormGridItem>
              <FormGridItem span={12}>
                <Checkbox
                  label="Sözleşmeyi iki nüsha yazdır"
                  hint={`${term("client")} imzalar, bir nüshası kendisinde kalır. Sonradan paketin sayfasından da yazdırabilirsiniz.`}
                  checked={isPrinted}
                  onChange={(event) => setPrinted(event.target.checked)}
                />
              </FormGridItem>
              {needsAddress && (
                <FormGridItem span={6}>
                  <Field
                    label={`${term("client")} adresi`}
                    isRequired={isPrinted}
                    error={errors["address"]}
                  >
                    {(props) => (
                      <Input
                        {...props}
                        value={address}
                        onChange={(event) => setAddress(event.target.value)}
                      />
                    )}
                  </Field>
                </FormGridItem>
              )}
              {needsIdentity && (
                <FormGridItem span={6}>
                  <Field
                    label="TC kimlik numarası"
                    isRequired={isPrinted}
                    error={errors["identity"]}
                  >
                    {(props) => (
                      <Input
                        {...props}
                        inputMode="numeric"
                        maxLength={11}
                        value={identity}
                        onChange={(event) => setIdentity(event.target.value)}
                      />
                    )}
                  </Field>
                </FormGridItem>
              )}
            </FormGrid>
          ),
        },
      ]}
      finishLabel="Satışı kaydet"
      isDirty={client !== null || lines.length > 0 || template !== OWN}
      onFinish={sell}
      onCancel={back}
      testId="sell-package"
    />
  );
};

export { SellPackagePage };
