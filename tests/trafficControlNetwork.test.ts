import type RAPIER from "@dimforge/rapier3d-compat";
import { Scene, Vector3 } from "../src/gpu";
import { describe, expect, it } from "vitest";
import { LocalFrame } from "../src/geo/frame";
import type { AppliedRegulations } from "../src/world/regulations";
import { RoadGraph, type RoadLine } from "../src/world/roads";
import { TrafficControl } from "../src/world/trafficControl";

// What the bounds skip in TrafficControl.buildSignals must not change which junction a signal
// snaps to: a signal is skipped only when it is SIGNAL_SNAP_M (25 m) or more outside every
// junction, the snap stays strict (< 25 m), and the first of two equally near junctions wins.
const frame = new LocalFrame(35.68, 139.76, 40);
const point = (x: number, z: number) => [139.76 + x / 90500, 35.68 - z / 110950];
const road = (x: number, z: number, tx: number, tz: number): RoadLine => ({
  coords: [...point(x, z), ...point(tx, tz)],
  width: 9,
  oneway: 0,
  kind: "local",
});
const crossing = (x = 0) => [
  road(x, -100, x, 0),
  road(x, 0, x, 100),
  road(x - 100, 0, x, 0),
  road(x, 0, x + 100, 0),
];
const regsOf = (signals: Vector3[], extra: Partial<AppliedRegulations> = {}): AppliedRegulations => ({
  crossings: [],
  signs: [],
  turnRules: [],
  stopLines: [],
  stopSigns: [],
  signals,
  junctionNames: [],
  footbridges: [],
  laneUse: [],
  hasMarkings: false,
  ...extra,
});
/** The signals and stops only: setNetwork's models are a generator that is not run here. */
const controlFor = (graph: RoadGraph, regs: AppliedRegulations) => {
  const control = new TrafficControl(new Scene(), () => 0, {} as RAPIER.World);
  control.setNetwork(graph, regs);
  return control;
};

const boulevard = (x: number, z: number, tx: number, tz: number): RoadLine => ({
  ...road(x, z, tx, tz),
  width: 30,
});
describe("signals where an approach is split before the junction", () => {
  const otherArms = [boulevard(0, 0, 0, -100), boulevard(-100, 0, 0, 0), boulevard(0, 0, 100, 0)];

  it("uses the surveyed stop two links upstream, preserving the junction, walk and red-light check", () => {
    const graph = new RoadGraph(
      [
        boulevard(0, 58, 0, 26.6 + 6.2),
        boulevard(0, 26.6, 0, 26.6 + 6.2),
        boulevard(0, 26.6, 0, 0),
        ...otherArms,
      ],
      frame,
    );
    const [start, link, end] = graph.segments;
    const at = start.length - 1.65;
    const pos = graph.sample(start, at).pos;
    const walk = graph.sample(end, 4.78).pos;
    const line = { seg: start, dir: 1 as const, at, pos };
    const control = controlFor(
      graph,
      regsOf([new Vector3()], {
        stopLines: [line],
        stopSigns: [{ line, pos }],
        crossings: [{ seg: end, s: 4.78, pos: walk }],
      }),
    );
    expect(control.approaches).toHaveLength(4);
    const near = control.nextStop(start, 1, at - 4);
    expect(near?.approach.kind).toBe("signal");
    expect(near?.dist).toBeCloseTo(4);
    const ap = near!.approach;
    expect(ap.toNodeM).toBeCloseTo(link.length + end.length + 1.65);
    expect(ap.node.distanceTo(end.pts.at(-1)!)).toBeLessThan(0.01);
    expect(ap.head?.z).toBeLessThan(-10);
    expect(ap.exitM).toBeGreaterThan(ap.toNodeM);
    expect(control.pedLight(end, walk)).not.toBeNull();
    expect(control.nextStop(link, -1, 0)).toBeNull();
    expect(control.nextStop(end, 1, 0)).toBeNull();
    expect(control.crossed(graph.sample(start, at - 1).pos, graph.sample(start, at + 1).pos)).toEqual([ap]);
  });

  it("places an unsurveyed stop before the crosswalk on the reversed continuation", () => {
    const graph = new RoadGraph([boulevard(0, 0, 0, 10), boulevard(0, 10, 0, 100), ...otherArms], frame);
    const [end, start] = graph.segments;
    const walk = graph.sample(start, 14).pos;
    const control = controlFor(
      graph,
      regsOf([new Vector3()], {
        crossings: [{ seg: start, s: 14, pos: walk }],
      }),
    );
    const ap = control.nextStop(start, -1, 0)?.approach;
    expect(ap?.toNodeM).toBeCloseTo(end.length + 14 + 4);
    expect(ap?.travel.z).toBeLessThan(-0.99);
    expect(control.pedLight(start, walk)).not.toBeNull();
  });

  it.each([
    [boulevard(0, 10, 90, 10)],
    [{ ...boulevard(0, 10, 0, 90), oneway: 1 as const }],
    [boulevard(0, 10, 0, 90), boulevard(0, 10, 90, 10)],
  ] as RoadLine[][])("never borrows a signal across a bend, one-way exit or fork (%#)", (...upstream) => {
    const graph = new RoadGraph([boulevard(0, 0, 0, 10), ...upstream, ...otherArms], frame);
    const control = controlFor(graph, regsOf([new Vector3()]));
    expect(control.approaches.some((ap) => ap.seg === graph.segments[1] && ap.node.length() < 1)).toBe(false);
  });
});

describe("signal matching at the edge of the road graph (TrafficControl.buildSignals)", () => {
  it.each([
    [24.999, 0, 4],
    [25, 0, 0],
    [-25, 0, 0],
    // The bounds' low side too (west and south of the only junction): just inside still snaps.
    [-24.999, 0, 4],
    [0, 24.999, 4],
    [0, -24.999, 4],
    [0, -25, 0],
    [24, 24, 0],
    [5000, 0, 0],
  ])("keeps the strict 25 m snap distance at (%s, %s)", (x, z, count) => {
    const graph = new RoadGraph(crossing(), frame);
    const [node, ids] = [...graph.nodes].find(([, entries]) => entries.length === 4) ?? [0, []];
    const seg = graph.segments[ids[0]];
    const origin = seg.from === node ? seg.pts[0] : (seg.pts.at(-1) as Vector3);
    const signal = origin.clone().add(new Vector3(x, 0, z));
    const control = controlFor(graph, regsOf([signal]));
    const signals = control.approaches.filter((ap) => ap.kind === "signal");
    expect(signals).toHaveLength(count);
    expect(signals.every((ap) => ap.seg === graph.segments[ap.seg.id])).toBe(true);
  });

  it("keeps the first junction when two junctions are equally close", () => {
    const graph = new RoadGraph([...crossing(-20), ...crossing(20)], frame);
    const junctions = [...graph.nodes].filter(([, ids]) => ids.length === 4);
    expect(junctions).toHaveLength(2);
    for (const [i, [node, ids]] of junctions.entries()) {
      for (const id of ids) {
        const seg = graph.segments[id];
        const at = seg.from === node ? 0 : seg.pts.length - 1;
        seg.pts[at].set(i === 0 ? -20 : 20, 0, 0);
      }
    }
    const control = controlFor(graph, regsOf([new Vector3(0, 0, 0)]));
    const signals = control.approaches.filter((ap) => ap.kind === "signal");
    expect(signals).toHaveLength(4);
    expect(
      signals.every((ap) => ap.controller?.nodes.length === 1 && ap.controller.nodes[0] === junctions[0][0]),
    ).toBe(true);
  });

  it("still installs a stop sign when the graph has no junctions (the bounds stay empty)", () => {
    const graph = new RoadGraph([road(0, 0, 0, 100)], frame);
    const seg = graph.segments[0];
    const pos = graph.sample(seg, 20).pos;
    const line = { seg, dir: 1 as const, at: 20, pos };
    const control = controlFor(
      graph,
      regsOf([new Vector3(0, 0, 0)], {
        stopLines: [line],
        stopSigns: [{ line, pos }],
      } as Partial<AppliedRegulations>),
    );
    expect(control.signalCount()).toBe(0);
    expect(control.approaches).toHaveLength(1);
    expect(control.approaches[0]).toMatchObject({ seg, dir: 1, at: 20, kind: "stop", controller: null });
  });
});
