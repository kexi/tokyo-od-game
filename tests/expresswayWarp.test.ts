import { readFileSync } from "node:fs";
import { join } from "node:path";
import { Vector3 } from "three";
import { describe, expect, it } from "vitest";
import type { XwMeta, XwTile } from "../src/expressway/format";
import {
  deckLanding,
  deckPose,
  EXIT_LEAD_M,
  expresswaySpots,
  MERGE_TRAIL_M,
  OPEN_END_REACH_M,
} from "../src/game/expresswayWarp";
import { hasOperatorWord, OPERATOR_WORDS } from "../src/game/roadNames";
import { LocalFrame } from "../src/geo/frame";
import { expresswayRoadInput, joinExpressway } from "../src/world/expresswayRoads";
import { laneOfOffset } from "../src/world/laneChange";
import { classOf } from "../src/world/roadClass";
import { RoadGraph } from "../src/world/roads";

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
