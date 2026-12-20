import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  boxDistance,
  BUS_BAYS,
  busBayOutlines,
  clipToCircle,
  convexHull,
  fitBox,
  isBelowStreet,
  isStationStop,
  linkClusters,
  MERGE_GROWTH,
  mergeCloseAreas,
  MIN_PLAZA_AREA_M2,
  pickPlazaBoxes,
  PLAZA_EDGE_M,
  PLAZA_PICK_FADE_M,
  plazaEdgeShare,
  PlazaFileSchema,
  plazaKind,
  ringAreaXZ,
  ringDistance,
  STATION_PLAZA,
  stationTier,
  type PlazaBox,
} from "../src/world/stationPlazaAreas";
import { expandDestinations, type DestinationFile } from "../src/game/destinations";

describe("which OSM areas are a station's plaza", () => {
  it("takes bus stations, taxi ranks, squares, pedestrian areas and station outlines", () => {
    expect(plazaKind({ amenity: "bus_station" })).toBe("bus_station");
    expect(plazaKind({ amenity: "taxi" })).toBe("taxi");
    expect(plazaKind({ place: "square" })).toBe("square");
    expect(plazaKind({ highway: "pedestrian", area: "yes" })).toBe("pedestrian");
    expect(plazaKind({ "area:highway": "pedestrian" })).toBe("pedestrian");
    expect(plazaKind({ public_transport: "station" })).toBe("station");
    expect(plazaKind({ railway: "station" })).toBe("station");
  });

  it("leaves out a closed pedestrian street without area=yes and anything else", () => {
    expect(plazaKind({ highway: "pedestrian" })).toBeNull();
    expect(plazaKind({ highway: "footway", area: "yes" })).toBeNull();
    expect(plazaKind({ building: "yes" })).toBeNull();
  });

  it("knows the areas below the street: 千葉駅's underground mall, 八重洲's bus terminals, indoor squares", () => {
    // way 289213910 at 千葉駅東口 (the plaza's only pedestrian area in OSM, under it).
    expect(isBelowStreet({ area: "yes", highway: "pedestrian", layer: "-1" })).toBe(true);
    // way 1548783620 バスターミナル東京八重洲 地下A: level only.
    expect(isBelowStreet({ amenity: "bus_station", level: "-1" })).toBe(true);
    expect(isBelowStreet({ amenity: "bus_station", level: "-2;-1" })).toBe(true);
    // way 624764355 にっぽん、グルメ街道.
    expect(isBelowStreet({ place: "square", indoor: "area", level: "-1" })).toBe(true);
    expect(isBelowStreet({ place: "square", indoor: "area" })).toBe(true);
    expect(isBelowStreet({ amenity: "taxi", location: "underground" })).toBe(true);
    expect(isBelowStreet({ highway: "pedestrian", area: "yes", tunnel: "yes" })).toBe(true);
  });

  it("keeps the areas at the street and above it", () => {
    expect(isBelowStreet({ amenity: "taxi" })).toBe(false);
    expect(isBelowStreet({ highway: "pedestrian", area: "yes", layer: "1" })).toBe(false);
    expect(isBelowStreet({ amenity: "bus_station", level: "0" })).toBe(false);
    expect(isBelowStreet({ amenity: "bus_station", level: "-1;0" })).toBe(false);
    expect(isBelowStreet({ place: "square", indoor: "no" })).toBe(false);
    expect(isBelowStreet({ highway: "pedestrian", area: "yes", tunnel: "no" })).toBe(false);
  });
});

/** A flat x/z ring of a rectangle. */
const rect = (x0: number, z0: number, x1: number, z1: number) => [x0, z0, x1, z0, x1, z1, x0, z1];

describe("the rings' geometry", () => {
  it("cuts a ring to the station's circle", () => {
    // A 100 × 100 square half inside a circle of 1 km round (0, 0): about half its area stays.
    const cut = clipToCircle(rect(950, -50, 1050, 50), 0, 0, 1000);
    expect(ringAreaXZ(cut)).toBeGreaterThan(4000);
    expect(ringAreaXZ(cut)).toBeLessThan(5500);
    for (let i = 0; i < cut.length; i += 2)
      expect(Math.hypot(cut[i], cut[i + 1])).toBeLessThanOrEqual(1000.01);
    // Inside whole, outside whole.
    expect(ringAreaXZ(clipToCircle(rect(-10, -10, 10, 10), 0, 0, 100))).toBeCloseTo(400, 6);
    expect(clipToCircle(rect(500, 500, 510, 510), 0, 0, 100)).toEqual([]);
    // A closed ring (first point repeated) is the same.
    const closed = [...rect(-10, -10, 10, 10), -10, -10];
    expect(ringAreaXZ(clipToCircle(closed, 0, 0, 100))).toBeCloseTo(400, 6);
  });

  it("measures a point's distance to a ring, 0 inside", () => {
    const r = rect(0, 0, 10, 10);
    expect(ringDistance(r, 5, 5)).toBe(0);
    expect(ringDistance(r, 13, 5)).toBeCloseTo(3, 9);
    expect(ringDistance(r, 13, 14)).toBeCloseTo(5, 9);
  });

  it("makes the convex hull and links the clusters", () => {
    expect(ringAreaXZ(convexHull([0, 0, 10, 0, 5, 5, 10, 10, 0, 10, 3, 7]))).toBeCloseTo(100, 9);
    const clusters = linkClusters([0, 0, 50, 0, 100, 0, 400, 0, 430, 0], 60);
    expect(clusters.map((c) => c.length).toSorted()).toEqual([2, 3]);
  });

  it("fits a rotated rectangle's own box", () => {
    const a = (30 * Math.PI) / 180;
    const pts = rect(-40, -10, 40, 10);
    const rot: number[] = [];
    for (let i = 0; i < pts.length; i += 2)
      rot.push(
        100 + pts[i] * Math.cos(a) - pts[i + 1] * Math.sin(a),
        -50 + pts[i] * Math.sin(a) + pts[i + 1] * Math.cos(a),
      );
    const b = fitBox(rot);
    expect(b.cx).toBeCloseTo(100, 6);
    expect(b.cz).toBeCloseTo(-50, 6);
    expect(4 * b.hx * b.hz).toBeCloseTo(80 * 20, 3);
    expect([b.hx, b.hz].toSorted((p, q) => p - q)).toEqual([expect.closeTo(10, 6), expect.closeTo(40, 6)]);
    // Inside, on the long side's normal, past the end.
    expect(boxDistance(b, 100, -50)).toBe(0);
    const nx = -Math.sin(a);
    const nz = Math.cos(a);
    expect(boxDistance(b, 100 + nx * 25, -50 + nz * 25)).toBeCloseTo(15, 6);
    expect(boxDistance(b, 100 + Math.cos(a) * 50, -50 + Math.sin(a) * 50)).toBeCloseTo(10, 6);
  });
});

describe("a station's pieces lit as one", () => {
  it("merges pieces of one plaza whose box grows little, keeps apart the ones far from each other", () => {
    // Two halves of one 100 × 40 square side by side, and a piece 300 m off.
    const groups = mergeCloseAreas([rect(0, 0, 50, 40), rect(50, 0, 100, 40), rect(400, 0, 440, 40)]);
    expect(groups.map((g) => g.members)).toEqual([[0, 1], [2]]);
    expect(ringAreaXZ(groups[0].ring)).toBeCloseTo(4000, 6);
    // The far piece is kept as it was.
    expect(groups[1].ring).toEqual(rect(400, 0, 440, 40));
  });

  it("does not merge where the box would grow more than MERGE_GROWTH (an L of two strips)", () => {
    // Two 100 × 10 strips meeting at a corner: their box is 100 × 100, five times the two strips.
    const groups = mergeCloseAreas([rect(0, 0, 100, 10), rect(0, 10, 10, 100)]);
    expect(groups.length).toBe(2);
    expect(MERGE_GROWTH).toBeLessThan(5);
  });
});

describe("a station's own bus stops", () => {
  it("are the stops named after it, ケ and ヶ alike", () => {
    expect(isStationStop("千葉駅西口", "千葉駅")).toBe(true);
    expect(isStationStop("東京駅八重洲口", "東京駅")).toBe(true);
    expect(isStationStop("市ヶ谷駅前", "市ケ谷駅")).toBe(true);
    expect(isStationStop("千葉みなと駅", "千葉駅")).toBe(false);
    expect(isStationStop("八丁堀", "八丁堀駅")).toBe(false);
  });
});

describe("the bus bays where OSM maps no plaza", () => {
  const { minStops, padM, linkM } = BUS_BAYS.value;

  it("outlines a cluster of the station's stops, grown by the pad", () => {
    const stops = [0, 0, 20, 0, 40, 10, 30, 30];
    expect(minStops).toBeLessThanOrEqual(4);
    const [hull, ...more] = busBayOutlines(stops);
    expect(more).toEqual([]);
    for (let i = 0; i < stops.length; i += 2) expect(ringDistance(hull, stops[i], stops[i + 1])).toBe(0);
    // A point padM off the cluster's edge is about on the outline.
    expect(ringDistance(hull, -padM * 0.9, 0)).toBe(0);
    expect(ringDistance(hull, -padM * 1.2, 0)).toBeGreaterThan(0);
  });

  it("finds none where a station has a stop or two each way on the street (八丁堀駅, 水道橋駅前)", () => {
    expect(busBayOutlines([0, 0])).toEqual([]);
    expect(busBayOutlines([0, 0, 25, 5])).toEqual([]);
    expect(busBayOutlines([0, 0, 25, 5, 30, 0])).toEqual([]);
    // A street's two poles, each mapped twice (bus_stop and platform, 市ケ谷駅 and 市ヶ谷駅前): still two.
    expect(busBayOutlines([0, 0, 2, 1, 25, 5, 26, 7])).toEqual([]);
    // Four stops, but strung out farther apart than the link: no cluster of four.
    expect(busBayOutlines([0, 0, linkM * 2, 0, linkM * 4, 0, linkM * 6, 0])).toEqual([]);
  });

  it("is never smaller than an area left out as too small", () => {
    // One octagon of padM round a single point already exceeds the floor, a cluster more so.
    expect(2 * Math.SQRT2 * padM * padM).toBeGreaterThan(MIN_PLAZA_AREA_M2);
  });
});

/** A 20 m square box round (cx, 0). */
const box = (cx: number): PlazaBox => ({ cx, cz: 0, hx: 10, hz: 10, cos: 1, sin: 0 });

describe("a plaza's light round its box", () => {
  const { full, end } = PLAZA_EDGE_M.value;

  it("is full inside and out to the edge's band, fades smoothly to nothing", () => {
    expect(plazaEdgeShare(0)).toBe(1);
    expect(plazaEdgeShare(full)).toBe(1);
    expect(plazaEdgeShare((full + end) / 2)).toBeCloseTo(0.5, 9);
    expect(plazaEdgeShare(end)).toBe(0);
    expect(plazaEdgeShare(end * 4)).toBe(0);
    let last = 1;
    for (let d = 0; d <= end; d += 1) {
      expect(plazaEdgeShare(d)).toBeLessThanOrEqual(last);
      last = plazaEdgeShare(d);
    }
  });

  it("picks the nearest boxes and fades the last ones out before they leave the slots", () => {
    const boxes = [box(500), box(0), box(1000), box(200), box(5000)];
    const picked = pickPlazaBoxes(boxes, 0, 0, 3);
    expect(picked.map((p) => p.index)).toEqual([1, 3, 0]);
    // The next one left out (1000, edge at 990 m) is far from the third (490 m): all full.
    expect(picked.every((p) => p.weight === 1)).toBe(true);
    // Two boxes at the same distance: the one picked is dark, so swapping them shows nothing.
    const tie = pickPlazaBoxes([box(300), box(-300)], 0, 0, 1);
    expect(tie[0].weight).toBe(0);
    const near = pickPlazaBoxes([box(300), box(300 + PLAZA_PICK_FADE_M / 2)], 0, 0, 1);
    expect(near[0].weight).toBeCloseTo(0.5, 9);
    // Fewer boxes than slots: all of them, full.
    expect(pickPlazaBoxes([box(0)], 0, 0, 12)).toEqual([{ index: 0, weight: 1 }]);
  });
});

// ---------- the shipped data ----------

const ROOT = join(import.meta.dirname, "..");
const file = PlazaFileSchema.parse(
  JSON.parse(readFileSync(join(ROOT, "public", "data", "station-plazas.json"), "utf8")),
);
const destinations = expandDestinations(
  JSON.parse(readFileSync(join(ROOT, "public", "data", "destinations.json"), "utf8")) as DestinationFile,
);
const LAT0 = 35.65;
const LON0 = 139.9;
const M_LON = 90_400;
const M_LAT = 110_950;
const xz = (lon: number, lat: number): [number, number] => [(lon - LON0) * M_LON, (lat - LAT0) * M_LAT];
const boxes = file.items.map((row) => {
  const ring: number[] = [];
  for (let i = 0; i < row.ring.length; i += 2) ring.push(...xz(row.ring[i], row.ring[i + 1]));
  return { row, fitted: fitBox(ring) };
});
/** The plazas' level (lx) at a place: the brightest box's (what the shader does with all of them). */
const levelAt = (lat: number, lon: number) => {
  const [x, z] = xz(lon, lat);
  let best = 0;
  for (const { row, fitted } of boxes)
    best = Math.max(best, STATION_PLAZA.value[row.tier].lux * plazaEdgeShare(boxDistance(fitted, x, z)));
  return best;
};

describe("public/data/station-plazas.json", () => {
  it("keeps each area within its station's radius, the station's class as destinations.json's", () => {
    const stations = new Map(destinations.filter((d) => d.kind === "station").map((d) => [d.name, d]));
    expect(file.items.length).toBeGreaterThan(100);
    for (const row of file.items) {
      const s = stations.get(row.station);
      expect(s, row.station).toBeDefined();
      if (!s) continue;
      expect(stationTier(s.note)).toBe(row.tier);
      const r = STATION_PLAZA.value[row.tier].radius;
      for (let i = 0; i < row.ring.length; i += 2) {
        const d = Math.hypot((row.ring[i] - s.lon) * M_LON, (row.ring[i + 1] - s.lat) * M_LAT);
        expect(d, row.id).toBeLessThan(r + 1);
      }
    }
  });

  it("ships no area below the street (the ones found under 千葉駅 and 東京駅)", () => {
    const ids = new Set(file.items.map((row) => row.id));
    for (const id of ["way/289213910", "way/1548783620", "way/1286748286", "way/624764355", "way/1475304127"])
      expect(ids.has(id), id).toBe(false);
  });

  it("lights 千葉駅東口's plaza from its bus bays, OSM having no area of it at the street", () => {
    // chiba-station.night--plaza-foot's eye, reference.night--plaza-oblique's target, the station's front.
    expect(levelAt(35.6127, 140.1152)).toBe(STATION_PLAZA.value.major.lux);
    expect(levelAt(35.6129, 140.1145)).toBe(STATION_PLAZA.value.major.lux);
    expect(levelAt(35.6128, 140.1143)).toBeGreaterThan(STATION_PLAZA.value.major.lux * 0.9);
    expect(file.items.some((row) => row.station === "千葉駅" && row.kind === "bus_bays")).toBe(true);
  });

  it("lights 東京駅's 丸の内 plaza", () => {
    // The plaza between the 駅舎 and the bus bays, 150 m west of the station's point.
    expect(levelAt(35.68078, 139.76478)).toBe(STATION_PLAZA.value.terminal.lux);
  });

  it("leaves the transfer stations without a plaza dark (八丁堀・水道橋), and a plain street off a hub", () => {
    expect(file.items.some((row) => row.station === "八丁堀駅" || row.station === "水道橋駅")).toBe(false);
    expect(levelAt(35.674812, 139.777365)).toBe(0); // 八丁堀駅's point
    expect(levelAt(35.6741, 139.7786)).toBe(0); // 150 m south-east of it
    expect(levelAt(35.70278, 139.754446)).toBe(0); // 水道橋駅's point
    expect(levelAt(35.7024, 139.7558)).toBe(0); // 白山通り east of it
    expect(levelAt(35.6772, 139.7632)).toBe(0); // 丸の内三丁目, 200 m from 有楽町駅
  });
});
