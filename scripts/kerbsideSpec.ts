// Writes assets/kerbside/parts.json, the sizes scripts/blender/kerbside_parts.py models from
// (src/world/kerbsideSpec.ts is the one definition; knowledge/kerbside.md).
// Run: just make-kerbside-models   (this script, oxfmt over the file, the texture, then Blender)
import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { log } from "../src/log.ts";
import { KERBSIDE_SPEC, KERBSIDE_SPEC_PATH } from "../src/world/kerbsideSpec.ts";

const file = join(import.meta.dirname, "..", KERBSIDE_SPEC_PATH);
await writeFile(file, `${JSON.stringify(KERBSIDE_SPEC, null, 2)}\n`);
log("kerbside_spec_written", { file: KERBSIDE_SPEC_PATH });
