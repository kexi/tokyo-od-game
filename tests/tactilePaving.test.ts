import { describe, expect, it } from "vitest";
import { KerbCutDowns, LAW_CUT_DOWN, type KerbCutDown } from "../src/world/kerbCutDowns";
import { tactileSteps } from "../src/world/pavements";
import { CROSSING_TACTILE, CUT_DOWN_FLAT } from "../src/world/streetAssumptions";
import { blockCorners, crossingBlocks, TACTILE_BLOCK } from "../src/world/tactilePaving";

/** The blocks laid in one go. */
function tactileQuads(...args: Parameters<typeof tactileSteps>) {
  const steps = tactileSteps(...args);
  for (;;) {
    const step = steps.next();
    if (step.done) return step.value;
  }
}

/**
 * 視覚障害者誘導用ブロック at the 横断歩道's ends (src/world/tactilePaving.ts): a row of 点状ブロック
 * set back from where the 歩道 begins and 線状ブロック leading into it, on each side.
 */
// A crossing on a street running along +x: its 歩道 begins 5 m out on the −z side, 4 m on the +z side.
const cut: KerbCutDown = {
  x: 0,
  z: 0,
  dx: 1,
  dz: 0,
  flat: [5 + CUT_DOWN_FLAT.value, 4 + CUT_DOWN_FLAT.value],
};
const { setBack, rows, guide } = CROSSING_TACTILE.value;
const ground = (x: number) => 10 + 0.01 * x;
// Paving only on the −z side, and only for x ≥ −0.5 (three 点状 a row are off it).
const isPaving = (x: number, z: number) => z < -4.9 && x >= -0.5;

describe("a crossing's 誘導用ブロック", () => {
  const blocks = crossingBlocks(cut);

  it("has two rows of 7 点状 and 4 線状 on each side", () => {
    expect(blocks.filter((b) => b.kind === "dots")).toHaveLength(2 * rows * 7);
    expect(blocks.filter((b) => b.kind === "bars")).toHaveLength(2 * guide);
  });

  it("sets the 点状 back from where the 歩道 begins, the 線状 on behind them, along the crossing's middle", () => {
    // +(dz, −dx) is −z here: that side's 歩道 begins at z −5.
    const near = blocks.filter((b) => b.z < 0);
    const dots = near.filter((b) => b.kind === "dots");
    const bars = near.filter((b) => b.kind === "bars");
    expect(Math.max(...dots.map((b) => b.z))).toBeCloseTo(-(5 + setBack + TACTILE_BLOCK / 2), 9);
    expect(Math.min(...dots.map((b) => b.z))).toBeCloseTo(-(5 + setBack + (rows - 0.5) * TACTILE_BLOCK), 9);
    expect(Math.max(...dots.map((b) => Math.abs(b.x)))).toBeCloseTo(0.9, 9);
    expect(bars.every((b) => b.x === 0)).toBe(true);
    expect(Math.max(...bars.map((b) => b.z))).toBeCloseTo(-(5 + setBack + (rows + 0.5) * TACTILE_BLOCK), 9);
    // Each points into its 歩道.
    expect(near.every((b) => b.az === -1)).toBe(true);
    const far = blocks.filter((b) => b.z > 0);
    expect(Math.min(...far.map((b) => b.z))).toBeCloseTo(4 + setBack + TACTILE_BLOCK / 2, 9);
    expect(far.every((b) => b.az === 1)).toBe(true);
  });

  it("stands back from where the scan found the 歩道 beginning, where that is noted", () => {
    const noted = crossingBlocks({ ...cut, begins: [4.2, 4] });
    const near = noted.filter((b) => b.z < 0 && b.kind === "dots");
    expect(Math.max(...near.map((b) => b.z))).toBeCloseTo(-(4.2 + setBack + TACTILE_BLOCK / 2), 9);
  });

  it("is a 30 cm square round its centre", () => {
    const corners = blockCorners(blocks[0]);
    const xs = corners.map(([x]) => x);
    const zs = corners.map(([, z]) => z);
    expect(Math.max(...xs) - Math.min(...xs)).toBeCloseTo(TACTILE_BLOCK, 9);
    expect(Math.max(...zs) - Math.min(...zs)).toBeCloseTo(TACTILE_BLOCK, 9);
  });
});

describe("the 誘導用ブロック laid on the paving", () => {
  const cuts = new KerbCutDowns([cut], LAW_CUT_DOWN);

  it("are only those wholly on it, at its height and facing up", () => {
    const quads = tactileQuads(cuts, isPaving, ground);
    expect(quads.blocks.filter((b) => b.kind === "dots")).toHaveLength(rows * 5);
    expect(quads.blocks.filter((b) => b.kind === "bars")).toHaveLength(guide);
    expect(quads.idx).toHaveLength(quads.blocks.length * 6);
    for (let i = 0; i < quads.pos.length; i += 3) {
      const [x, y, z] = [quads.pos[i], quads.pos[i + 1], quads.pos[i + 2]];
      // In the cut-down's flat: 2 cm over the ground, the block a few mm over that.
      expect(y - ground(x) - cuts.kerbAt(x, z)).toBeGreaterThan(0);
      expect(y - ground(x) - cuts.kerbAt(x, z)).toBeLessThan(0.01);
      expect(cuts.kerbAt(x, z)).toBeCloseTo(LAW_CUT_DOWN.step, 9);
    }
    // Each triangle's normal points up (+Y).
    for (let t = 0; t < quads.idx.length; t += 3) {
      const [a, b, c] = [0, 1, 2].map((k) => quads.idx[t + k] * 3);
      const [ux, uz] = [quads.pos[b] - quads.pos[a], quads.pos[b + 2] - quads.pos[a + 2]];
      const [vx, vz] = [quads.pos[c] - quads.pos[a], quads.pos[c + 2] - quads.pos[a + 2]];
      // y of (b − a) × (c − a)
      expect(uz * vx - ux * vz).toBeGreaterThan(0);
    }
  });

  it("are laid once where two crossings' blocks meet at a corner", () => {
    // A second crossing at right angles, its blocks over the first's on the −z side.
    const across: KerbCutDown = { x: 0, z: -5.6, dx: 0, dz: 1, flat: [-0.3 + CUT_DOWN_FLAT.value, 9] };
    const both = new KerbCutDowns([cut, across], LAW_CUT_DOWN);
    const quads = tactileQuads(both, () => true, ground);
    const alone = crossingBlocks(cut).length + crossingBlocks(across).length;
    expect(quads.blocks.length).toBeLessThan(alone);
    // No two of different crossings (their ways differ) closer than a block's diagonal.
    for (const [i, a] of quads.blocks.entries())
      for (const b of quads.blocks.slice(i + 1)) {
        const isOther = a.ax !== b.ax || a.az !== b.az;
        if (isOther)
          expect(Math.hypot(a.x - b.x, a.z - b.z)).toBeGreaterThanOrEqual(TACTILE_BLOCK * Math.SQRT2 - 1e-9);
      }
    // Each end laid whole or not at all: no stray blocks of the end that gave way.
    const perEnd = rows * 7 + guide;
    const byWay = new Map<string, number>();
    for (const b of quads.blocks) byWay.set(`${b.ax},${b.az}`, (byWay.get(`${b.ax},${b.az}`) ?? 0) + 1);
    for (const count of byWay.values()) expect(count).toBe(perEnd);
    expect(byWay.size).toBe(3);
  });

  it("leave out an end of which only a few would fit on the 歩道", () => {
    // Paving only round the middle of the −z side's first row: 3 点状 fit, no more.
    const few = (x: number, z: number) => z < -4.9 && z > -5.65 && Math.abs(x) < 0.46;
    expect(tactileQuads(cuts, few, ground).blocks).toHaveLength(0);
  });

  it("are none away from a cut-down or off the ground", () => {
    expect(tactileQuads(new KerbCutDowns(), () => true, ground).blocks).toHaveLength(0);
    expect(
      tactileQuads(
        cuts,
        () => true,
        () => null,
      ).blocks,
    ).toHaveLength(0);
  });
});
