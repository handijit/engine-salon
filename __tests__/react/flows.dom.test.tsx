// What is done in a few presses, over the sample salon in a page.
import { fireEvent, screen, within } from "@testing-library/react";
import { expect, test, vi } from "vitest";

import { onView, openProgram, settle, shownText } from "../support/program";
import { tl } from "../support/salon";

const press = async (name: string | RegExp, scope = screen): Promise<void> => {
  fireEvent.click(scope.getByRole("button", { name }));
  await settle(400);
};
/** An entry of the page's Diğer işlemler. */
const choose = async (name: string): Promise<void> => {
  const more = screen.getByRole("button", { name: /Diğer işlemler/u });
  fireEvent.pointerDown(more, { button: 0 });
  fireEvent.click(more);
  await settle();
  fireEvent.click(screen.getByRole("menuitem", { name }));
  await settle(300);
};

test("an invoice made out to the wrong one is cancelled and made out to another", async () => {
  const { salon, go } = await openProgram();
  const ali = salon.client("Ali Yanlış");
  salon.client("Veli Doğru");
  const id = salon.receipt(ali, [salon.service("Yıkama", 50)]);
  salon.pay(id, 50);
  await go({ view: "receipt", id });
  await press("Fatura kes");
  await choose("Faturayı iptal et");
  const question = within(screen.getByRole("dialog"));
  expect(question.getByText(/doğru kişiye yeniden kesilebilir/u)).toBeTruthy();
  await press("Faturayı iptal et", question as typeof screen);
  expect(
    salon.list("billing.invoice", { search: "yanlış" }).rows
  ).toMatchObject([{ status: "cancelled" }]);
  // The page says so and offers no more to do with it.
  expect(shownText()).toContain("İptal");

  await go({ view: "receipt", id });
  await press("Fatura kes");
  const dialog = within(screen.getByRole("dialog"));
  const field = dialog.getByRole("combobox", { name: /Fatura alıcısı/u });
  fireEvent.click(field);
  await settle();
  fireEvent.change(field, { target: { value: "Veli Doğru" } });
  await settle(600);
  fireEvent.click(screen.getByRole("option", { name: /Veli Doğru/u }));
  await settle();
  expect(
    dialog.getByText("Borç ve ödeme Ali Yanlış hesabında kalır.")
  ).toBeTruthy();
  await press("Fatura kes", dialog as typeof screen);
  expect(salon.detail(id).invoice).toMatchObject({ isDraft: false });
  expect(
    salon.call("billing.invoice.detail", {
      invoice: salon.detail(id).invoice?.id,
    })
  ).toMatchObject({
    client_name: "Ali Yanlış",
    document: { party: { name: "Veli Doğru" } },
  });
}, 60_000);

test("a visit goes from Geldi to its payment; one left half way goes on", async () => {
  const { salon, go } = await openProgram();
  const service = salon.service("Fön", 80);
  const book = (name: string): string =>
    salon.call<{ id: string }>("calendar.appointment.book", {
      client: salon.client(name).id,
      items: [{ service: service.id }],
      startsAt: "2026-12-28T13:00",
      override: "Deneme",
    }).id;
  const first = book("Aylin Kısa");
  await go({ view: "appointment", id: first });
  await press("Geldi");
  await press("Ödemeyi al");
  // The receipt is there with the payment's window over it.
  const paying = within(screen.getByRole("dialog"));
  await press("Ödemeyi al", paying as typeof screen);
  const status = (id: string) =>
    salon.call<{ appointment: { status: string } }>(
      "calendar.appointment.detail",
      { appointment: id }
    ).appointment.status;
  expect(status(first)).toBe("invoiced");

  // Başlat is for who times the work; a visit an older version left there goes on from it.
  const half = book("Berna Yarım");
  await go({ view: "appointment", id: half });
  await press("Geldi");
  await choose("Başlat");
  expect(status(half)).toBe("in_service");
  await press("Ödemeyi al");
  expect(status(half)).toBe("completed");
  const done = book("Canan Bitmiş");
  for (const transition of ["start", "complete"])
    salon.call("calendar.appointment.transition", {
      appointment: done,
      transition,
    });
  await go({ view: "appointment", id: done });
  await press("Ödemeyi al");
  expect(screen.getByRole("dialog")).toBeTruthy();
}, 60_000);

test("a debt late in part is said the same on the client's page and in Borçlular", async () => {
  const { salon, go } = await openProgram();
  const veli = salon.client("Veli Kısmen");
  const cut = salon.service("Kesim", 400);
  salon.pay(salon.receipt(veli, [cut]), 100, { dueOn: "2026-12-30" });
  salon.pay(salon.receipt(veli, [cut]), 0, { dueOn: "2027-06-30" });
  salon.days(11);
  vi.setSystemTime(Date.parse("2027-01-02T09:00:00Z"));
  await go({ view: "client", id: veli.id, tab: "account" });
  expect(
    screen.getByText("700,00 TL borç, gecikmiş 300,00 TL (3 gün)")
  ).toBeTruthy();
  await go({ view: "clients", tab: "debtors" });
  const row = onView(screen.getAllByText("Veli Kısmen"))
    .map((name) => name.closest("tr"))
    .find((each) => each !== null);
  // The days have a column of their own there.
  const said = row?.textContent?.replaceAll("\u00a0", " ");
  expect(said).toContain("700,00 TL borç gecikmiş 300,00 TL");
  expect(said).toContain("3 gün");
}, 60_000);

test("a package is sold on one screen, its contract shown before the payment", async () => {
  const { salon, go } = await openProgram();
  const buyer = salon.client("Derya Paket");
  salon.add("catalog.package-template", {
    name: "Deneme paketi",
    price: tl(1_500),
    max_installments: 3,
    lines: [{ service: salon.service("Bakım", 300).id, sessions: 5 }],
  });
  await go({ view: "package-sell", client: buyer.id });
  // Opened for a client and left as it is, nothing is lost: no question.
  await press("Vazgeç");
  expect(screen.queryByRole("dialog")).toBeNull();
  await go({ view: "package-sell", client: buyer.id });
  const pick = async (name: string, option: RegExp): Promise<void> => {
    fireEvent.click(screen.getByRole("combobox", { name }));
    await settle();
    fireEvent.click(screen.getByRole("option", { name: option }));
    await settle();
  };
  await pick("Hazır paket", /Deneme paketi/u);
  await pick("Taksit", /^2 taksit/u);
  await pick("Satan", /Belli değil/u);
  // What the law asks for is in sight; without it the sale is not made.
  await press("Sat ve ödemeyi al");
  expect(shownText()).toContain("Taksitli satışın sözleşmesinde adres yazar.");
  fireEvent.change(screen.getByLabelText(/adresi/u), {
    target: { value: "Moda Cad. 1" },
  });
  fireEvent.change(screen.getByLabelText(/TC kimlik/u), {
    target: { value: "10000000146" },
  });
  await press("Sat ve ödemeyi al");
  await settle(600);
  const sold = salon.list("packages.package", { search: "derya paket" }).rows;
  expect(sold).toHaveLength(1);
  expect(salon.get("party.client", buyer.id)).toMatchObject({
    address: "Moda Cad. 1",
  });
  expect(shownText()).toContain("satıldı");
  expect(screen.getAllByRole("dialog").length).toBeGreaterThan(0);
}, 60_000);

test("a client's photos and papers are added with their files alone", async () => {
  const { salon, go } = await openProgram();
  const { id } = salon.client("Elif Fotoğraf");
  await go({ view: "client", id, tab: "photos" });
  expect(screen.getByRole("button", { name: "Fotoğraf ekle" })).toBeTruthy();
  expect(screen.getByText("Bütün fotoğraflar ve belgeler")).toBeTruthy();
  expect(screen.queryByRole("button", { name: /Dosyasız ekle/u })).toBeNull();
}, 60_000);

test("two records of one person are merged and taken apart again", async () => {
  const { salon, go } = await openProgram();
  const keep = salon.client("Zerrin Kaya");
  const going = salon.client("Zerrin Kayaa");
  salon.receipt(going, [salon.service("Yıkama", 50)]);
  await go({ view: "client", id: keep.id });
  await choose("Aynı kişiyi birleştir");
  const dialog = within(screen.getByRole("dialog"));
  expect(dialog.getByText(/“Birleştirmeyi geri al” ile/u)).toBeTruthy();
  const field = dialog.getByRole("combobox", { name: /Birleştirilecek/u });
  fireEvent.click(field);
  await settle();
  fireEvent.change(field, { target: { value: "Zerrin Kayaa" } });
  await settle(600);
  fireEvent.click(screen.getByRole("option", { name: /Zerrin Kayaa/u }));
  await settle();
  await press("Birleştir", dialog as typeof screen);
  const receipts = (id: string): number =>
    salon.list("billing.receipt", { filters: { client: [id] } }).total;
  expect([receipts(keep.id), receipts(going.id)]).toEqual([1, 0]);
  expect(screen.getByText("İki kayıt birleştirildi.")).toBeTruthy();

  await choose("Birleştirmeyi geri al");
  const question = within(screen.getByRole("dialog"));
  expect(question.getByText(/Zerrin Kayaa yeniden açılır/u)).toBeTruthy();
  await press("Birleştirmeyi geri al", question as typeof screen);
  expect([receipts(keep.id), receipts(going.id)]).toEqual([0, 1]);
  // Nothing is left to take back, in the message of the merge neither.
  expect(screen.queryByText("İki kayıt birleştirildi.")).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: /Diğer işlemler/u }));
  await settle();
  expect(
    screen.queryByRole("menuitem", { name: "Birleştirmeyi geri al" })
  ).toBeNull();
});

test("the merge window does not wait over the card once the other one was opened from it", async () => {
  const { salon, go } = await openProgram();
  const keep = salon.client("Zerrin Kaya");
  salon.client("Zerrin Kaya");
  await go({ view: "client", id: keep.id });
  await choose("Aynı kişiyi birleştir");
  await press(
    "Zerrin Kaya",
    within(screen.getByTestId("merge-dialog")) as never
  );
  await go({ view: "client", id: keep.id });
  expect(screen.queryByTestId("merge-dialog")).toBeNull();
});

test("an event is opened by its name in the list", async () => {
  const { go } = await openProgram();
  await go({ view: "packages", tab: "events" });
  const list = within(screen.getByRole("table"));
  fireEvent.click(list.getByText("Selin Arslan"));
  await settle(400);
  expect(screen.getByRole("table", { name: "Kişiler" })).toBeTruthy();
});

test("Ctrl+N presses the open screen's own Yeni button, and is Randevu ver where there is none", async () => {
  const { go } = await openProgram();
  const asked = async (): Promise<string | null> => {
    fireEvent.keyDown(document.body, { key: "n", ctrlKey: true });
    await settle(400);
    const dialog = screen.getByRole("dialog");
    const title = within(dialog).getAllByRole("heading")[0]!.textContent;
    fireEvent.keyDown(dialog, { key: "Escape" });
    await settle(400);
    return title;
  };
  await go({ view: "clients" });
  expect(await asked()).toMatch(/^Yeni /u);
  await go({ view: "calendar" });
  expect(await asked()).toBe("Randevu ver");
});

test("a statement begins with what was owed before its days", async () => {
  const { salon, go } = await openProgram();
  const veli = salon.client("Veli Eski", { opening_balance: tl(250) });
  salon.days(70);
  vi.setSystemTime(salon.clock.now);
  const id = salon.receipt(veli, [salon.service("Yıkama", 50)]);
  salon.pay(id, 0);
  await go({ view: "client", id: veli.id, tab: "account" });
  // Open on every day there is nothing before it; the days are chosen by whoever wants them.
  expect(
    screen.queryByRole("row", { name: /Önceki dönemden devreden/u })
  ).toBeNull();
  expect(screen.getByRole("row", { name: /300,00/u })).toBeTruthy();
  const { opening } = salon.call<{ opening: number }>(
    "party.account.statement",
    {
      client: veli.id,
      from: new Date(salon.clock.now).toISOString().slice(0, 10),
    }
  );
  expect(opening).toBe(tl(250));
});

test("a package whose sale was cancelled still says what it was sold for", async () => {
  const { salon, go } = await openProgram();
  const { id } = salon.call<{ id: string }>("packages.sell", {
    client: salon.client("Vazgeçen Kişi").id,
    name: "Bakım paketi",
    lines: [{ service: salon.service("Bakım", 300).id, sessions: 4 }],
    amount: tl(2_345),
  });
  salon.call("packages.cancel", { package: id });
  await go({ view: "package", id });
  expect(shownText()).toContain("2.345,00 TL");
  expect(shownText()).not.toContain("Programdan önce satıldı");

  const old = salon.add("packages.package", {
    client: salon.client("Eski Kişi").id,
    name: "Eski paket",
    service: salon.service("Cilt", 300).id,
    sessions: 3,
  });
  await go({ view: "package", id: old.id });
  expect(shownText()).toContain("Programdan önce satıldı");
}, 60_000);

test("a sale without VAT asks why once, before an invoice is prepared", async () => {
  const { salon, go } = await openProgram();
  const id = salon.receipt(salon.client("Elif Kara"), [
    salon.product("Kitap", 100, { vat_rate: 0 }),
  ]);
  salon.pay(id, 100);
  await go({ view: "receipt", id });
  await press("Fatura kes");
  const dialog = within(screen.getByRole("dialog"));
  await press("Fatura kes", dialog as typeof screen);
  expect(dialog.getByText("KDV istisna kodunu seçin.")).toBeTruthy();
  expect(salon.detail(id).invoice).toBeNull();
  fireEvent.click(dialog.getByRole("combobox", { name: /KDV istisna kodu/u }));
  await settle();
  fireEvent.click(screen.getByRole("option", { name: /^335/u }));
  await settle();
  await press("Fatura kes", dialog as typeof screen);
  expect(salon.detail(id).invoice).toMatchObject({ isDraft: false });
}, 60_000);
