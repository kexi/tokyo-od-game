import { describe, expect, it } from "vitest";
import { planNetwork, solvePlan, type GroundSampler } from "../src/expressway/compile";
import { PIER_STRIDE, STATION_STRIDE, type XwChunk } from "../src/expressway/format";
import { planeAt } from "../src/expressway/geo";
import { type Network, normalizeNode, normalizeWay } from "../src/expressway/network";

// PR 3 of the ground (fix(terrain): fill the DEM's blanks from the survey), review 2: over the water
// the ground is the banks' heights carried in, so a pier's foot is written from the bed under it
// (SolveOptions.pierFoot), while whether the pier stands is still judged on the ground.

const P = planeAt(139.75, 35.65);
const bridge = { highway: "motorway", bridge: "yes", layer: "1", lanes: "2", maxspeed: "60", ref: "C1" };
const atGrade = { highway: "motorway", lanes: "2", maxspeed: "60", ref: "C1" };
const GROUND = 3;
/** The water: x 300–500 under the viaduct, its bed at −0.5 m. */
const isOverWater = (lon: number, lat: number) => {
  const [x] = P.toXY(lon, lat);
  return x >= 300 && x <= 500;
};

const nodeAt = (x: number) => 100000 + Math.round(x * 100);

/** At grade x −300–0, a viaduct x 0–800 over level ground (T.P. 3 m), at grade 800–1100. */
function network(): Network {
  const net: Network = { ways: new Map(), nodes: new Map() };
  for (const w of [
    { id: 1, x0: -300, x1: 0, tags: atGrade },
    { id: 2, x0: 0, x1: 800, tags: bridge },
    { id: 3, x0: 800, x1: 1100, tags: atGrade },
  ]) {
    const xs: number[] = [];
    for (let x = w.x0; x < w.x1 - 1e-6; x += 50) xs.push(x);
    xs.push(w.x1);
    const ids = xs.map(nodeAt);
    net.ways.set(w.id, normalizeWay(w.id, ids, w.tags));
    xs.forEach((x, i) => {
      const [lon, lat] = P.toLonLat(x, 0);
      net.nodes.set(ids[i], normalizeNode(ids[i], lon, lat, {}));
    });
  }
  return net;
}

/**
 * Every pier of the viaduct: its s, where it stands, and the ground written for its foot. In a
 * height build the viaduct starts where its deck is already high; by its tags it starts on the ground.
 */
function piersOf(pierFoot?: GroundSampler, structures: "height" | "tags" = "height") {
  const plan = planNetwork(network(), new Set(), null, [], { structures });
  const res = solvePlan(plan, () => GROUND, [], pierFoot ? { pierFoot, structures } : { structures });
  const chunks = res.chunks.filter((c) => c.run === "2") as XwChunk[];
  return chunks.flatMap((c) => {
    const out: Array<{ s: number; lon: number; lat: number; foot: number }> = [];
    for (let p = 0; p < c.piers.length / PIER_STRIDE; p++) {
      const s = c.piers[p * PIER_STRIDE];
      let i = 0;
      while ((i + 2) * STATION_STRIDE < c.st.length && c.st[(i + 1) * STATION_STRIDE] < s) i++;
      const s0 = c.st[i * STATION_STRIDE];
      const s1 = c.st[(i + 1) * STATION_STRIDE];
      const t = Math.min(1, Math.max(0, (s - s0) / (s1 - s0 || 1)));
      const lon = c.st[i * STATION_STRIDE + 1] * (1 - t) + c.st[(i + 1) * STATION_STRIDE + 1] * t;
      const lat = c.st[i * STATION_STRIDE + 2] * (1 - t) + c.st[(i + 1) * STATION_STRIDE + 2] * t;
      out.push({ s, lon, lat, foot: c.piers[p * PIER_STRIDE + 1] });
    }
    return out;
  });
}

describe("a pier's foot over the water (SolveOptions.pierFoot)", () => {
  it("stands on the ground where no pierFoot is given, as before", () => {
    const piers = piersOf();
    expect(piers.length).toBeGreaterThan(5);
    for (const p of piers) expect(p.foot).toBe(GROUND);
  });

  it("reaches down to the bed over the water and keeps the ground elsewhere, with the same piers standing", () => {
    const before = piersOf();
    const after = piersOf((lon, lat) => (isOverWater(lon, lat) ? -0.5 : GROUND));
    expect(after.map((p) => p.s)).toEqual(before.map((p) => p.s));
    const wet = after.filter((p) => isOverWater(p.lon, p.lat));
    expect(wet.length).toBeGreaterThan(2);
    for (const p of after) expect(p.foot, `pier at s ${p.s}`).toBe(isOverWater(p.lon, p.lat) ? -0.5 : GROUND);
  });

  it("judges whether a pier stands on the ground drawn, not on its foot: a low deck over water gets no more piers", () => {
    // By its tags the viaduct climbs from the ground at x 0, its first pier at s 140 (deck 7.7 m).
    // Water under x 0–130 would let the decks there (3.3–6.1 m) clear a foot at −0.5 m.
    const isOverLowWater = (lon: number, lat: number) => P.toXY(lon, lat)[0] <= 130;
    const before = piersOf(undefined, "tags");
    expect(before[0].s).toBeGreaterThan(130);
    const after = piersOf((lon, lat) => (isOverLowWater(lon, lat) ? -0.5 : GROUND), "tags");
    expect(after.map((p) => p.s)).toEqual(before.map((p) => p.s));
  });

  it("never stands above the ground, whatever pierFoot says", () => {
    const piers = piersOf(() => GROUND + 4);
    expect(piers.map((p) => p.s)).toEqual(piersOf().map((p) => p.s));
    for (const p of piers) expect(p.foot).toBe(GROUND);
  });
});
