import type { OperationTable } from "@handijitcom/engine-kit/sqlite";

import { salonError } from "@handijitcom/engine-salon";
import type { SalonWorld } from "./world";

type Card = {
  readonly id?: string | null;
  readonly name?: string;
  readonly phone?: string | null;
  readonly accept?: readonly string[];
};

/**
 * A person's save that asks before a second card is opened under the same name and number. Only the
 * channel a screen writes through asks: an import has its own list of the rows already there.
 */
const askingOfTwins = (
  table: OperationTable,
  channel: string,
  party: SalonWorld["services"]["party"]
): OperationTable => {
  const save = table[channel] as (input: unknown) => unknown;
  return {
    ...table,
    [channel]: (input: unknown) => {
      const { accept = [], ...card } = input as Card;
      if ((card.id ?? null) === null && card.phone) {
        const owner = party.contacts.phoneOwner(card.phone, {
          name: card.name ?? "",
        });
        if (owner?.sameName === true)
          if (!accept.includes("same_person"))
            throw salonError(
              "BLOCKED",
              `${owner.contact.name} aynı telefonla zaten kayıtlı. Yine de ikinci bir kart açılsın mı?`,
              undefined,
              { accept: "same_person" }
            );
      }
      return save(card);
    },
  };
};

export { askingOfTwins };
