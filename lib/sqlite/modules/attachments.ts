import { attachmentOps, pairByAngle } from "@handijitcom/domain-attachment";
import { SALON_RECORD_TYPES } from "@handijitcom/engine-salon";
import { operation, operationTable } from "@handijitcom/engine-kit/sqlite";
import type { OperationTable } from "@handijitcom/engine-kit/sqlite";
import { z } from "zod";

import { id } from "../input";
import type { SalonWorld } from "../world";

/** Where the photos taken from no side in particular meet; the package pairs by a side only. */
const NO_ANGLE = "-";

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
          return {
            pairs: pairByAngle(
              documents.map((document) => ({
                ...document,
                angle: document.angle === "" ? NO_ANGLE : document.angle,
              })),
              { before: "before", after: "after" }
            ).map((pair) => ({
              ...pair,
              label:
                pair.angle === NO_ANGLE
                  ? "açı seçilmedi"
                  : lists.labelOf("photo_angle", pair.angle),
            })),
            // What a new photo may be taken from: the files keep the codes.
            angles: data.db
              .prepare(
                `SELECT i.code AS code, i.label AS label FROM salon_value_item i
                 JOIN salon_value_list l ON l.id = i.list_id
                 WHERE l.code = 'photo_angle' AND i.active = 1 AND i.deleted_at IS NULL
                 ORDER BY i.sort_order, i.id`
              )
              .all(),
          };
        },
      }),
    }),
  };
};

export { attachmentsModule };
