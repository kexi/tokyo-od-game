// Writes tests/fixtures/photoDevelop.json, what the Web's developing of a photo gives for the Mac edition's
// unit checks to compare with (tests/photoFixture.ts; knowledge/metal-desktop.md).
// Run: just make-photo-fixture
import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { log } from "../src/log.ts";
import { PHOTO_FIXTURE_PATH, photoFixture } from "../tests/photoFixture.ts";

const file = join(import.meta.dirname, "..", PHOTO_FIXTURE_PATH);
await writeFile(file, `${JSON.stringify(photoFixture(), null, 2)}\n`);
log("photo_fixture_written", { file: PHOTO_FIXTURE_PATH });
