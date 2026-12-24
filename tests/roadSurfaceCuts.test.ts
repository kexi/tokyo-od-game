import { type BufferGeometry, type Object3D, Scene, Vector3 } from "../src/gpu";
import { describe, expect, it, vi } from "vitest";
import { readExpresswayFiles } from "../scripts/expresswayFiles";
import { FrameWork } from "../src/game/frameWork";
import { LocalFrame } from "../src/geo/frame";
import { cutsGround } from "../src/world/expresswayBore";
import { dropCutSteps, GroundCuts, localCutTest } from "../src/world/groundCuts";
import { RoadSurface } from "../src/world/roadSurface";
import { RoadGraph, type RoadLine } from "../src/world/roads";

/**
 * The streets are not drawn over the ground cut away for the expressway (P9, RoadSurface.cutAt),
 * by whichever path they are laid. The game lays them with prepare + installSteps (main.ts), and
 * prepare's draft dropped cutAt: a street over 麻布台's cut lidded it from end to end and hid the
 * car under the asphalt (2026-12-13, 737538573:0 near ?start=35.65978,139.73680).
 */

vi.stubGlobal("document", {
  createElement: () => ({ width: 0, height: 0, getContext: () => null }),
});

const frame = new LocalFrame(35.68, 139.76, 40);
const kx = 111320 * Math.cos((35.68 * Math.PI) / 180);
/** A two-lane street 200 m east–west through the frame's origin. */
const street: RoadLine = {
  coords: [139.76 - 100 / kx, 35.68, 139.76 + 100 / kx, 35.68],
  width: 8,
  oneway: 0,
  kind: "local",
};
/** A hole 20 m wide across the street at the origin (local x east). */
const cutAt = (x: number, _z: number) => Math.abs(x) < 10;

/** A scene that keeps the geometries added to it. */
function recordingScene(): { scene: Scene; added: BufferGeometry[] } {
  const added: BufferGeometry[] = [];
  const scene = {
    add: (o: Object3D & { geometry: BufferGeometry }) => added.push(o.geometry),
    remove: () => {},
  } as unknown as Scene;
  return { scene, added };
}

/** Triangles of the added geometries whose middle lies in the hole, and all of them. */
function trianglesIn(added: BufferGeometry[]): { inHole: number; all: number } {
  let inHole = 0;
  let all = 0;
  for (const g of added) {
    const pos = g.getAttribute("position").array;
    const idx = g.getIndex()!.array;
    // The install keeps buffers with headroom (roadGeometry.ts): the draw range is what is drawn.
    const count = Math.min(idx.length, g.drawRange.count);
    for (let t = 0; t + 2 < count; t += 3) {
      all++;
      const x = (pos[idx[t] * 3] + pos[idx[t + 1] * 3] + pos[idx[t + 2] * 3]) / 3;
      const z = (pos[idx[t] * 3 + 2] + pos[idx[t + 1] * 3 + 2] + pos[idx[t + 2] * 3 + 2]) / 3;
      if (cutAt(x, z)) inHole++;
    }
  }
  return { inHole, all };
}

describe("RoadSurface over an expressway cut", () => {
  it("leaves the street out over the hole when laid synchronously (rebuild)", () => {
    const graph = new RoadGraph([street], frame);
    const { scene, added } = recordingScene();
    const surface = new RoadSurface(scene, () => 0);
    surface.cutAt = cutAt;
    surface.rebuild(graph);
    const { inHole, all } = trianglesIn(added);
    expect(all).toBeGreaterThan(0);
    expect(inHole).toBe(0);
  });

  it("leaves the street out over the hole when laid as the game does (prepare + installSteps)", async () => {
    const graph = new RoadGraph([street], frame);
    const { scene, added } = recordingScene();
    const surface = new RoadSurface(scene, () => 0);
    surface.cutAt = cutAt;
    const work = new FrameWork(1000, () => Promise.resolve());
    const parts = await surface.prepare(graph, null, [], work);
    for (const _ of surface.installSteps(parts)) {
      /* install at once */
    }
    const { inHole, all } = trianglesIn(added);
    expect(all).toBeGreaterThan(0);
    expect(inHole).toBe(0);
    // And the street either side of the hole is still there (the hole is not taken as everywhere).
    const uncut = recordingScene();
    const plain = new RoadSurface(uncut.scene, () => 0);
    const plainParts = await plain.prepare(graph, null, [], new FrameWork(1000, () => Promise.resolve()));
    for (const _ of plain.installSteps(plainParts)) {
      /* install at once */
    }
    const before = trianglesIn(uncut.added);
    expect(before.inHole).toBeGreaterThan(0);
    expect(all).toBeLessThan(before.all);
  });
});

describe("dropCutSteps", () => {
  it("hands thousands of triangles back a few at a time", () => {
    const COUNT = 9000;
    const pos = Array.from({ length: COUNT }, (_, i) => [i, 0, 0, i, 0, 1, i + 0.5, 0, 0]).flat();
    const idx = Array.from({ length: COUNT * 3 }, (_, i) => i);
    let asked = 0;
    let most = 0;
    const steps = dropCutSteps(pos, idx, (x) => {
      asked++;
      return x >= 8000;
    });
    for (;;) {
      const step = steps.next();
      most = Math.max(most, asked);
      asked = 0;
      if (!step.done) continue;
      expect(step.value).toEqual(idx.slice(0, 8000 * 3));
      break;
    }
    expect(most).toBeLessThan(COUNT);
  });
});

describe("GroundCuts.touchesLonLat", () => {
  it("says of rings over, in and beside a cut what every point of theirs says", () => {
    const cuts = new GroundCuts(null);
    for (const c of readExpresswayFiles().chunks.filter((c) => c.run === "737538573")) cuts.addChunk(c);
    const holes = cuts.ringsLonLat();
    const isIn = (ring: ReadonlyArray<readonly [number, number]>, x: number, y: number) => {
      let inside = false;
      for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
        const [[xi, yi], [xj, yj]] = [ring[i], ring[j]];
        const isCrossing = yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi;
        if (isCrossing) inside = !inside;
      }
      return inside;
    };
    const slow = (ring: ReadonlyArray<readonly [number, number]>) => {
      const isOver = ring.some(([ax, ay], i) => {
        const [bx, by] = ring[(i + 1) % ring.length];
        const n = Math.max(1, Math.ceil(Math.hypot(bx - ax, by - ay) / 2e-5));
        return Array.from({ length: n }, (_, k) => k / n).some((t) =>
          cuts.containsLonLat(ax + (bx - ax) * t, ay + (by - ay) * t),
        );
      });
      return isOver || holes.some((hole) => hole.some(([x, y]) => isIn(ring, x, y)));
    };
    const found = { touching: 0, clear: 0 };
    for (let i = 0; i < 40; i++)
      for (let k = 0; k < 40; k++) {
        const [x, y] = [139.7355 + i * 7e-5, 35.6585 + k * 6e-5];
        // Small and large, a square and a slant.
        const size = [3e-5, 1.2e-4, 6e-4][(i + k) % 3];
        const ring = [
          [x, y],
          [x + size, y + size * 0.3],
          [x + size, y + size],
          [x + size * 0.2, y + size],
        ] as const;
        const isTouching = slow(ring);
        expect(cuts.touchesLonLat(ring.flat()), `${x}, ${y}, ${size}`).toBe(isTouching);
        found[isTouching ? "touching" : "clear"]++;
      }
    expect(found.touching).toBeGreaterThan(50);
    expect(found.clear).toBeGreaterThan(50);
  });
});

describe("GroundCuts over a z15 chunk", () => {
  const chunks = readExpresswayFiles().chunks.filter(cutsGround);
  // The chunk with the most holes (twelve), east of 銀座.
  const [x, y] = [29103, 12913];

  it("adds each hole that comes to the mask as if all had been there from the start", () => {
    const asked = new GroundCuts(null);
    const whole = new GroundCuts(null);
    const seen: Array<{ mask: Uint8Array; copy: Uint8Array }> = [];
    for (const c of chunks) {
      asked.addChunk(c);
      whole.addChunk(c);
      const mask = asked.cutAt(x, y)?.data;
      if (mask && mask !== seen.at(-1)?.mask) seen.push({ mask, copy: mask.slice() });
    }
    expect(seen.length).toBeGreaterThan(3);
    expect(asked.cutAt(x, y)!.data.join() === whole.cutAt(x, y)!.data.join()).toBe(true);
    // One handed out before (a texture has it) is left as it was.
    for (const { mask, copy } of seen) expect(mask.join() === copy.join()).toBe(true);
  });

  it("narrowed to a box, answers for the points in it as the whole test does", () => {
    const cuts = new GroundCuts(null);
    for (const c of chunks) cuts.addChunk(c);
    const test = cuts.cutTest(x, y)!;
    const found = { clear: 0, all: 0, mixed: 0 };
    let wrong = 0;
    const N = 128;
    for (let j = 0; j < N; j++)
      for (let i = 0; i < N; i++) {
        const box = test.within(i / N, j / N, (i + 1) / N, (j + 1) / N);
        found[box === null ? "clear" : box.isAll ? "all" : "mixed"]++;
        for (let k = 0; k < 9; k++) {
          const [u, v] = [(i + 0.1 + 0.4 * (k % 3)) / N, (j + 0.1 + 0.4 * Math.floor(k / 3)) / N];
          if ((box?.(u, v) ?? false) !== test(u, v)) wrong++;
        }
      }
    expect(wrong).toBe(0);
    expect(found.mixed).toBeGreaterThan(100);
    expect(found.clear).toBeGreaterThan(10_000);
  });
});

describe("localCutTest", () => {
  // The shipped 麻布台 cut and tunnel (737538573): the hole the street lidded.
  const files = readExpresswayFiles();
  const chunks = files.chunks.filter((c) => c.run === "737538573");
  const cuts = new GroundCuts(null);
  for (const c of chunks) cuts.addChunk(c);
  const at = new LocalFrame(35.6598, 139.7368, 20);

  it("answers as the exact test does, over and round the cut (every 1 m in a 300 m square)", () => {
    const test = localCutTest(cuts, () => at);
    let inside = 0;
    const p = new Vector3();
    for (let x = -150; x <= 150; x += 1) {
      for (let z = -150; z <= 150; z += 1) {
        const g = at.toGeodetic(p.set(x, 0, z));
        const exact = cuts.containsLonLat(g.lon, g.lat);
        expect(test(x, z)).toBe(exact);
        if (exact) inside++;
      }
    }
    // The cut is ~100 m long and ~13 m wide: the square holds it, not just its edge.
    expect(inside).toBeGreaterThan(500);
  });

  it("follows a new frame and new holes", () => {
    let frame = new LocalFrame(35.65, 139.7, 20);
    const later = new GroundCuts(null);
    const test = localCutTest(later, () => frame);
    expect(test(0, 0)).toBe(false);
    for (const c of chunks) later.addChunk(c);
    // The cut's middle, in the frame first asked about (far from it) and then in one at it.
    const g = { lat: 35.65978, lon: 139.73688 };
    const far = frame.toLocal(g.lat, g.lon, 20);
    expect(test(far.x, far.z)).toBe(true);
    frame = at;
    const near = frame.toLocal(g.lat, g.lon, 20);
    expect(test(near.x, near.z)).toBe(true);
    expect(test(far.x, far.z)).toBe(false);
  });
});
