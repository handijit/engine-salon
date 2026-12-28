import { paymentBalance } from "@handijitcom/app-kit";
import { PaymentLines } from "@handijitcom/app-kit/react";
import type { PaymentMethod, PaymentRow } from "@handijitcom/app-kit/react";
import {
  ChipGroup,
  Field,
  FormGridItem,
  formatMoney,
  ReadOnlyValue,
  TotalsList,
} from "@handijitcom/ui";
import type { ReactElement } from "react";
import { useState } from "react";

import { METHOD_OF } from "../kit";

/** What a refund comes to (`billing.refund.preview`, `packages.refund.preview`). */
type RefundTotals = {
  readonly amount: number;
  readonly forgiven: number;
  readonly money: number;
  readonly payments: readonly {
    readonly method: string;
    readonly amount: number;
  }[];
};

type Where = "given" | "kept";
const WHERE: readonly { value: Where; label: string }[] = [
  { value: "given", label: "Geri verdim" },
  { value: "kept", label: "Hesabında kalsın" },
];
const METHODS: readonly PaymentMethod[] = ["cash", "card", "transfer"];

/** The money of a refund: what is to be handed over, and whether it was or stays on the account. */
const useMoneyBack = (
  totals: RefundTotals | null,
  /** Somebody on the books: their money may stay on their account. */
  isNamed: boolean
): {
  readonly fields: ReactElement | null;
  /** What the refund is sent with; null while something is to be chosen or put right. */
  readonly input: () => Readonly<Record<string, unknown>> | null;
} => {
  const [where, setWhere] = useState<Where | null>(null);
  const [isAsked, setAsked] = useState(false);
  /** The ways written by hand, for the sum they were written for. */
  const [typed, setTyped] = useState<{
    readonly money: number;
    readonly lines: readonly PaymentRow[];
  } | null>(null);
  if (totals === null) return { fields: null, input: () => null };
  const { amount, forgiven, money, payments } = totals;
  const chosen = isNamed ? where : "given";
  const lines =
    typed?.money === money
      ? typed.lines
      : payments.map((payment) => ({
          id: payment.method,
          method: METHODS.find(
            (method) => METHOD_OF[method] === payment.method
          ) as PaymentMethod,
          amount: payment.amount,
        }));
  const balance = paymentBalance(money, lines, []);
  const isWhole = balance.remaining === 0 && balance.excess === 0;
  return {
    input: () => {
      if (money === 0) return {};
      if (chosen === "kept") return { keep: true };
      if (chosen === "given" && isWhole)
        return {
          payments: lines.flatMap((line) =>
            line.amount === null || line.amount === 0
              ? []
              : [{ method: METHOD_OF[line.method], amount: line.amount }]
          ),
        };
      setAsked(true);
      return null;
    },
    fields: (
      <>
        <FormGridItem span={12}>
          <TotalsList
            items={[
              { term: "İade edilen", description: formatMoney(amount) },
              ...(forgiven === 0
                ? []
                : [
                    {
                      term: "Borcundan düşen",
                      description: `-${formatMoney(forgiven)}`,
                    },
                  ]),
              {
                term: "Müşteriye vereceğiniz para",
                description: formatMoney(money),
                isTotal: true,
              },
            ]}
          />
        </FormGridItem>
        {money > 0 && isNamed && (
          <FormGridItem span={12}>
            <Field
              label="Bu para"
              isRequired
              error={
                isAsked && chosen === null
                  ? "Parayı geri mi verdiniz, hesabında mı kalsın? Seçin."
                  : undefined
              }
            >
              {({ id }) => (
                <ChipGroup<Where>
                  id={id}
                  label="Bu para"
                  options={[...WHERE]}
                  value={where}
                  onChange={setWhere}
                />
              )}
            </Field>
          </FormGridItem>
        )}
        {money > 0 && chosen === "given" && (
          <FormGridItem span={12}>
            <PaymentLines
              total={money}
              lines={lines}
              onChange={(next) => setTyped({ money, lines: next })}
              methods={METHODS}
            />
            {isAsked && !isWhole && (
              <ReadOnlyValue
                label="Dikkat"
                value={`Yazılanların toplamı ${formatMoney(money)} olmalı.`}
              />
            )}
          </FormGridItem>
        )}
        {money > 0 && chosen === "kept" && (
          <FormGridItem span={12}>
            <ReadOnlyValue
              label="Hesabı"
              value={`${formatMoney(money)} alacaklı olur; sonraki borcundan düşülür.`}
            />
          </FormGridItem>
        )}
      </>
    ),
  };
};

export type { RefundTotals };
export { useMoneyBack };
