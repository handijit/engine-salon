import { z } from "zod";

/** The operations' inputs: a record's id, a day, an amount in kuruş. */
const id = z.string().min(1, "Seçin.");
const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Tarih yazın.");
const kurus = z
  .number()
  .int()
  .min(1, "Tutar sıfırdan büyük olmalı.")
  .max(100_000_000_000);
/** An operation that asks for nothing. */
const nothing = z.object({}).optional();
const reason = z.string().trim().min(1, "Nedenini yazın.").max(300);

export { day, id, kurus, nothing, reason };
