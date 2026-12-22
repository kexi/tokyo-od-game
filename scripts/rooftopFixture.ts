// Writes tests/fixtures/rooftops.json, what the Web's rooftop rules and planner give for the Mac edition's
// unit checks to compare with (tests/rooftopFixture.ts; knowledge/rooftops.md).
// Run: pnpm exec tsx scripts/rooftopFixture.ts
import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { log } from "../src/log.ts";
import { ROOFTOP_FIXTURE_PATH, rooftopFixture } from "../tests/rooftopFixture.ts";

const file = join(import.meta.dirname, "..", ROOFTOP_FIXTURE_PATH);
await writeFile(file, `${JSON.stringify(rooftopFixture())}\n`);
log("rooftop_fixture_written", { file: ROOFTOP_FIXTURE_PATH });
