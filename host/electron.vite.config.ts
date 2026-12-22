// The host's build: main and the data process, the sandboxed preload and the page, over the
// engine's sources. Everything but Electron is bundled, so the unpacked application of
// `npm run dist:dir` needs no node_modules of its own.
import { resolve } from "node:path";

import { resolveBuildTarget } from "@handijitcom/electron/build";
import { readDocumentCss } from "@handijitcom/print/node";
import { defineConfig } from "electron-vite";

const dir = (path: string): string => resolve(import.meta.dirname, path);

const alias = [
  {
    find: /^@handijitcom\/engine-salon$/,
    replacement: dir("../lib/index.ts"),
  },
  {
    find: /^@handijitcom\/engine-salon\/styles\.css$/,
    replacement: dir("../lib/styles.css"),
  },
  {
    find: /^@handijitcom\/engine-salon\/(sqlite|react|main|preload|testing)$/,
    replacement: `${dir("../lib")}/$1.ts`,
  },
];

const target = resolveBuildTarget(process.env);

export default defineConfig({
  main: {
    define: {
      __BUILD_TARGET__: JSON.stringify(target),
      __IS_LOCAL_BUILD__: JSON.stringify(target.name === "local"),
      // Read here: the packed application has no stylesheet files to read at start.
      __DOCUMENT_CSS__: JSON.stringify(readDocumentCss()),
    },
    resolve: { alias },
    build: {
      outDir: dir("out/main"),
      externalizeDeps: false,
      rollupOptions: {
        input: {
          index: dir("src/main/index.ts"),
          data: dir("src/main/data.ts"),
        },
        external: ["electron"],
        // electron-vite reads the root's package.json, which has no "type"; the host's says module.
        output: { format: "es", entryFileNames: "[name].js" },
      },
    },
  },
  preload: {
    resolve: { alias },
    build: {
      outDir: dir("out/preload"),
      externalizeDeps: false,
      rollupOptions: {
        input: { index: dir("src/preload/index.ts") },
        external: ["electron"],
        // `.cjs`: with "type": "module" a `.js` file would be read as an ES module.
        output: { format: "cjs", entryFileNames: "[name].cjs" },
      },
    },
  },
  renderer: {
    root: dir("src/renderer"),
    resolve: { alias, dedupe: ["react", "react-dom"] },
    logLevel: "error",
    oxc: { jsx: { runtime: "automatic" } },
    build: {
      outDir: dir("out/renderer"),
      rollupOptions: { input: { index: dir("src/renderer/index.html") } },
    },
  },
});
