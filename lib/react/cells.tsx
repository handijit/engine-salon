import { discountText, ProgramRefusalError } from "@handijitcom/app-kit";
import { sayError, useEngine } from "@handijitcom/app-kit/program-react";
import { useReadOnly } from "@handijitcom/app-kit/react";
import { formatMoney, RecordLink } from "@handijitcom/ui";
import type { DataTableCellEdit, DataTableColumn } from "@handijitcom/ui";
import { selectCell } from "@handijitcom/ui/table-cells";
import type { ReactElement } from "react";

import type { ReceiptListRow } from "./kit";

// What the engine's tables share about their cells (TASARIM section 6, "Hücre yerinde düzenlenir").

/** price4 of a kuruş: a price's cell is typed in kuruş. */
const PRICE = 100;

/** The columns of a table nothing is edited in; one that says its own reason keeps it. */
const closedColumns = <Row,>(
  reason: NonNullable<DataTableColumn<Row>["readOnly"]>,
  columns: readonly DataTableColumn<Row>[]
): DataTableColumn<Row>[] =>
  columns.map((column) =>
    column.edit !== undefined ||
    column.readOnly !== undefined ||
    column.srLabel !== undefined
      ? column
      : { ...column, readOnly: reason }
  );

/** An amount in a list; nothing is written where there is none. */
const moneyText = (amount: number | null | undefined): string =>
  amount === null || amount === undefined || amount === 0
    ? ""
    : formatMoney(amount);

/** What is still owed stands out. */
const owedText = (amount: number | null | undefined): ReactElement | string =>
  (amount ?? 0) > 0 ? <strong>{moneyText(amount)}</strong> : "";

/** A record's name in its list: a link that opens it. */
const nameLink = (name: string, onOpen: () => void): ReactElement => (
  <RecordLink onOpen={onOpen}>{name}</RecordLink>
);

/** Saves a cell by an operation of the engine's own; a sentence says why it was not saved. */
const saveCell = async (
  work: () => Promise<unknown>
): Promise<string | null> => {
  try {
    await work();
    return null;
  } catch (cause) {
    const [field] = cause instanceof ProgramRefusalError ? cause.fields : [];
    return field?.message ?? sayError(cause);
  }
};

/** What a list says of a discount: what came off, with its share where one was said. */
const discountSaid = (
  amount: number,
  { discount_rate: rate }: Pick<ReceiptListRow, "discount_rate">
): string =>
  amount === 0
    ? ""
    : rate === null
      ? formatMoney(amount)
      : `${formatMoney(amount)} (${discountText({ rate })})`;

/** Whether anything is written: a cell of the engine's own closes with the program (its license). */
const useCanWrite = (): boolean => useReadOnly() === null;

/** Whether a card is used: its badge at rest, the two words when pressed. */
const useActiveCell = <
  Row extends {
    readonly id: string;
    readonly version: number;
    readonly active: boolean;
  },
>(
  /** The record's `save` channel. */
  channel: string,
  onSaved: () => void
): DataTableCellEdit<Row> => {
  const { call } = useEngine();
  const canWrite = useCanWrite();
  return selectCell<Row, string>({
    canEdit: () => canWrite,
    options: [
      { value: "used", label: "Kullanımda" },
      { value: "off", label: "Kullanılmıyor" },
    ],
    value: (row) => (row.active ? "used" : "off"),
    onSave: (row, state) =>
      saveCell(async () => {
        await call(channel, {
          id: row.id,
          version: row.version,
          active: state === "used",
        });
        onSaved();
      }),
  });
};

/** What a person chooses among in a cell; none is the first. */
const NOBODY = "";
const peopleOptions = (
  people: readonly { readonly id: string; readonly name: string }[]
): { value: string; label: string }[] => [
  { value: NOBODY, label: "Seçilmedi" },
  ...people.map(({ id, name }) => ({ value: id, label: name })),
];

export {
  closedColumns,
  discountSaid,
  moneyText,
  owedText,
  nameLink,
  NOBODY,
  peopleOptions,
  PRICE,
  saveCell,
  useActiveCell,
  useCanWrite,
};
