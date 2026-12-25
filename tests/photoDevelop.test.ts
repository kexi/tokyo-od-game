import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { PHOTO_FIXTURE_PATH, photoFixture } from "./photoFixture";

describe("photoDevelop: the Mac edition's fixture", () => {
  it("is what the developing gives now (just make-photo-fixture writes it)", () => {
    expect(JSON.parse(readFileSync(PHOTO_FIXTURE_PATH, "utf8"))).toEqual(photoFixture());
  });
});
