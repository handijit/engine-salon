// The host's data process (Electron's utility process).
import { serveDataProcess } from "@handijitcom/data/electron";
import { createSalonDataHost } from "@handijitcom/engine-salon/sqlite";

import { PROGRAM } from "../../program";

declare const __DOCUMENT_CSS__: string;

serveDataProcess(
  process.parentPort,
  createSalonDataHost({ program: PROGRAM, stylesheet: __DOCUMENT_CSS__ })
);
