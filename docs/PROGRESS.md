# Progress of engine-salon

Deleted when the engine is ready for its first release. The contract is program-docs
`engines/engine-salon-doc.md`, the screens `ux/salon.md`.

## Done

Every module of the contract's section 2: records, invariants, operations, outputs, reports and
screens; every table of section 3.1 is in the first migration. The scenarios S01–S20 are unit tests
(`__tests__/scenarios`; S16 with `VOLUME=1`), the tasks U1–U10 and Z1–Z9 are host tests with their
clicks (`host/tests/budgets.e2e.ts`), and the scenarios a user walks through screens are host tests too:
S03, S04, S09, S11, S19, S20 (`scenarios.e2e.ts`), S10 (`tasks.e2e.ts`), S14 (`backup.e2e.ts`), S15 (all of
these but S14 run without internet), S18's read-only program (`shell.e2e.ts`). The guided tours
(`lib/react/tours.tsx`) are run to their ends by "QA guided tours" (`qa.e2e.ts`); a program adds the tours of
its own tasks through `slots.tours`.

## How the modules meet (`lib/sqlite/hooks.ts`)

- `pendingReceipts`, `sessionBlockers`: visits done and not yet sold (Kasa, Bugün) and what keeps the
  day from closing.
- `alertSources`, `clientSummary`, `clientTags`: what the cards and the packages say of a client.
- `slotEligibility`, `startGuards`, `closeGuards`, `badges`: what stands against a time or a step.
- `staffWork`: what waits for a leaver and its handover.
- `events`: a sector's handler runs in the write's transaction; its refusal takes the write back.
- A merge: a package whose tables join the chain is written into `moveCard` in
  `lib/sqlite/services.ts`; `__tests__/scenarios/merge.test.ts` fails until it is.

## Open

- An import that names one telephone twice in the same file writes nothing until those rows are taken out:
  engine-kit's import has no way to skip them.

## Pitfalls

- A record list without `fields` leaves the record's `rows` out of its dialog (app-kit): name them, or a
  required one can never be written.
- An action that takes money away changes what the QA buttons find next: a screen's opener makes a new
  receipt when the sample's is paid.

- A service whose moments are business facts takes `facts` (the company's clock) in
  `createServices`, not `data`: else a sample's past day opens the till today.
- In a sample script a record's `:save` answers `{ ok, row }`, an operation its value.
- A greyed button is found in a test by its words (`filter({ hasText })`), not by its exact name.
- The SQL of the first migration may change until 1.0.0; a data file of an older build is then thrown away.
- Reading the till (`treasury.session.read`) opens its day, a write: a read-only program shows the
  closed days in place of the count.
- A menu item clicked again keeps the screen's tab: a test names the tab it wants.
- What a day must be prepared with goes into `startDay` (`lib/sqlite/host.ts`), not into a job of its own:
  a job races with the first screen.
- What is counted and what is listed read one query (`VISIT_WORK` in `lib/sqlite/stats.ts`).
- A visit's box is a wrapping column: a line that does not fit is out of the box, never half.
- The QA gates find no overlap or squeeze (`layout.e2e.ts` finds a cut line): look at the shots after every package update.
- A finished visit keeps the day open until its receipt is closed, one paid with a session too.
