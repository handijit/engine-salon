// What was a wizard of steps and is one screen: signing a form and the month's prim.
import { fireEvent, screen } from "@testing-library/react";
import { expect, test, vi } from "vitest";

import { openProgram, settle, shownText } from "../support/program";
import { tl } from "../support/salon";

const press = async (name: string | RegExp): Promise<void> => {
  fireEvent.click(screen.getByRole("button", { name }));
  await settle(400);
};
const fill = (name: RegExp, value: string): void => {
  fireEvent.change(screen.getByRole("textbox", { name }), {
    target: { value },
  });
};
/** The sample's month. */
const MONTH = "2026-12";

test("a form is read, answered and signed on one screen; its record is as before", async () => {
  const { salon, go } = await openProgram();
  const answer = vi.spyOn(salon, "answer");
  const child = salon.add("party.client", {
    name: "Ece Kaya",
    phone: "0533 000 11 22",
    birth_date: "2012-05-01",
  });
  const form = salon
    .list("documents.form")
    .rows.find(({ name }) => name === "Sağlık soruları")!;
  await go({ view: "sign", client: child.id, form: form.id });
  expect(screen.queryByRole("button", { name: /İleri/u })).toBeNull();
  const page = screen.getByTestId("sign").textContent ?? "";
  const order = [
    "Bilinen alerjiniz",
    "sağlık bilgilerinin saklanmasına ayrıca izin verdi",
    "Sonuç",
    "İmzalayan",
    "Veli ya da vasi",
    "elle imzalar",
  ].map((text) => page.indexOf(text));
  expect(order).not.toContain(-1);
  expect([...order].sort((a, b) => a - b)).toEqual(order);

  // Everything that had to be answered still has to be, each said where it is missing.
  await press("Kaydet");
  expect(shownText()).toContain("İşaretli alanları doldurun.");
  expect(answer.mock.calls.some(([to]) => to === "documents.sign")).toBe(false);
  fill(/Bilinen alerjiniz/u, "Yok");
  await press("Kaydet");
  expect(shownText()).toContain("18 yaşından küçük");
  fill(/Veli ya da vasi/u, "Can Kaya");
  await press("Kaydet");
  expect(shownText()).toContain("Sonucu seçin.");
  fireEvent.click(screen.getByRole("checkbox", { name: /ayrıca izin verdi/u }));
  fireEvent.click(screen.getByText("Uygun"));
  await press("Kaydet");

  const [, input] = answer.mock.calls
    .filter(([to]) => to === "documents.sign")
    .at(-1)!;
  expect(input).toEqual({
    form: form.id,
    client: child.id,
    appointment: null,
    service: null,
    answers: expect.any(Object) as unknown,
    healthConsent: true,
    outcome: "suitable",
    photoKeep: false,
    photoPublish: false,
    signerName: "Ece Kaya",
    guardianName: "Can Kaya",
    signature: null,
  });
  expect(Object.values((input as { answers: object }).answers)).toContain(
    "Yok"
  );
  expect(salon.call("documents.ofClient", { client: child.id })).toMatchObject([
    { isOnPaper: true },
  ]);
}, 60_000);

/** The sample with one more sale of a person's own. */
const paying = async () => {
  const opened = await openProgram();
  const { salon } = opened;
  const usta = salon.employee("Hakan", { earning_model: "commission" });
  const sold = salon.receipt(salon.client("Aylin Perma"), [
    salon.service("Perma", 1_000),
    { performer: usta.id },
  ]);
  salon.pay(sold, 1_000);
  return { ...opened, usta };
};
const month = (salon: Awaited<ReturnType<typeof paying>>["salon"]) =>
  salon.call<{ period: { status: string; totalAmount: number } | null }>(
    "commission.month",
    { month: MONTH }
  ).period;

test("the month's prim is seen without being written and approved in one press", async () => {
  const { salon, go, usta } = await paying();
  const answer = vi.spyOn(salon, "answer");
  await go({ view: "commission" });
  expect(
    screen.getAllByLabelText<HTMLInputElement>(/^Ay/u).map(({ value }) => value)
  ).toContain("Kasım 2026");
  await go({ view: "commission", month: MONTH });
  const wizard = screen.getByTestId("commission-wizard");
  expect(wizard.textContent).toContain("Hakan");
  expect(wizard.textContent).toContain("Toplam prim");
  expect(wizard.textContent).toContain("ay kilitlenir");
  expect(month(salon)).toBeNull();
  expect(
    screen.queryByRole("button", { name: "Prim dökümünü yazdır" })
  ).toBeNull();
  await press("Primi onayla");
  expect(month(salon)).toMatchObject({
    status: "approved",
    totalAmount: tl(1_060),
  });
  expect(
    answer.mock.calls.map(([to]) => to).filter((to) => /period\./u.test(to))
  ).not.toContain("commission.period.compute");
  const { rows } = salon.call<{ rows: { kind: string; signed: number }[] }>(
    "personnel.ledger",
    { staff: usta.id }
  );
  expect(rows).toMatchObject([{ kind: "commission", signed: tl(200) }]);
  // The approved month can be printed.
  await go({ view: "commission", month: MONTH });
  expect(
    screen.getByRole("button", { name: "Prim dökümünü yazdır" })
  ).toBeTruthy();
}, 60_000);

test("a month version 1.1.1 computed and left waiting opens and is approved", async () => {
  const { salon, go } = await paying();
  salon.call("commission.period.compute", {
    startsOn: `${MONTH}-01`,
    endsOn: `${MONTH}-31`,
  });
  expect(month(salon)?.status).toBe("computed");
  await go({ view: "commission", month: MONTH });
  await press("Primi onayla");
  expect(month(salon)?.status).toBe("approved");
}, 60_000);
