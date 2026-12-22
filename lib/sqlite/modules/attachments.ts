import { attachmentOps, pairByAngle } from "@handijitcom/domain-attachment";
import { SALON_RECORD_TYPES } from "@handijitcom/engine-salon";
import { operation, operationTable } from "@handijitcom/engine-kit/sqlite";
import type { OperationTable } from "@handijitcom/engine-kit/sqlite";
import { z } from "zod";

import { id } from "../input";
import type { SalonWorld } from "../world";

/** `attachments`: the clients' photos and papers for main, which keeps the files. */
const attachmentsModule = ({
  data,
  hooks,
  lists,
  operations,
  services,
}: SalonWorld): OperationTable => {
  const { attachments } = services;
  hooks.clientSummary.push((clientId) => ({
    photos: (
      data.db
        .prepare(
          `SELECT count(*) AS n FROM attachment_document
           WHERE entity_type = ? AND entity_id = ? AND deleted_at IS NULL`
        )
        .get(SALON_RECORD_TYPES.client, clientId) as { n: number }
    ).n,
  }));
  return {
    ...attachmentOps(attachments),
    ...operationTable(operations, "attachments", {
      "attachments.compare": operation({
        input: z.object({ client: id }),
        run: ({ client }) => {
          const documents = attachments.listDocuments({
            entity: { type: SALON_RECORD_TYPES.client, id: client },
          });
          return pairByAngle(documents, {
            before: "before",
            after: "after",
          }).map((pair) => ({
            ...pair,
            label:
              lists.find("photo_angle", pair.angle ?? "")?.label ?? "Açısız",
          }));
        },
      }),
    }),
  };
};

export { attachmentsModule };
