import { formatDay, paymentBalance, todayIso } from "@handijitcom/app-kit";
import {
  PaymentLines,
  WriteFormDialog,
  useAcceptQuestion,
} from "@handijitcom/app-kit/react";
import type { PaymentMethod, PaymentRow } from "@handijitcom/app-kit/react";
import { useEngine, useFormSave } from "@handijitcom/app-kit/program-react";
import {
  Checkbox,
  DateField,
  Field,
  FormGrid,
  FormGridItem,
  formatMoney,
  Input,
  MoneyInput,
  ReadOnlyValue,
  Select,
} from "@handijitcom/ui";
import type { ReactElement } from "react";
import { useState } from "react";

import { ClientField, METHOD_OF, useStaff } from "../kit";
import type { Named } from "../kit";
import type { ReceiptDetail } from "../receipt";
import { MethodField } from "./deposit";

/** "Ödeme ekle" starts with the first: the till's own line is cash, the second is the card. */
const METHODS: readonly PaymentMethod[] = ["card", "cash", "transfer"];
/** The tip's choice for the day's shared pool. */
const POOL = "pool";
/** Said on purpose: nobody is named for the work, so nobody earns a share of it. */
const UNKNOWN = "unknown";

/** What cash is kept of the lines, once the change is given back. */
const kept = (
  lines: readonly PaymentRow[],
  change: number
): { method: string; amount: number }[] => {
  let back = change;
  return lines.flatMap(({ method, amount }) => {
    const given = method === "cash" ? Math.min(back, amount ?? 0) : 0;
    back -= given;
    const left = (amount ?? 0) - given;
    return left > 0 ? [{ method: METHOD_OF[method], amount: left }] : [];
  });
};

/**
 * Ödemeyi al: the ways it is paid, the deposits set off, a tip and, for a client on the books,
 * what is left with the day it is to be paid.
 */
const PayDialog = ({
  detail,
  onClose,
  onPaid,
}: {
  readonly detail: ReceiptDetail;
  readonly onClose: () => void;
  readonly onPaid: () => void;
}): ReactElement => {
  const { call, term, lower } = useEngine();
  const staff = useStaff();
  const { receipt, totals, heldDeposits } = detail;
  const [left, setLeft] = useState<ReadonlySet<string>>(new Set());
  const usedOf = (without: ReadonlySet<string>): typeof heldDeposits =>
    heldDeposits.filter(({ id }) => !without.has(id));
  const dueOf = (without: ReadonlySet<string>): number =>
    Math.max(
      0,
      totals.payable -
        usedOf(without).reduce((sum, { amount }) => sum + amount, 0)
    );
  const used = usedOf(left);
  const due = dueOf(left);
  // A package sold in instalments: the down payment now, the rest on the days agreed.
  const plan =
    detail.package === null || detail.package.downPayment === null
      ? null
      : detail.package;
  const askedOf = (without: ReadonlySet<string>): number => {
    const owed = dueOf(without);
    return Math.min(owed, plan?.downPayment ?? owed);
  };
  /** One line for all that is asked; nothing to pay has none. */
  const wholeOf = (
    amount: number,
    method: PaymentMethod = "cash"
  ): readonly PaymentRow[] =>
    amount === 0 ? [] : [{ id: "first", method, amount }];
  const [lines, setLines] = useState(() => wholeOf(askedOf(left)));
  /** The amount asked follows the deposits; one typed by hand or shared out stays. */
  const leave = (next: ReadonlySet<string>): void => {
    const paid = lines.reduce((sum, { amount }) => sum + (amount ?? 0), 0);
    if (lines.length < 2 && paid === askedOf(left))
      setLines(wholeOf(askedOf(next), lines[0]?.method));
    setLeft(next);
  };
  const [tip, setTip] = useState<number | null>(null);
  const performers = [
    ...new Set(detail.lines.flatMap(({ performer }) => performer ?? [])),
  ];
  const [tipFor, setTipFor] = useState<string>(
    performers.length === 1 ? (performers[0] as string) : POOL
  );
  const [chosenTipMethod, setTipMethod] = useState<PaymentMethod | null>(null);
  const tipMethod = chosenTipMethod ?? lines[0]?.method ?? "cash";
  const [dueOn, setDueOn] = useState("");
  const [reason, setReason] = useState("");
  /** Whom what is left is written for, on a receipt of nobody on the books. */
  const [debtor, setDebtor] = useState<Named | null>(null);
  /** Who did what no one was named for; asked, for their share would be lost silently. */
  const [doers, setDoers] = useState<Readonly<Record<string, string>>>({});
  const [isAsked, setAsked] = useState(false);
  const unnamed =
    staff.length === 0
      ? []
      : detail.lines.filter(
          ({ kind, performer }) => kind === "service" && performer === null
        );
  const save = useFormSave(["dueOn", "discountReason"]);
  const ask = useAcceptQuestion();
  const balance = paymentBalance(due, lines, ["cash"]);
  const isNamed = receipt.client !== null;
  const isShort = balance.remaining > 0;
  const needsDebtor = isShort && !isNamed;
  const overDeposit =
    used.reduce((sum, { amount }) => sum + amount, 0) - totals.payable;
  return (
    <WriteFormDialog
      isOpen
      onClose={onClose}
      title={`Ödemeyi al · ${receipt.client_name}`}
      submitLabel={isShort && plan === null ? "Veresiye kapat" : "Ödemeyi al"}
      isSubmitting={save.isSaving}
      isDirty={tip !== null || reason !== "" || dueOn !== ""}
      error={save.error}
      {...(balance.excess > 0
        ? {
            isSubmitDisabled: true,
            submitDisabledReason:
              "Alınan para fiş tutarından fazla; bahşişi ayrı yazın.",
          }
        : {})}
      onSubmit={async () => {
        if (
          (needsDebtor && debtor === null) ||
          unnamed.some(({ id }) => doers[id] === undefined)
        ) {
          setAsked(true);
          return;
        }
        const input = {
          receipt: receipt.id,
          payments: kept(lines, balance.change),
          deposits: used.map(({ id }) => id),
          tips:
            tip === null || tip === 0
              ? []
              : [
                  {
                    staff: tipFor === POOL ? null : tipFor,
                    amount: tip,
                    method: METHOD_OF[tipMethod],
                  },
                ],
          client: needsDebtor ? (debtor?.id ?? null) : null,
          performers: unnamed.flatMap(({ id }) =>
            doers[id] === undefined || doers[id] === UNKNOWN
              ? []
              : [{ line: id, performer: doers[id] }]
          ),
          dueOn: isShort && dueOn !== "" ? dueOn : null,
          discountReason: reason.trim() === "" ? null : reason,
        };
        let isPaid = false;
        await save.run(async () => {
          await ask(async (yes) => {
            await call("billing.receipt.pay", { ...input, ...yes });
            isPaid = true;
          });
        });
        if (isPaid) onPaid();
      }}
      size="standard"
      testId="pay-dialog"
    >
      <FormGrid>
        {heldDeposits.length > 0 && (
          <FormGridItem span={12}>
            <ReadOnlyValue
              label="Fiş tutarı"
              value={formatMoney(totals.payable)}
            />
            {heldDeposits.map((deposit) => (
              <Checkbox
                key={deposit.id}
                label={`${formatDay(deposit.date)} tarihli ${formatMoney(deposit.amount)} kaporayı düş`}
                checked={!left.has(deposit.id)}
                onChange={(event) => {
                  const next = new Set(left);
                  if (event.target.checked) next.delete(deposit.id);
                  else next.add(deposit.id);
                  leave(next);
                }}
              />
            ))}
          </FormGridItem>
        )}
        <FormGridItem span={12}>
          <PaymentLines
            total={due}
            lines={lines}
            onChange={setLines}
            methods={METHODS}
          />
        </FormGridItem>
        {overDeposit > 0 && (
          <FormGridItem span={12}>
            <ReadOnlyValue
              label="Kapora fişten fazla"
              value={`Artan ${formatMoney(overDeposit)} hesabında kalır; sonraki borcundan düşülür.`}
            />
          </FormGridItem>
        )}
        {unnamed.map((line) => (
          <FormGridItem key={line.id} span={6}>
            <Field
              label={`Kim yaptı? · ${line.name}`}
              isRequired
              error={
                isAsked && doers[line.id] === undefined
                  ? "Yapanı seçin; bilinmiyorsa “Belli değil” deyin."
                  : undefined
              }
            >
              {({ id }) => (
                <Select<string>
                  id={id}
                  label={`Kim yaptı? · ${line.name}`}
                  options={[
                    ...staff.map((person) => ({
                      value: person.id,
                      label: person.name,
                    })),
                    { value: UNKNOWN, label: "Belli değil" },
                  ]}
                  value={doers[line.id] ?? null}
                  onChange={(doer) => setDoers({ ...doers, [line.id]: doer })}
                />
              )}
            </Field>
          </FormGridItem>
        ))}
        {needsDebtor && (
          <FormGridItem span={12}>
            <ClientField
              label={`${formatMoney(balance.remaining)} hangi ${lower("client")} borcuna yazılsın?`}
              value={debtor}
              onChange={setDebtor}
              error={
                isAsked && debtor === null
                  ? `${term("client")} seçin ya da tamamını alın.`
                  : undefined
              }
              isRequired
            />
          </FormGridItem>
        )}
        {isShort && plan !== null && (
          <FormGridItem span={12}>
            <ReadOnlyValue
              label="Taksitlere kalan"
              value={`${formatMoney(balance.remaining)}${plan.firstDue === null ? "" : `, ilk taksit ${formatDay(plan.firstDue)}`}`}
            />
          </FormGridItem>
        )}
        {isShort && plan === null && (
          <FormGridItem span={6}>
            <Field
              label="Kalanın ödeme tarihi"
              hint={`${formatMoney(balance.remaining)} veresiye kalır.`}
              error={save.fieldError("dueOn")}
            >
              {(props) => (
                <DateField
                  {...props}
                  min={todayIso()}
                  value={dueOn}
                  onChange={(event) => setDueOn(event.target.value)}
                />
              )}
            </Field>
          </FormGridItem>
        )}
        {detail.isDiscounted && (
          <FormGridItem span={12}>
            <Field
              label="İskonto nedeni"
              error={save.fieldError("discountReason")}
            >
              {(props) => (
                <Input
                  {...props}
                  value={reason}
                  onChange={(event) => setReason(event.target.value)}
                />
              )}
            </Field>
          </FormGridItem>
        )}
        <FormGridItem span={6}>
          <Field label="Bahşiş">
            {(props) => (
              <MoneyInput
                {...props}
                minorDigits={2}
                currency="TL"
                value={tip}
                onChange={setTip}
              />
            )}
          </Field>
        </FormGridItem>
        {tip !== null && tip > 0 && (
          <>
            <FormGridItem span={6}>
              <Field label="Bahşiş kime">
                {({ id }) => (
                  <Select<string>
                    id={id}
                    label="Bahşiş kime"
                    options={[
                      { value: POOL, label: "Ortak havuz" },
                      ...staff.map((person) => ({
                        value: person.id,
                        label: person.name,
                      })),
                    ]}
                    value={tipFor}
                    onChange={setTipFor}
                  />
                )}
              </Field>
            </FormGridItem>
            <FormGridItem span={12}>
              <MethodField
                label="Bahşişin ödeme türü"
                value={tipMethod}
                onChange={setTipMethod}
              />
            </FormGridItem>
          </>
        )}
      </FormGrid>
    </WriteFormDialog>
  );
};

export { PayDialog };
