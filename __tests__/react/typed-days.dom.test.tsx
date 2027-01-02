// A date is typed part by part, and each part is a date of its own on the way: what goes with it is
// what the whole date says, not the farthest day passed.
import { act, fireEvent, screen, within } from "@testing-library/react";
import { expect, test } from "vitest";

import { openProgram, settle } from "../support/program";

const box = (name: RegExp): HTMLInputElement =>
  within(screen.getByRole("dialog")).getByLabelText<HTMLInputElement>(name);
/** The days the field tells while one is typed over another: the day, the month, the year digit by digit. */
const typeDays = async (
  name: RegExp,
  days: readonly string[]
): Promise<void> => {
  act(() => box(name).focus());
  for (const value of days) fireEvent.change(box(name), { target: { value } });
  act(() => box(name).blur());
  await settle();
};
const chooseMore = async (name: string): Promise<void> => {
  fireEvent.click(screen.getByRole("button", { name: "Diğer işlemler" }));
  await settle();
  fireEvent.click(screen.getByRole("menuitem", { name }));
  await settle();
};

test("the last day of a leave is not the farthest day passed while its first is typed", async () => {
  const { salon, go } = await openProgram();
  await go({ view: "employee", id: salon.employee("Ali Usta").id });
  await chooseMore("İzin yaz");
  await typeDays(/^İlk gün/u, ["2026-12-04"]);
  await typeDays(/^Son gün/u, ["2026-12-05"]);
  await typeDays(/^İlk gün/u, [
    "2026-12-28",
    "0002-12-28",
    "0020-12-28",
    "0202-12-28",
    "2027-12-28",
    "2027-01-28",
    "2027-01-03",
  ]);
  expect([box(/^İlk gün/u).value, box(/^Son gün/u).value]).toEqual([
    "2027-01-03",
    "2027-01-03",
  ]);
  await typeDays(/^İlk gün/u, ["2026-12-03"]);
  expect(box(/^Son gün/u).value).toBe("2026-12-03");
}, 60_000);

test("an appointment whose day is deleted and typed anew keeps its hour", async () => {
  const { go } = await openProgram();
  await go({ view: "calendar" });
  await settle(400);
  fireEvent.click(screen.getByRole("button", { name: "Randevu ver" }));
  await settle(400);
  fireEvent.change(box(/^Saat/u), { target: { value: "15:30" } });
  await settle();
  await typeDays(/^Gün/u, ["", "2026-12-30"]);
  expect(box(/^Saat/u).value).toBe("15:30");
}, 60_000);
