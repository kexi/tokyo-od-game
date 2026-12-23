// Writes tests/fixtures/signboards.json, what the Web's 袖看板 rules and planner give for the Mac edition's
// unit checks to compare with (tests/signboardFixture.ts; knowledge/signboards.md).
// Run: pnpm exec tsx scripts/signboardFixture.ts
import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { log } from "../src/log.ts";
import { SIGNBOARD_FIXTURE_PATH, signboardFixture } from "../tests/signboardFixture.ts";

const file = join(import.meta.dirname, "..", SIGNBOARD_FIXTURE_PATH);
await writeFile(file, `${JSON.stringify(signboardFixture())}\n`);
log("signboard_fixture_written", { file: SIGNBOARD_FIXTURE_PATH });
