import type { RecordServiceRow } from "@handijitcom/engine-kit";
import { CLIENT, salonError } from "@handijitcom/engine-salon";

import type { SalonWorld } from "./world";

/** The row of a client that is there; a removed or unknown one is refused by name. */
const needClient = (
  world: Pick<SalonWorld, "record">,
  clientId: string
): RecordServiceRow => {
  const row = world.record(CLIENT.id).get(clientId);
  if (row === null)
    throw salonError(
      "NOT_FOUND",
      "Müşteri bulunamadı; silinmiş olabilir.",
      "client"
    );
  return row;
};

export { needClient };
