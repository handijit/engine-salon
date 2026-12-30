import { expect, it } from "vitest";

import { DAY, openSalon } from "../support/salon";

it("books a name alone with its phone, or without one", () => {
  const salon = openSalon();
  const cut = salon.service("Saç kesimi", 400);
  salon.employee("Elif Usta");
  const input = (more: object) => ({
    client: null,
    walkInName: "Ayşe",
    items: [{ service: cut.id }],
    startsAt: `${DAY}T15:00`,
    override: "Deneme",
    ...more,
  });
  const book = (more: object = {}) =>
    salon.call<{ id: string }>("calendar.appointment.book", input(more)).id;
  const phoneOf = (appointment: string) =>
    salon.call<{ phone: string | null }>("calendar.appointment.detail", {
      appointment,
    }).phone;
  expect(phoneOf(book())).toBeNull();
  expect(phoneOf(book({ walkInPhone: " " }))).toBeNull();
  const id = book({ walkInPhone: "0532 111 22 33" });
  expect(phoneOf(id)).toBe("+905321112233");
  expect(
    salon.refusal("calendar.appointment.book", input({ walkInPhone: "12" }))
  ).toBe("INVALID");
  // Changed without a word of the phone, it stays; for somebody on the books it goes.
  book({ appointment: id, startsAt: `${DAY}T16:00` });
  expect(phoneOf(id)).toBe("+905321112233");
});

it("keeps a client without a phone", () => {
  const salon = openSalon();
  expect(salon.client("Veli Can", { phone: null })["phone"]).toBeNull();
});
