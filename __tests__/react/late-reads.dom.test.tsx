// What a form does while its reads are on their way, after they failed and when a choice changes.
import { fireEvent, screen, within } from "@testing-library/react";
import { expect, test } from "vitest";

import { openProgram, settle, shownText } from "../support/program";
import { tl } from "../support/salon";
import type { Row } from "../support/salon";

const RETRY = "Yeniden dene";
const press = async (name: string | RegExp, scope = screen): Promise<void> => {
  fireEvent.click(scope.getByRole("button", { name }));
  await settle(400);
};
const pick = async (name: RegExp, option: RegExp): Promise<void> => {
  fireEvent.click(screen.getByRole("combobox", { name }));
  await settle();
  fireEvent.click(screen.getByRole("option", { name: option }));
  await settle(200);
};
/** Finds one by typing its name in the picker's own box. */
const find = async (name: RegExp, text: string): Promise<void> => {
  const field = screen.getByRole("combobox", { name });
  fireEvent.click(field);
  await settle();
  fireEvent.change(field, { target: { value: text } });
  await settle(600);
  fireEvent.click(screen.getByRole("option", { name: new RegExp(text, "u") }));
  await settle(200);
};
const type = (label: RegExp, value: string): void => {
  fireEvent.change(screen.getByLabelText(label), { target: { value } });
};
const valueOf = (label: RegExp | string): string =>
  screen.getByLabelText<HTMLInputElement>(label).value;
const page = (): string => shownText() ?? "";
const CLIENT = /^Müşteri/u;
const ADDRESS = /adresi/u;
const IDENTITY = /TC kimlik/u;

const packagesOf = (
  salon: Awaited<ReturnType<typeof openProgram>>["salon"]
) => {
  const service = salon.service("Bakım", 300).id;
  const add = (name: string, price: number, more: object): unknown =>
    salon.add("catalog.package-template", {
      name,
      price: tl(price),
      lines: [{ service, sessions: 5 }],
      ...more,
    });
  add("Uzun paket", 1_500, { max_installments: 3, validity_days: 30 });
  add("Kısa paket", 900, { max_installments: 1 });
};

test("the address written for one client is not sold under another", async () => {
  const { salon, go, hold } = await openProgram();
  packagesOf(salon);
  const ali = salon.client("Ali Eski");
  const veli = salon.client("Veli Yeni");
  await go({ view: "package-sell", client: ali.id });
  await pick(/^Hazır paket/u, /Uzun paket/u);
  await pick(/^Taksit/u, /^2 taksit/u);
  await pick(/^Satan/u, /Belli değil/u);
  type(ADDRESS, "Ali'nin sokağı 1");
  type(IDENTITY, "10000000146");

  // Until the new client's card is there, what it lacks is not known and nothing is sold.
  const release = hold("party.client:get");
  await find(CLIENT, "Veli Yeni");
  await press("Sat ve ödemeyi al");
  expect(page()).toContain("Bilgiler okunuyor.");
  expect(salon.list("packages.package", { search: "veli yeni" }).rows).toEqual(
    []
  );
  release();
  await settle(200);
  expect(valueOf(ADDRESS)).toBe("");
  expect(valueOf(IDENTITY)).toBe("");

  type(ADDRESS, "Veli'nin sokağı 2");
  type(IDENTITY, "10000000146");
  // The same one chosen again changes nothing.
  await find(CLIENT, "Veli Yeni");
  expect(valueOf(ADDRESS)).toBe("Veli'nin sokağı 2");
  await press("Sat ve ödemeyi al");
  await settle(600);
  expect(salon.get("party.client", veli.id)).toMatchObject({
    address: "Veli'nin sokağı 2",
  });
  expect(salon.get("party.client", ali.id)).toMatchObject({ address: null });
}, 60_000);

test("a package's price, day and instalments follow the package; what was typed stays", async () => {
  const { salon, go } = await openProgram();
  packagesOf(salon);
  await go({ view: "package-sell", client: salon.client("Seçen Kişi").id });
  fireEvent.click(screen.getByText("Diğer koşullar"));
  await settle();
  const AMOUNT = /^Tutar/u;
  const EXPIRY = /^Son kullanma/u;
  await pick(/^Hazır paket/u, /Uzun paket/u);
  await pick(/^Taksit/u, /^2 taksit/u);
  expect(valueOf(AMOUNT)).toContain("1.500");
  expect(valueOf(EXPIRY)).not.toBe("");
  await pick(/^Hazır paket/u, /Kısa paket/u);
  expect(valueOf(AMOUNT)).toContain("900");
  expect(valueOf(EXPIRY)).toBe("");
  expect(page()).toContain("Alınacak 900,00 TL");
  // Put together by hand, it has no price of its own yet.
  await pick(/^Hazır paket/u, /kendim/u);
  expect(valueOf(AMOUNT)).toBe("");
  type(AMOUNT, "1250");
  fireEvent.blur(screen.getByLabelText(AMOUNT));
  await pick(/^Hazır paket/u, /Uzun paket/u);
  expect(valueOf(AMOUNT)).toContain("1.250");
}, 60_000);

test("a client picked before the page's own arrives stays; a failed read is said and read again", async () => {
  const { salon, go, hold, breakDown } = await openProgram();
  packagesOf(salon);
  const ali = salon.client("Ali Sayfa");
  salon.client("Veli Seçilen");
  const release = hold("party.client:get");
  await go({ view: "package-sell", client: ali.id });
  await find(CLIENT, "Veli Seçilen");
  release();
  await settle(300);
  expect(valueOf(CLIENT)).toContain("Veli Seçilen");

  const mend = breakDown("catalog.package-template:list");
  const can = salon.client("Can Sayfa");
  await go({ view: "package-sell", client: can.id });
  // The sale half written for the other client is asked about first.
  await press("Sil ve çık");
  await press("Sat ve ödemeyi al");
  expect(salon.list("packages.package", { search: "can sayfa" }).rows).toEqual(
    []
  );
  mend();
  await press(RETRY);
  expect(screen.queryByRole("button", { name: RETRY })).toBeNull();
  await pick(/^Hazır paket/u, /Uzun paket/u);
}, 60_000);

test("the payment asked follows the deposits set off; a typed amount stays", async () => {
  const { salon, go } = await openProgram();
  const client = salon.client("Kapora Veren");
  const service = salon.service("Boya", 500);
  const deposit = (amount: number): unknown =>
    salon.call("billing.deposit.take", {
      client: client.id,
      amount: tl(amount),
      method: "cash",
    });
  deposit(100);
  const id = salon.receipt(client, [service]);
  await go({ view: "receipt", id, isPaying: true });
  const first = within(screen.getByRole("dialog"));
  const amounts = (): string[] =>
    first
      .getAllByRole<HTMLInputElement>("textbox")
      .map(({ value }) => value)
      .filter((value) => /\d/u.test(value));
  expect(amounts()).toEqual([expect.stringContaining("400")]);
  fireEvent.click(first.getByRole("checkbox", { name: /kaporayı düş/u }));
  await settle();
  expect(amounts()).toEqual([expect.stringContaining("500")]);
  expect(first.queryByRole("button", { name: "Veresiye kapat" })).toBeNull();
  const line = first
    .getAllByRole<HTMLInputElement>("textbox")
    .find(({ value }) => value.includes("500")) as HTMLInputElement;
  fireEvent.change(line, { target: { value: "250" } });
  fireEvent.click(first.getByRole("checkbox", { name: /kaporayı düş/u }));
  await settle();
  expect(amounts()).toEqual([expect.stringContaining("250")]);

  // A deposit for all of it leaves no line; taken off, the line comes back.
  deposit(400);
  await go({ view: "till" });
  await go({ view: "receipt", id, isPaying: true });
  const boxes = (): HTMLElement[] =>
    within(screen.getByRole("dialog")).getAllByRole("checkbox", {
      name: /kaporayı düş/u,
    });
  fireEvent.click(boxes()[0] as HTMLElement);
  await settle();
  expect(
    within(screen.getByRole("dialog")).queryByRole("button", {
      name: "Veresiye kapat",
    })
  ).toBeNull();
}, 60_000);

test("a client's cards name no kind until they are read, and say what could not be", async () => {
  const { salon, go, hold, breakDown } = await openProgram();
  const client = salon.client("Kartlı Kişi");
  const release = hold("cards.recent");
  await go({ view: "client", id: client.id, tab: "cards" });
  expect(screen.queryByRole("button", { name: "Eski kaydı ekle" })).toBeNull();
  release();
  await settle(300);
  expect(screen.getByRole("button", { name: "Eski kaydı ekle" })).toBeTruthy();

  breakDown("cards.template:list");
  await go({ view: "clients" });
  await go({ view: "client", id: client.id, tab: "cards" });
  expect(page()).not.toContain("bir kart hazırlayın");
}, 60_000);

test("a card says that its materials could not be read", async () => {
  const { salon, go, breakDown } = await openProgram();
  const client = salon.client("Formül Sahibi");
  salon.add("cards.template", {
    name: "Malzemeli kart",
    kind: "color_formula",
    fields: [{ label: "Not", kind: "text", required: false }],
    services: [{ service: salon.service("Boya", 500).id, required: false }],
    has_materials: true,
  });
  breakDown("catalog.product:list");
  await go({ view: "client", id: client.id, tab: "cards" });
  fireEvent.click(screen.getByRole("radio", { name: /Malzemeli kart/u }));
  await settle();
  await press("Yenisini yaz");
  expect(
    within(screen.getByRole("dialog")).getByText(/okunamadı|yüklenemedi/iu)
  ).toBeTruthy();
}, 60_000);

const READING = "Bilgiler okunuyor.";
/** Why a button is closed, as a screen reader says it; null: it is open. */
const reasonOf = (name: string, scope = screen): string | null => {
  const button = scope.getByRole<HTMLButtonElement>("button", { name });
  return (
    document.getElementById(button.getAttribute("aria-describedby") ?? "")
      ?.textContent ?? null
  );
};

test("someone is not written as left before their open works are read", async () => {
  const { salon, go, hold, breakDown } = await openProgram();
  const person = salon.employee("Giden Usta");
  const leave = async () => {
    await go({ view: "staff" });
    await go({ view: "employee", id: person.id });
    const more = screen.getByRole("button", { name: /Diğer işlemler/u });
    fireEvent.pointerDown(more, { button: 0 });
    fireEvent.click(more);
    await settle();
    fireEvent.click(screen.getByRole("menuitem", { name: "İşten ayrıldı" }));
    await settle(300);
    return within(screen.getByRole("dialog")) as typeof screen;
  };
  const SAVE = "Ayrıldı olarak kaydet";
  const release = hold("staff.leave.preview");
  expect(reasonOf(SAVE, await leave())).toBe(READING);
  release();
  await settle(200);
  expect(reasonOf(SAVE)).toBeNull();

  await press("Vazgeç", within(screen.getByRole("dialog")) as typeof screen);
  const mend = breakDown("staff.leave.preview");
  expect(reasonOf(SAVE, await leave())).toContain("okunamadı");
  mend();
  await press(RETRY);
  await press(SAVE);
  expect(salon.get("staff.employee", person.id)).toMatchObject({
    active: false,
  });
}, 60_000);

test("forms that could not be read are not said to be missing", async () => {
  const { salon, go, breakDown } = await openProgram();
  const client = salon.client("İmza Atan");
  const mend = breakDown("documents.form:list");
  await go({ view: "client", id: client.id, tab: "forms" });
  await press("Form imzalat");
  expect(reasonOf("Formu aç")).toContain("okunamadı");
  mend();
  await press(RETRY);
  expect(reasonOf("Formu aç")).toBe("Formu seçin.");
}, 60_000);

test("the last card is not written twice for a visit", async () => {
  const { salon, go, hold } = await openProgram();
  const client = salon.client("Boya Yaptıran");
  const service = salon.service("Dip boya", 500);
  const template = salon.add("cards.template", {
    name: "Boya kartı",
    kind: "color_formula",
    fields: [{ label: "Not", kind: "text", required: false }],
    services: [{ service: service.id, required: true }],
  });
  salon.call("cards.card.write", {
    client: client.id,
    template: template.id,
    answers: {},
    materials: [],
  });
  const { id } = salon.call<{ id: string }>("calendar.appointment.book", {
    client: client.id,
    items: [{ service: service.id }],
    startsAt: "2026-12-28T13:00",
    override: "Deneme",
  });
  await go({ view: "appointment", id });
  const release = hold("cards.ofAppointment");
  await press("Aynısını kullan");
  expect(reasonOf("Aynısını kullan")).toBe(READING);
  expect(reasonOf("Yaz")).toBe(READING);
  await press("Aynısını kullan");
  release();
  await settle(300);
  expect(
    salon.call("cards.recent", { client: client.id, limit: 10 })
  ).toHaveLength(2);
}, 60_000);

test("the shared tips are shared once and are missed aloud", async () => {
  const { salon, go, hold, breakDown } = await openProgram();
  const cut = salon.service("Kesim", 400);
  salon.pay(salon.receipt("Kapıdan gelen", [cut]), 400, {
    tips: [{ staff: null, amount: tl(70), method: "cash" }],
  });
  const mend = breakDown("billing.tips.pool");
  await go({ view: "day-end" });
  expect(screen.queryByRole("button", { name: "Bahşişi dağıt" })).toBeNull();
  mend();
  await press(RETRY);
  await press("Bahşişi dağıt");
  const dialog = within(screen.getByRole("dialog"));
  for (const box of dialog.getAllByRole<HTMLInputElement>("checkbox"))
    if (!box.checked) fireEvent.click(box);
  const release = hold("billing.tips.pool");
  await press("Dağıt", dialog as typeof screen);
  expect(reasonOf("Bahşişi dağıt")).toBe(READING);
  release();
  await settle(300);
  expect(screen.queryByRole("button", { name: "Bahşişi dağıt" })).toBeNull();
}, 60_000);

test("what the sale found missing is said no more once it is there", async () => {
  const { salon, go } = await openProgram();
  packagesOf(salon);
  salon.client("Ali Eski");
  salon.client("Veli Yeni");
  await go({ view: "package-sell" });
  await press("Sat ve ödemeyi al");
  const NO_CLIENT = "Müşteri seçin.";
  const NO_AMOUNT = "Paketin tutarını yazın.";
  expect(page()).toContain(NO_CLIENT);
  expect(page()).toContain(NO_AMOUNT);
  await find(CLIENT, "Ali Eski");
  expect(page()).not.toContain(NO_CLIENT);
  expect(page()).toContain(NO_AMOUNT);
  await pick(/^Hazır paket/u, /Uzun paket/u);
  expect(page()).not.toContain(NO_AMOUNT);

  const NO_ADDRESS = "Taksitli satışın sözleşmesinde adres yazar.";
  await pick(/^Taksit/u, /^2 taksit/u);
  // Nothing is red before the press.
  expect(page()).not.toContain(NO_ADDRESS);
  await press("Sat ve ödemeyi al");
  expect(page()).toContain(NO_ADDRESS);
  await find(CLIENT, "Veli Yeni");
  expect(page()).not.toContain(NO_ADDRESS);
});

test("a form stands in the menu under where it was opened from", async () => {
  const { salon, go } = await openProgram();
  const client = salon.client("Ali Eski").id;
  const staff = salon.employee("Yapan Usta").id;
  const [{ id: form }] = salon.list("documents.form").rows as [Row];
  const appointment = salon.call<{ id: string }>("calendar.appointment.book", {
    client,
    items: [{ service: salon.service("Boya", 100).id, staff }],
    startsAt: "2026-12-23T13:00",
    override: "Deneme",
  }).id;
  const current = (): string[] =>
    screen
      .getAllByRole("link")
      .filter((link) => link.getAttribute("aria-current") === "page")
      .map((link) => link.textContent);
  await go({ view: "sign", client, form });
  expect(current()).toEqual(["Müşteriler"]);
  await go({ view: "visit-sign", client, form, appointment });
  expect(current()).toEqual(["Takvim"]);
});
