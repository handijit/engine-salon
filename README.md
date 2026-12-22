# @handijitcom/engine-salon

The Salon engine of Han Dijit desktop programs. A program on it is a sector file and four
one-line entries; everything a user sees and every rule of the data comes from here.

| Entry         | Where it runs    | What it has                                                  |
| ------------- | ---------------- | ------------------------------------------------------------ |
| `.`           | everywhere       | `defineSalonProgram`, records, words, channels, output names |
| `/sqlite`     | the data process | `createSalonDataHost`, the migration chain                   |
| `/react`      | the page         | `SalonProgram`, the whole program                            |
| `/main`       | the main process | `salonProgramOptions` for app-kit's `startProgram`           |
| `/preload`    | the preload      | `exposeSalonProgramBridge`                                   |
| `/testing`    | tests            | `createTestWorld`                                            |
| `/styles.css` | the page         | the one stylesheet a program imports                         |

`host/src` is a whole program on the engine and shows each entry's use.

## Commands

- `npm run dev`: the host program (every module on), its screens reloading as they change.
- `npm run verify`: lint, layers, types, tests at 100 %, build, build checks, sizes and the
  smoke test of the packed package.
- `npm run test:host`: the host built and driven in Electron: its tasks and the QA gates.
- `npm run dist:dir`: the host as an installed program would be, in `host/dist` (not packed).

A push to `master` with a version not yet on npm is verified and published (`publish.yml`).
