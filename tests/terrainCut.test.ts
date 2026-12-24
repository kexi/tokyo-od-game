import RAPIER from "@dimforge/rapier3d-compat";
import { afterEach, beforeAll, describe, expect, it } from "vitest";
import type { XwChunk } from "../src/expressway/format";
import { planeAt } from "../src/expressway/geo";
import { LocalFrame } from "../src/geo/frame";
import { latToTileY, lonToTileX, tileXToLon, tileYToLat } from "../src/geo/tiles";
import { GroundCuts, type CutTest } from "../src/world/groundCuts";
import { DEFAULT_DATA_DIR, readExpresswayFiles } from "../scripts/expresswayFiles";
import { cutsGround } from "../src/world/expresswayBore";
import {
  COLLIDER_SQUARE,
  CUT_SUBDIVISIONS,
  groundMesh,
  keptGroundSteps,
  type CutGridTest,
  type GridTest,
} from "../src/world/terrainCut";

beforeAll(() => RAPIER.init());
const worlds: RAPIER.World[] = [];
afterEach(() => worlds.splice(0).forEach((w) => w.free()));

/** A flat grid of a square of 1 m cells at y = 0 (x = i, z = j). */
const S = COLLIDER_SQUARE;
const FLAT = new Float32Array((S + 1) * (S + 1) * 3);
for (let j = 0; j <= S; j++) for (let i = 0; i <= S; i++) FLAT.set([i, 0, j], (j * (S + 1) + i) * 3);
const IDENTITY = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];

/** A cut test whose boxes rule nothing out. */
function everywhere(test: GridTest): CutGridTest {
  const all: CutGridTest = Object.assign((i: number, j: number) => test(i, j), {
    isAll: false,
    within: () => all,
  });
  return all;
}

function kept(
  segments: number,
  i0: number,
  j0: number,
  isWet: GridTest | null,
  isCut: CutGridTest | null,
): Uint32Array {
  const steps = keptGroundSteps(segments, i0, j0, isWet, isCut);
  for (;;) {
    const step = steps.next();
    if (step.done) return step.value;
  }
}

const flatMesh = (isWet: GridTest | null, isCut: CutGridTest | null) =>
  groundMesh(kept(S, 0, 0, isWet, isCut), FLAT, S, IDENTITY);

/** GroundCuts' test (0–1 across the chunk) on a grid, as terrain.ts asks it. */
function onGrid(cut: CutTest, segments: number): CutGridTest {
  return Object.assign((i: number, j: number) => cut(i / segments, j / segments), {
    isAll: cut.isAll,
    within: (i0: number, j0: number, i1: number, j1: number) => {
      const near = cut.within(i0 / segments, j0 / segments, i1 / segments, j1 / segments);
      return near && onGrid(near, segments);
    },
  });
}

/** Whether the trimesh covers the plan point (x, z) (some triangle holds it). */
function covers(mesh: { vertices: Float32Array; indices: Uint32Array }, x: number, z: number): boolean {
  const v = mesh.vertices;
  for (let t = 0; t < mesh.indices.length; t += 3) {
    const [a, b, c] = [mesh.indices[t] * 3, mesh.indices[t + 1] * 3, mesh.indices[t + 2] * 3];
    const d1 = (x - v[b]) * (v[a + 2] - v[b + 2]) - (v[a] - v[b]) * (z - v[b + 2]);
    const d2 = (x - v[c]) * (v[b + 2] - v[c + 2]) - (v[b] - v[c]) * (z - v[c + 2]);
    const d3 = (x - v[a]) * (v[c + 2] - v[a + 2]) - (v[c] - v[a]) * (z - v[a + 2]);
    const hasNeg = d1 < 0 || d2 < 0 || d3 < 0;
    const hasPos = d1 > 0 || d2 > 0 || d3 > 0;
    if (!(hasNeg && hasPos)) return true;
  }
  return false;
}

describe("地形のコライダーの切り抜き（terrainCut.ts、P9 レビュー C1）", () => {
  it("drops only the triangles wholly on water, and keeps every triangle where nothing is cut", () => {
    const all = flatMesh(null, null);
    expect(all.indices.length).toBe(S * S * 6);
    expect(all.vertices.length).toBe(FLAT.length);
    // Water over i ≤ 2: columns 0 and 1 are wholly on it, column 2 reaches the bank.
    const wet = flatMesh((i) => i <= 2, null);
    expect(covers(wet, 0.5, 0.5)).toBe(false);
    expect(covers(wet, 1.5, 0.5)).toBe(false);
    expect(covers(wet, 2.5, 0.5)).toBe(true);
    expect(covers(wet, 3.5, 3.5)).toBe(true);
  });

  it("clips a triangle the cut-out touches to the pieces clear of it: the ground right beside a narrow cut keeps its collider", () => {
    // Cells of 1 m; a cut 0.3 m wide (1.85 ≤ i ≤ 2.15).
    const mesh = flatMesh(
      null,
      everywhere((i) => i >= 1.85 && i <= 2.15),
    );
    for (const z of [0.3, 1.7, 3.2]) {
      expect(covers(mesh, 2, z)).toBe(false);
      // A piece is 1/CUT_SUBDIVISIONS of a cell: the ground is back within two pieces of the cut.
      const reach = 2 / CUT_SUBDIVISIONS;
      expect(covers(mesh, 1.85 - reach, z)).toBe(true);
      expect(covers(mesh, 2.15 + reach, z)).toBe(true);
      expect(covers(mesh, 0.5, z)).toBe(true);
    }
    // The pieces lie on the triangles' plane (y = 0 here) and keep their winding (normals up).
    for (let t = 0; t < mesh.indices.length; t += 3) {
      const [a, b, c] = [mesh.indices[t] * 3, mesh.indices[t + 1] * 3, mesh.indices[t + 2] * 3];
      const v = mesh.vertices;
      expect(v[a + 1]).toBe(0);
      const ny = (v[b + 2] - v[a + 2]) * (v[c] - v[a]) - (v[b] - v[a]) * (v[c + 2] - v[a + 2]);
      expect(ny).toBeGreaterThan(0);
    }
  });

  it("beside a tunnel portal whose ground is cut away, a ray comes down on the ground; inside the hole it falls through", () => {
    // A z15 terrain chunk of 64 cells round a synthetic tunnel chunk whose ground is near its roof
    // (a hole all along), as terrain.ts builds its collider (grid → local, cutTest of GroundCuts).
    const plane = planeAt(139.75, 35.65);
    const st: number[] = [];
    for (let s = 0; s <= 100; s += 10) {
      const [lon, lat] = plane.toLonLat(100 + s, 0);
      st.push(s, lon, lat, 10, 0, 14, 0);
    }
    const chunk = {
      id: "B:0",
      structure: "tunnel",
      lanes: 2,
      laneWidth: 3.25,
      shoulderL: 1.25,
      shoulderR: 0.75,
      st,
    } as unknown as XwChunk;
    const cuts = new GroundCuts(null);
    cuts.addChunk(chunk);
    const [lonMid, latMid] = plane.toLonLat(150, 0);
    const tx = Math.floor(lonToTileX(lonMid, 15));
    const ty = Math.floor(latToTileY(latMid, 15));
    const test = cuts.cutTest(tx, ty)!;
    expect(test).not.toBeNull();
    const segments = 64;
    const frame = new LocalFrame(latMid, lonMid, 0);
    const positions = new Float32Array((segments + 1) * (segments + 1) * 3);
    for (let j = 0; j <= segments; j++)
      for (let i = 0; i <= segments; i++) {
        const p = frame.toLocal(tileYToLat(ty + j / segments, 15), tileXToLon(tx + i / segments, 15), 0);
        positions.set([p.x, p.y, p.z], (j * (segments + 1) + i) * 3);
      }
    const world = new RAPIER.World({ x: 0, y: 0, z: 0 });
    worlds.push(world);
    for (const j0 of [0, S])
      for (const i0 of [0, S]) {
        const ground = kept(segments, i0, j0, null, onGrid(test, segments));
        const mesh = groundMesh(ground, positions, segments, IDENTITY);
        world.createCollider(RAPIER.ColliderDesc.trimesh(mesh.vertices, mesh.indices));
      }
    world.step();
    const down = (north: number) => {
      const [lon, lat] = plane.toLonLat(150, north);
      const p = frame.toLocal(lat, lon, 0);
      const hit = world.castRay(
        new RAPIER.Ray({ x: p.x, y: p.y + 20, z: p.z }, { x: 0, y: -1, z: 0 }),
        60,
        true,
      );
      return hit === null ? null : 20 - hit.timeOfImpact;
    };
    // The hole is the bore's half width (4.25 + walkway 0.75 + wall 0.6 + headwall 1.2) + 0.3 m.
    expect(down(0)).toBeNull();
    expect(down(6.5)).toBeNull();
    for (const north of [8.5, 10, 16, -8.5, -16]) {
      const y = down(north);
      expect(y, `${north} m beside the axis`).not.toBeNull();
      expect(Math.abs(y!)).toBeLessThan(0.05);
    }
  });

  it("covers the same ground as every piece tested on its own, with fewer triangles (首都高の実データ)", () => {
    const cuts = new GroundCuts(null);
    for (const chunk of readExpresswayFiles(DEFAULT_DATA_DIR).chunks)
      if (cutsGround(chunk)) cuts.addChunk(chunk);
    // The z15 chunk with the most holes, east of 銀座.
    const [x, y, segments] = [29103, 12913, 128];
    const exact = cuts.cutTest(x, y)!;
    const n = CUT_SUBDIVISIONS;
    const width = segments * n + 1;
    /** The smallest pieces of a kept triangle, by the lattice cell and half they lie in. */
    const piecesOf = (ground: Uint32Array) => {
      const pieces: number[] = [];
      for (let t = 0; t < ground.length; t += 3) {
        const at = [0, 1, 2].map((k) => [ground[t + k] % width, Math.floor(ground[t + k] / width)]);
        const isUpper = at[0][0] === at[2][0];
        const [p, q] = isUpper ? at[2] : at[0];
        const size = isUpper ? q - at[0][1] : at[1][1] - q;
        for (let a = 0; a < size; a++)
          for (let b = 0; b < size; b++) {
            const [cx, cy] = isUpper ? [p - 1 - a, q - 1 - b] : [p + a, q + b];
            if (a + b < size) pieces.push((cy * width + cx) * 2 + (isUpper ? 1 : 0));
            if (a + b < size - 1) pieces.push((cy * width + cx) * 2 + (isUpper ? 0 : 1));
          }
      }
      return pieces.sort((a, b) => a - b);
    };
    let triangles = 0;
    let holed = 0;
    for (let j0 = 0; j0 < segments; j0 += S)
      for (let i0 = 0; i0 < segments; i0 += S) {
        const ground = kept(segments, i0, j0, null, onGrid(exact, segments));
        triangles += ground.length / 3;
        const reach = exact.within(i0 / segments, j0 / segments, (i0 + S) / segments, (j0 + S) / segments);
        if (!reach) {
          expect(ground.length).toBe(S * S * 6);
          continue;
        }
        // Every piece asked on its own. Cells no hole reaches (roadSurfaceCuts.test.ts looks at that
        // answer) are taken as clear: asking all 262,144 pieces of a square took seconds.
        const alone: number[] = [];
        for (let j = j0; j < j0 + S; j++)
          for (let i = i0; i < i0 + S; i++) {
            const [u, v] = [i / segments, j / segments];
            const near = exact.within(u, v, u + 1 / segments, v + 1 / segments);
            const isCut = (p: number, q: number) =>
              near !== null && exact(p / n / segments, q / n / segments);
            for (let q = j * n; q < (j + 1) * n; q++)
              for (let p = i * n; p < (i + 1) * n; p++) {
                const isLongSideCut = isCut(p + 1, q) || isCut(p, q + 1);
                if (isLongSideCut) continue;
                if (!isCut(p, q) && !isCut(p + 1 / 3, q + 1 / 3)) alone.push((q * width + p) * 2);
                if (!isCut(p + 1, q + 1) && !isCut(p + 2 / 3, q + 2 / 3)) alone.push((q * width + p) * 2 + 1);
              }
          }
        alone.sort((a, b) => a - b);
        const isSame = piecesOf(ground).join() === alone.join();
        expect(isSame, `square ${i0}, ${j0}`).toBe(true);
        if (alone.length < 2 * (S * n) ** 2) holed++;
      }
    expect(holed).toBe(3);
    // One by one the pieces beside the holes came to 64,244 (32,768 without a hole).
    expect(triangles).toBeLessThan(45_000);
  });
});
