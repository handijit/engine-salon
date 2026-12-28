import { formatDay, todayIso } from "@handijitcom/app-kit";
import {
  ContentCard,
  NewRecordPage,
  TableCard,
  useNavigation,
  useOnScreen,
} from "@handijitcom/app-kit/react";
import {
  readAll,
  useEngine,
  useLoad,
} from "@handijitcom/app-kit/program-react";
import { addDays, addMonths } from "@handijitcom/date";
import {
  Checkbox,
  DataTable,
  DateField,
  Field,
  FormGrid,
  FormGridItem,
  formatMoney,
  Input,
  MoneyInput,
  Select,
  toast,
} from "@handijitcom/ui";
import type { ReactElement } from "react";
import { useState } from "react";

import { omit } from "@handijitcom/engine-salon";

import { closedColumns } from "../cells";
import { ServicePicker } from "../dialogs/service-picker";
import { ClientField, useWizardSave, useStaff } from "../kit";
import type { ClientRow, Named } from "../kit";
import { NumberField } from "../number-field";
import type { Route } from "../routes";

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

/** "Taksit": paid at once. */
const AT_ONCE = "0";
const OWN = "";
const NOBODY = "";
/** Said on purpose: nobody earns a share of the sale. */
const UNKNOWN = "unknown";
const CONTRACT_NEEDS =
  "Taksitli satışta yasa, sözleşmede yazmasını ister. Bilmiyorsanız “Diğer koşullar”dan sözleşmeyi yazdırmayı kapatın.";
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

/**
 * Paket sat, on one screen: who, which package and in how many instalments; the rest comes filled in
 * under "Diğer koşullar". Sold, its contract is printed and the receipt opens to be paid.
 */
const SellPackagePage = ({
  client: clientId,
}: {
  readonly client?: string;
}): ReactElement => {
  const { call, print, term, lower } = useEngine();
  const navigation = useNavigation<Route>();
  const isOnScreen = useOnScreen();
  const staff = useStaff();
  const today = todayIso();
  /** Whom the seller picked; undefined: still the one the page was opened for. */
  const [picked, setPicked] = useState<Named | null | undefined>(undefined);
  const [template, setTemplate] = useState<string>(OWN);
  const [name, setName] = useState("");
  const [lines, setLines] = useState<readonly Line[]>([]);
  /** Written by hand; undefined: as the ready package says. */
  const [typedAmount, setAmount] = useState<number | null | undefined>(
    undefined
  );
  const [typedExpiry, setExpiresOn] = useState<string | undefined>(undefined);
  const [seller, setSeller] = useState(NOBODY);
  const [cashPrice, setCashPrice] = useState<number | null>(null);
  const [downPayment, setDownPayment] = useState<number | null>(0);
  /** The instalments; 0: paid at once. */
  const [askedCount, setCount] = useState(0);
  const [firstDue, setFirstDue] = useState(addMonths(today, 1));
  const [address, setAddress] = useState("");
  const [identity, setIdentity] = useState("");
  const [isPrinted, setPrinted] = useState(true);
  /** What the last press found; a field put right since says it no more. */
  const [found, setFound] = useState<Readonly<Record<string, string>>>({});
  const save = useWizardSave(["address", "tax_number"]);
  const start = useLoad(async () => {
    const [templates, card] = await Promise.all([
      readAll<Template>(call, "catalog.package-template:list", {
        filters: { active: true },
      }),
      clientId === undefined
        ? Promise.resolve(null)
        : call<ClientRow>("party.client:get", clientId),
    ]);
    return {
      templates,
      client: card === null ? null : { id: card.id, name: card.name },
    };
  }, [clientId]);
  // Left empty, it is named after what is in it.
  const ownName =
    template === OWN && name.trim() === ""
      ? lines
          .map(({ label }) => label)
          .join(" + ")
          .slice(0, 120)
      : name;
  const client = picked === undefined ? (start.data?.client ?? null) : picked;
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
  const templates = start.data?.templates ?? [];
  const chosen = templates.find(({ id }) => id === template) ?? null;
  const most = chosen?.max_installments ?? 36;
  const count = most === 1 ? 0 : Math.min(askedCount, most);
  const amount =
    typedAmount === undefined ? (chosen?.price ?? null) : typedAmount;
  const expiresOn =
    typedExpiry ??
    (chosen === null || chosen.validity_days === null
      ? ""
      : addDays(today, chosen.validity_days));
  const total = amount ?? 0;
  const rest = Math.max(0, total - (downPayment ?? 0));
  const isPlanned = count > 0;
  const plan =
    isPlanned && firstDue !== "" ? planOf(rest, count, firstDue) : [];
  const pickClient = (next: Named | null): void => {
    setPicked(next);
    if (next?.id === client?.id) return;
    // They were the other client's.
    setAddress("");
    setIdentity("");
    setFound(omit(found, "address", "tax_number"));
  };
  const back = (): void =>
    clientId === undefined
      ? navigation.navigate({ view: "packages" })
      : navigation.navigate({
          view: "client",
          id: clientId,
          tab: "packages",
        });
  // What the card lacks is known once this client's own card is read, not the one before.
  const isCardRead = client === null || card.data?.id === client.id;
  const needsAddress = isPlanned && isCardRead && !card.data?.address;
  const needsIdentity = isPlanned && isCardRead && !card.data?.tax_number;

  const problems = (): Readonly<Record<string, string>> => ({
    ...(client === null ? { client: `${term("client")} seçin.` } : {}),
    ...(template === OWN && lines.length === 0
      ? { lines: `En az bir ${lower("service")} ekleyin.` }
      : {}),
    ...(template === OWN && lines.some(({ sessions }) => (sessions ?? 0) < 1)
      ? { sessions: "Seans sayısını yazın." }
      : {}),
    ...(staff.length > 0 && seller === NOBODY
      ? { seller: "Satanı seçin; bilinmiyorsa “Belli değil” deyin." }
      : {}),
    ...(total < 1 ? { amount: "Paketin tutarını yazın." } : {}),
    ...(isPlanned && total > 0 && (downPayment ?? 0) >= total
      ? { downPayment: "Peşinat, paketin tutarından az olmalı." }
      : {}),
    ...(isPlanned && firstDue === ""
      ? { firstDue: "İlk taksitin gününü seçin." }
      : {}),
    ...(isPlanned && cashPrice !== null && cashPrice > total
      ? { cashPrice: "Peşin fiyat, taksitli tutardan çok olamaz." }
      : {}),
    ...(isPrinted && needsAddress && address.trim() === ""
      ? { address: "Taksitli satışın sözleşmesinde adres yazar." }
      : {}),
    ...(isPrinted && needsIdentity && identity.trim() === ""
      ? {
          tax_number: "Taksitli satışın sözleşmesinde kimlik numarası yazar.",
        }
      : {}),
  });
  const wrong = problems();
  const errors: Readonly<Record<string, string>> = Object.fromEntries(
    Object.entries(wrong).filter(([field]) => found[field] !== undefined)
  );
  const errorOf = (field: string): string | undefined =>
    errors[field] ?? save.fieldError(field);
  const buyer = {
    ...(needsAddress && address.trim() !== "" ? { address } : {}),
    ...(needsIdentity && identity.trim() !== ""
      ? { tax_number: identity }
      : {}),
  };

  const sell = async (): Promise<void> => {
    let made = { id: "", receipt: null as string | null };
    await save.attempt(async () => {
      made = await call<{ id: string; receipt: string | null }>(
        "packages.sell",
        {
          client: client?.id,
          template: template === OWN ? null : template,
          name: ownName,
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
          seller: seller === NOBODY || seller === UNKNOWN ? null : seller,
          ...(Object.keys(buyer).length === 0 ? {} : { buyer }),
          plan: isPlanned
            ? { downPayment: downPayment ?? 0, count, firstDue }
            : null,
        }
      );
    });
    toast.success(`${term("package")} satıldı.`);
    const { id: sold, receipt } = made;
    const contract = { output: "package-contract", record: sold };
    if (!isOnScreen() || receipt === null) {
      if (isPrinted) await print(contract);
      if (isOnScreen()) navigation.navigate({ view: "package", id: sold });
      return;
    }
    navigation.navigate({
      view: "receipt",
      id: receipt,
      isPaying: true,
      ...(isPrinted ? { contractOf: sold } : {}),
    });
  };

  return (
    <NewRecordPage
      title={`${term("package")} sat`}
      saveLabel="Sat ve ödemeyi al"
      reads={[start, card]}
      // The client the page was opened for is no change of theirs.
      isDirty={
        (client !== null && client.id !== clientId) ||
        lines.length > 0 ||
        template !== OWN ||
        name !== "" ||
        typedAmount !== undefined
      }
      validate={() => {
        setFound(wrong);
        return Object.keys(wrong).length === 0
          ? null
          : "İşaretli alanları doldurun.";
      }}
      onSave={sell}
      onCancel={back}
      summary={
        isPlanned
          ? `${formatMoney(total)}: ${formatMoney(downPayment ?? 0)} peşin, ${String(count)} taksit`
          : `Alınacak ${formatMoney(total)}`
      }
      moreLabel="Diğer koşullar"
      hasMoreProblem={["firstDue", "cashPrice"].some(
        (field) => errors[field] !== undefined
      )}
      more={
        <FormGrid>
          <FormGridItem span={4}>
            <Field label="Son kullanma" hint="Boş bırakılırsa süresi dolmaz.">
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
          {isPlanned && (
            <>
              <FormGridItem span={4}>
                <Field label="İlk taksit" isRequired error={errors["firstDue"]}>
                  {(props) => (
                    <DateField
                      {...props}
                      min={today}
                      value={firstDue}
                      onChange={(event) => setFirstDue(event.target.value)}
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
          <FormGridItem span={12}>
            <Checkbox
              label="Sözleşmeyi iki nüsha yazdır"
              hint={`${term("client")} imzalar, bir nüshası kendisinde kalır. Sonradan paketin sayfasından da yazdırabilirsiniz.`}
              checked={isPrinted}
              onChange={(event) => setPrinted(event.target.checked)}
            />
          </FormGridItem>
        </FormGrid>
      }
      testId="sell-package"
    >
      <ContentCard title="Satış">
        <FormGrid>
          <FormGridItem span={6}>
            <ClientField
              label={term("client")}
              value={client}
              onChange={pickClient}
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
                    ...templates.map((each) => ({
                      value: each.id,
                      label: `${each.name} · ${formatMoney(each.price)}`,
                    })),
                  ]}
                  value={template}
                  onChange={setTemplate}
                />
              )}
            </Field>
          </FormGridItem>
          {template === OWN && (
            <>
              <FormGridItem span={12}>
                <Field
                  label="Paketin adı"
                  hint="Boş bırakırsanız içindeki hizmetlerin adı yazılır."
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
                          (item as Partial<Line>).sessions ?? FIRST_SESSIONS,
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
                      (line.sessions ?? 0) < 1 ? errors["sessions"] : undefined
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
          {most > 1 && (
            <FormGridItem span={4}>
              <Field label="Taksit">
                {({ id }) => (
                  <Select<string>
                    id={id}
                    label="Taksit"
                    options={[
                      { value: AT_ONCE, label: "Peşin" },
                      ...Array.from({ length: most }, (_, index) => ({
                        value: String(index + 1),
                        label: `${String(index + 1)} taksit`,
                      })),
                    ]}
                    value={String(count)}
                    onChange={(value) => setCount(Number(value))}
                  />
                )}
              </Field>
            </FormGridItem>
          )}
          {isPlanned && (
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
          )}
          {staff.length > 0 && (
            <FormGridItem span={4}>
              <Field label="Satan" isRequired error={errors["seller"]}>
                {({ id }) => (
                  <Select<string>
                    id={id}
                    label="Satan"
                    options={[
                      ...staff.map((person) => ({
                        value: person.id,
                        label: person.name,
                      })),
                      { value: UNKNOWN, label: "Belli değil" },
                    ]}
                    value={seller === NOBODY ? null : seller}
                    onChange={setSeller}
                  />
                )}
              </Field>
            </FormGridItem>
          )}
          {needsAddress && (
            <FormGridItem span={6}>
              <Field
                label={`${term("client")} adresi`}
                hint={CONTRACT_NEEDS}
                isRequired={isPrinted}
                error={errorOf("address")}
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
                hint={CONTRACT_NEEDS}
                isRequired={isPrinted}
                error={errorOf("tax_number")}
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
      </ContentCard>
      {plan.length > 0 && (
        <TableCard title="Taksitler">
          <DataTable<(typeof plan)[number]>
            label="Taksitler"
            rows={plan}
            getRowKey={(row) => String(row.seq)}
            columns={closedColumns<(typeof plan)[number]>("computed", [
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
            ])}
          />
        </TableCard>
      )}
    </NewRecordPage>
  );
};

export { SellPackagePage };
