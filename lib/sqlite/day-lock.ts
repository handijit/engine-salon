import type { WriteEvent } from "@handijitcom/data/sqlite";
import { salonError } from "@handijitcom/engine-salon";

/** The connections of the files whose last day is being opened again just now. */
const reopening = new WeakSet<object>();

/** Lets `run` open a closed day again: the one way past the lock. */
const throughDayLock = <Result>(
  connection: object,
  run: () => Result
): Result => {
  reopening.add(connection);
  try {
    return run();
  } finally {
    reopening.delete(connection);
  }
};

/**
 * The closed day's lock: a closing stays as it was counted, whoever writes (an operation, an
 * undo, an import). Its money needs no lock of its own: a till's movement is a ledger row, taken
 * back only by a row of an open day.
 */
const createDayLock =
  ({ connection }: { readonly connection: object }) =>
  ({ previous, table }: WriteEvent): void => {
    if (
      table.name === "treasury_session" &&
      previous?.["status"] === "closed" &&
      !reopening.has(connection)
    )
      throw salonError(
        "PERIOD_LOCKED",
        "Bu günün kasası kapandı. Değiştirmek için Geçmiş gün sonları listesinden son gün sonunu geri alın."
      );
  };

export { createDayLock, throughDayLock };
