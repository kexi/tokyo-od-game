// Writes assets/poles/posters.json, the 貼り紙 and はり札 scripts/textures/pole_poster_textures.py draws
// (src/world/polePosterArt.ts is the one definition; knowledge/pole-posters.md).
// Run: just make-pole-poster-textures   (this script, oxfmt over the file, then the drawing)
import { mkdir, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { log } from "../src/log.ts";
import { PAPER_DESIGNS, PLATE_DESIGNS, POSTER_ART, POSTER_ART_PATH } from "../src/world/polePosterArt.ts";

const file = join(import.meta.dirname, "..", POSTER_ART_PATH);
await mkdir(dirname(file), { recursive: true });
await writeFile(file, `${JSON.stringify(POSTER_ART, null, 2)}\n`);
log("pole_poster_art_written", {
  file: POSTER_ART_PATH,
  paper: PAPER_DESIGNS.length,
  plate: PLATE_DESIGNS.length,
});
