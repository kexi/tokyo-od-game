// Writes assets/signboards/shops.json, the invented shops scripts/textures/signboard_textures.py
// draws (src/world/signboardShops.ts is the one definition; knowledge/signboards.md).
// Run: just make-signboard-textures   (this script, oxfmt over the file, then the drawing)
import { mkdir, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { log } from "../src/log.ts";
import { SIGNBOARD_ART, SIGNBOARD_SHOPS, SIGNBOARD_SHOPS_PATH } from "../src/world/signboardShops.ts";

const file = join(import.meta.dirname, "..", SIGNBOARD_SHOPS_PATH);
await mkdir(dirname(file), { recursive: true });
await writeFile(file, `${JSON.stringify(SIGNBOARD_ART, null, 2)}\n`);
log("signboard_shops_written", { file: SIGNBOARD_SHOPS_PATH, shops: SIGNBOARD_SHOPS.length });
