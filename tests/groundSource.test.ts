import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { sourceFiles } from "./sourceCode";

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

/**
 * Every call of the DEM's own readers on a receiver named `dem` (`dem.heightAt(…)`,
 * `this.dem.sampleGlobal(…)`, and `loadTerrainInput(…)`, which hands the raw tiles on to
 * terrainData.ts) in src, as "<path>: <call>" with the call's whitespace squeezed, the arguments up
 * to the parenthesis that closes them. Why the receiver `dem` only: other functions share the names
 * (pavements.ts liftedHeights's `heightAt`, src/expressway's `heightAt` and `surfaceAt`) and are not
 * the DEM.
 */
function demCalls(): string[] {
  const calls: string[] = [];
  for (const file of sourceFiles("src")) {
    const pattern = /\bdem\.(heightAt|sampleGlobal|loadTerrainInput)\(/g;
    for (let m = pattern.exec(file.code); m !== null; m = pattern.exec(file.code)) {
      const open = m.index + m[0].length - 1;
      let depth = 0;
      let close = open;
      for (; close < file.code.length; close++) {
        if (file.code[close] === "(") depth++;
        if (file.code[close] === ")") depth--;
        if (depth === 0) break;
      }
      const receiver = file.code.slice(Math.max(0, m.index - 5), m.index) === "this." ? "this." : "";
      calls.push(`${file.path}: ${receiver}${file.code.slice(m.index, close + 1).replace(/\s+/g, " ")}`);
    }
  }
  return calls.toSorted();
}

/**
 * Where src may read the DEM itself rather than the drawn ground (terrainSurface.ts drawnHeightAt,
 * groundY), and why. One entry per call, so a second call of the same text in the same file fails.
 */
const DEM_ALLOWED: Record<string, string> = {
  "src/world/terrain.ts: this.dem.loadTerrainInput(x, y)":
    "makes the drawn mesh (terrainData.ts terrainSteps, in the Worker or in slices): its vertices are these tiles' pixels",
  "src/world/terrainSurface.ts: dem.sampleGlobal((i / S) * 256, (j / S) * 256)":
    "meshHeightAt, the drawn ground for a sampler with no tiles (the shore walls, scripts/expresswayTerrainProbe.ts): the same pixels as DemStore.vertex",
  "src/world/water.ts: this.dem.sampleGlobal(px * k, py * k)":
    "a water level from the filled DEM over the water (samplesAt), not a height anything stands on",
  "src/main.ts: dem.heightAt(spawn.lat, spawn.lon)": "the first LocalFrame's origin height: not drawn",
  "src/main.ts: dem.heightAt(g.lat, g.lon)": "a recentred LocalFrame's origin height: not drawn",
  "src/main.ts: dem.heightAt(lat, lon)":
    "an expressway cut's retaining walls (ExpresswayDecks groundAt, sideGround), on the DEM since P2.7-5: moving them to the drawn ground shifts the shipped cuts' walls by up to 1.2 m, a PR of its own",
};

// The fence for the one ground (knowledge/terrain-and-geoid.md「地面は 1 つ」): what stands, is
// drawn or is looked at reads the drawn ground, the mesh the car's collider and the asphalt are on.
describe("the one ground: who may read the DEM rather than the drawn ground", () => {
  it("reads the DEM itself only where DEM_ALLOWED says why, once each", () => {
    expect(demCalls()).toEqual(Object.keys(DEM_ALLOWED).toSorted());
  });

  it("finds the calls on `dem` and `this.dem`, nested parentheses and all, and not another receiver's", () => {
    const calls = demCalls();
    expect(calls).toContain("src/world/water.ts: this.dem.sampleGlobal(px * k, py * k)");
    expect(calls).toContain("src/world/terrainSurface.ts: dem.sampleGlobal((i / S) * 256, (j / S) * 256)");
    expect(calls).toContain("src/world/terrain.ts: this.dem.loadTerrainInput(x, y)");
    expect(calls).toContain("src/main.ts: dem.heightAt(spawn.lat, spawn.lon)");
    expect(calls.some((c) => c.startsWith("src/world/pavements.ts"))).toBe(false);
  });
});

describe("main.ts's expressway decks, given the DEM for a cut's walls and the drawn ground for the rest", () => {
  it("passes the DEM as groundAt and drawnEllipsoidalAt as terrainAt, in that order", () => {
    const main = sourceFiles("src").find((f) => f.path === "src/main.ts")!.code;
    // Swapped, an embankment's walls would meet the DEM, up to 4 m off the drawn ground.
    expect(main).toMatch(
      /new ExpresswayDecks\([^;]*?\(\s*lat,\s*lon\s*\)\s*=>\s*dem\.heightAt\(\s*lat,\s*lon,?\s*\),\s*\(\s*lat,\s*lon\s*\)\s*=>\s*drawnEllipsoidalAt\(\s*dem,\s*lat,\s*lon,?\s*\),?\s*\)/,
    );
  });
});

describe("main.ts's kerb, the 15 cm a pavement's paving stands over groundY", () => {
  it("is added in one function (kerbAt), which the people, the lamps and the オービス all read", () => {
    const main = sourceFiles("src").find((f) => f.path === "src/main.ts")!.code;
    // main.ts never names KERB: the pavements say how high their paving stands, 2 cm in a
    // 横断歩道's cut-down (kerbCutDowns.ts), so what stands on it stands where it is drawn.
    const code = main.replaceAll(/^import\b[^;]*;/gm, "");
    expect(code.match(/\bKERB\b/g)).toBeNull();
    expect(code).toMatch(/const kerbAt = \(x: number, z: number\) => pavements\.kerbAt\(x, z\);/);
    expect(main).toMatch(/new Pedestrians\(\s*scene,\s*world,\s*footY,/);
    expect(main).toMatch(/groundAt:\s*footY,/);
    expect(main).toMatch(/\bkerbAt\s*[,}]/);
  });
});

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
