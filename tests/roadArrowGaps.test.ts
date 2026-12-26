import { afterEach, describe, expect, it, vi } from "vitest";
import { FrameWork } from "../src/game/frameWork";
import { LocalFrame } from "../src/geo/frame";
import { Scene } from "../src/gpu";
import type { AppliedRegulations } from "../src/world/regulations";
import { planMarkings } from "../src/world/roadMarkings";
import { RoadSurface } from "../src/world/roadSurface";
import { RoadGraph, type RoadLine } from "../src/world/roads";

afterEach(() => vi.unstubAllGlobals());

const line = (x: number, y: number, endX: number, endY: number): RoadLine => ({
  coords: [139.76 + x / 90500, 35.68 + y / 110950, 139.76 + endX / 90500, 35.68 + endY / 110950],
  kind: "local",
  width: 14,
  oneway: 0,
});

/** Two junctions one short block apart, as at the bridge on 妙見通り. */
function block(length: number) {
  const frame = new LocalFrame(35.68, 139.76, 40);
  const graph = new RoadGraph(
    [line(0, 0, 0, length), ...[0, length].flatMap((y) => [line(-40, y, 0, y), line(0, y, 40, y)])],
    frame,
  );
  const seg = graph.segments[0];
  seg.lanes = 2;
  return { graph, seg };
}

async function arrowTravel(
  length: number,
  dir: 1 | -1,
  source: "synthetic" | "crosswalk" | "stop" | "opposite",
) {
  vi.stubGlobal("document", { createElement: () => ({ getContext: () => null }) });
  const { graph, seg } = block(length);
  const end = dir === 1 ? seg.to : seg.from;
  const at = seg.length - 46;
  const s = dir === 1 ? at : seg.length - at;
  const { pos } = graph.sample(seg, s);
  const stopLines: AppliedRegulations["stopLines"] = [];
  const isStop = source === "stop";
  const isOpposite = source === "opposite";
  if (isStop) stopLines.push({ seg, dir, at, pos });
  if (isOpposite) stopLines.push({ seg, dir: dir === 1 ? -1 : 1, at: seg.length - at, pos });
  const regs: AppliedRegulations = {
    hasMarkings: source !== "synthetic",
    crossings: source === "crosswalk" ? [{ seg, s, pos }] : [],
    stopLines,
    laneUse: [{ seg, dir, node: end, lanes: [["left"], ["through"]], source: "assumed" }],
    signs: [],
    turnRules: [],
    stopSigns: [],
    signals: [],
    junctionNames: [],
    footbridges: [],
  };
  const work = new FrameWork(1_000, () => Promise.resolve());
  const parts = await new RoadSurface(new Scene(), () => 0).prepare(graph, regs, [], work);
  // Only arrow ribbons have UVs in this scene. Check the real draw buffers, in metres of travel.
  const arrows = parts.filter((p) => p.geometry.getAttribute("uv"));
  expect(arrows).toHaveLength(2);
  return arrows.map(({ geometry }) => {
    const positions = geometry.getAttribute("position");
    const along = Array.from({ length: positions.count }, (_, i) => -positions.getZ(i));
    const travel = dir === 1 ? along : along.map((value) => seg.length - value);
    return [Math.min(...travel), Math.max(...travel)];
  });
}

describe("painted lane arrows", () => {
  it("reproduces the second arrow meeting the previous junction's generated crossing", () => {
    const { graph, seg } = block(58.5);
    const oldTail = seg.length - 6 - 38 - 5;
    const bars = planMarkings(graph, seg, null).bars;
    expect(bars.some((bar) => bar.kind === "crosswalk" && bar.from < oldTail && bar.to > oldTail)).toBe(true);
  });
  it.each([1, -1] as const)(
    "keeps whole arrows clear of synthetic and surveyed bars in direction %i",
    async (dir) => {
      for (const source of ["synthetic", "crosswalk", "stop"] as const) {
        const arrows = await arrowTravel(58.5, dir, source);
        for (const [tail, tip] of arrows) {
          expect(tip - tail).toBeCloseTo(5);
          const stopBack = source === "synthetic" ? 14.5 : 6;
          expect(tip).toBeCloseTo(58.5 - stopBack - 8, 1);
        }
      }
    },
  );
  it("keeps both rows 30 m apart when there is room between the junctions", async () => {
    const arrows = await arrowTravel(100, 1, "synthetic");
    for (const [tail, tip] of arrows) expect(tip - tail).toBeCloseTo(35);
  });
  it("keeps an arrow beside a stop line painted only on the other half of the street", async () => {
    const arrows = await arrowTravel(58.5, -1, "opposite");
    for (const [tail, tip] of arrows) expect(tip - tail).toBeCloseTo(35);
  });
});
