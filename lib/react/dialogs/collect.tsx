import { CollectDialog, useAcceptQuestion } from "@handijitcom/app-kit/react";
import { useEngine } from "@handijitcom/app-kit/program-react";
import { formatMoney, toast } from "@handijitcom/ui";
import type { ReactElement } from "react";

import { METHOD_OF } from "../kit";
import type { Named } from "../kit";

/** Tahsil et: the oldest debt closes first; a part may be paid. */
const CollectFor = ({
  client,
  suggested,
  owed = suggested,
  what,
  onClose,
  onCollected,
}: {
  readonly client: Named;
  /** What is owed. */
  readonly suggested: number;
  /** All that is still owed, when what is asked is a part of it. */
  readonly owed?: number;
  /** What the money is asked for: "2. taksit". */
  readonly what?: string;
  readonly onClose: () => void;
  readonly onCollected: () => void;
}): ReactElement => {
  const { call, print } = useEngine();
  const ask = useAcceptQuestion();
  return (
    <CollectDialog
      isOpen
      onClose={onClose}
      suggested={suggested}
      title={[
        "Tahsil et",
        client.name,
        ...(what === undefined ? [] : [what]),
        ...(owed > suggested ? [`kalan borç ${formatMoney(owed)}`] : []),
      ].join(" · ")}
      onCollect={async ({ amount, method }) => {
        const input = { client: client.id, amount, method: METHOD_OF[method] };
        const taken = await ask((yes) =>
          call<{ id: string }>("billing.collect", {
            ...input,
            ...yes,
          })
        );
        if (taken === null) return;
        toast.success(`${formatMoney(amount)} tahsil edildi.`, {
          action: {
            label: "Makbuzu yazdır",
            onClick: () => void print({ output: "payment", record: taken.id }),
          },
        });
        onCollected();
      }}
      testId="collect-dialog"
    />
  );
};

export { CollectFor };
