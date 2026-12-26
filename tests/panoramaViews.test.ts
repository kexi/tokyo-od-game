import { describe, expect, it } from "vitest";
import { haversineMeters } from "../src/geo/ellipsoid";
import { regionAt } from "../src/geo/playArea";
import { panoramaSweep, panoramaTables } from "../scripts/qa/panoramaViews";
import { albumTables, matchesCapture } from "../scripts/qa/panoramaAlbum";
import { readViewTable } from "../scripts/qa/readViewTable";
import { isCompleteRun } from "../scripts/qa/runRecord";
import { loadLook, loadsOf, shotKeys } from "../scripts/qa/viewTable";

const tables = panoramaTables();
const regions = (sites: Set<string>) =>
  [...sites].map((site) => {
    const [lat, lon] = site.split(",").map(Number);
    return regionAt(lat, lon)?.id;
  });

describe("360° street reviews", () => {
  it("includes six fixed bearings from each of the three signal junctions in the reviewed album", () => {
    const junctions = albumTables().find((table) => table.name === "tokyo-junctions");
    if (!junctions) throw new Error("missing signal review");
    const sites = loadsOf(junctions).map((load) => load.session);
    expect(sites.map((site) => site.id)).toEqual(["yaesu", "otemachi", "gofuku"]);
    for (const { start, views } of sites) {
      const cameras = views.map((v) => v.camera === "pedestrian" && v.at);
      const expected = [0, 60, 120, 180, 240, 300].map((headingDeg) => ({
        lat: start[0],
        lon: start[1],
        headingDeg,
        lookAheadM: 40,
      }));
      expect(cameras).toEqual(expected);
    }
  });

  it("rejects stale or unsettled frames even when their image name is unchanged", () => {
    const table = tables[0];
    const load = loadsOf(table)[0];
    const view = load.session.views[0];
    if (view.camera !== "pedestrian" || !view.at) throw new Error(view.id);
    const key = shotKeys(table)[0];
    const look = loadLook(table, load);
    const shot = {
      table: table.name,
      shot: key,
      round: 2,
      image: key + ".jpg",
      view,
      look,
      settled: { isSettled: true },
    };
    expect(matchesCapture(shot, table, 2, key)).toBe(true);
    for (const changed of [
      { round: 1 },
      { look: { ...look, weather: "rain" } },
      { look: { ...look, seed: 0 } },
      { settled: { isSettled: false } },
      { view: { ...view, at: { ...view.at, headingDeg: 120 } } },
      { view: { ...view, at: { ...view.at, lookAheadM: 20 } } },
      { view: { ...view, at: { ...view.at, lon: 0 } } },
      { view: { ...view, eyeHeightM: 6 } },
    ])
      expect(matchesCapture({ ...shot, ...changed }, table, 2, key)).toBe(false);
  });

  it("warms each whole ring once, returns to its own first view and skips incomplete selections", () => {
    let rings = 0;
    for (const table of tables) {
      expect(table.defaults.quietS).toBe(5);
      for (const { session } of loadsOf(table)) {
        const { views } = session;
        for (const [i, view] of views.entries()) {
          const sweep = panoramaSweep(views, view);
          const first = i % 6 === 0;
          expect(sweep).toEqual(first ? [...views.slice(i + 1, i + 6), view] : []);
          if (first) rings++;
        }
        expect(panoramaSweep([views[0], ...views.slice(2)], views[0])).toEqual([]);
      }
    }
    expect(rings).toBe(51);
  });

  it("covers each ground-level site once by day and two of them again in the rain at night", () => {
    const rings = new Map<string, number[]>();
    const day = new Set<string>();
    const rain = new Set<string>();
    for (const table of tables) {
      const { width, height, fov } = table.defaults;
      const horizontal = 2 * Math.atan((width / height) * Math.tan((fov * Math.PI) / 360));
      expect(horizontal).toBeGreaterThan(Math.PI / 3);
      const sites = new Set<string>();
      for (const load of loadsOf(table)) {
        const { time, weather } = loadLook(table, load);
        const daylight = time === "day";
        expect(weather).toBe(daylight ? "clear" : "rain");
        for (const view of load.session.views) {
          const street = view.camera === "pedestrian" && view.at;
          if (!street) throw new Error(view.id);
          const { lat, lon, headingDeg } = street;
          expect(haversineMeters(...load.session.start, lat, lon)).toBeLessThanOrEqual(250);
          const point = [lat, lon].join(",");
          sites.add(point);
          (daylight ? day : rain).add(point);
          const key = time + point;
          rings.set(key, [...(rings.get(key) ?? []), headingDeg]);
        }
      }
      expect(sites.size).toBeGreaterThanOrEqual(4);
      expect(sites.size).toBeLessThanOrEqual(8);
    }
    expect(day.size).toBe(49);
    expect(regions(day).filter((id) => id === "tokyo23")).toHaveLength(31);
    expect(regions(day).filter((id) => id === "chiba-chuo")).toHaveLength(18);
    expect(regions(rain).toSorted()).toEqual(["chiba-chuo", "tokyo23"]);
    for (const point of rain) expect(day.has(point)).toBe(true);
    for (const headings of rings.values()) expect(headings).toEqual([0, 60, 120, 180, 240, 300]);
    expect(tables.flatMap(shotKeys)).toHaveLength(306);
  });

  it("checks all directions from the source tables even when the shoot omitted one", () => {
    const table = tables[0];
    const expected = shotKeys(readViewTable(table.name));
    expect(expected).toEqual(shotKeys(table));
    const run = { table: table.name, round: 1, complete: true, failed: [], only: null, shots: expected };
    expect(isCompleteRun(run, expected)).toBe(true);
    expect(isCompleteRun({ ...run, shots: expected.slice(1) }, expected)).toBe(false);
    expect(readViewTable("citylook").name).toBe("citylook");
    expect(() => readViewTable("panorama-unknown")).toThrow(/Unknown panorama/);
  });
});
