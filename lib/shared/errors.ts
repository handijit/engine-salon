import type { JsonValue } from "@handijitcom/data";
import { EngineError } from "@handijitcom/engine-kit";
import type { EngineErrorCode } from "@handijitcom/engine-kit";

/** A refusal of the engine: its sentence, on the field it is about when there is one. */
const salonError = (
  code: EngineErrorCode,
  message: string,
  field?: string,
  details?: Readonly<Record<string, JsonValue>>
): EngineError =>
  new EngineError(message, code, {
    fields: field === undefined ? [] : [{ field, message }],
    ...(details === undefined ? {} : { details }),
  });

export { salonError };
