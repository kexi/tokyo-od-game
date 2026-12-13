import RAPIER from "@dimforge/rapier3d-compat";
import { Mesh, Scene, ShapeUtils, Vector2, Vector3 } from "../src/gpu";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { TERRAIN_ZOOM } from "../src/config";
import { LocalFrame } from "../src/geo/frame";
import { tileXToLon, tileYToLat } from "../src/geo/tiles";
import { pavingOnCreases } from "../src/world/meshCreases";
import { KERB, Pavements } from "../src/world/pavements";
import { drawnGridOf, drawnGroundY } from "../src/world/terrainSurface";
import { MOAT, SPAWN, chunkTiles, storeWith } from "./cityDem";

beforeAll(() => RAPIER.init());
afterEach(() => vi.unstubAllGlobals());

const frame = new LocalFrame(SPAWN.lat, SPAWN.lon, 40);
const dem = storeWith(chunkTiles(MOAT.x, MOAT.y));
const gridOf = drawnGridOf(frame);
const ground = (x: number, z: number) => drawnGroundY(dem, frame, x, z);
/** The middle of the moat tile, in the frame (about 0.7 km from SPAWN). */
const mid = frame.toLocal(tileYToLat(MOAT.y + 0.5, TERRAIN_ZOOM), tileXToLon(MOAT.x + 0.5, TERRAIN_ZOOM), 40);

/** A rectangle w × d round (cx, cz), turned by `turn` radians; clockwise for a hole. */
function rect(cx: number, cz: number, w: number, d: number, turn: number, isHole = false): Vector2[] {
  const c = Math.cos(turn);
  const s = Math.sin(turn);
  const corners = [
    [-w / 2, -d / 2],
    [w / 2, -d / 2],
    [w / 2, d / 2],
    [-w / 2, d / 2],
  ].map(([u, v]) => new Vector2(mid.x + cx + u * c - v * s, mid.z + cz + u * s + v * c));
  return isHole ? corners.toReversed() : corners;
}

/**
 * The shapes the reviewer saw fail at p0: a long, narrow pavement over the steps and cuts, with only
 * its four corners (earcut spans it with 120 m triangles), and a wide square with a hole in it.
 */
const STRIP = [rect(0, 0, 120, 4.5, 0.4)];
const SQUARE = [rect(-20, 60, 60, 40, -0.25), rect(-18, 62, 15, 10, -0.25, true)];

const areaOf = (a: Vector2, b: Vector2, c: Vector2) =>
  ((b.x - a.x) * (c.y - a.y) - (c.x - a.x) * (b.y - a.y)) / 2;
const ringArea = (ring: Vector2[]) =>
  Math.abs(
    ring.reduce(
      (sum, p, k) => sum + p.x * ring[(k + 1) % ring.length].y - ring[(k + 1) % ring.length].x * p.y,
      0,
    ),
  ) / 2;
const inRing = (ring: Vector2[], x: number, z: number) => {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const a = ring[i];
    const b = ring[j];
    if (a.y > z !== b.y > z && x < ((b.x - a.x) * (z - a.y)) / (b.y - a.y) + a.x) inside = !inside;
  }
  return inside;
};

/** An edge between two points, either way round. */
const edgeKey = (p: number, q: number) => (p < q ? `${p},${q}` : `${q},${p}`);

/** The polygon's rings as PLATEAU gives them: lon/lat, outer ring first. */
const lonLat = (rings: Vector2[][]) =>
  rings.map((ring) =>
    ring.flatMap((p) => {
      const g = frame.toGeodetic(new Vector3(p.x, 0, p.y));
      return [g.lon, g.lat];
    }),
  );

/** Over each triangle (corners, edge midpoints, quarter points, centroid): its top − (ground + KERB) at worst. */
function worstOffGround(pts: Vector2[], tris: number[][]): number {
  const top = pts.map((p) => ground(p.x, p.y)! + KERB);
  let worst = 0;
  for (const [a, b, c] of tris) {
    for (const [wa, wb] of [
      [1 / 3, 1 / 3],
      [0.5, 0.5],
      [0, 0.5],
      [0.5, 0],
      [0.75, 0.25],
      [0.25, 0.25],
    ]) {
      const wc = 1 - wa - wb;
      const x = pts[a].x * wa + pts[b].x * wb + pts[c].x * wc;
      const z = pts[a].y * wa + pts[b].y * wb + pts[c].y * wc;
      const surface = top[a] * wa + top[b] * wb + top[c] * wc;
      worst = Math.max(worst, Math.abs(surface - (ground(x, z)! + KERB)));
    }
  }
  return worst;
}

describe("the paving cut along the drawn ground's creases (pavingOnCreases)", () => {
  it.each([
    { name: "a long strip", rings: STRIP },
    { name: "a square with a hole", rings: SQUARE },
  ])("lies, over $name, at ground + KERB all over each triangle within 1 mm", ({ rings }) => {
    const paving = pavingOnCreases(rings, gridOf);
    expect(worstOffGround(paving.pts, paving.tris)).toBeLessThan(0.001);
    // The same polygon triangulated from its ring alone (the paving before) leaves the ground: the
    // test's ground creases enough to show it.
    const uncut = ShapeUtils.triangulateShape(rings[0], rings.slice(1));
    expect(worstOffGround(rings.flat(), uncut)).toBeGreaterThan(0.25);
  });

  it.each([
    { name: "a long strip", rings: STRIP },
    { name: "a square with a hole", rings: SQUARE },
  ])("puts each triangle of $name inside one triangle of the mesh", ({ rings }) => {
    const paving = pavingOnCreases(rings, gridOf);
    for (const [a, b, c] of paving.tris) {
      const g = [a, b, c].map((k) => gridOf(paving.pts[k].x, paving.pts[k].y));
      const ci = (g[0].i + g[1].i + g[2].i) / 3;
      const cj = (g[0].j + g[1].j + g[2].j) / 3;
      const i0 = Math.floor(ci);
      const j0 = Math.floor(cj);
      const isNearA = ci - i0 + (cj - j0) <= 1;
      for (const p of g) {
        const u = p.i - i0;
        const v = p.j - j0;
        // Inside the cell, on the centroid's side of its b–c diagonal (a hair of slack for the cuts).
        expect(u).toBeGreaterThan(-1e-3);
        expect(v).toBeGreaterThan(-1e-3);
        expect(u).toBeLessThan(1 + 1e-3);
        expect(v).toBeLessThan(1 + 1e-3);
        if (isNearA) expect(u + v).toBeLessThan(1 + 1e-3);
        else expect(u + v).toBeGreaterThan(1 - 1e-3);
      }
    }
  });

  it("keeps the polygon's area and its hole", () => {
    const paving = pavingOnCreases(SQUARE, gridOf);
    const area = paving.tris.reduce(
      (sum, [a, b, c]) => sum + Math.abs(areaOf(paving.pts[a], paving.pts[b], paving.pts[c])),
      0,
    );
    expect(area).toBeCloseTo(ringArea(SQUARE[0]) - ringArea(SQUARE[1]), 6);
    for (const [a, b, c] of paving.tris) {
      const x = (paving.pts[a].x + paving.pts[b].x + paving.pts[c].x) / 3;
      const z = (paving.pts[a].y + paving.pts[b].y + paving.pts[c].y) / 3;
      expect(inRing(SQUARE[0], x, z)).toBe(true);
      expect(inRing(SQUARE[1], x, z)).toBe(false);
    }
  });

  it.each([
    { name: "a long strip", rings: STRIP },
    { name: "a square with a hole", rings: SQUARE },
  ])(
    "closes $name without a crack: each edge inside shared by two triangles, each ring edge by one",
    ({ rings }) => {
      const paving = pavingOnCreases(rings, gridOf);
      const uses = new Map<string, number>();
      for (const [a, b, c] of paving.tris)
        for (const [p, q] of [
          [a, b],
          [b, c],
          [c, a],
        ])
          uses.set(edgeKey(p, q), (uses.get(edgeKey(p, q)) ?? 0) + 1);
      const ringEdges = new Set<string>();
      let offset = 0;
      for (const ring of paving.rings) {
        for (let k = 0; k < ring.length; k++)
          ringEdges.add(edgeKey(offset + k, offset + ((k + 1) % ring.length)));
        offset += ring.length;
      }
      for (const edge of ringEdges) expect(uses.get(edge)).toBe(1);
      for (const [edge, n] of uses) if (!ringEdges.has(edge)) expect(n).toBe(2);
      // The rings keep their own corners, in order, and gain the crossings.
      for (const [r, ring] of rings.entries()) {
        const cut = paving.rings[r];
        expect(cut.length).toBeGreaterThan(ring.length);
        const at = ring.map((p) => cut.indexOf(p));
        expect(at.every((k, n) => k >= 0 && (n === 0 || k > at[n - 1]))).toBe(true);
      }
    },
  );
});

describe("the pavements on the drawn ground (Pavements over groundY)", () => {
  it("has a collider top and kerb tops at groundY + KERB, where people on the paving stand", () => {
    vi.stubGlobal("document", { createElement: () => ({ getContext: () => ({ fillRect: () => {} }) }) });
    const scene = new Scene();
    const world = new RAPIER.World({ x: 0, y: 0, z: 0 });
    const pavements = new Pavements(scene, world, ground);
    try {
      pavements.rebuild(
        [
          { kind: "sidewalk", rings: lonLat(STRIP) },
          { kind: "sidewalk", rings: lonLat(SQUARE) },
        ],
        frame,
      );
      world.step();
      let worstTop = 0;
      let hits = 0;
      for (let dx = -70; dx <= 70; dx += 1)
        for (let dz = -30; dz <= 90; dz += 1) {
          const x = mid.x + dx;
          const z = mid.z + dz;
          if (!pavements.contains(x, z)) continue;
          const g = ground(x, z)!;
          const hit = world.castRay(new RAPIER.Ray({ x, y: g + 6, z }, { x: 0, y: -1, z: 0 }), 12, true);
          expect(hit).not.toBeNull();
          worstTop = Math.max(worstTop, Math.abs(g + 6 - hit!.timeOfImpact - (g + KERB)));
          hits++;
        }
      expect(hits).toBeGreaterThan(2000);
      expect(worstTop).toBeLessThan(0.002);
      // The kerb's top edge (each face's first two vertices) at groundY + KERB along its length.
      const kerb = scene.children.find(
        (m) =>
          m instanceof Mesh &&
          m.material === (pavements as unknown as { kerbMaterial: unknown }).kerbMaterial,
      ) as Mesh;
      const pos = kerb.geometry.getAttribute("position");
      // Four vertices and twelve indices a face; the buffers have room to spare past the draw range.
      const faces = Math.floor(kerb.geometry.drawRange.count / 12);
      let worstKerb = 0;
      for (let q = 0; q < faces * 4; q += 4)
        for (const t of [0, 0.25, 0.5, 0.75, 1]) {
          const x = pos.getX(q) + (pos.getX(q + 1) - pos.getX(q)) * t;
          const z = pos.getZ(q) + (pos.getZ(q + 1) - pos.getZ(q)) * t;
          const y = pos.getY(q) + (pos.getY(q + 1) - pos.getY(q)) * t;
          worstKerb = Math.max(worstKerb, Math.abs(y - (ground(x, z)! + KERB)));
        }
      expect(faces).toBeGreaterThan(100);
      expect(worstKerb).toBeLessThan(0.002);
    } finally {
      pavements.clear();
      world.free();
    }
  });
});
