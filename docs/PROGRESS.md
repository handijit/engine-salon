# Progress of engine-salon

Deleted when the engine is ready for its first release. The contract is program-docs
`engines/engine-salon-doc.md`, the screens `ux/salon.md`.

## Done

`core`, `party`, `messaging`, `catalog`, `staff`, `resources`, `billing`, `transfer`, `sample`, `shell`,
and of `dashboard` what these need: records, invariants, operations, outputs, reports, screens.
Every table of section 3.1 is in the first migration.

## Hooks the next modules plug into (`lib/sqlite/hooks.ts`)

- `pendingReceipts`, `sessionBlockers`: visits done and not yet sold (Kasa, Bugün) and what keeps the
  day from closing; calendar fills them.
- `alertSources`, `clientSummary`: a client's alerts and summary from the cards and the packages.
- `staffWork`: what waits for a leaver and its handover; calendar and packages add theirs.
- `events`: `salon.client.merged` (drop or merge rows only the module knows), `salon.tip.posted`
  (personnel's ledger), and the receipts' own events.
- Screens: `SalonSlots` (`clientTabs`, `homeTiles`) of `lib/react/slots.tsx`.
- A merge: a package whose tables join the chain is written into `moveCard` in
  `lib/sqlite/services.ts`; `__tests__/scenarios/merge.test.ts` fails until it is.

## Open

- Modules `calendar`, `cards`, `documents`, `attachments`, `packages`, `stock`, `commission`,
  `personnel`, `followups`, `leads`.
- A receipt opened from an appointment (`billing.receipt.open`), sessions used on a line, commission
  shares and stock on closing: with their modules.
- `resources.counter.post` has no screen of its own: the laser card posts it.
- The keys F2, F3, F4 and F9 (contract section 6.1): app-kit's `ProgramFrame` takes no
  `shortcuts` yet, only `AppShell` does.
- Contract scenarios S14 (restoring a backup on another computer), S15, S16 and S18.

## Pitfalls

- A service whose moments are business facts takes `facts` (the company's clock) in
  `createServices`, not `data`: else a sample's past day opens the till today.
- In a sample script a record's `:save` answers `{ ok, row }`, an operation its value.
- A greyed button is found in a test by its words (`filter({ hasText })`), not by its exact name.
- The SQL of the first migration may change until 1.0.0; a data file of an older build is then thrown away.
- Reading the till (`treasury.session.read`) opens its day, a write: a read-only program shows the
  closed days in place of the count.
- A menu item clicked again keeps the screen's tab: a test names the tab it wants.
- The QA gates find no overlap or squeeze: look at the shots after every package update.
- Attachments are in a backup through `ATTACHMENT_MODULE`'s `files`; the data host gets no list.
