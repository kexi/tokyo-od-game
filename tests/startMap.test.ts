import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AreaIndex, type AreaFile } from "../src/geo/areas";
import { pointValue, searchOnlySpots, startSpots } from "../src/game/startMap";
import {
  areaOutline,
  fromScreen,
  latAt,
  lonAt,
  nearestSpot,
  panBy,
  tilesInView,
  toScreen,
  worldX,
  worldY,
  zoomAround,
  type View,
} from "../src/game/tileMap";
import { listedStart, readStart, START_ENTRANCES, START_LANDMARKS } from "../src/game/startPoint";
import { searchPlaces } from "../src/game/warp";

const view: View = { lat: 35.68075, lon: 139.76345, zoom: 14, w: 800, h: 500 };

describe("start map: Web Mercator and the view", () => {
  it("goes from a place to world pixels and back", () => {
    for (const z of [10, 14.5, 18]) {
      expect(latAt(worldY(35.68075, z), z)).toBeCloseTo(35.68075, 9);
      expect(lonAt(worldX(139.76345, z), z)).toBeCloseTo(139.76345, 9);
    }
    // GSI's tile of 東京駅 at z14: 14552/6451.
    expect(Math.floor(worldX(139.76345, 14) / 256)).toBe(14552);
    expect(Math.floor(worldY(35.68075, 14) / 256)).toBe(6451);
  });

  it("puts the view's middle in the middle of the screen, and back", () => {
    expect(toScreen(view, view.lat, view.lon)).toEqual({ x: 400, y: 250 });
    const p = fromScreen(view, 123, 456);
    const back = toScreen(view, p.lat, p.lon);
    expect(back.x).toBeCloseTo(123, 6);
    expect(back.y).toBeCloseTo(456, 6);
  });

  it("covers the whole screen with tiles of the nearest level", () => {
    const tiles = tilesInView({ ...view, zoom: 14.3 });
    expect(new Set(tiles.map((t) => t.z))).toEqual(new Set([14]));
    const left = Math.min(...tiles.map((t) => t.dx));
    const top = Math.min(...tiles.map((t) => t.dy));
    const right = Math.max(...tiles.map((t) => t.dx + t.size));
    const bottom = Math.max(...tiles.map((t) => t.dy + t.size));
    expect(left).toBeLessThanOrEqual(0);
    expect(top).toBeLessThanOrEqual(0);
    expect(right).toBeGreaterThanOrEqual(view.w);
    expect(bottom).toBeGreaterThanOrEqual(view.h);
    expect(tiles[0].size).toBeCloseTo(256 * 2 ** 0.3, 6);
  });

  it("keeps the place under the wheel or the pinch where it is while zooming", () => {
    const at = fromScreen(view, 650, 120);
    const zoomed = zoomAround(view, 650, 120, 1.5);
    expect(zoomed.zoom).toBe(15.5);
    const p = toScreen(zoomed, at.lat, at.lon);
    expect(p.x).toBeCloseTo(650, 6);
    expect(p.y).toBeCloseTo(120, 6);
    expect(zoomAround(view, 0, 0, 20).zoom).toBe(18);
    expect(zoomAround(view, 0, 0, -20).zoom).toBe(10);
  });

  it("moves with the finger and is not dragged far from the play regions (the 23 wards, 千葉市中央区)", () => {
    const moved = panBy(view, 100, -40);
    const p = toScreen(moved, view.lat, view.lon);
    expect(p.x).toBeCloseTo(500, 6);
    expect(p.y).toBeCloseTo(210, 6);
    const far = panBy({ ...view, zoom: 10 }, -1e6, 1e6);
    // East to 千葉市中央区's box (140.19°) and the 0.05° margin; north as for the 23 wards alone.
    expect(far.lon).toBeCloseTo(140.24, 9);
    expect(far.lat).toBeCloseTo(35.87, 9);
    const west = panBy({ ...view, zoom: 10 }, 1e6, -1e6);
    expect(west.lon).toBeCloseTo(139.5, 9);
    expect(west.lat).toBeCloseTo(35.45, 9);
  });
});

describe("start map: choosing", () => {
  it("snaps a tap to the nearest dot within reach, else none", () => {
    const spots = [
      { name: "a", lat: view.lat, lon: view.lon },
      { name: "b", ...fromScreen(view, 410, 250) },
    ];
    expect(nearestSpot(view, spots, 408, 251)?.name).toBe("b");
    expect(nearestSpot(view, spots, 398, 250)?.name).toBe("a");
    expect(nearestSpot(view, spots, 400, 300)).toBeNull();
  });

  it("writes a tapped place to 5 decimals", () => {
    expect(pointValue(35.6581234567, 139.7454333)).toBe("35.65812,139.74543");
  });

  it("gives each dot its start picker's value, so starting there names it", () => {
    const stations = [{ name: "白山駅", ward: "文京区", lat: 35.721682, lon: 139.752134 }];
    const spots = startSpots({
      home: { lat: 35.68075, lon: 139.76345 },
      landmarks: START_LANDMARKS,
      entrances: START_ENTRANCES,
      stations,
    });
    expect(spots[0]).toMatchObject({ value: "", marker: "default" });
    const values = spots.map((s) => s.value);
    for (const l of START_LANDMARKS)
      expect(listedStart(`${l.lat},${l.lon}`, values)).toBe(`${l.lat},${l.lon}`);
    const hakusan = spots.find((s) => s.name === "白山駅");
    expect(hakusan).toMatchObject({ value: "35.721682,139.752134", marker: "station", ward: "文京区" });
  });

  it("finds towns and spots by name and ward", () => {
    const extra = searchOnlySpots(
      [{ name: "湯島天満宮表鳥居", kind: "都指定文化財", ward: "文京区", lat: 35.707771, lon: 139.768204 }],
      [
        { ward: "港区", town: "芝公園四丁目", lat: 35.6577, lon: 139.7465 },
        { ward: "千代田区", town: "丸の内一丁目", lat: 35.6813, lon: 139.7671 },
      ],
    );
    expect(searchPlaces(extra, "港区 芝公園").map((p) => p.name)).toEqual(["芝公園四丁目"]);
    expect(searchPlaces(extra, "湯島")[0]).toMatchObject({ value: "35.70777,139.76820" });
  });
});

const square = (x: number, y: number, s = 10) => Int32Array.from([x, y, x + s, y, x + s, y + s, x, y + s]);

describe("start map: the 23 wards' outline", () => {
  it("drops the border two towns share and joins the rest into one ring", () => {
    const rings = areaOutline([square(0, 0), square(10, 0)]);
    expect(rings).toHaveLength(1);
    // 6 edges round the 20 × 10 block (the shared one gone, the corners where it met kept).
    expect(rings[0].length / 2).toBe(6);
  });

  it("keeps a separate island and a hole as rings of their own", () => {
    const island = areaOutline([square(0, 0), square(100, 100)]);
    expect(island).toHaveLength(2);
    // A ring of 8 squares round an empty middle: an outer edge and the hole's.
    const around = [0, 10, 20]
      .flatMap((x) => [0, 10, 20].map((y) => [x, y]))
      .filter(([x, y]) => !(x === 10 && y === 10));
    const ring = areaOutline(around.map(([x, y]) => square(x, y)));
    expect(ring).toHaveLength(2);
  });

  it("is ~10,000 corners for the game's 23 wards, not ~200,000", () => {
    const file = JSON.parse(readFileSync(join(__dirname, "../public/data/areas.json"), "utf8")) as AreaFile;
    const areas = new AreaIndex(file);
    const rings: Int32Array[] = [];
    areas.forEachRing((_, r) => rings.push(r));
    const outline = areaOutline(rings);
    const corners = outline.reduce((n, r) => n + r.length / 2, 0);
    expect(corners).toBeGreaterThan(5_000);
    expect(corners).toBeLessThan(20_000);
    // Every town's point to go to is in the wards.
    const towns = areas.townPoints();
    expect(towns).toHaveLength(file.towns.length);
    const inside = towns.filter((t) => areas.lookup(t.lat, t.lon) !== null).length;
    expect(inside / towns.length).toBeGreaterThan(0.97);
  }, 30_000);
});

describe("readStart: a place picked on the map", () => {
  afterEach(() => vi.unstubAllGlobals());
  const fallback = { lat: 35.68075, lon: 139.76345, yaw: 0, label: () => "東京駅" };

  it("is named by its ward and town when they are known", () => {
    vi.stubGlobal("location", { search: "?start=35.65770,139.74650" });
    vi.stubGlobal("sessionStorage", { getItem: () => null });
    vi.stubGlobal("localStorage", { getItem: () => null, setItem: () => undefined });
    const start = readStart(fallback, [], [], () => "港区芝公園四丁目");
    expect(start.label()).toBe("港区芝公園四丁目 付近");
    expect(readStart(fallback, [], [], () => null).label()).toBe("指定地点");
  });
});
