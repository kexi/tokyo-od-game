// Bundles scripts/sharedRoads/entry.ts into one classic script a bare JavaScriptCore context can run:
// `tsx scripts/sharedRoads/build.ts <out.js>` (just build-shared-roads, just build-web-roads). Beside it
// goes <out>.json, the PLATEAU road tiles' folders by ward, which the host needs to fetch them.
import { readFileSync, writeFileSync } from "node:fs";
import { basename, dirname, resolve } from "node:path";
import { createContext, runInContext } from "node:vm";
import { build } from "vite";

const out = resolve(process.argv[2] ?? ".cache/shared-roads/roads.js");
await build({
  // Not the game's own config: its plugins emit a page and a service worker.
  configFile: false,
  logLevel: "warn",
  publicDir: false,
  // The context has no import.meta; log.ts takes its build label from __BUILD__ instead of asking git.
  define: {
    "import.meta.env": JSON.stringify({ BASE_URL: "/", DEV: false, PROD: true, MODE: "production" }),
    "import.meta.url": JSON.stringify("file:///shared-roads.js"),
    __BUILD__: JSON.stringify("shared-roads"),
  },
  build: {
    target: "safari17",
    outDir: dirname(out),
    emptyOutDir: false,
    minify: true,
    lib: {
      entry: resolve(import.meta.dirname, "entry.ts"),
      name: "sharedRoadsBundle",
      formats: ["iife"],
      fileName: () => basename(out),
    },
  },
});

// Asked of the bundle itself. Why not imported from pavements.ts: that module needs the game's assets.
const context = createContext({ performance });
runInContext(readFileSync(out, "utf8"), context);
writeFileSync(out.replace(/\.js$/, ".json"), String(runInContext('sharedRoads({ op: "folders" })', context)));
