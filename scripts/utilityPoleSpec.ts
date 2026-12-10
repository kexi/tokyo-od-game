// Writes assets/poles/pole.json, the pole dimensions scripts/blender/utility_pole.py models from
// (src/world/utilityPoleSpec.ts is the one definition; knowledge/utility-poles.md).
// Run: just make-utility-pole-model   (this script, oxfmt over the file, then Blender)
import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { log } from "../src/log.ts";
import { POLE_SPEC, POLE_SPEC_PATH } from "../src/world/utilityPoleSpec.ts";

const file = join(import.meta.dirname, "..", POLE_SPEC_PATH);
await writeFile(file, `${JSON.stringify(POLE_SPEC, null, 2)}\n`);
log("utility_pole_spec_written", { file: POLE_SPEC_PATH });
