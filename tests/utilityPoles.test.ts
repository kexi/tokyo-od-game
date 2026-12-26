import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { Vector3 } from "../src/gpu";
import { describe, expect, it } from "vitest";
import { LocalFrame } from "../src/geo/frame";
import {
  BAND_RULE,
  CORNER_CLEARANCE,
  CROSSWALK_CLEARANCE,
  DROP_LINE,
  ROAD_OCCUPANCY,
  SPAN_ROADSIDE,
  WIRE_SEPARATION,
  CROSSING_HEIGHT,
  FURNITURE_CLEARANCE,
  MAX_SPAN,
  POLES_ASSUMPTIONS,
  POLE_SETBACK,
  POLE_SPACING,
  SAG_RATIO,
} from "../src/world/polesAssumptions";
import { RoadGraph, type RoadLine } from "../src/world/roads";
import { KerbLine } from "../src/world/kerbLine";
import { carriagewayWidth } from "../src/world/laneChange";
import { isDrivable } from "../src/world/roadClass";
import { placeFrame, roadsOf, tileData } from "./roadFixtures";
import { placeLamps } from "../src/world/streetLights";
import { POLE_SPEC, POLE_SPEC_PATH } from "../src/world/utilityPoleSpec";
import {
  inPoleFreeDistrict,
  lowestOfSpan,
  planPoles,
  poleBand,
  poleStations,
  poleUnderDeck,
  streetWithoutPoles,
  wireHolds,
  wireRuns,
  WireBuilder,
} from "../src/world/utilityPoles";

const ROOT = join(import.meta.dirname, "..");
const LAT0 = 35.705;
const LON0 = 139.65; // 高円寺の住宅街
const frame = new LocalFrame(LAT0, LON0, 40);
const M_LAT = 1 / 110_950;
const M_LON = 1 / (111_320 * Math.cos((LAT0 * Math.PI) / 180));

/** A street through points x east, y north (m) of (lat0, lon0). */
const street = (
  pts: Array<[number, number]>,
  width: number,
  kind: RoadLine["kind"] = "local",
  at: [number, number] = [LAT0, LON0],
): RoadLine => ({
  coords: pts.flatMap(([x, y]) => [at[1] + x * M_LON, at[0] + y * M_LAT]),
  width,
  oneway: 0,
  kind,
});
const ew = (width: number, kind: RoadLine["kind"] = "local") =>
  street(
    [
      [0, 0],
      [400, 0],
    ],
    width,
    kind,
  );

describe("which streets carry poles (幹線と無電柱化の地区は除く)", () => {
  it("puts poles on residential streets every ~30 m, all on one side, just behind the road edge", () => {
    const graph = new RoadGraph([ew(6)], frame);
    const { poles, spans } = planPoles(graph);
    expect(poles.length).toBeGreaterThanOrEqual(12);
    expect(poles.length).toBeLessThanOrEqual(14);
    const sides = new Set(poles.map((p) => Math.sign(p.z)));
    expect(sides.size).toBe(1); // 道路法施行令 第11条: 同一線路の電柱は同じ側
    for (const p of poles) expect(Math.abs(p.z)).toBeCloseTo(3 + POLE_SETBACK.value, 1);
    const xs = poles.map((p) => p.x).toSorted((a, b) => a - b);
    for (let i = 1; i < xs.length; i++) {
      expect(xs[i] - xs[i - 1]).toBeGreaterThan(POLE_SPACING.value * 0.9);
      expect(xs[i] - xs[i - 1]).toBeLessThan(POLE_SPACING.value * 1.1);
    }
    expect(spans).toHaveLength(poles.length - 1);
  });

  it("stands on the side the street's lamps leave free", () => {
    const graph = new RoadGraph([ew(6)], frame);
    const lampSide = Math.sign(placeLamps(graph)[0].z);
    for (const p of planPoles(graph).poles) expect(Math.sign(p.z)).toBe(-lampSide);
  });

  it("leaves 国道・都道 and streets 13 m and wider without poles (their lines run underground)", () => {
    for (const line of [ew(9, "prefectural"), ew(9, "national"), ew(16)]) {
      const plan = planPoles(new RoadGraph([line], frame));
      expect(plan.poles).toHaveLength(0);
      expect(plan.skipped.arterial).toBeGreaterThan(0);
    }
    expect(streetWithoutPoles(ew(12.9))).toBeNull();
  });

  it("leaves the narrow streets of 丸の内 without poles, while the same street in 高円寺 has them", () => {
    const marunouchi = new LocalFrame(35.681, 139.764, 5);
    const line = street(
      [
        [0, 0],
        [200, 0],
      ],
      6,
      "local",
      [35.681, 139.764],
    );
    expect(inPoleFreeDistrict(139.764, 35.681)?.name).toContain("丸の内");
    // 千葉駅東口's shopping streets (富士見本通り・栄町仲通り・千葉銀座), undergrounded since 1986.
    expect(inPoleFreeDistrict(140.1176, 35.61001)?.name).toContain("千葉駅");
    expect(inPoleFreeDistrict(140.11965, 35.61322)?.name).toContain("千葉駅");
    expect(inPoleFreeDistrict(140.12148, 35.6096)?.name).toContain("千葉駅");
    const plan = planPoles(new RoadGraph([line], marunouchi));
    expect(plan.poles).toHaveLength(0);
    expect(plan.skipped.district).toBeGreaterThan(0);
  });

  it("puts none on a bridge or a street that is not on the ground", () => {
    expect(planPoles(new RoadGraph([{ ...ew(6), bridge: true }], frame)).poles).toHaveLength(0);
    expect(streetWithoutPoles({ ...ew(6), structure: "viaduct", level: 1 })).toBe("none");
  });
});

const byKerb = (edge: number) =>
  new KerbLine(
    (_x, z) => Math.abs(z) >= edge,
    (_x, z) => Math.abs(z) < edge,
  );

describe("utility poles on PLATEAU streets", () => {
  const graph = new RoadGraph([ew(9)], frame);
  const nominal = planPoles(graph);

  it.each([8.5, 4.7])("moves a foot overlapping the carriageway to paving at %s m", (edge) => {
    const { poles, spans } = planPoles(graph, { kerb: byKerb(edge) });
    expect(poles.map((p) => p.s)).toEqual(nominal.poles.map((p) => p.s));
    expect(spans).toHaveLength(nominal.spans.length);
    for (const p of poles) {
      expect(Math.abs(p.z) - edge).toBeCloseTo(POLE_SETBACK.value, 1);
      expect(Math.abs(p.z) - POLE_SPEC.radiusGround).toBeGreaterThan(edge);
      expect(Math.hypot(p.ax, p.az)).toBeCloseTo(1);
      expect(p.half + p.setback).toBeCloseTo(Math.abs(p.z), 1);
      expect(p.canMoveIn).toBe(false);
    }
  });

  it("checks for other furniture at the new kerb", () => {
    const kerb = byKerb(8.5);
    const blocked = planPoles(graph, { kerb }).poles[3];
    const { poles } = planPoles(graph, { kerb, furniture: [blocked] });
    expect(poles).toHaveLength(nominal.poles.length);
    for (const p of poles)
      expect(Math.hypot(p.x - blocked.x, p.z - blocked.z)).toBeGreaterThanOrEqual(FURNITURE_CLEARANCE.value);
  });

  it("keeps clear shoulders and only allows the building fallback if the whole foot remains clear", () => {
    const clear = planPoles(graph, { kerb: byKerb(4) });
    expect(clear.poles).toEqual(nominal.poles);
    expect(clear.poles.every((p) => p.canMoveIn)).toBe(true);
    const close = planPoles(graph, { kerb: byKerb(4.45) });
    expect(close.poles.map((p) => p.z)).toEqual(nominal.poles.map((p) => p.z));
    expect(close.poles.some((p) => p.canMoveIn)).toBe(false);
    const narrow = planPoles(new RoadGraph([ew(4.3)], frame));
    expect(narrow.poles.some((p) => p.canMoveIn)).toBe(false);
  });

  it("leaves an all-asphalt junction without poles or dangling spans", () => {
    const kerb = new KerbLine(
      () => false,
      () => true,
    );
    const { poles, spans, skipped } = planPoles(graph, { kerb });
    expect(poles).toHaveLength(0);
    expect(spans).toHaveLength(0);
    expect(skipped.carriageway).toBe(nominal.poles.length);
  });
});

describe("where a pole may stand", () => {
  it("moves along the street off a sign post, a lamp or a hydrant", () => {
    const graph = new RoadGraph([ew(6)], frame);
    const free = planPoles(graph).poles;
    const blocked = free[3];
    const plan = planPoles(graph, { furniture: [{ x: blocked.x, z: blocked.z }] });
    for (const p of plan.poles)
      expect(Math.hypot(p.x - blocked.x, p.z - blocked.z)).toBeGreaterThanOrEqual(FURNITURE_CLEARANCE.value);
    expect(plan.poles).toHaveLength(free.length);
  });

  it("keeps off a crosswalk", () => {
    const graph = new RoadGraph([ew(6)], frame);
    const free = planPoles(graph).poles;
    const plan = planPoles(graph, { crosswalks: [{ x: free[5].x, z: 0 }] });
    for (const p of plan.poles)
      expect(Math.abs(p.x - free[5].x)).toBeGreaterThanOrEqual(CROSSWALK_CLEARANCE.value);
    expect(plan.poles).toHaveLength(free.length); // moved along, not dropped
  });

  it("keeps the junction's corners and every carriageway clear, and wires the streets across it", () => {
    const lines = [
      street(
        [
          [-200, 0],
          [0, 0],
        ],
        6,
      ),
      street(
        [
          [0, 0],
          [200, 0],
        ],
        6,
      ),
      street(
        [
          [0, -200],
          [0, 0],
        ],
        5,
      ),
      street(
        [
          [0, 0],
          [0, 200],
        ],
        5,
      ),
    ];
    const graph = new RoadGraph(lines, frame);
    const { poles, spans } = planPoles(graph);
    expect(poles.length).toBeGreaterThan(20);
    for (const p of poles) {
      expect(graph.carriagewaysAt(new Vector3(p.x, 0, p.z), POLE_SPEC.radiusGround)).toHaveLength(0);
      // The corner: the crossing street's half width plus 3 m.
      expect(Math.max(Math.abs(p.x), Math.abs(p.z))).toBeGreaterThan(3);
    }
    const crossings = spans.filter((s) => s.crossing);
    expect(crossings.length).toBeGreaterThan(0);
    for (const s of spans) {
      const a = poles[s.a];
      const b = poles[s.b];
      expect(Math.hypot(a.x - b.x, a.z - b.z)).toBeLessThanOrEqual(MAX_SPAN.value);
    }
    // Every pole is wired to the rest: one tree through the junction.
    const parent = poles.map((_, i) => i);
    const find = (i: number): number => (parent[i] === i ? i : (parent[i] = find(parent[i])));
    for (const s of spans) parent[find(s.a)] = find(s.b);
    expect(new Set(poles.map((_, i) => find(i))).size).toBe(1);
  });

  it("does not hang wires across an arterial", () => {
    const lines = [
      street(
        [
          [-200, 0],
          [200, 0],
        ],
        22,
        "prefectural",
      ),
      street(
        [
          [0, -200],
          [0, 0],
        ],
        6,
      ),
      street(
        [
          [0, 0],
          [0, 200],
        ],
        6,
      ),
    ];
    const graph = new RoadGraph(lines, frame);
    const { poles, spans } = planPoles(graph);
    for (const s of spans) expect(Math.sign(poles[s.a].z)).toBe(Math.sign(poles[s.b].z));
  });

  it("is the same poles with the same equipment from another frame origin (seeded by position)", () => {
    const a = planPoles(new RoadGraph([ew(6)], frame)).poles;
    const moved = new LocalFrame(LAT0 + 0.002, LON0 - 0.003, 40);
    const b = planPoles(new RoadGraph([ew(6)], moved)).poles;
    expect(b.map((p) => [p.transformer, p.closure])).toEqual(a.map((p) => [p.transformer, p.closure]));
    expect(a.some((p) => p.transformer)).toBe(true);
    expect(a.some((p) => !p.transformer)).toBe(true);
  });

  it("gives each wire its own run in plan, from 0.7 m behind the poles to 0.8 m over the road", () => {
    const { poles, spans } = planPoles(new RoadGraph([ew(6)], frame));
    const runs = wireRuns(poles, spans);
    // How far nearer the road than the poles' axes each run is held.
    const held = new Set(runs.map((r) => Math.round((Math.abs(poles[0].z) - Math.abs(r.az)) * 10) / 10));
    expect(Math.min(...held)).toBeCloseTo(Math.min(...POLE_SPEC.high.z), 1);
    expect(Math.max(...held)).toBeCloseTo(0.8, 1);
    expect(runs.length).toBe(spans.length * held.size);
  });

  it("stands no pole under a viaduct", () => {
    const site = { overhead: { foot: [12], head: [] } };
    expect(poleUnderDeck(site, 0)).toBe(true);
    expect(poleUnderDeck({ overhead: { foot: [-20], head: [] } }, 0)).toBe(false); // a tunnel below
    expect(poleUnderDeck({ overhead: { foot: [], head: [9] } }, 0)).toBe(true);
  });
});

describe("junction corners", () => {
  // A crossroads of short streets (24 m arms): every station is near a corner.
  const arms = (len: number) => [
    street(
      [
        [-len, 0],
        [0, 0],
      ],
      6,
    ),
    street(
      [
        [0, 0],
        [len, 0],
      ],
      6,
    ),
    street(
      [
        [0, -len],
        [0, 0],
      ],
      5,
    ),
    street(
      [
        [0, 0],
        [0, len],
      ],
      5,
    ),
  ];

  it("stands no pole within the crossing street's half width plus the clearance of the junction", () => {
    const graph = new RoadGraph(arms(24), frame);
    const { poles } = planPoles(graph);
    expect(poles.length).toBeGreaterThan(0);
    for (const p of poles) {
      const crossingHalf = Math.abs(p.z) > Math.abs(p.x) ? 3 : 2.5; // a pole on the N–S arm: the E–W street's
      const along = Math.max(Math.abs(p.x), Math.abs(p.z));
      expect(along).toBeGreaterThanOrEqual(crossingHalf + CORNER_CLEARANCE.value);
    }
  });

  it("puts the end poles at the corners' edge, without more poles than every ~30 m", () => {
    expect(poleStations(100, 30, 6, 0)[0]).toBeCloseTo(6);
    const both = poleStations(100, 30, 6, 6);
    expect(both[0]).toBeCloseTo(6);
    expect(both[both.length - 1]).toBeCloseTo(94);
    for (const length of [20, 40, 60, 100, 150])
      expect(poleStations(length, 30, 6, 6).length).toBe(Math.max(1, Math.round(length / 30)));
    // Free ends keep half a spacing (stations() of the lamps): segments that continue each other.
    expect(poleStations(120, 30, 0, 0)[0]).toBeCloseTo(15);
  });

  it("hangs no wire across a corner plot: every span between two streets stays over a street", () => {
    const graph = new RoadGraph(arms(200), frame);
    const { poles, spans } = planPoles(graph);
    for (const s of spans) {
      const a = poles[s.a];
      const b = poles[s.b];
      if (a.seg === b.seg) continue;
      for (let k = 1; k < 10; k++) {
        const t = k / 10;
        const p = new Vector3(a.x + (b.x - a.x) * t, 0, a.z + (b.z - a.z) * t);
        expect(graph.carriagewaysAt(p, POLE_SETBACK.value + SPAN_ROADSIDE.value).length).toBeGreaterThan(0);
      }
    }
  });
});

/** A 6 m street through `pts` (for the crossroads below). */
const sixMetre = (pts: Array<[number, number]>) => street(pts, 6);

describe("the 電柱標識板 (yellow-and-black sleeve): only where a vehicle comes close", () => {
  const rule = BAND_RULE.value;

  it("leaves most poles on a long straight 4.3 m street plain grey, a share of them banded", () => {
    const graph = new RoadGraph([ew(4.3)], frame);
    const { poles } = planPoles(graph);
    expect(poles.length).toBeGreaterThan(8);
    const banded = poles.filter((p) => p.band).length;
    expect(banded).toBeLessThan(poles.length / 2);
  });

  it("bands every pole on a street of the narrowest class (3 m 未満)", () => {
    const graph = new RoadGraph([ew(2.5)], frame);
    const { poles } = planPoles(graph);
    expect(poles.length).toBeGreaterThan(0);
    for (const p of poles) expect(p.band).toBe(true);
  });

  it("bands the poles at a junction's corners", () => {
    const graph = new RoadGraph(
      [
        sixMetre([
          [-200, 0],
          [0, 0],
        ]),
        sixMetre([
          [0, 0],
          [200, 0],
        ]),
        sixMetre([
          [0, -200],
          [0, 0],
        ]),
        sixMetre([
          [0, 0],
          [0, 200],
        ]),
      ],
      frame,
    );
    const { poles } = planPoles(graph);
    const nearest = poles.filter((p) => Math.max(Math.abs(p.x), Math.abs(p.z)) < 12);
    expect(nearest.length).toBeGreaterThan(0);
    for (const p of nearest) expect(p.band).toBe(true);
  });

  it("bands a pole where the street bends, and not on the straight either side", () => {
    const graph = new RoadGraph(
      [
        street(
          [
            [0, 0],
            [150, 0],
            [250, 100],
          ],
          4.3,
        ),
      ],
      frame,
    );
    const seg = graph.segments[0];
    const bendAt = 150;
    expect(poleBand(graph, seg, bendAt, 0, 0, 0.99)).toBe("bend");
    // On the straight only the seeded share can band it, never the bend.
    expect([null, "other"]).toContain(poleBand(graph, seg, 60, 0, 0, 0.99));
  });

  it("gives about BAND_RULE.otherShare of the rest a band, from the seed", () => {
    const graph = new RoadGraph([ew(4.3)], frame);
    const seg = graph.segments[0];
    const n = 4000;
    let banded = 0;
    for (let k = 0; k < n; k++) if (poleBand(graph, seg, 200, 0, 0, (k + 0.5) / n) === "other") banded++;
    expect(banded / n).toBeGreaterThan(rule.otherShare * 0.6);
    expect(banded / n).toBeLessThan(rule.otherShare * 1.4);
  });
});

describe("on a real street network (渋谷 fixture: GSI-like lines of every width and kind)", () => {
  const tile = "14549-6452";
  const graph = new RoadGraph(roadsOf(tileData(tile)), placeFrame(tile));
  const { poles } = planPoles(graph);

  it("places poles, and none on 国道・都道 or streets 13 m and wider", () => {
    expect(poles.length).toBeGreaterThan(20);
    for (const p of poles) expect(streetWithoutPoles(p.seg.line)).toBeNull();
  });

  it("keeps every pole off every carriageway the cars, bicycles and the autopilot drive", () => {
    const at = new Vector3();
    for (const p of poles) {
      at.set(p.x, 0, p.z);
      for (const seg of graph.segments) {
        const on = graph.nearestOn(seg, at);
        // GSI's own 高速道路 lines are driven by nobody (the expressway is the OSM decks).
        const isBeside =
          isDrivable(seg.line, "traffic") && on.s > 0.5 && on.s < seg.length - 0.5 && on.dist < 20;
        if (!isBeside) continue;
        const edge = carriagewayWidth(seg) / 2;
        expect(on.dist, `pole by segment ${seg.id}`).toBeGreaterThanOrEqual(
          edge + POLE_SPEC.radiusGround - 0.01,
        );
      }
    }
  });

  it("leaves people on a narrow street (walking 0.5 m inside its edge, sidewalks.ts) room to pass", () => {
    for (const p of poles) {
      const isNarrow = p.seg.line.width < 5.5;
      if (!isNarrow) continue;
      const walk = p.seg.line.width / 2 - 0.5;
      const lateral = p.seg.line.width / 2 + POLE_SETBACK.value;
      expect(lateral - POLE_SPEC.radiusGround - walk).toBeGreaterThanOrEqual(0.5);
    }
  });
});

describe("the wires", () => {
  it("keep 6 m over a road for power and 5 m for 通信 at their lowest, on the longest span", () => {
    for (const h of wireHolds("full")) {
      const low = lowestOfSpan(h.y, h.y, MAX_SPAN.value, SAG_RATIO.value);
      const least = h.cls === "comm" ? CROSSING_HEIGHT.value.comm : CROSSING_HEIGHT.value.power;
      expect(low, `${h.cls} at ${h.y}`).toBeGreaterThanOrEqual(least);
    }
  });

  it("hang 高圧 above 低圧 above 通信, kept apart as 解釈 第80条 and the 共架 rules ask", () => {
    const holds = wireHolds("full");
    const lowest = (cls: string) => Math.min(...holds.filter((h) => h.cls === cls).map((h) => h.y));
    const highest = (cls: string) => Math.max(...holds.filter((h) => h.cls === cls).map((h) => h.y));
    expect(lowest("high") - highest("low")).toBeGreaterThanOrEqual(WIRE_SEPARATION.value.highToLow);
    expect(lowest("low") - highest("comm")).toBeGreaterThanOrEqual(WIRE_SEPARATION.value.lowToComm);
  });

  it("keep 5 m over the road along it (道路法施行令 第11条の2), and the steps start 1.8 m up or higher", () => {
    for (const h of wireHolds("full"))
      expect(lowestOfSpan(h.y, h.y, MAX_SPAN.value)).toBeGreaterThanOrEqual(ROAD_OCCUPANCY.value.wireLowest);
    expect(POLE_SPEC.steps.from).toBeGreaterThanOrEqual(ROAD_OCCUPANCY.value.stepFrom);
  });

  it("hang a 引込線 across the street no lower over it than the wires along it", () => {
    // From the lowest 低圧 hold to the far wall, over a 12 m street: lowest over the far road edge.
    const from = POLE_SPEC.low.y[2];
    const to = DROP_LINE.value.across;
    const length = 6 + 6 + POLE_SETBACK.value + 1;
    const t = (12 + POLE_SETBACK.value) / length;
    const overEdge = from + (to - from) * t - 4 * DROP_LINE.value.sag * t * (1 - t);
    expect(overEdge).toBeGreaterThanOrEqual(CROSSING_HEIGHT.value.power);
  });

  it("draws fewer wires on 減らす", () => {
    expect(wireHolds("simple").length).toBeLessThan(wireHolds("full").length);
  });

  it("builds each wire as a sagging ribbon whose two sides carry the radius with opposite signs", () => {
    const w = new WireBuilder();
    w.add(new Vector3(0, 10, 0), new Vector3(30, 10, 0), 0.007, 0.45);
    const g = w.geometry();
    const pos = g.getAttribute("position");
    const wire = g.getAttribute("aWire");
    expect(pos.count).toBe(18);
    expect(pos.getY(8)).toBeCloseTo(10 - 0.45); // the middle of the span
    expect(wire.getW(0)).toBeCloseTo(-0.007);
    expect(wire.getW(1)).toBeCloseTo(0.007);
    expect(g.index?.count).toBe(8 * 6);
  });
});

describe("the model and its dimensions stay one definition", () => {
  it("writes assets/poles/pole.json from utilityPoleSpec.ts", () => {
    const json = JSON.parse(readFileSync(join(ROOT, POLE_SPEC_PATH), "utf8")) as unknown;
    expect(json).toEqual(JSON.parse(JSON.stringify(POLE_SPEC)));
  });

  it("built the glb from that JSON (its extras carry the JSON's SHA-256)", () => {
    const glb = readFileSync(join(ROOT, "public/models/utility_pole.glb"));
    const jsonLength = glb.readUInt32LE(12);
    const gltf = JSON.parse(glb.subarray(20, 20 + jsonLength).toString("utf8")) as {
      nodes: Array<{ name: string; extras?: Record<string, unknown> }>;
    };
    const root = gltf.nodes.find((n) => n.name === "UtilityPole");
    const sha = createHash("sha256")
      .update(readFileSync(join(ROOT, POLE_SPEC_PATH)))
      .digest("hex");
    expect(root?.extras?.specSha256).toBe(sha);
    for (const name of [
      "PoleBody",
      "PoleBand",
      "PoleHardware",
      "PoleInsulators",
      "PoleTransformer",
      "PoleClosure",
      "PoleFar",
    ])
      expect(
        gltf.nodes.some((n) => n.name === name),
        name,
      ).toBe(true);
  });

  it("says of every placement assumption that it is unverified, and why", () => {
    for (const [name, entry] of Object.entries(POLES_ASSUMPTIONS)) {
      expect(entry.verified, name).toBe(false);
      expect(entry.reason.length, name).toBeGreaterThan(10);
    }
  });
});
