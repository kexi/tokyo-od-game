// Writes assets/grade/street.cube, the colour table after the tone map, from its one definition
// (src/render/gradeLook.ts; knowledge/tone-mapping.md).
// Run: just make-grade-lut
import { mkdir, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { log } from "../src/log.ts";
import { GRADE_LUT_PATH, GRADE_SIZE, gradeCube } from "../src/render/gradeLook.ts";

const file = join(import.meta.dirname, "..", GRADE_LUT_PATH);
await mkdir(dirname(file), { recursive: true });
await writeFile(file, gradeCube());
log("grade_lut_written", { file: GRADE_LUT_PATH, size: GRADE_SIZE });
