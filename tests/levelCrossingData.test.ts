import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  buildCrossings,
  crossingClass,
  gaugeOf,
  yesNo,
  type LevelCrossingFile,
  type OsmLikeNode,
  type OsmLikeWay,
} from "../src/world/levelCrossingData";

const M_LAT = 1 / 110_950;
const M_LON = 1 / 90_400;
/** A node `x` m east and `y` m north of 35.6, 139.7. */
const node = (id: number, x: number, y: number, tags: Record<string, string> = {}): OsmLikeNode => ({
  id,
  lat: 35.6 + y * M_LAT,
  lon: 139.7 + x * M_LON,
  tags,
});
const coordsOf = (nodes: OsmLikeNode[]) =>
  new Map(nodes.map((n) => [n.id, [n.lon, n.lat] as [number, number]]));
const LX = { railway: "level_crossing" };

/**
 * A north–south road (nodes 1…5 at y −40, −2, 0, +2, +40) crossed by two east–west tracks at y −2 and
 * +2 (a double track drawn as two ways, OSM's usual way), each through its own crossing node.
 */
function doubleTrack(railway = "rail") {
  const nodes = [
    node(1, 0, -40),
    node(2, 0, -2, LX),
    node(3, 0, 0),
    node(4, 0, 2, { ...LX, "crossing:barrier": "full", "crossing:light": "yes" }),
    node(5, 0, 40),
    node(10, -40, -2),
    node(11, 40, -2),
    node(12, -40, 2),
    node(13, 40, 2),
  ];
  const road: OsmLikeWay = { id: 100, refs: [1, 2, 3, 4, 5], tags: { highway: "tertiary" } };
  const down: OsmLikeWay = { id: 200, refs: [10, 2, 11], tags: { railway, gauge: "1067" } };
  const up: OsmLikeWay = { id: 201, refs: [13, 4, 12], tags: { railway, electrified: "contact_line" } };
  return { nodes, road, rails: [down, up] };
}

describe("buildCrossings: the 踏切 of the OSM extract", () => {
  it("makes one crossing of the nodes a double track crosses one road at, with both tracks", () => {
    const { nodes, road, rails } = doubleTrack();
    const { rows, counts } = buildCrossings(
      nodes.filter((n) => n.tags.railway),
      rails,
      [road],
      coordsOf(nodes),
    );
    expect(rows).toHaveLength(1);
    expect(counts).toMatchObject({ nodes: 2, crossings: 1, tracks: 2, tram: 0 });
    const [row] = rows;
    expect(row.id).toBe("node/2");
    expect(row.tracks).toHaveLength(2);
    // The tags of any of its nodes: the barrier and light are on node 4 only.
    expect(row).toMatchObject({ barrier: "full", light: true, bell: null, highway: "tertiary" });
    expect(row.tracks[0]).toMatchObject({ gauge: 1067, count: 1, railway: "rail" });
    // The middle is between the two nodes; the road's line runs north–south through it.
    expect(row.at[1]).toBeCloseTo(35.6, 6);
    expect(Math.abs(row.road[0] - row.road[2])).toBeLessThan(1e-6);
    // Each track's line is 15 m either side of its node, east–west.
    const [t] = row.tracks;
    expect(Math.abs(t.line[2] - t.line[0]) / M_LON).toBeCloseTo(30, 0);
  });

  it("leaves out crossings of trams only, and counts them", () => {
    const { nodes, road, rails } = doubleTrack("tram");
    const { rows, counts } = buildCrossings(
      nodes.filter((n) => n.tags.railway),
      rails,
      [road],
      coordsOf(nodes),
    );
    expect(rows).toEqual([]);
    expect(counts.tram).toBe(2);
  });

  it("makes one crossing of a road split between the tracks (two road ways, one street)", () => {
    const { nodes, rails } = doubleTrack();
    const roadA: OsmLikeWay = { id: 100, refs: [1, 2, 3], tags: { highway: "primary" } };
    const roadB: OsmLikeWay = { id: 101, refs: [3, 4, 5], tags: { highway: "primary" } };
    const { rows } = buildCrossings(
      nodes.filter((n) => n.tags.railway),
      rails,
      [roadA, roadB],
      coordsOf(nodes),
    );
    expect(rows.map((r) => r.id)).toEqual(["node/2"]);
    expect(rows[0].tracks).toHaveLength(2);
  });

  it("makes one crossing of a divided road's two carriageways, and keeps two streets 40 m apart two", () => {
    // One track east–west at y 0; carriageways at x 0 and x 8 (one crossing), a street at x 48.
    const nodes = [
      node(1, 0, -30),
      node(2, 0, 0, LX),
      node(3, 0, 30),
      node(4, 8, 30),
      node(5, 8, 0, LX),
      node(6, 8, -30),
      node(7, 48, -30),
      node(8, 48, 0, LX),
      node(9, 48, 30),
      node(10, -40, 0),
      node(11, 90, 0),
    ];
    const north: OsmLikeWay = { id: 100, refs: [1, 2, 3], tags: { highway: "primary", oneway: "yes" } };
    const south: OsmLikeWay = { id: 101, refs: [4, 5, 6], tags: { highway: "primary", oneway: "yes" } };
    const other: OsmLikeWay = { id: 102, refs: [7, 8, 9], tags: { highway: "residential" } };
    const rail: OsmLikeWay = { id: 200, refs: [10, 2, 5, 8, 11], tags: { railway: "rail" } };
    const { rows } = buildCrossings(
      nodes.filter((n) => n.tags.railway),
      [rail],
      [north, south, other],
      coordsOf(nodes),
    );
    expect(rows.map((r) => r.id)).toEqual(["node/2", "node/8"]);
  });

  it("counts one track where its way is split at the crossing, and two for tracks=2", () => {
    const nodes = [node(1, 0, -20), node(2, 0, 0, LX), node(3, 0, 20), node(10, -30, 0), node(11, 30, 0)];
    const road: OsmLikeWay = { id: 100, refs: [1, 2, 3], tags: { highway: "residential" } };
    const west: OsmLikeWay = { id: 200, refs: [10, 2], tags: { railway: "rail", tracks: "2" } };
    const east: OsmLikeWay = { id: 201, refs: [2, 11], tags: { railway: "rail", tracks: "2" } };
    const { rows, counts } = buildCrossings([nodes[1]], [west, east], [road], coordsOf(nodes));
    expect(rows[0].tracks).toHaveLength(1);
    expect(rows[0].tracks[0].count).toBe(2);
    expect(counts.tracks).toBe(2);
  });

  it("skips a node on no railway or no road", () => {
    const nodes = [node(1, 0, 0, LX)];
    const { rows, counts } = buildCrossings(nodes, [], [], coordsOf(nodes));
    expect(rows).toEqual([]);
    expect(counts.noRailway).toBe(1);
  });
});

describe("the crossing's kind and its tags", () => {
  it("reads 第1種 with a barrier or untagged, 第3種 with lights only, 第4種 with neither", () => {
    expect(crossingClass({ barrier: null, light: null, supervision: null })).toBe(1);
    expect(crossingClass({ barrier: "double_half", light: true, supervision: null })).toBe(1);
    expect(crossingClass({ barrier: "no", light: true, supervision: null })).toBe(3);
    expect(crossingClass({ barrier: "no", light: null, supervision: null })).toBe(3);
    expect(crossingClass({ barrier: "no", light: false, supervision: null })).toBe(4);
    expect(crossingClass({ barrier: "no", light: false, supervision: "attendant" })).toBe(1);
  });

  it("reads yes/no and gauges", () => {
    expect([yesNo("yes"), yesNo("no"), yesNo("maybe"), yesNo(undefined)]).toEqual([true, false, null, null]);
    expect([gaugeOf("1067"), gaugeOf("1435;1067"), gaugeOf(undefined), gaugeOf("x")]).toEqual([
      1067,
      1435,
      null,
      null,
    ]);
  });
});

describe("public/data/level-crossings.json", () => {
  const file = JSON.parse(
    readFileSync(join(import.meta.dirname, "..", "public", "data", "level-crossings.json"), "utf8"),
  ) as LevelCrossingFile;

  it("has crossings in both regions, each with a road and at least one track", () => {
    const chiba = file.items.filter((r) => r.at[0] > 140);
    expect(file.items.length - chiba.length).toBeGreaterThan(500);
    expect(chiba.length).toBeGreaterThan(20);
    for (const r of file.items) {
      expect(r.tracks.length, r.id).toBeGreaterThan(0);
      expect(r.road, r.id).toHaveLength(4);
    }
  });

  it("carries no operator or name (the game draws no names)", () => {
    const text = JSON.stringify(file.items);
    expect(text).not.toMatch(/operator|"name"/);
  });

  it("has the crossing the chiba view aims at (京成千葉線、新千葉)", () => {
    expect(file.items.some((r) => r.id === "node/1651611706")).toBe(true);
  });
});
