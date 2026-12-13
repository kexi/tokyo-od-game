// Writes assets/chainspots/chains.json, the made-up chains scripts/textures/chain_spot_textures.py
// draws (src/world/chainSpotsData.ts is the one definition; knowledge/chain-spots.md).
// Run: just make-chain-spot-textures   (this script, oxfmt over the file, then the drawing)
import { mkdir, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { log } from "../src/log.ts";
import { CHAIN_ART, CHAIN_ART_PATH, CHAIN_IDS } from "../src/world/chainSpotsData.ts";

const file = join(import.meta.dirname, "..", CHAIN_ART_PATH);
await mkdir(dirname(file), { recursive: true });
await writeFile(file, `${JSON.stringify(CHAIN_ART, null, 2)}\n`);
log("chain_art_written", { file: CHAIN_ART_PATH, chains: CHAIN_IDS.length });
