# Changelog

All notable changes to this package are documented here. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and the package follows
[Semantic Versioning](https://semver.org/).

## [Unreleased]

## [1.2.1] - 2027-01-02

### Fixed

- A long name or description takes a second line wherever an amount stands after it: the receipts and invoices of the
  till, a client's open debts and visits, the lists of clients, packages, instalments and event files, and what the
  cabins used. The amounts no longer leave the window at 1280 pixels; `host/tests/tables.e2e.ts` fills every such column.
- The first day of a leave typed by keyboard no longer leaves its last day at the farthest day passed on the way: 28.12.2026
  typed over 02.01.2027 wrote a leave up to 28.12.2027. A leave of one day stays one; of more days the last one moves only
  when the first is past it.
- The hour chosen for an appointment stays when its day is deleted and typed anew.

### Changed

- Requires @handijitcom/app-kit ^8.40.0, @handijitcom/domain-treasury ^3.21.2 and @handijitcom/ui ^4.36.3.

## [1.2.0] - 2026-12-31

What somebody who knows no computers gets wrong at the till: it is asked about, said, or put right in its place.

### Added

- Open records stand in tabs, each as it was left (its search, filter and what is typed), named by its record and its
  person; the bottom bar shows the figures of `bar` under every screen, and each opens its list as it is counted.
- `dashboard.bar` and the program's `bar`: the bottom bar's figures (visits and income of the day, what is owed), each the
  total of the list it opens.
- The tab "Bütün fişler" on Kasa.
- What is given back asks where the money goes, "Geri verdim" or "Hesabında kalsın", for a refund, a package given up and
  a cancelled sale; an appointment cancelled with a deposit asks the same of it, or "İade edilmez". None is chosen beforehand.
- A session written off a package by mistake is taken back on the package's page.
- Who did or sold a line of a closed receipt is put right on the receipt; the commission follows, in the month it is still open in.
- Collecting, paying and selling a package say what is left before they are saved.
- What is unusual is a question, answered by pressing again (`details.accept`, sent back as `accept`): more collected than
  is owed, a refund the till does not hold, a count 1.000 lira or more off, more of a product than the stock has (once its
  stock was entered).
- "Son gün sonunu geri al" on "Geçmiş gün sonları" (`treasury.session.reopen`); closed again, the day has a paper of its
  own.
- An approved month's prim is opened again until it is paid, and says what was done after its approval
  (domain-commission 1.7).
- The company's bank accounts (Ayarlar › Firma, engine-kit 2.30) are printed on what asks for money: the contracts and what is left of a package.
- A new card with the name and number of one already there is a question (`same_person`), not a second card.
- Every output names its file: whose it is, what it is, and which one or which days (doc-template 1.9).
- A debt is written on somebody by hand ("Borç yaz"), with a day and a due day if there is one; it is corrected and taken
  back from the statement, and what was paid of it stays theirs.
- One discount for the whole of a receipt, an amount or a percent ("İskonto uygula"), told apart on the paper.
- One field for who a visit or a receipt is for: picked from the clients, or a name typed for somebody without a card.

### Changed

- A statement shows the newest movement first on the screen; the paper and the Excel file go on from the oldest.
- Takvim keeps the day looked at; the bar and Bugün open it on today.
- Bugün says the amount of an open receipt and of a late debt at the end of its row.
- Account statements open with every movement, the newest state at the end; a period is chosen by whoever wants one.
- A receipt, an invoice and a delivery slip tell their own total, what was paid for it and what is left; the client's
  older debts are on the account statement only. A paper given before prints again as it was.
- A sale given back is "İade edildi" or "Kısmen iade", not "Ödendi", and the statement shows what was sold, paid and
  given back on their own days.
- A reason is asked for a cancellation, never demanded.
- Somebody with no skill marked does every service: the first appointment asks for no skill to be set up.
- The seller of a package is said, or "Belli değil"; nobody is written as it without a word.
- The question window is app-kit 8.31's: "Düzelt" is the main button and goes back to the field, "Evet, yine de" writes.
- An invoice is named on the line of what it was cut for, "Fiş … · Fatura …"; it has a line of its own only when it is made out to another or was cancelled on a later day.
- The package is larger, the data process 147 kB and the screens 109 kB gzip: debts by hand, money handed back, records
  taken back in their place, the tabs and the bottom bar are what it grew by.
- app-kit 8.38 (react 19.2), report 1.9, ui 4.35, engine-kit 2.33, electron 2.9, doc-template 1.9, domain-party 1.28,
  domain-treasury 3.21, domain-commercial-document 2.32, domain-commission 1.8, domain-employee 1.11.
- Money paid on the account says how it was paid, "Tahsilat · Nakit …".
- Lists tell the job, the money and the phone without opening the record; a long note wraps in its cell.
- Every page opens on the first of its tabs.
- "Gün sonu" on Kasa is a button beside "Yeni fiş": it opens a page of its own, not a tab of the list.
- A refund with nothing written says what to write when it is sent, instead of a greyed button.
- What is handed back in cash and the till does not hold is asked about on every path; a record written by mistake is taken
  back without a question, for no money changed hands.
- A statement has a row for each thing sold, paid and given back, in the words of what it was; the staff's has the days.
- A prim paid from a till that does not hold it asks first.

### Fixed

- A guided tour shows every step also when its page was left open on another tab; the step was skipped.
- A visit looked at over Takvim no longer waits there after its client, its receipt or its form was opened from it.
- The merge window no longer waits over the card after the record that looks the same was opened from it.
- A long customer name on the 80 mm receipt breaks inside the paper; it ran off it and was cut (domain-pos 1.3.2).
- The tabs of a page stay where they are from tab to tab in a low window (app-kit 8.36.3).
- **Instalments of a package that was given back could still be collected**: they are "İptal" and nothing is owed for them.
- **The refund window named another sum than was given back**: it says the money really taken, and what only leaves the debt apart.
- The statement showed a sum nobody paid as paid once a package was given back.
- Sessions left of a closed package were still counted in the report.
- The reason written for a clash of one hour was sent along with another hour.
- Steps of an appointment given up are "Yapılmadı", not "Planlandı".
- A statement's totals are those of the rows it shows.
- The colour card prints the amounts of its mixture and leaves out what was not answered.
- A day's end was named after the day it was closed on, not the day it is of.

### Migration

- Schema step 5 adds one empty column (`salon_commission_split.reversed_by`); what is written stays as it is.

## [1.1.8] - 2026-12-28

### Fixed

- **The invoice of a receipt with a line at 0 % VAT could not be issued**: GİB's reason ("KDV istisna kodu") was required
  and there was nowhere to write it. "Fatura kes" of a receipt asks for it once, before anything is prepared, for every
  line that has none; none is suggested. A card at 0 % may say it beforehand, beside its VAT rate, and "KDV istisna kodu" of a draft writes it line
  by line (domain-commercial-document 2.28).
- What still waits for a client follows their card, in the step that saves it: the name, address, tax number, e-mail and phone of a draft and
  of an open receipt, the name of a visit to come, of an event and of an application. It kept the old
  values, and an invoice could be issued to them.
- The same as two cards are made one, and each has their own again as it is taken back, also when the card that stayed
  was renamed meanwhile. What was issued or finished says what it said, and what is written otherwise by hand stays.
- An invoice prepared from an older receipt, a return's too, says the card as it is that day.
- A file of an earlier version is put right once, as it is opened: only what the journal proves was the card's own.

## [1.1.7] - 2026-12-27

### Fixed

- **"Geri al" of a staff import deleted people whom appointments, receipts, tips, packages or clients named**, though
  "Sil" refuses them. It asks the same now: who was named since stays, with the reason said, and the others go with their
  place in the plan, which used to stay open.
- In a file where an older version did so, the receipt, the package and the client's page open again with that person's
  name, their appointments are back in the calendar on their own column, and no new one is planned for them.
- **A removed receipt, a cancelled package sale or a removed client no longer holds the person it named**: they can be
  removed, and one who leaves is not told of clients that are gone. A receipt or a client brought back still says the
  name. The same for the body regions and roles that only a removed service, package template or person had; an entry
  comes back with the record that names it.
- The same for the alert kinds, photo angles, card templates and forms only a removed client's papers named. With the
  client back, their alerts, photos and cards have their names again; a signed form opens with its own words.
- **A card template or a form could not be written under the name of one that was removed or renamed.**
- What an import taken back and "Sil" ask no longer goes through every package, every hold of the calendar or every
  product; only the receipts' lines are walked for a person, once (0.1 s in 500,000).
- **"Paket sat" kept saying "Müşteri seçin." and "Paketin tutarını yazın." after the client and the package were
  chosen**; a field put right says it no more, and another client's address and identity are not asked for in red.
- A form opened from a client's card stands under "Müşteriler" in the menu; it stood under "Takvim".

## [1.1.6] - 2026-12-27

### Changed

- Requires `@handijitcom/app-kit` 8.27.0, `@handijitcom/domain-employee` 1.8.1,
  `@handijitcom/domain-treasury` 3.18.3 and `@handijitcom/config` 1.10.0.

### Fixed

- **A package's instalment sale could write one client's address and identity number on another's card and contract**, when
  the client was changed after they were typed. They go with the client, and nothing is sold until the new client's card
  is read. A client picked before the page's own had arrived is no longer replaced by it.
- A ready package's price, last day and instalments follow the package chosen; a price typed by hand stays. Before, the
  last package's price and day stayed on a package put together by hand.
- "İşten ayrıldı" waits for the works left behind, and says so when they cannot be read. It used to save without a word.
- "Ödemeyi al": the amount follows the deposits set off. Taking one off left the old amount and turned the payment into a
  debt; a typed amount stays.
- "Aynısını kullan" and "Yaz" on a visit's card wait until the card written is read, so none is written twice.
- "Form imzalat", a client's cards, a card's materials and the day end's shared tips say what could not be read instead of
  looking empty; "Eski kaydı ekle" and "Yenisini yaz" come once it is known which kind of card is the client's.
- Choosing the same client again in a form's client field no longer clears it.
- The page of a package whose sale was cancelled says what it was sold for, not "Programdan önce satıldı".

## [1.1.5] - 2026-12-26

### Changed

- Requires `@handijitcom/ui` 4.26.1, `@handijitcom/app-kit` 8.25.2, `@handijitcom/domain-commission` 1.6.2,
  `@handijitcom/domain-commercial-document` 2.27.0, `@handijitcom/domain-treasury` 3.18.2,
  `@handijitcom/electron` 2.8.1 and `@handijitcom/report` 1.8.3.

### Fixed

- A button that writes, prints or opens by the press alone is at work until the answer and takes no second press: the
  visit's and the receipt's steps, "Kaldır", "Çıkar", "Yeniden aç", "Aynısını kullan", "Fişini aç", the prints, the
  actions in ⋯, a row that prints when pressed, and a package's sale until its contract is ready.
- A month's prim by what was collected asks for the credit sales at once instead of one by one, and looks up approved
  months, refunds and session counts only for the sales that can have them. The amounts are the same.
- **A credit sale's prim was paid twice after its rule was changed** from "with the sale" to "as the money comes in". The
  approved month had paid the whole prim with the receipt, and the next month paid it again for what had been collected.
  Example: 1.000 TL sold, 400 TL collected, 20 %: December paid 200 TL and January 80 TL more; January now pays nothing for
  it. So a month that is not approved yet may show less than before. A refund of such a sale is taken off as it was paid.
  Approved and paid months, their statements and the staff's accounts stay as they are.
- The invoices' "e-Belgesi girilmemiş" filter, their states and their order by name read only the page's invoices: with 60.000 of
  them the filter took seconds. The invoices found are the same.
- "Çalışan performansı" reads the receipts of its days only: with years of receipts a month took as long as all of them.
  The rows are the same.

## [1.1.4] - 2026-12-26

### Changed

- "Form imzala" is one screen: the text, the questions, the result, the names and the signature under one another. What
  must be answered and what is kept are the same.
- "Ayın primini hesapla" is one screen (`@handijitcom/domain-commission` 1.6.1): a month is shown without being written
  and is computed and approved by "Primi onayla". An approved month prints its statement from there.
- The day end is one screen (`@handijitcom/domain-treasury` 3.18.0): the count, the difference and its reason with
  "Kasayı kapat" under them.

### Fixed

- A month's commission of a salon with years of receipts reads that month's receipts only. The amounts are the same.

## [1.1.3] - 2026-12-26

### Changed

- Needs `@handijitcom/domain-scheduling` 1.6.0 and `@handijitcom/app-kit` 8.25.0.
- Çalışan performansı has a refund on its own day, below zero, as Satış has it; the job goes with the last of the line.
- Ctrl+N presses the open screen's own "Yeni …" button; where there is none it is Randevu ver.
- A client's statement begins with what was owed before its days ("Önceki dönemden devreden"), as the printed one does.

### Fixed

- The report of a day gone by does not change afterwards:
  - A receipt opened one day and closed another is a sale of the day it closes, in the reports, the commission, the
    client's debt and visits and on the printout. It was written on the day it was opened. Receipts closed before keep
    their day.
  - A card written, put right or removed after the day of the sale changes the cost in Hizmet ve ürün kârlılığı on the
    day it is done, as in Kullanılan malzeme (`salon_cost_change`). The changes made before this version stay in the
    sale's day: which day they were made on is not known.
  - A change of the working hours leaves the occupancy of the days before as it was, and a place, a device or a person
    taken off the list stays in the days they were there.
  - An invoice cancelled on a later day keeps its line in the client's statement, and has another on the day it was
    cancelled.

## [1.1.2] - 2026-12-26

### Changed

- `packages.installments.due` answers a page (`{ rows, total }`; `search`, `offset`, `limit`) and Paketler › Taksitler
  shows more on demand like the other lists; its search finds a telephone number too. It has no `to` any more.
- Needs `@handijitcom/domain-billing-schedule` 1.6.0.

### Fixed

- Bugün and Taksitler read the instalments of every package at once. They worked out one plan after another, each
  reading every sale: with 2,400 packages Bugün took two seconds, with 20,000 now a quarter of one. Bugün counts the
  day's receipts by their day too, no longer by reading every closed one.
- A package sold by instalments is late by its late instalments alone, on every screen and in the debtors report. Its
  debt had the day of the next instalment as a whole; it is due in its instalments now (domain-party 1.25), and a day
  the user gives the debt takes their place. A file made before has them written once, when it is opened.

## [1.1.1] - 2026-12-26

### Changed

- The box of Bugün with those who came is "İçeride" (it was "Salonda"): the word fits a hairdresser's and a beauty
  centre's.
- `party.account.state` gives `overdueAmount` (it was `overdue`), as domain-party 1.24 counts it.

### Fixed

- A debt late in part is not said to be late as a whole: Bugün, the client's page, the receipt's client card and
  Borçlular tell the late part and its days beside the whole debt.

## [1.1.0] - 2026-12-25

### Added

- Every value a person fills is written in its table cell: the lists, a receipt's lines (with a line's discount), an
  event's people and steps, absences, a debt's due day, a device's counter and the follow-ups' measures. Their dialogs are
  gone. Every other column says why it is closed.
- `staff.absence.save`: an absence's days, hours and note change at once; the old ones stay when the new are refused.
- A receipt's VAT is told by rate when it has several.
- Ayarlar › Firma › KDV oranı: the rate of every card without one of its own (`company.vat_rate`, 20 %). A line keeps the
  rate it was written with.
- `billing.invoice.cancel`: an issued invoice is cancelled and stays in the list with "İptal"; its receipt, debt, payment,
  stock and commission do not change and another invoice is made out. `billing.invoice.draft` takes a `client`: who the
  invoice is made out to when it is not the receipt's own (`salon_cancelled_invoice`).
- Birleştirmeyi geri al, in a client's Diğer işlemler and beside the message of a merge: the client that went opens again
  with their visits, packages, forms, photos and debts, until something new is written for the one that stayed
  (`party.duplicates.merged`, `party.duplicates.unmerge`). The follow-ups the day's scan opens do not count, and are
  found again for both. A merge made before 1.1.0 is not offered.

### Changed

- A visit goes from Geldi to Ödemeyi al: `billing.receipt.open` completes it and opens its receipt in one transaction,
  and the payment's window comes with it. Başlat is in Diğer işlemler, for who times the work. A required form still to
  be signed is asked for before the work. A step nobody started keeps no start.
- Paket sat is one screen (`NewRecordPage`) with "Sat ve ödemeyi al"; its contract is shown, then the payment. What the
  contract says of the buyer is written with the sale (`packages.sell` `buyer`).
- The VAT rate of a service and a product is optional, in the closed "Diğer bilgiler" of its form. Schema step 3 takes the
  company's rate off the cards that have the same one.
- Goods receipt asks the VAT once, under its lines, as the supplier's paper has it. A delivery keeps its prices, rates and
  VAT (`salon_goods_line`, schema step 2); they followed the card's rate.
- Someone who left is not offered in a form or a cell; their name stays where it is written.
- `color_role`, which nothing wrote, is dropped from three tables; the rows of a shipped file stay.
- A client's photos and papers are added as files (domain-attachment 2): a paper without one is not offered, as the
  salon follows no paper's expiry day.
- A row whose cell was written stays in its place when it no longer fits the open tab, filter or search, until that changes
  (app-kit 8.22).
- What is taken back on a later day is told on both days: a tip and a used material stay on their own day in Bahşiş, Çalışan
  performansı and Kullanılan malzeme and come off on the day they were taken back; the pair of one day is on neither. A
  person's account keeps the tip, a payment or an expense and has "Bahşiş iptali" on the later day, and the till's day end takes it off. A month's
  prim by what was collected keeps a payment taken back after it; the next month takes it off.
- A sale's debt that changes later is written on the day of the change: the days before keep what was owed, the debt its
  first day and its due day. So is one first owed on a later day: of a receipt opened the day before, or whose payment
  was taken back. "Önceki borcu" corrected later does the same, and an account's statement shows a payment taken back
  later on both days (domain-party 1.23).
- Borçlular and "Paketler ve kalan seanslar" always say how things stand today; neither asks for a day.
- `goodsPaper`, `goodsSums` and `GoodsLineInput` are domain-commercial-document's; the engine exports no copy.
- Needs app-kit ^8.22.0, ui ^4.25.0, data ^2.19.0, engine-kit ^2.28.0, domain-attachment ^2.0.0,
  domain-billing-schedule ^1.4.0, domain-commercial-document ^2.26.0, domain-party ^1.23.2, domain-employee ^1.8.0, domain-product ^4.0.1,
  domain-stock ^2.8.1 and domain-treasury ^3.16.0.

### Fixed

- A program that is read-only for want of a valid license opens no form by a key or a link: Randevu ver, Kapıdan gelen,
  Mal kabul yap, Paket sat, a form to sign and the import say why instead.
- An event's name in Organizasyonlar opens its file; it opened the client, and the day beside it is written in its cell.
- What is done between 00:00 and 03:00 is the new day's: a package's session, a freed hour's offer and the day a consent
  was taken back on.
- Paket sat opened from a client or an application asks nothing when it is left untouched; a name or an amount written
  there is not dropped without a question.
- A visit of ten minutes shows its line whole in the calendar.
- The used materials, the deliveries, the follow-ups, a refund's part of a prim, a client looked for by phone and the count of new
  applications read an index, not the whole table. A month of the calendar reads the alerts of the clients who
  have one.

## [1.0.6] - 2026-12-24

### Fixed

- "Fark" of the closed days is a column of words ("Fark yok", "Eksik 5,00 TL"), no longer marked as an amount.

## [1.0.5] - 2026-12-24

### Fixed

- A client's statement has its name at its head, "Hesap dökümü"; the place beside the letterhead was empty.
- An event's contract says the day it is drawn up beside its name; it said the event's day there.
- An application record and an event's plan call the client as the program does ("DANIŞAN").

## [1.0.4] - 2026-12-24

### Added

- Ayarlar › Belge seçenekleri (doc-template 1.7, ORTAK section 15): the company chooses the logo, the phone and
  a note under what it prints from then on; what was issued stays as it was. The signature boxes and an
  invoice's VAT are always printed and not offered. What a client signs keeps the firm's phone and takes
  no note, nor do the salon's own papers.

### Fixed

- A contract or a form only looked at is not kept: it follows its record until it is printed or saved as a
  PDF (`outputs.keep`, app-kit 8.18).
- The statement given to a client calls them as the program does ("Danışan").
- The calendar reads the days it shows, by their index: it read every appointment the file has held
  since its first year. So do the list of appointments of a day and, with domain-scheduling 1.5, the
  search for a free time and the check a booking makes.
- A closed day without a difference says "Fark yok" in the list of past days, as its report does
  (domain-treasury 3.12).
- No list stops in silence where the rest cannot be reached: the closed days and the deliveries past the
  200th, a client's cards past the 100th, the birthdays past the 50th and the printed calls past the
  500th are there; a card's materials and a form's services are chosen among all of them.
- A list shows its first 100 rows and brings the rest with "Daha fazla göster" (app-kit 8.15.1), in every page's list
  and in a client's receipts and packages; a longer one could only be narrowed by a search, and those of
  a client not at all. The choices and names of the screens are read whole.
- Bugün's collected money and a client's statement read every payment and invoice, not the first 1.000.
- The general tour tells of Ayarlar too: it goes over every item of the menu.
- Takvim's tabs no longer go up by four pixels when another of them is chosen: "Randevu ver" is in
  the top bar, where every page has its main button.

### Changed

- Requires doc-template ^1.7.0, document-theme ^1.8.0 and print ^1.5.0, taken together: the right line of every
  table and box prints as thick as the left; engine-kit ^2.24.0 and domain-commercial-document ^2.24.0.
- Requires app-kit ^8.18.0, data ^2.18.0, domain-scheduling ^1.5.0, domain-treasury ^3.14.1, electron ^2.7.0
  and ui ^4.23.1: a page's tabs and the page behind a dialog stand still, Ayarlar marks the section being
  read, a narrow window's drawer has Ayarlar and Yardım too, and Windows has no menu bar over the window.
- The day end's report writes its total in a row of its own and no longer repeats the till's name.

## [1.0.3] - 2026-12-23

### Fixed

- The client's card beside a receipt and the list of those who owe call the client as the program does
  ("Danışana git" where they are "Danışan"); they said "Müşteri" everywhere. A program that renames
  `client` gives `client.dat` too.
- The calls to make and the appointments are found by a phone however it is written, and by its last
  four digits (engine-kit 2.22).
- An invoice's line reads as a sum: its unit price is without VAT like its amount
  (domain-commercial-document 2.21); 2 at 3.200,00 TL stood beside 5.333,33 TL.
- A deposit's receipt says what it was taken for: the visit or the event, by its day.
- A payment's window offers "Geri al" only when it can be taken back: a deposit spent or forfeited, what
  a refund gave back and the payment of a receipt without a client no longer show a button that is
  always refused.

## [1.0.2] - 2026-12-23

### Fixed

- A walk-in is no longer refused when the salon's hours are over, everybody is busy or a session comes
  early: "Kapıdan gelen" says what stands against it and "Yine de sıraya al" takes them in, from now
  (`calendar.walkIn` takes `override`).

## [1.0.1] - 2026-12-23

### Fixed

- An import taken back leaves every screen at once: the screen in front is loaded again, whichever
  it is (a client's open cards kept showing the card that was gone).
- A business whose menu has no packages (a barber's) is not offered to bring packages in: no screen
  of it would show them.

### Changed

- Built on app-kit 8.10, engine-kit 2.21, data 2.17, electron 2.6, domain-attachment 1.12,
  domain-dynamic-form 1.6 and domain-commercial-document 2.17.

## [1.0.0] - 2026-12-23

### Added

- The engine's frame: its entries, the settings table, the shared operations (settings, first
  start, search, transfer, sample, reports, outputs), the program shell and the host.
- Clients, catalogue, staff, places and the till: receipts, split payments, debts, deposits, tips,
  refunds, invoices and the day end, with their screens, reports and printouts; a client merge that
  moves every package's rows.
- The calendar with its free times, places and devices; cards, forms and photos; session packages
  with instalments, freezing and refunds; stock and consumption; commission and the staff's
  accounts; follow-ups, leads and event files.
- The guided tours: the general one and one for each main task of the shared screens; a program adds
  its own through `slots.tours`.
- What a program is made of: `parts` (regions, skin types), which hide a tab and the fields only such a
  business is asked; `slots` as a function of the program set up; `slots.help`; `createSectorWriter`,
  which writes a program's ready records and its sample through the engine's own operations.
- The Uyarılar report: allergies, health and side effects, open or closed.
- Every kind of import is taken back whole: a package an import added goes with its sessions, unless one
  was used since; a name of the file that no client has is said on its row.
- The search of a receipt and of a booking finds a service of regions by a region's name too.
- The day's preparation (`shell.day.start`: the chairs' rent, the rhythms and the follow-ups) runs before
  the first screen, daily at 06:00 and with the sample, so that no screen shows yesterday's numbers.
- A client's Ziyaretler lists the days the card counts (`calendar.visits`), and below them the receipts.
- A product's card carries the price of its last standing delivery.
- Every field a record keeps is asked for (`__tests__/fields.test.ts`): a client's earlier debt, way of contact
  and skin type, a person's paper, a consultation's note, whose work an old card is.
- The sample loads beside a till the salon opened, whose day it does not close, and goes from under the money
  the salon took meanwhile; behind a day the salon counted it is refused and writes nothing.
- Who leaves a page before its save has answered is not taken back to it (a package's sale, a signature, the
  day end).
- "Örnek veriyi sil" is never refused: a sample record that one of the salon's own leans on stays, whole
  with its parts, its debt and its payments; the rest goes.
- A step of a page (Geldi, Başlat, Kasaya gönder, Fatura kes) says that it is under way until it is answered,
  and a double click on it is one press.
- `host/tests/layout.e2e.ts` finds a cut value in a dialog of lines and half a line in the calendar.
- Requires @handijitcom/app-kit ^8.8.0, @handijitcom/engine-kit ^2.17.2, @handijitcom/domain-party
  ^1.12.0 and @handijitcom/ui ^4.22.1.
