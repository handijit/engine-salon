import { CollectDialog } from "@handijitcom/app-kit/react";
import { useEngine } from "@handijitcom/app-kit/program-react";
import { formatMoney, toast } from "@handijitcom/ui";
import type { ReactElement } from "react";

import { METHOD_OF } from "../kit";
import type { Named } from "../kit";

/** Tahsil et: the oldest debt closes first; a part may be paid. */
const CollectFor = ({
  client,
  suggested,
  onClose,
  onCollected,
}: {
  readonly client: Named;
  /** What is owed. */
  readonly suggested: number;
  readonly onClose: () => void;
  readonly onCollected: () => void;
}): ReactElement => {
  const { call, print } = useEngine();
  return (
    <CollectDialog
      isOpen
      onClose={onClose}
      suggested={suggested}
      title={`Tahsil et · ${client.name}`}
      onCollect={async ({ amount, method }) => {
        const { id } = await call<{ id: string }>("billing.collect", {
          client: client.id,
          amount,
          method: METHOD_OF[method],
        });
        toast.success(`${formatMoney(amount)} tahsil edildi.`, {
          action: {
            label: "Makbuzu yazdır",
            onClick: () => void print({ output: "payment", record: id }),
          },
        });
        onCollected();
      }}
      testId="collect-dialog"
    />
  );
};

export { CollectFor };
