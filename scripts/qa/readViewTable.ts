import { readFileSync } from "node:fs";
import { join } from "node:path";
import { TOKYO_TABLES, readStations, tableFor } from "./tokyoViews.ts";
import { panoramaTables } from "./panoramaViews.ts";
import { parseViewTable, type ViewTable } from "./viewTable.ts";

/** Shooting and convergence must both use the full list, even if a local .qa copy is stale. */
export function readViewTable(name: string): ViewTable {
  const survey = TOKYO_TABLES.find((t) => t === name);
  if (survey) return tableFor(survey, readStations());
  const panorama = name.startsWith("panorama-");
  if (panorama) {
    const table = panoramaTables().find((t) => t.name === name);
    if (!table) throw new Error("Unknown panorama table " + name);
    return table;
  }
  const file = join(import.meta.dirname, "views", name + ".json");
  return parseViewTable(JSON.parse(readFileSync(file, "utf8")));
}
