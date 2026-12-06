import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

/**
 * The body of main.ts's `groundY` (from its declaration to the brace that closes it). Null when the
 * declaration is not found, so a rename fails the test rather than passing it.
 */
function groundYBody(): string | null {
  const source = readFileSync(join(import.meta.dirname, "..", "src", "main.ts"), "utf8");
  const start = source.indexOf("const groundY = (");
  if (start < 0) return null;
  const open = source.indexOf("{", source.indexOf("=>", start));
  let depth = 0;
  for (let i = open; i < source.length; i++) {
    if (source[i] === "{") depth++;
    if (source[i] === "}") depth--;
    if (depth === 0) return source.slice(open, i + 1);
  }
  return null;
}

// The fence for the one ground (knowledge/terrain-and-geoid.md「地面は 1 つ」). Only groundY's body
// for now: main.ts still reads the DEM elsewhere until PR 2 of .qa/realism-design/ground-unify.md
// moves those readers (the frame's origin, the debug hooks), and widens this to all of src.
describe("main.ts's groundY, the ground about thirty readers are given", () => {
  it("stands on the drawn terrain (drawnGroundY), the mesh the car's collider and the asphalt are on", () => {
    const body = groundYBody();
    expect(body).not.toBeNull();
    // Its own x and z, in drawnGroundY's order: swapped, the ground of another point answers.
    expect(body).toMatch(/\bdrawnGroundY\(\s*dem\s*,\s*frame\s*,\s*x\s*,\s*z\s*\)/);
  });

  it("does not read the DEM's bilinear height, which is up to 4 m off the drawn triangles", () => {
    const body = groundYBody();
    expect(body).not.toBeNull();
    expect(body).not.toMatch(/\.heightAt\(/);
    expect(body).not.toMatch(/\.sampleGlobal\(/);
  });
});
