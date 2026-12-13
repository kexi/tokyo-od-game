import { readFileSync } from "node:fs";
import { join } from "node:path";
import { Vector3 } from "../src/gpu";
import { describe, expect, it } from "vitest";
import { ST, STATION_STRIDE, type XwMeta, type XwTile } from "../src/expressway/format";
import {
  APPROACH_M,
  APPROACH_REACH_M,
  deckLanding,
  deckPose,
  entranceLanding,
  EXIT_LEAD_M,
  expresswaySpots,
  MERGE_TRAIL_M,
  MIN_APPROACH_M,
  OPEN_END_REACH_M,
} from "../src/game/expresswayWarp";
import { hasOperatorWord, OPERATOR_WORDS } from "../src/game/roadNames";
import { LocalFrame } from "../src/geo/frame";
import { expresswayRoadInput, joinExpressway } from "../src/world/expresswayRoads";
import { laneOfOffset } from "../src/world/laneChange";
import { classOf } from "../src/world/roadClass";
import { RoadGraph, type RoadLine, type Segment } from "../src/world/roads";

// The published decks (public/data/expressway): the spots 移動 offers with ?expressway.
const DIR = join(__dirname, "../public/data/expressway");
const meta = JSON.parse(readFileSync(join(DIR, "meta.json"), "utf8")) as XwMeta;
const tiles = meta.tiles.map((key) => JSON.parse(readFileSync(join(DIR, `${key}.json`), "utf8")) as XwTile);
const chunks = tiles.flatMap((t) => t.chunks);
const runs = [...new Map(tiles.flatMap((t) => t.runs).map((r) => [r.id, r])).values()];
const chunkById = new Map(chunks.map((c) => [c.id, c]));
const ellipsoidal = (_lat: number, _lon: number, h: number) => h;

describe("expresswaySpots: the expressway's places for 移動", () => {
  const spots = expresswaySpots(tiles);

  it("offers the named entrances, exits and routes of the published range, each once", () => {
    const names = spots.map((s) => s.name);
    expect(names).toEqual(
      expect.arrayContaining(["汐留入口", "汐留出口", "芝公園入口", "芝公園出口", "都心環状線"]),
    );
    expect(new Set(names).size).toBe(names.length);
    expect(spots.find((s) => s.name === "汐留出口")?.role).toBe("exit");
    expect(spots.find((s) => s.name === "芝公園入口")?.role).toBe("entrance");
    expect(spots.find((s) => s.name === "都心環状線")?.role).toBe("route");
  });

  it("uses only the facilities' own names from the data, never an operator's", () => {
    const named = new Set([
      ...chunks.map((c) => c.name),
      ...tiles.flatMap((t) => (t.entrances ?? []).map((e) => (e.name ? `${e.name}入口` : null))),
    ]);
    for (const s of spots) {
      expect(named.has(s.name)).toBe(true);
      expect(hasOperatorWord(s.name)).toBe(false);
    }
  });

  it("passes the names through the name layer: an operator's name before one is taken off", () => {
    const operator = OPERATOR_WORDS[0];
    const named = tiles.map((t) => ({
      ...t,
      chunks: t.chunks.map((c) => (c.name === "汐留出口" ? { ...c, name: `${operator}汐留出口` } : c)),
      entrances: (t.entrances ?? []).map((e) =>
        e.name === "芝公園" ? { ...e, name: `${operator} 芝公園` } : e,
      ),
    }));
    const names = expresswaySpots(named).map((s) => s.name);
    expect(names).toEqual(expect.arrayContaining(["汐留出口", "芝公園入口"]));
    for (const name of names) expect(hasOperatorWord(name)).toBe(false);
  });

  it("passes route names through the name layer too", () => {
    const operator = OPERATOR_WORDS[0];
    const named = tiles.map((t) => ({
      ...t,
      chunks: t.chunks.map((c) => (c.name === "都心環状線" ? { ...c, name: `${operator}都心環状線` } : c)),
    }));
    const names = expresswaySpots(named).map((s) => s.name);
    expect(names).toContain("都心環状線");
    for (const name of names) expect(hasOperatorWord(name)).toBe(false);
  });

  it("anchors every spot on a main line's chunk", () => {
    for (const s of spots) {
      const chunk = chunkById.get(s.xid);
      expect(chunk, s.name).toBeDefined();
      expect(chunk!.cls, s.name).toBe("expressway");
    }
  });

  it("gives no spot for an entrance without a name, and one as soon as it has a name", () => {
    const entrances = (list: typeof spots) => list.filter((s) => s.role === "entrance").map((s) => s.name);
    const unnamed = tiles.flatMap((t) => t.entrances ?? []).filter((e) => e.name === null);
    expect(unnamed.length).toBeGreaterThan(0);
    expect(entrances(spots).toSorted()).toEqual(["汐留入口", "芝公園入口"].toSorted());
    // The control: the same entrance named gives a spot, so the one above is left out for its name.
    const runOfUnnamed = unnamed[0].run;
    const named = tiles.map((t) => ({
      ...t,
      entrances: (t.entrances ?? []).map((e) => (e.run === runOfUnnamed ? { ...e, name: "試験" } : e)),
    }));
    expect(entrances(expresswaySpots(named))).toContain("試験入口");
  });
});

describe("expresswaySpots: where a ramp's spot is put (its chain followed through seams to the 分合流)", () => {
  const spots = expresswaySpots(tiles);
  const spot = (name: string) => spots.find((s) => s.name === name)!;

  it("follows the seams to the real 合流・分流 (the open-ended ramps go on in another run)", () => {
    expect(spot("汐留入口").junction).toEqual({ run: "45021976", s: 186.25 });
    expect(spot("芝公園入口").junction).toEqual({ run: "24402611", s: 3413.9 });
    expect(spot("芝公園出口").junction).toEqual({ run: "24402611", s: 2702.44 });
    expect(spot("汐留出口").junction?.run).toBe("24402611");
  });

  it("puts an entrance's car on the main line after its 合流, within MERGE_TRAIL_M and a station", () => {
    for (const s of spots.filter((x) => x.role === "entrance")) {
      const { run, s: merge } = s.junction!;
      expect(s.xid.split(":")[0], s.name).toBe(run);
      expect(s.runS, s.name).toBeGreaterThanOrEqual(merge);
      expect(s.runS, s.name).toBeLessThanOrEqual(merge + MERGE_TRAIL_M + 30);
    }
  });

  it("puts an exit's car on the main line before its 分流, about EXIT_LEAD_M up, so it can take the exit", () => {
    for (const s of spots.filter((x) => x.role === "exit")) {
      const { run, s: diverge } = s.junction!;
      expect(s.xid.split(":")[0], s.name).toBe(run);
      expect(s.runS, s.name).toBeLessThan(diverge - 100);
      expect(s.runS, s.name).toBeGreaterThanOrEqual(diverge - EXIT_LEAD_M - 30);
    }
  });

  it("without a 分合流 in the data, takes the main line near the ramp's end, but not one beyond OPEN_END_REACH_M", () => {
    // 芝公園出口 with its 分流 cut off (4853799's start made open): the nearest main line instead.
    const cut = tiles.map((t) => ({
      ...t,
      runs: t.runs.map((r) => (r.id === "4853799" ? { ...r, start: { kind: "open" as const } } : r)),
    }));
    const near = expresswaySpots(cut).find((s) => s.name === "芝公園出口")!;
    expect(near.junction).toBeNull();
    expect(chunkById.get(near.xid)!.cls).toBe("expressway");
    // Only the ramp and a main line kilometres away (1号羽田線): the ramp itself, not that road.
    const far = tiles.map((t) => ({
      ...t,
      chunks: t.chunks.filter((c) => ["4853799", "203873821", "4848762"].includes(c.run)),
      runs: t.runs
        .filter((r) => ["4853799", "203873821", "4848762"].includes(r.id))
        .map((r) => (r.id === "4853799" ? { ...r, start: { kind: "open" as const } } : r)),
      entrances: [],
    }));
    const alone = expresswaySpots(far).find((s) => s.name === "芝公園出口")!;
    expect(alone.junction).toBeNull();
    expect(chunkById.get(alone.xid)!.cls).toBe("ramp");
    expect(OPEN_END_REACH_M).toBe(100);
  });
});

describe("deckLanding + deckPose: a spot's car is put on the deck, in its left lane, facing the traffic", () => {
  const spots = expresswaySpots(tiles);
  for (const spot of spots) {
    it(`${spot.name}: on ${spot.xid}'s surface, facing the way it runs`, () => {
      const frame = new LocalFrame(spot.lat, spot.lon, 0);
      const graph = new RoadGraph(
        joinExpressway([], expresswayRoadInput(chunks, runs, ellipsoidal), () => {}),
        frame,
      );
      const p = frame.toLocal(spot.lat, spot.lon, 0);
      const landing = deckLanding(graph, spot.xid, p, () => true);
      expect(landing).not.toBeNull();
      const pose = deckPose(graph, landing!.seg, landing!.s);
      expect(pose).not.toBeNull();
      // Near the spot's own point (the chunk's station there).
      expect(Math.hypot(pose!.at.x - p.x, pose!.at.z - p.z)).toBeLessThan(15);
      // The deck the game finds under the car 0.9 m up is this chunk, its surface within 5 cm.
      const car = pose!.at.clone().setY(pose!.surfaceY + 0.9);
      const hit = graph.nearestOnSurface(car, 15, (seg) => seg.line.xid !== undefined);
      expect(hit?.seg.line.xid).toBe(spot.xid);
      expect(classOf(hit!.seg.line)).toBe("expressway");
      expect(Math.abs(graph.surfaceY(hit!.seg, hit!.s)! - pose!.surfaceY)).toBeLessThan(0.05);
      // Facing the chunk's direction (its traffic: a deck runs one way), in the left lane.
      expect(hit!.seg.oneway).not.toBe(-1);
      const forward = new Vector3(Math.sin(pose!.yaw), 0, Math.cos(pose!.yaw));
      expect(forward.dot(hit!.dir)).toBeGreaterThan(0.999);
      expect(laneOfOffset(hit!.seg, hit!.lateral)).toBe(0);
    });
  }

  it("waits (null) while the chunk is not in the graph or has no collider", () => {
    const spot = spots[0];
    const frame = new LocalFrame(spot.lat, spot.lon, 0);
    const graph = new RoadGraph(
      joinExpressway([], expresswayRoadInput(chunks, runs, ellipsoidal), () => {}),
      frame,
    );
    const p = frame.toLocal(spot.lat, spot.lon, 0);
    expect(deckLanding(graph, spot.xid, p, () => false)).toBeNull();
    expect(deckLanding(graph, "no-such:0", p, () => true)).toBeNull();
  });
});

describe("expresswaySpots: an entrance's ramp foot, for the street before it", () => {
  const spots = expresswaySpots(tiles);

  it("gives each named entrance its tile record's ground end, and no exit or route one", () => {
    for (const s of spots) {
      if (s.role !== "entrance") {
        expect(s.approach, s.name).toBeUndefined();
        continue;
      }
      const record = tiles
        .flatMap((t) => t.entrances ?? [])
        .find((e) => e.name !== null && `${e.name}入口` === s.name);
      expect(s.approach, s.name).toEqual({
        run: record!.run,
        lon: record!.lon,
        lat: record!.lat,
        heading: record!.heading,
      });
      // The run named is the one whose start is on the ground (not a seam's next run up the chain).
      expect(runs.find((r) => r.id === s.approach!.run)!.start.kind, s.name).toBe("ground");
    }
  });
});

/** A synthetic street: no chunk and not a ramp's connector. */
const isStreet = (seg: Segment) => seg.line.xid === undefined && seg.line.cls !== "ramp";
/** The GSI street of a joined network (the connector and the decks come from OSM). */
const isGsiStreet = (seg: Segment) => seg.line.source === undefined;
/** The car's point and the way it faces. */
const poseOf = (graph: RoadGraph, l: NonNullable<ReturnType<typeof entranceLanding>>) => {
  const { pos, dir } = graph.sample(l.seg, l.s);
  return { pos, dir: dir.multiplyScalar(l.sign) };
};

describe("entranceLanding: an entrance's car on the street before the ramp, facing it", () => {
  // A synthetic town at 汐留: metres east and north of the origin as lon/lat.
  const O = { lat: 35.66, lon: 139.76 };
  const frame = new LocalFrame(O.lat, O.lon, 0);
  const M_LAT = 111_000;
  const M_LON = 111_000 * Math.cos((O.lat * Math.PI) / 180);
  const ll = (e: number, n: number) => [O.lon + e / M_LON, O.lat + n / M_LAT];
  const at = (e: number, n: number) => frame.toLocal(O.lat + n / M_LAT, O.lon + e / M_LON, 0);
  const J = "xwg:R:start";
  const G = "xw:R:start";
  /** A two-way (or one-way) street from a to b, its ends' ids given where it meets the connector. */
  const street = (
    a: [number, number],
    b: [number, number],
    oneway: 0 | 1 | -1,
    ids = ["", ""],
  ): RoadLine => ({
    coords: [...ll(...a), ...ll(...b)],
    width: 8,
    oneway,
    kind: "local",
    nodeIds: ids,
  });
  // The connector from the street at (0, 0) north to the ramp's ground end at (0, 20), as joinExpressway draws an on-ramp's.
  const connector: RoadLine = {
    coords: [...ll(0, 0), ...ll(0, 20)],
    width: 6,
    oneway: 1,
    kind: "highway",
    source: "osm",
    cls: "ramp",
    structure: "ground",
    level: 0,
    nodeIds: [J, G],
  };
  const deck: RoadLine = {
    coords: [...ll(0, 20), ...ll(0, 120)],
    width: 6,
    oneway: 1,
    kind: "highway",
    source: "osm",
    cls: "ramp",
    structure: "viaduct",
    level: 1,
    nodeIds: [G, ""],
    heights: [40, 45],
    xid: "R:0",
  };
  const foot = at(0, 20);
  const land = (lines: RoadLine[], isDeck: (seg: Segment) => boolean = () => true) =>
    entranceLanding(new RoadGraph(lines, frame, () => {}), "R", foot, isStreet, isDeck);

  it("puts the car before J on the street turning least onto the connector, facing J", () => {
    // From the south (straight on into the connector), the west and the east (both 90°).
    const lines = [
      street([0, -100], [0, 0], 0, ["", J]),
      street([-100, 0], [0, 0], 0, ["", J]),
      street([0, 0], [100, 0], 0, [J, ""]),
      connector,
      deck,
    ];
    const graph = new RoadGraph(lines, frame, () => {});
    const l = entranceLanding(graph, "R", foot, isStreet, () => true)!;
    expect(l.kind).toBe("approach");
    const { pos, dir } = poseOf(graph, l);
    const toJ = at(0, 0).sub(pos);
    // The connector is 20 m: the way to the foot is kept within APPROACH_REACH_M.
    const before = APPROACH_REACH_M - 20;
    expect(toJ.length()).toBeCloseTo(before, 0);
    expect(dir.dot(toJ.normalize())).toBeGreaterThan(0.999);
    // The street from the south: the car is south of J.
    expect(Math.abs(pos.x - at(0, -before).x)).toBeLessThan(1);
    expect(Math.abs(pos.z - at(0, -before).z)).toBeLessThan(1);
  });

  it("asks for the right lane where the way onto the connector is a right turn, the left otherwise", () => {
    // Only a street from the west: arriving eastbound, the connector goes north (a left turn).
    const fromWest = land([street([-100, 0], [0, 0], 0, ["", J]), connector, deck])!;
    expect(fromWest.kind).toBe("approach");
    expect(fromWest.lane).toBe("left");
    // Only a street from the east: arriving westbound, north is a right turn.
    const fromEast = land([street([100, 0], [0, 0], 0, ["", J]), connector, deck])!;
    expect(fromEast.lane).toBe("right");
    // From the south, straight on: the left lane.
    expect(land([street([0, -100], [0, 0], 0, ["", J]), connector, deck])!.lane).toBe("left");
  });

  it("never takes a street the wrong way down its one-way, and counts a street drawn away from J the other way", () => {
    // South street one-way away from J (traffic J → south); the west street drawn J → west, one-way
    // against its points (traffic west → J): that is the way in.
    const lines = [
      street([0, 0], [0, -100], 1, [J, ""]),
      street([0, 0], [-100, 0], -1, [J, ""]),
      street([0, 0], [100, 0], 1, [J, ""]),
      connector,
      deck,
    ];
    const graph = new RoadGraph(lines, frame, () => {});
    const l = entranceLanding(graph, "R", foot, isStreet, () => true)!;
    expect(l.kind).toBe("approach");
    expect(l.sign).toBe(-1);
    const { pos, dir } = poseOf(graph, l);
    expect(Math.abs(pos.x - at(-(APPROACH_REACH_M - 20), 0).x)).toBeLessThan(1);
    expect(dir.dot(at(0, 0).sub(pos).normalize())).toBeGreaterThan(0.999);
  });

  it("puts it APPROACH_M before J at most (a short connector), MIN_APPROACH_M at least (a long one)", () => {
    const near: RoadLine = { ...connector, coords: [...ll(0, 0), ...ll(0, 5)] };
    const nearDeck: RoadLine = { ...deck, coords: [...ll(0, 5), ...ll(0, 120)] };
    const southStreet = street([0, -100], [0, 0], 0, ["", J]);
    const short = new RoadGraph([southStreet, near, nearDeck], frame, () => {});
    const a = entranceLanding(short, "R", at(0, 5), isStreet, () => true)!;
    expect(poseOf(short, a).pos.distanceTo(at(0, 0))).toBeCloseTo(APPROACH_M, 0);
    const far: RoadLine = { ...connector, coords: [...ll(0, 0), ...ll(0, 60)] };
    const farDeck: RoadLine = { ...deck, coords: [...ll(0, 60), ...ll(0, 160)] };
    const long = new RoadGraph([southStreet, far, farDeck], frame, () => {});
    const b = entranceLanding(long, "R", at(0, 60), isStreet, () => true)!;
    expect(poseOf(long, b).pos.distanceTo(at(0, 0))).toBeCloseTo(MIN_APPROACH_M, 0);
  });

  it("goes back past a crossing to the street straight on behind a short piece, not round a corner", () => {
    // J's piece is 10 m (a wide street cut at a crossing at (0, -10)); behind it the street goes on
    // south, and a side street comes in from the west at the crossing.
    const lines = [
      street([0, -10], [0, 0], 0, ["x", J]),
      street([0, -100], [0, -10], 0, ["", "x"]),
      street([-100, -10], [0, -10], 0, ["", "x"]),
      connector,
      deck,
    ];
    const graph = new RoadGraph(lines, frame, () => {});
    const l = entranceLanding(graph, "R", foot, isStreet, () => true)!;
    expect(l.kind).toBe("approach");
    const { pos, dir } = poseOf(graph, l);
    const before = APPROACH_REACH_M - 20;
    expect(Math.abs(pos.x - at(0, -before).x)).toBeLessThan(1);
    expect(Math.abs(pos.z - at(0, -before).z)).toBeLessThan(1);
    expect(dir.dot(at(0, 0).sub(pos).normalize())).toBeGreaterThan(0.999);
  });

  it("with only a corner behind a short piece, stays on that piece off its far end", () => {
    const lines = [
      street([0, -25], [0, 0], 0, ["x", J]),
      street([-100, -25], [0, -25], 0, ["", "x"]),
      connector,
      deck,
    ];
    const graph = new RoadGraph(lines, frame, () => {});
    const l = entranceLanding(graph, "R", foot, isStreet, () => true)!;
    expect(l.kind).toBe("approach");
    expect(l.seg.length).toBeCloseTo(25, 0);
    expect(l.s).toBeCloseTo(2, 1);
  });

  it("with no street a car may come into J by, puts it on the connector's street end facing the ramp", () => {
    const lines = [street([0, 0], [0, -100], 1, [J, ""]), connector, deck];
    const graph = new RoadGraph(lines, frame, () => {});
    const l = entranceLanding(graph, "R", foot, isStreet, () => true)!;
    expect(l.kind).toBe("connector");
    expect(l.seg.line.cls).toBe("ramp");
    expect(l.seg.line.xid).toBeUndefined();
    const { pos, dir } = poseOf(graph, l);
    expect(pos.distanceTo(at(0, 0))).toBeLessThan(3);
    expect(dir.dot(foot.clone().sub(pos).normalize())).toBeGreaterThan(0.999);
  });

  it("follows a connector of several pieces back to the street (joinExpressway's at-grade rule (a))", () => {
    const bent: RoadLine[] = [
      { ...connector, coords: [...ll(0, 0), ...ll(5, 10)], nodeIds: [J, "mid"] },
      { ...connector, coords: [...ll(5, 10), ...ll(0, 20)], nodeIds: ["mid", G] },
    ];
    const l = land([street([0, -100], [0, 0], 0, ["", J]), ...bent, deck]);
    expect(l?.kind).toBe("approach");
  });

  it("takes a street joined inside the foot itself (no connector, rule (c))", () => {
    const footDeck: RoadLine[] = [
      { ...deck, coords: [...ll(0, 20), ...ll(0, 30)], nodeIds: [G, "cross"], heights: [4, 4.5] },
      { ...deck, coords: [...ll(0, 30), ...ll(0, 120)], nodeIds: ["cross", ""], heights: [4.5, 9] },
    ];
    const l = land([street([-100, 30], [0, 30], 0, ["", "cross"]), ...footDeck]);
    expect(l?.kind).toBe("approach");
    expect(l?.seg.line.xid).toBeUndefined();
  });

  it("without a connector, falls back to the ramp's deck by its foot, once it has a collider", () => {
    // A street nearby but not joined (joinExpressway's ramp_unattached).
    const lines = [street([30, -100], [30, 0], 0), deck];
    const l = land(lines);
    expect(l?.kind).toBe("ramp");
    expect(l?.seg.line.xid).toBe("R:0");
    expect(l?.s).toBeCloseTo(2, 1);
    expect(land(lines, () => false)).toBeNull();
  });

  it("is null while the ramp's deck is not in the graph (the first graph after a warp has no decks)", () => {
    expect(land([street([0, -100], [0, 0], 0)])).toBeNull();
    // Another run's deck at the same place is not this entrance's.
    expect(land([{ ...deck, xid: "Q:0" }, connector])).toBeNull();
  });

  it("on the published 汐留入口 joined to a street ahead of its foot: within 60 m of the foot, facing the ramp's way in", () => {
    const spot = expresswaySpots(tiles).find((s) => s.name === "汐留入口")!;
    const end = spot.approach!;
    const local = new LocalFrame(end.lat, end.lon, 0);
    const first = chunkById.get(`${end.run}:0`)!;
    // Out of the deck at its ground end: from its second station back to its first.
    const [lon0, lat0] = [first.st[ST.lon], first.st[ST.lat]];
    const [lon1, lat1] = [first.st[STATION_STRIDE + ST.lon], first.st[STATION_STRIDE + ST.lat]];
    const out = local
      .toLocal(lat0, lon0, 0)
      .sub(local.toLocal(lat1, lon1, 0))
      .normalize();
    const side = new Vector3(-out.z, 0, out.x);
    const centre = local.toLocal(end.lat, end.lon, 0).add(out.clone().multiplyScalar(15));
    const pt = (k: number) => {
      const g = local.toGeodetic(centre.clone().add(side.clone().multiplyScalar(k)));
      return [g.lon, g.lat];
    };
    const across: RoadLine = {
      coords: [...pt(-150), ...pt(0), ...pt(150)],
      width: 10,
      oneway: 0,
      kind: "local",
    };
    const lines = joinExpressway([across], expresswayRoadInput(chunks, runs, ellipsoidal), () => {});
    const graph = new RoadGraph(lines, local, () => {});
    const p = local.toLocal(end.lat, end.lon, 0);
    const l = entranceLanding(graph, end.run, p, isGsiStreet, () => true)!;
    expect(l.kind).toBe("approach");
    const { pos, dir } = poseOf(graph, l);
    expect(Math.hypot(pos.x - p.x, pos.z - p.z)).toBeLessThan(60);
    // Facing along the street towards the connector's street end, not away from it.
    const toFoot = p.clone().sub(pos).setY(0).normalize();
    expect(dir.dot(toFoot)).toBeGreaterThan(0);
  });
});
