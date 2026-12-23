import { Vector3 } from "../src/gpu/math";
import { describe, expect, it } from "vitest";
import { parseCoords, streamCsv } from "../scripts/jartic";
import { anchors, M_LAT as LAT_M, M_LON as LON_M, turnMask } from "../src/world/anchors";
import { LocalFrame } from "../src/geo/frame";
import {
  LineGrid,
  SIGN,
  applyRegulations,
  isInForce,
  signAnchors,
  type RegulationData,
} from "../src/world/regulations";
import { RoadGraph, speedLimit, type RoadLine } from "../src/world/roads";
import { gameClock, type Window } from "../src/world/ruleTime";

/** TIME block for one daily window, every day, no exclusions. */
const T = (start: number, end: number) => [1, start, end, 0, 0];
/** A Thursday (no 曜日 conditions apply) at `minutes`. */
const at = (minutes: number) => gameClock(2026, 10, 1, minutes);
import { CYCLE, lightState, segmentsIntersect } from "../src/world/trafficControl";
import { CLOSURE } from "../src/world/closures";

const frame = new LocalFrame(35.68, 139.76, 40);
const M_LAT = 1 / 110_950; // degrees per metre of latitude near Tokyo
const empty = (): RegulationData => ({
  laneArrows: [],
  turnlanes: [],
  roadlanes: [],
  speed: [],
  speedZone: [],
  oneway: [],
  crosswalk: [],
  stopLine: [],
  stopSign: [],
  sections: [],
  turns: [],
  noOvertake: [],
  lanes: [],
  noLaneChange: [],
  signals: [],
  closures: [],
  junctions: [],
  footbridges: [],
});
// East–west street along lat 35.68; coordinates run west → east.
const street = (lat = 35.68, width = 9): RoadLine => ({
  coords: [139.76, lat, 139.762, lat],
  width,
  oneway: 0,
  kind: "local",
});

describe("JARTIC CSV parsing", () => {
  it("handles quoted commas, doubled quotes and line breaks inside quotes across chunk edges", () => {
    const rows: string[][] = [];
    const csv = 'a,"b,c","d""e"\r\n1,"multi\nline",3\n';
    streamCsv(new TextEncoder().encode(csv), (r) => rows.push(r), 5);
    expect(rows).toEqual([
      ["a", "b,c", 'd"e'],
      ["1", "multi\nline", "3"],
    ]);
  });

  it("decodes Shift_JIS even when a double-byte character straddles two chunks", () => {
    const rows: string[][] = [];
    // 「東京」 in Shift_JIS = 93 8C 8B 9E
    streamCsv(new Uint8Array([0x93, 0x8c, 0x8b, 0x9e, 0x2c, 0x41, 0x0a]), (r) => rows.push(r), 1);
    expect(rows).toEqual([["東京", "A"]]);
  });

  it("reads 「経度 緯度;…」 coordinate lists and skips blanks", () => {
    expect(parseCoords("139.1 35.2;139.3 35.4;")).toEqual([139.1, 35.2, 139.3, 35.4]);
    expect(parseCoords("")).toEqual([]);
  });
});

describe("matching regulations onto the road graph", () => {
  it("takes the one-way direction from the JARTIC line's travel order and honours its hours", () => {
    const graph = new RoadGraph([street()], frame);
    const data = empty();
    // Westbound only (travel order east → west), 07:00–09:00, digitised 2 m north of the centreline.
    data.oneway.push([...T(420, 540), 139.7622, 35.68 + 2 * M_LAT, 139.7598, 35.68 + 2 * M_LAT]);
    applyRegulations(graph, data, frame);
    const seg = graph.segments[0];
    expect(seg.onewayRule).toEqual({ dir: -1, time: { on: [[420, 540, 0]], off: [] } });
    graph.setClock(at(8 * 60));
    expect(seg.oneway).toBe(-1);
    expect(graph.exits(seg.from, -1)).toEqual([]); // cannot enter eastbound at the west end
    graph.setClock(at(12 * 60));
    expect(seg.oneway).toBe(0);
  });

  it("ignores one-way lines that cross the street instead of running along it", () => {
    const graph = new RoadGraph([street()], frame);
    const data = empty();
    data.oneway.push([...T(0, 1440), 139.761, 35.6801, 139.761, 35.6799]);
    applyRegulations(graph, data, frame);
    expect(graph.segments[0].onewayRule).toBeNull();
  });

  it("prefers a posted limit, then an area limit, then the statutory estimate", () => {
    const posted = street(35.68);
    const zoned = street(35.682);
    const plain = street(35.684);
    const graph = new RoadGraph([posted, zoned, plain], frame);
    const data = empty();
    data.speed.push([30, 139.76, 35.68, 139.762, 35.68]);
    // ゾーン30 polygon well around the middle street (its edges are ≥ 8 m away).
    data.speedZone.push([
      30, 139.7595, 35.6815, 139.7625, 35.6815, 139.7625, 35.6825, 139.7595, 35.6825, 139.7595, 35.6815,
    ]);
    applyRegulations(graph, data, frame);
    const [a, b, c] = graph.segments;
    expect([a.limitKind, speedLimit(a)]).toEqual(["sign", 30]);
    expect([b.limitKind, speedLimit(b)]).toEqual(["zone", 30]);
    expect([c.limitKind, speedLimit(c)]).toEqual(["statutory", 60]);
  });

  it("does not put the arterial that bounds a zone inside it", () => {
    const graph = new RoadGraph([street(35.6815)], frame);
    const data = empty();
    data.speedZone.push([
      30, 139.7595, 35.6815, 139.7625, 35.6815, 139.7625, 35.6825, 139.7595, 35.6825, 139.7595, 35.6815,
    ]);
    applyRegulations(graph, data, frame);
    expect(graph.segments[0].limitKind).toBe("statutory");
  });

  it("assigns a stop line to the traffic whose left (keep-left) half it lies on", () => {
    const graph = new RoadGraph([street()], frame);
    const data = empty();
    data.stopLine.push([139.7615, 35.68 + 2 * M_LAT]); // north half: eastbound lane
    data.stopLine.push([139.7605, 35.68 - 2 * M_LAT]); // south half: westbound lane
    const applied = applyRegulations(graph, data, frame);
    expect(applied.stopLines.map((l) => l.dir)).toEqual([1, -1]);
    // `at` is measured along the travel direction: the eastbound line is 3/4 of the way east.
    const len = graph.segments[0].length;
    expect(applied.stopLines[0].at / len).toBeCloseTo(0.75, 1);
    expect(applied.stopLines[1].at / len).toBeCloseTo(0.75, 1);
  });

  it("drops crosswalks that are not on a street of this graph", () => {
    const graph = new RoadGraph([street()], frame);
    const data = empty();
    data.crosswalk.push([139.761, 35.68 + 6 * M_LAT, 139.761, 35.68 - 6 * M_LAT]);
    data.crosswalk.push([139.761, 35.69, 139.761, 35.6901]);
    expect(applyRegulations(graph, data, frame).crossings).toHaveLength(1);
  });
});

describe("spatial index", () => {
  it("finds the nearest piece and filters by direction", () => {
    const grid = new LineGrid<string>();
    grid.add("ew", [new Vector3(0, 0, 0), new Vector3(20, 0, 0)]);
    grid.add("ns", [new Vector3(10, 0, -10), new Vector3(10, 0, 10)]);
    expect(grid.nearest(9, 1, 5)?.owner).toBe("ns");
    const alongX = (dx: number) => Math.abs(dx) > 0.9;
    expect(grid.nearest(9, 1, 5, alongX)?.owner).toBe("ew");
    expect(grid.nearest(9, 30, 5)).toBeNull();
  });
});

describe("two-phase signals", () => {
  it("never shows green or yellow to both axes at once", () => {
    for (let t = 0; t < CYCLE * 3; t += 0.25) {
      const open = (axis: 0 | 1) => lightState(t, 17, axis) !== "red";
      expect(open(0) && open(1)).toBe(false);
    }
  });

  it("runs green → yellow → red with an all-red clearance before the cross street", () => {
    expect(lightState(0, 0, 0)).toBe("green");
    expect(lightState(21, 0, 0)).toBe("yellow");
    expect(lightState(23.5, 0, 0)).toBe("red");
    expect(lightState(23.5, 0, 1)).toBe("red");
    expect(lightState(26, 0, 1)).toBe("green");
    expect(lightState(26 - CYCLE, 0, 1)).toBe("green"); // negative times wrap
  });

  it("detects a car crossing a stop line only on a proper crossing", () => {
    const a = new Vector3(0, 0, -3);
    const b = new Vector3(0, 0, 3);
    expect(segmentsIntersect(new Vector3(-1, 0, 0), new Vector3(1, 0, 0), a, b)).toBe(true);
    expect(segmentsIntersect(new Vector3(-2, 0, 0), new Vector3(-1, 0, 0), a, b)).toBe(false);
    expect(segmentsIntersect(new Vector3(-1, 0, 4), new Vector3(1, 0, 4), a, b)).toBe(false);
  });
});

describe("sign anchors from regulated sections (build time)", () => {
  it("puts a sign 3 m into the section and repeats it along long sections", () => {
    const line = [139.76, 35.68, 139.76 + 700 / LON_M, 35.68]; // 700 m due east
    const a = anchors(line, 300);
    expect(a.map(([lon]) => Math.round((lon - 139.76) * LON_M))).toEqual([3, 303, 603]);
    expect(a.every(([, , heading]) => heading === 90)).toBe(true);
  });

  it("reads 指定方向外進行禁止 arrows relative to the approach", () => {
    const center = [139.76, 35.68];
    const south = [139.76, 35.68 - 100 / LAT_M]; // approaching northbound
    const west = [139.76 - 50 / LON_M, 35.68];
    const north = [139.76, 35.68 + 50 / LAT_M];
    const east = [139.76 + 50 / LON_M, 35.68];
    expect(turnMask(center, south, west)).toBe(1); // left
    expect(turnMask(center, south, north)).toBe(2); // straight
    expect(turnMask(center, south, east)).toBe(4); // right
    expect(turnMask(center, south, [...west, ...north])).toBe(3); // 右折禁止 = left + straight
  });
});

describe("signs and lane rules on the road graph", () => {
  it("stands speed signs 3 m into a posted section, at the left kerb of each direction", () => {
    const graph = new RoadGraph([street()], frame);
    const data = empty();
    data.speed.push([40, 139.76, 35.68, 139.762, 35.68]);
    const signs = applyRegulations(graph, data, frame).signs;
    const east = signs.find((s) => s.travel.x > 0.99);
    const west = signs.find((s) => s.travel.x < -0.99);
    expect(east?.value).toBe(40);
    expect(west?.value).toBe(40);
    // Left of eastbound traffic is north (−z); 9 m road → 4.5 + 0.7 m from the centreline.
    const start = frame.toLocal(35.68, 139.76, frame.origin.h);
    expect((east?.pos.z ?? 0) - start.z).toBeCloseTo(-5.2, 0);
    expect((east?.pos.x ?? 0) - start.x).toBeCloseTo(3, 0);
  });

  it("faces 車両進入禁止 only at wrong-way traffic, at a one-way street's exit", () => {
    const graph = new RoadGraph([street()], frame);
    const data = empty();
    data.oneway.push([...T(0, 1440), 139.762, 35.68, 139.76, 35.68]); // westbound only (travel order)
    data.speed.push([30, 139.76, 35.68, 139.762, 35.68]); // posted both ways in the data
    const signs = applyRegulations(graph, data, frame).signs;
    const kinds = signs.map((s) => [s.type, Math.sign(s.travel.x)]);
    expect(kinds).toContainEqual([SIGN.noEntry, 1]); // faces eastbound (wrong-way) traffic
    expect(kinds).toContainEqual([SIGN.oneway, -1]);
    expect(kinds).toContainEqual([SIGN.speed, -1]);
    expect(kinds).not.toContainEqual([SIGN.speed, 1]); // no one drives eastbound here
  });

  it("derives section signs and the 指定方向外進行禁止 sign on the approach", () => {
    const data = empty();
    data.sections.push([115, 0, ...T(0, 1440), 139.76, 35.68, 139.762, 35.68]); // 片側: coordinate order only
    data.turns.push([139.761, 35.68, 139.761, 35.68 - 100 / LAT_M, 3, ...T(0, 1440)]); // from the south
    const anchorsOut = signAnchors(data);
    expect(anchorsOut.filter((a) => a[0] === SIGN.noParking).every((a) => Math.round(a[4]) === 90)).toBe(
      true,
    );
    const turn = anchorsOut.find((a) => a[0] === SIGN.turn);
    expect(turn?.[1]).toBe(3);
    expect(Math.round(((turn?.[3] ?? 0) - 35.68) * LAT_M)).toBe(-12); // 12 m before the centre
    expect(Math.round(turn?.[4] ?? -1)).toBe(0); // northbound traffic
  });

  it("evaluates time-windowed rules, including windows past midnight", () => {
    const rule = (start: number, end: number) => ({ time: { on: [[start, end, 0]] as Window[], off: [] } });
    expect(isInForce(rule(480, 1200), at(600))).toBe(true);
    expect(isInForce(rule(480, 1200), at(1300))).toBe(false);
    expect(isInForce(rule(1320, 360), at(60))).toBe(true);
  });

  it("closes a street to traffic only while its 通行禁止 is in force", () => {
    const graph = new RoadGraph([street()], frame);
    const data = empty();
    // 歩行者用道路 7:00–8:30, 土曜・日曜・休日を除く.
    data.closures.push([
      2,
      CLOSURE.pedestrianRoad,
      1,
      420,
      510,
      0,
      1,
      0,
      1440,
      2,
      139.76,
      35.68,
      139.762,
      35.68,
    ]);
    applyRegulations(graph, data, frame);
    const seg = graph.segments[0];
    expect(seg.closures.map((c) => c.kind)).toEqual([CLOSURE.pedestrianRoad]);
    graph.setClock(gameClock(2026, 10, 1, 8 * 60)); // Thursday
    expect(seg.closed).toBe(true);
    graph.setClock(gameClock(2026, 10, 4, 8 * 60)); // Sunday
    expect(seg.closed).toBe(false);
  });

  it("marks JARTIC restriction sections on the segments they cover", () => {
    const graph = new RoadGraph([street()], frame);
    const data = empty();
    data.sections.push([115, 1, ...T(480, 1200), 139.76, 35.68, 139.762, 35.68]);
    data.sections.push([51, 1, ...T(0, 1440), 139.76, 35.68, 139.762, 35.68]);
    applyRegulations(graph, data, frame);
    expect(graph.segments[0].rules.map((r) => r.code).toSorted()).toEqual([115, 51]);
  });

  it("takes yellow centre lines, lane counts and 進路変更禁止 from JARTIC sections", () => {
    // 30 m less two 3.5 m pavements (the room, laneChange.ts streetRoom) holds 3 lanes a direction.
    const wide = street(35.68, 30);
    const plain = street(35.684, 9);
    const graph = new RoadGraph([wide, plain], frame);
    const data = empty();
    data.noOvertake.push([139.76, 35.68, 139.762, 35.68]);
    data.lanes.push([3, 139.76, 35.68, 139.762, 35.68]);
    data.noLaneChange.push([139.76, 35.68, 139.762, 35.68]);
    applyRegulations(graph, data, frame);
    const [a, b] = graph.segments;
    expect([a.noOvertake, a.lanes, a.noLaneChange]).toEqual([true, 3, true]);
    expect([b.noOvertake, b.lanes, b.noLaneChange]).toEqual([false, 1, false]);
  });

  it("treats a lane count that cannot fit one direction as the total for both", () => {
    const graph = new RoadGraph([street(35.68, 12)], frame);
    const data = empty();
    data.lanes.push([4, 139.76, 35.68, 139.762, 35.68]); // 4 × 3 m > 6 m per direction
    applyRegulations(graph, data, frame);
    expect(graph.segments[0].lanes).toBe(2);
  });
});

describe("JARTIC 81 on a divided road (WHOLE_ROAD_81_REACH)", () => {
  it("reaches a divided road's ground carriageways 12 m and 19 m from a 両方向 81 line, on both pavements", () => {
    // JARTIC draws 昭和通り's 81 as one line over the middle; the 9 m carriageways lie either side.
    const north = street(35.68 + 12 * M_LAT, 9);
    const south = street(35.68 - 19 * M_LAT, 9);
    const graph = new RoadGraph([north, south], frame);
    const data = empty();
    data.sections.push([81, 1, ...T(0, 1440), 139.76, 35.68, 139.762, 35.68]);
    applyRegulations(graph, data, frame);
    // On both pavements: the 両方向 line covers the whole road.
    const allDay = { on: [[0, 1440, 0]], off: [] };
    expect(graph.segments.map((s) => s.rules)).toStrictEqual([
      [{ code: 81, time: allDay }],
      [{ code: 81, time: allDay }],
    ]);
  });

  it("keeps the usual reach for a one-sided 81 row, other codes, a street 30 m off, a 4.3 m street and a tunnel", () => {
    const lines = [
      street(35.68 + 12 * M_LAT, 9),
      street(35.68 - 30 * M_LAT, 9),
      street(35.68 - 12 * M_LAT, 4.3),
      { ...street(35.68 + 19 * M_LAT, 9), tunnel: true },
    ];
    const oneSided = new RoadGraph(lines, frame);
    const data = empty();
    data.sections.push([81, 0, ...T(0, 1440), 139.76, 35.68, 139.762, 35.68]);
    applyRegulations(oneSided, data, frame);
    expect(oneSided.segments[0].rules).toEqual([]);
    const both = new RoadGraph(lines, frame);
    const bothWays = empty();
    bothWays.sections.push([81, 1, ...T(0, 1440), 139.76, 35.68, 139.762, 35.68]);
    bothWays.sections.push([115, 1, ...T(0, 1440), 139.76, 35.68, 139.762, 35.68]);
    applyRegulations(both, bothWays, frame);
    expect(both.segments.map((s) => s.rules.map((r) => r.code))).toEqual([[81], [], [], []]);
  });
});

describe("the side of a one-sided JARTIC 81 (片側), pavement by pavement", () => {
  // The street runs west → east (from → to), so its left (+1, as Walk.side) is north.
  const WEST = 139.76;
  const EAST = 139.762;
  const row81 = (bothWays: 0 | 1, from: number, to: number, north = 0) => [
    81,
    bothWays,
    ...T(0, 1440),
    from,
    35.68 + north * M_LAT,
    to,
    35.68 + north * M_LAT,
  ];
  const sidesOf = (...rows: number[][]) => {
    const graph = new RoadGraph([street()], frame);
    const data = empty();
    data.sections.push(...rows);
    const applied = applyRegulations(graph, data, frame);
    const rules = graph.segments[0].rules.filter((r) => r.code === 81);
    const plates = applied.signs.filter((s) => s.type === SIGN.bikeOnPavement).map((s) => s.dir);
    return { has81: rules.length === 1, side: rules[0]?.side, plates };
  };

  it("covers the street's left for a row drawn along it and its right for one drawn against it", () => {
    expect(sidesOf(row81(0, WEST, EAST, 2))).toMatchObject({ has81: true, side: 1 });
    expect(sidesOf(row81(0, EAST, WEST, -2))).toMatchObject({ has81: true, side: -1 });
  });

  it("stands the 81 plates on the same pavement the riders get (one convention, sectionSides)", () => {
    // PlacedSign.dir is the travel the plate faces; it stands at that traffic's left kerb.
    const along = sidesOf(row81(0, WEST, EAST, 2));
    const against = sidesOf(row81(0, EAST, WEST, -2));
    expect(along.plates.length).toBeGreaterThan(0);
    expect(against.plates.length).toBeGreaterThan(0);
    expect(along.plates.every((dir) => dir === along.side)).toBe(true);
    expect(against.plates.every((dir) => dir === against.side)).toBe(true);
  });

  it("gives no side for a 両方向 row, for one-sided rows both ways 10 m apart, or for a mix", () => {
    expect(sidesOf(row81(1, WEST, EAST))).toMatchObject({ has81: true, side: undefined });
    // Either side of a wide road: the nearer row alone would take the other pavement away.
    expect(sidesOf(row81(0, WEST, EAST, 4), row81(0, EAST, WEST, -6))).toMatchObject({
      has81: true,
      side: undefined,
    });
    expect(sidesOf(row81(0, WEST, EAST, 2), row81(1, EAST, WEST, -2))).toMatchObject({
      has81: true,
      side: undefined,
    });
  });

  it("keeps 81 without a side where rows win the majority together but neither side does", () => {
    // One row along under the western sample (0.2), one against under the eastern (0.8).
    const result = sidesOf(row81(0, WEST, 139.7606, 2), row81(0, EAST, 139.7614, -2));
    expect(result).toMatchObject({ has81: true, side: undefined });
  });

  it("does not take a divided road's wide reach for a street a one-sided row already matches", () => {
    // A 両方向 row 15 m off (another road's middle): within WHOLE_ROAD_81_REACH, outside the 6.5 m
    // reach; the one-sided row drawn over the street keeps its side.
    const result = sidesOf(row81(0, WEST, EAST, 2), row81(1, WEST, EAST, -15));
    expect(result).toMatchObject({ has81: true, side: 1 });
    expect(sidesOf(row81(1, WEST, EAST, -15))).toMatchObject({ has81: true, side: undefined });
  });
});

describe("divided roads whose two carriageways GSI draws as two lines", () => {
  /** A way of `roadlanes`: one-way with 2 lanes along its coordinates. */
  const way = (coords: number[]) => [2, 0, 1, 0, 0, ...coords];
  const [west, east] = [139.76, 139.762];
  const north = 35.68;
  const south = 35.68 - 30 * M_LAT;
  const dirs = (lines: RoadLine[], roadlanes: number[][], oneway: number[][] = []) => {
    const graph = new RoadGraph(lines, frame, () => {});
    applyRegulations(graph, { ...empty(), roadlanes, oneway }, frame);
    return graph.segments.map((seg) => seg.onewayRule?.dir ?? 0);
  };
  // Driving on the left, eastbound traffic keeps the north side.
  const eastbound = way([west, north, east, north]);
  const westbound = way([east, south, west, south]);

  it("runs each carriageway the way its OSM one-way runs, all day", () => {
    const lines = [street(north), street(south)];
    expect(dirs(lines, [eastbound, westbound])).toEqual([1, -1]);
    const graph = new RoadGraph(lines, frame, () => {});
    applyRegulations(graph, { ...empty(), roadlanes: [eastbound, westbound] }, frame);
    graph.setClock(at(3 * 60));
    expect(graph.segments.map((seg) => seg.oneway)).toEqual([1, -1]);
  });

  it("takes a way of its direction alone (no lanes or width), but no lanes from it", () => {
    const bare = [eastbound, westbound].map((row) => [0, 0, 1, 0, 0, ...row.slice(5)]);
    const graph = new RoadGraph([street(north), street(south)], frame, () => {});
    applyRegulations(graph, { ...empty(), roadlanes: bare }, frame);
    expect(graph.segments.map((seg) => seg.onewayRule?.dir)).toEqual([1, -1]);
    expect(graph.segments.map((seg) => seg.section?.basis)).toEqual(["width", "width"]);
  });

  it("leaves a one-way without an opposite carriageway on its right two-way", () => {
    expect(dirs([street(north)], [eastbound])).toEqual([0]);
    // The two would keep right: not one divided road.
    const [wrongNorth, wrongSouth] = [way([east, north, west, north]), way([west, south, east, south])];
    expect(dirs([street(north), street(south)], [wrongNorth, wrongSouth])).toEqual([0, 0]);
  });

  it("leaves one GSI line that OSM draws as two carriageways two-way", () => {
    const [up, down] = [north + 4 * M_LAT, north - 4 * M_LAT];
    const ways = [way([west, up, east, up]), way([east, down, west, down])];
    expect(dirs([street(north, 22)], ways)).toEqual([0]);
    // Also where the line lies on one of the two and the other is past its width.
    const beside = [eastbound, way([east, north - 8 * M_LAT, west, north - 8 * M_LAT])];
    expect(dirs([street(north, 9)], beside)).toEqual([0]);
  });

  it("does not take a narrow street for a carriageway", () => {
    expect(dirs([street(north, 4.3), street(south, 4.3)], [eastbound, westbound])).toEqual([0, 0]);
  });

  it("keeps JARTIC's direction where it gives one", () => {
    const against = [...T(0, 1440), east, north, west, north];
    expect(dirs([street(north), street(south)], [eastbound, westbound], [against])).toEqual([-1, -1]);
  });

  it("carries the direction one piece on, where OSM's way has a gap, and no further", () => {
    const piece = (from: number, to: number): RoadLine => ({
      ...street(north),
      coords: [from, north, to, north],
    });
    const [a, b, c] = [139.762, 139.763, 139.764];
    expect(dirs([piece(west, a), piece(a, b), piece(b, c), street(south)], [eastbound, westbound])).toEqual([
      1, 1, 0, -1,
    ]);
  });

  it("gives up a direction that would leave a junction no way out", () => {
    // JARTIC runs the next piece back towards the carriageway's end.
    const next: RoadLine = { ...street(north), coords: [east, north, 139.764, north] };
    const back = [...T(0, 1440), 139.764, north, east, north];
    expect(dirs([street(north), next, street(south)], [eastbound, westbound], [back])).toEqual([0, -1, -1]);
  });
});
