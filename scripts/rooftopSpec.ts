// Writes assets/rooftops/parts.json, the sizes scripts/blender/rooftop_parts.py models from
// (src/world/rooftopSpec.ts is the one definition; knowledge/rooftops.md).
// Run: just make-rooftop-models   (this script, oxfmt over the file, then Blender)
import { mkdir, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { log } from "../src/log.ts";
import { ROOFTOP_PARTS, ROOFTOP_SPEC_PATH } from "../src/world/rooftopSpec.ts";

const file = join(import.meta.dirname, "..", ROOFTOP_SPEC_PATH);
await mkdir(dirname(file), { recursive: true });
await writeFile(file, `${JSON.stringify(ROOFTOP_PARTS, null, 2)}\n`);
log("rooftop_spec_written", { file: ROOFTOP_SPEC_PATH });
