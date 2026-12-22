# Changelog

All notable changes to this package are documented here. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and the package follows
[Semantic Versioning](https://semver.org/). Nothing is published before 1.0.0.

## [Unreleased]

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
- Requires @handijitcom/app-kit ^8.2.0, @handijitcom/engine-kit ^2.11.1 and @handijitcom/ui ^4.18.10.
