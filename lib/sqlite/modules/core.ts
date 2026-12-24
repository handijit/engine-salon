import {
  DOCUMENT_CHOICE_CHANNELS,
  documentChoiceOps,
} from "@handijitcom/doc-template/sqlite";
import {
  operation,
  operationTable,
  settingsOps,
} from "@handijitcom/engine-kit/sqlite";
import type { OperationTable } from "@handijitcom/engine-kit/sqlite";
import { VALUE_LIST_RECORDS, VALUE_LISTS } from "@handijitcom/engine-salon";
import type { ValueListCode } from "@handijitcom/engine-salon";
import { z } from "zod";

import type { SalonWorld } from "../world";

/** A message text of Ayarlar › Mesaj metinleri: never empty. */
const messageText = z
  .string()
  .trim()
  .min(1, "Mesaj metni boş kalmaz.")
  .max(4000);

/** The rule of a setting's value, by its key; a setting without one keeps any JSON value. */
const schemaOf = (key: string): z.ZodType | undefined =>
  key.startsWith("messaging.text.") ? messageText : undefined;

const outputItem = z.object({
  output: z.string(),
  record: z.string(),
  layout: z.string().optional(),
  params: z.record(z.string(), z.unknown()).optional(),
});

const outputItems = z.object({ items: z.array(outputItem).min(1) });

/** `core`: the settings, the program's words, the value lists and the outputs main asks for. */
const coreModule = ({
  bridge,
  lists,
  operations,
  outputs,
  program,
  settings,
}: SalonWorld): OperationTable => {
  const choices = documentChoiceOps(outputs);
  return {
    ...Object.assign(
      {},
      ...VALUE_LISTS.map((list: ValueListCode, index) =>
        bridge(
          VALUE_LIST_RECORDS[index] as (typeof VALUE_LIST_RECORDS)[number],
          lists.record(list)
        )
      )
    ),
    ...settingsOps(operations, {
      settings,
      schemaOf,
      terms: program.terms,
    }),
    ...operationTable(operations, "core", {
      [DOCUMENT_CHOICE_CHANNELS.get]: operation({
        input: z.unknown(),
        run: choices.get,
      }),
      [DOCUMENT_CHOICE_CHANNELS.save]: operation({
        input: z.unknown(),
        undo: "Belge seçenekleri değişti",
        run: choices.save,
      }),
      "outputs.render": operation({
        input: outputItem,
        run: (item) => outputs.render(item, { keep: false }),
      }),
      // What was just printed or saved as a PDF, kept as it was given (ORTAK section 15).
      "outputs.keep": operation({
        input: outputItems,
        write: true,
        run: ({ items }) => {
          outputs.merge(items);
        },
      }),
      "outputs.merge": operation({
        input: outputItems,
        run: ({ items }) => outputs.merge(items, { keep: false }),
      }),
      "outputs.excel": operation({ input: outputItem, run: outputs.excel }),
    }),
  };
};

export { coreModule };
