import { formatDay } from "@handijitcom/app-kit";
import { MessageDialog, useEngine } from "@handijitcom/app-kit/program-react";
import type { MessageAsk } from "@handijitcom/app-kit/program-react";
import { MESSAGE_TEXTS } from "@handijitcom/engine-salon";
import type { ReactElement } from "react";

import { act } from "../kit";
import { timeOf } from "../visit";

/** Whom a message is written to and the ready texts that fit. */
type MessageTo = {
  readonly name: string;
  readonly phone: string | null;
  readonly asks: readonly MessageAsk[];
  /** The visit that is marked reminded once WhatsApp opened or the text was copied. */
  readonly remind?: string;
};

/** "Mesaj yaz": the program sends nothing; WhatsApp opens with the text. */
const Message = ({
  to: { name, phone, asks, remind },
  onClose,
}: {
  readonly to: MessageTo;
  readonly onClose: () => void;
}): ReactElement => {
  const { call } = useEngine();
  const reminded = async (): Promise<void> => {
    if (remind !== undefined)
      await act(() =>
        call("calendar.appointment.reminded", { appointment: remind })
      );
  };
  return (
    <MessageDialog
      texts={MESSAGE_TEXTS}
      asks={asks}
      recipient={{ name, phone }}
      onClose={onClose}
      onOpened={reminded}
      onCopied={reminded}
    />
  );
};

/** The texts about a visit, filled with its day, hour and services; `first` stands first. */
const visitAsks = (
  visit: { readonly startsAt: string; readonly services: string | null },
  first: "appointment" | "appointmentReminder" = "appointment"
): MessageAsk[] => {
  const values = {
    tarih: formatDay(visit.startsAt.slice(0, 10)),
    saat: timeOf(visit.startsAt),
    hizmet: visit.services ?? "",
  };
  const kinds =
    first === "appointment"
      ? ["appointment", "appointmentReminder", "preSession"]
      : ["appointmentReminder", "appointment", "preSession"];
  return kinds.map((kind) => ({ kind, values }));
};

export type { MessageTo };
export { Message, visitAsks };
